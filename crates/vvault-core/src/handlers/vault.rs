use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::fs_engine::{
    relink_apply, relink_auto_batch, relink_manual_file, relink_purge_missing, relink_remap_prefix,
    scan_roots,
};
use crate::handlers::HandlerResult;
use crate::messages::{
    op_catalog, GalleryRootSpec, RootAction, RootQuery, StateDelta, VaultAction, VaultQueryOp,
    VaultStatsDto,
};
use crate::shadow;
use crate::CoreError;

pub fn handle_vault_action(db: &mut Option<VaultDb>, action: VaultAction) -> HandlerResult {
    match action {
        VaultAction::Create { vault_dir, name } => {
            let path = Path::new(&vault_dir);
            let mut new_db = VaultDb::create(path, &name)?;
            let dir_str = new_db.vault_dir.to_string_lossy().to_string();
            crate::handlers::semantic::on_vault_switched(&mut new_db);
            *db = Some(new_db);
            Ok((
                json!({
                    "created": true,
                    "vault_dir": dir_str,
                    "name": name.trim()
                }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        VaultAction::Open { vault_dir } => {
            let path = Path::new(&vault_dir);
            let mut opened = VaultDb::open(path)?;
            let name = opened.vault_name()?;
            let dir_str = opened.vault_dir.to_string_lossy().to_string();
            let (pruned_count, hygiene_conflicts) =
                crate::fs_engine::reconcile_gallery_standards(&mut opened).unwrap_or((0, vec![]));
            // Hand off both background engines (sync per-vault pause state, reconcile drift, auto-start if active).
            crate::handlers::semantic::on_vault_switched(&mut opened);
            let is_gallery = crate::fs_engine::is_gallery_vault(&opened.reader);
            *db = Some(opened);
            Ok((
                json!({
                    "opened": true,
                    "vault_dir": dir_str,
                    "name": name,
                    "vault_kind": if is_gallery { "gallery" } else { "standard" },
                    "gallery_pruned_count": pruned_count,
                    "gallery_hygiene_conflicts": hygiene_conflicts,
                }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        VaultAction::Rename {
            vault_dir,
            new_name,
        } => {
            let trimmed = new_name.trim();
            if trimmed.is_empty() {
                return Err(CoreError::Validation("vault name cannot be empty".into()));
            }
            let target = Path::new(&vault_dir);
            if !target.join("vault.sqlite").is_file() {
                return Err(CoreError::NotFound(format!(
                    "vault.sqlite not found in {vault_dir}"
                )));
            }
            let target_canon = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
            let matches_active = db
                .as_ref()
                .map(|cur| {
                    let cur_canon =
                        fs::canonicalize(&cur.vault_dir).unwrap_or_else(|_| cur.vault_dir.clone());
                    cur_canon == target_canon
                })
                .unwrap_or(false);

            if matches_active {
                if let Some(cur) = db.as_mut() {
                    cur.writer.execute(
                        "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_name', ?1)",
                        rusqlite::params![trimmed],
                    )?;
                }
            } else {
                let opened = VaultDb::open(target)?;
                opened.writer.execute(
                    "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_name', ?1)",
                    rusqlite::params![trimmed],
                )?;
            }

            Ok((
                json!({
                    "renamed": true,
                    "vault_dir": vault_dir,
                    "name": trimmed,
                    "active_updated": matches_active,
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        VaultAction::Backup { dest_dir } => {
            let vault = db.as_ref().ok_or(CoreError::VaultNotOpen)?;
            let dest = vault.backup(dest_dir.as_deref().map(Path::new))?;
            Ok((
                json!({
                    "backed_up": true,
                    "backup_path": dest.to_string_lossy().to_string()
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        VaultAction::Delete { vault_dir } => {
            let target = Path::new(&vault_dir);
            if !target.join("vault.sqlite").is_file() {
                return Err(CoreError::Validation(format!(
                    "refusing to delete non-vault folder (vault.sqlite missing): {vault_dir}"
                )));
            }
            let target_canon = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
            let closed_active = db
                .as_ref()
                .map(|cur| {
                    let cur_canon =
                        fs::canonicalize(&cur.vault_dir).unwrap_or_else(|_| cur.vault_dir.clone());
                    cur_canon == target_canon
                })
                .unwrap_or(false);
            if closed_active {
                *db = None;
            }
            let _ = crate::mass_deletion_scheduler::remove_for_vault(&target_canon);
            fs::remove_dir_all(&target_canon)?;
            Ok((
                json!({
                    "deleted": true,
                    "vault_dir": vault_dir,
                    "closed_active": closed_active,
                }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        VaultAction::Leave {
            vault_dir,
            purge_app_data,
            confirm,
        } => {
            if confirm.trim() != "LEAVE" {
                return Err(CoreError::Validation(
                    "permanent leave requires confirm = LEAVE".into(),
                ));
            }
            let target_path = if let Some(dir) = vault_dir {
                PathBuf::from(dir)
            } else if let Some(current) = db.as_ref() {
                current.vault_dir.clone()
            } else {
                return Err(CoreError::VaultNotOpen);
            };
            if !target_path.join("vault.sqlite").is_file() {
                return Err(CoreError::NotFound(format!(
                    "vault.sqlite not found in {}",
                    target_path.to_string_lossy()
                )));
            }
            let target_canon =
                fs::canonicalize(&target_path).unwrap_or_else(|_| target_path.clone());
            let is_active = db
                .as_ref()
                .map(|current| {
                    let current_canon = fs::canonicalize(&current.vault_dir)
                        .unwrap_or_else(|_| current.vault_dir.clone());
                    current_canon == target_canon
                })
                .unwrap_or(false);
            let bundle = if is_active {
                let vault = db.as_ref().ok_or(CoreError::VaultNotOpen)?;
                crate::offboarding::prepare_goodbye(vault)?
            } else {
                let opened = VaultDb::open(&target_path)?;
                crate::offboarding::prepare_goodbye(&opened)?
            };
            if is_active {
                *db = None;
            }
            let payload =
                crate::offboarding::finalize_leave(&target_path, &bundle, purge_app_data)?;
            Ok((
                payload,
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        VaultAction::SetMassDeletionScheduler { enabled } => {
            let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
            let payload = crate::mass_deletion_scheduler::set_enabled(vault, enabled)?;
            Ok((payload, StateDelta::default(), vec![], None))
        }
        VaultAction::ImportPaths { paths, policy } => {
            let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
            let (payload, delta) = import_external_paths(vault, &paths, policy.as_deref())?;
            Ok((payload, delta, vec![], None))
        }
        VaultAction::ProvisionGallery {
            vault_dir,
            name,
            roots,
        } => {
            let (payload, delta) = provision_gallery_vault(&vault_dir, &name, &roots)?;
            Ok((payload, delta, vec![], None))
        }
        VaultAction::ResolveGalleryConflict {
            entry_id,
            resolution,
        } => {
            let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
            let (payload, delta) =
                crate::fs_engine::resolve_gallery_conflict(vault, entry_id, &resolution)?;
            Ok((payload, delta, vec![], None))
        }
        VaultAction::Ping { .. } => unreachable!("handled in dispatcher"),
    }
}

fn list_roots(vault: &VaultDb) -> Result<Vec<(i64, PathBuf)>, CoreError> {
    let mut stmt = vault
        .reader
        .prepare("SELECT id, abs_path FROM roots ORDER BY id")?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                PathBuf::from(r.get::<_, String>(1)?),
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn find_containing_root(
    roots: &[(i64, PathBuf)],
    path: &Path,
) -> Option<(i64, PathBuf)> {
    roots
        .iter()
        .filter(|(_, root)| path.starts_with(root))
        .max_by_key(|(_, root)| root.components().count())
        .map(|(id, root)| (*id, root.clone()))
}

fn normalized_rel(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(Path::new(""))
        .to_string_lossy()
        .replace('\\', "/")
}

fn dir_has_unindexed_file(
    vault: &VaultDb,
    root_id: i64,
    root_abs: &Path,
    dir: &Path,
) -> Result<bool, CoreError> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(entries) = fs::read_dir(&cur) else {
            continue;
        };
        for item in entries.flatten() {
            let p = item.path();
            let name = item.file_name();
            let name_str = name.to_string_lossy();
            if name_str.starts_with('.') {
                continue;
            }
            if p.is_dir() {
                stack.push(p);
            } else if p.is_file() {
                let rel = normalized_rel(root_abs, &p);
                if !active_entry_exists_for_file(vault, root_id, &rel)? {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}

fn active_entry_exists_for_file(
    vault: &VaultDb,
    root_id: i64,
    rel_path: &str,
) -> Result<bool, CoreError> {
    let exists: bool = vault.reader.query_row(
        "SELECT EXISTS(SELECT 1 FROM entries
         WHERE root_id = ?1 AND rel_path = ?2 AND deletion_date IS NULL)",
        rusqlite::params![root_id, rel_path],
        |r| r.get(0),
    )?;
    Ok(exists)
}

fn attach_directory_root(
    vault: &mut VaultDb,
    roots: &mut Vec<(i64, PathBuf)>,
    dir: &Path,
    now: &str,
) -> Result<i64, CoreError> {
    if let Some((id, _)) = roots.iter().find(|(_, root)| root == dir) {
        return Ok(*id);
    }
    if roots.iter().any(|(_, root)| root.starts_with(dir)) {
        return Err(CoreError::Validation(format!(
            "dropped folder {} already contains an attached root",
            dir.display()
        )));
    }
    let label = dir
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.trim().is_empty())
        .unwrap_or("Dropped Folder");
    let dir_str = dir.to_string_lossy().to_string();
    vault.writer.execute(
        "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, created_at)
         VALUES (?1, ?2, 1, 0, ?3)",
        rusqlite::params![label, dir_str, now],
    )?;
    let root_id = vault.writer.last_insert_rowid();
    roots.push((root_id, dir.to_path_buf()));
    Ok(root_id)
}

fn ensure_managed_library_root(
    vault: &mut VaultDb,
    now: &str,
) -> Result<(i64, PathBuf, bool), CoreError> {
    let files_root = crate::storage::library_files_root(&vault.vault_dir);
    fs::create_dir_all(&files_root)?;
    let canonical = fs::canonicalize(&files_root).unwrap_or(files_root);
    let abs_path = canonical.to_string_lossy().to_string();
    let existing: Option<i64> = vault
        .reader
        .query_row(
            "SELECT id FROM roots WHERE abs_path = ?1",
            rusqlite::params![abs_path],
            |r| r.get(0),
        )
        .ok();
    if let Some(id) = existing {
        return Ok((id, canonical, false));
    }
    vault.writer.execute(
        "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, created_at)
         VALUES ('Library', ?1, 0, 0, 0, ?2)",
        rusqlite::params![abs_path, now],
    )?;
    Ok((vault.writer.last_insert_rowid(), canonical, true))
}

fn unique_destination(dir: &Path, filename: &str) -> PathBuf {
    let initial = dir.join(filename);
    if !initial.exists() {
        return initial;
    }
    let leaf = Path::new(filename);
    let stem = leaf.to_string_lossy();
    let ext = leaf.extension().and_then(|e| e.to_str()).unwrap_or("");
    let base = path_stem_without_extension(&stem, ext);
    let mut counter = 2u32;
    loop {
        let candidate_name = if ext.is_empty() {
            format!("{base} ({counter})")
        } else {
            format!("{base} ({counter}).{ext}")
        };
        let candidate = dir.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
        counter += 1;
    }
}

fn path_stem_without_extension(filename: &str, ext: &str) -> String {
    if ext.is_empty() {
        return filename.to_string();
    }
    let suffix = format!(".{ext}");
    filename
        .strip_suffix(&suffix)
        .unwrap_or(filename)
        .to_string()
}

fn copy_file_into_unique(dir: &Path, source: &Path) -> Result<PathBuf, CoreError> {
    let filename = source
        .file_name()
        .ok_or_else(|| {
            CoreError::Validation(format!("dropped file has no name: {}", source.display()))
        })?
        .to_string_lossy()
        .to_string();
    let destination = unique_destination(dir, &filename);
    fs::copy(source, &destination)?;
    Ok(destination)
}

fn ensure_import_library_month(
    vault: &mut VaultDb,
    roots: &mut Vec<(i64, PathBuf)>,
    new_roots: &mut Vec<i64>,
    cache: &mut Option<(i64, PathBuf)>,
    now: &str,
) -> Result<(i64, PathBuf), CoreError> {
    if let Some(found) = cache.clone() {
        return Ok(found);
    }
    let (root_id, library_dir, created) = ensure_managed_library_root(vault, now)?;
    if created {
        new_roots.push(root_id);
    }
    if !roots.iter().any(|(existing, _)| *existing == root_id) {
        roots.push((root_id, library_dir.clone()));
    }
    let month_dir = library_dir.join(crate::storage::current_month_bucket());
    fs::create_dir_all(&month_dir)?;
    let found = (root_id, month_dir);
    *cache = Some(found.clone());
    Ok(found)
}

fn copy_directory_into_unique(
    parent: &Path,
    source: &Path,
) -> Result<(PathBuf, usize), CoreError> {
    let name = source
        .file_name()
        .ok_or_else(|| CoreError::Validation(format!("dropped folder has no name: {}", source.display())))?
        .to_string_lossy()
        .to_string();
    let destination = unique_destination(parent, &name);
    fs::create_dir_all(&destination)?;
    let copy_result = (|| -> Result<usize, std::io::Error> {
        let mut files = 0usize;
        let mut stack = vec![(source.to_path_buf(), destination.clone())];
        while let Some((src, dst)) = stack.pop() {
            for entry in fs::read_dir(&src)? {
                let entry = entry?;
                let file_type = entry.file_type()?;
                if file_type.is_symlink() {
                    continue;
                }
                let target = dst.join(entry.file_name());
                if file_type.is_dir() {
                    fs::create_dir_all(&target)?;
                    stack.push((entry.path(), target));
                } else if file_type.is_file() {
                    fs::copy(entry.path(), &target)?;
                    files += 1;
                }
            }
        }
        Ok(files)
    })();
    match copy_result {
        Ok(files) => Ok((destination, files)),
        Err(err) => {
            let _ = fs::remove_dir_all(&destination);
            Err(err.into())
        }
    }
}

fn import_external_paths(
    vault: &mut VaultDb,
    paths: &[String],
    policy: Option<&str>,
) -> Result<(Value, StateDelta), CoreError> {
    if paths.is_empty() {
        return Err(CoreError::Validation("no dropped paths supplied".into()));
    }
    let effective_policy = match policy.unwrap_or("smart").trim().to_ascii_lowercase().as_str() {
        "" | "smart" | "auto" | "ask" => "smart",
        "copy" => "copy",
        "track" => "track",
        other => {
            return Err(CoreError::Validation(format!(
                "drop policy must be smart, copy, or track, got {other}"
            )))
        }
    };
    let copy_policy = effective_policy == "copy";
    let track_policy = effective_policy == "track";

    let now = now_iso();
    let mut roots = list_roots(vault)?;
    let mut roots_to_scan: Vec<i64> = Vec::new();
    let mut new_roots: Vec<i64> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let mut vault_paths: Vec<PathBuf> = Vec::new();
    let mut imported_files = 0usize;
    let mut library_root: Option<(i64, PathBuf)> = None;

    for raw in paths {
        let canonical = match fs::canonicalize(Path::new(raw)) {
            Ok(path) => path,
            Err(err) => {
                skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                continue;
            }
        };

        if canonical.is_file() {
            let containing = find_containing_root(&roots, &canonical);
            if copy_policy || (containing.is_none() && !track_policy) {
                let (root_id, month_dir) = match ensure_import_library_month(
                    vault,
                    &mut roots,
                    &mut new_roots,
                    &mut library_root,
                    &now,
                ) {
                    Ok(found) => found,
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                        continue;
                    }
                };
                match copy_file_into_unique(&month_dir, &canonical) {
                    Ok(destination) => {
                        imported_files += 1;
                        if !roots_to_scan.contains(&root_id) {
                            roots_to_scan.push(root_id);
                        }
                        if !vault_paths.contains(&destination) {
                            vault_paths.push(destination);
                        }
                    }
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                    }
                }
            } else if let Some((root_id, root_abs)) = containing {
                let rel = normalized_rel(&root_abs, &canonical);
                if !active_entry_exists_for_file(vault, root_id, &rel)?
                    && !roots_to_scan.contains(&root_id)
                {
                    roots_to_scan.push(root_id);
                }
                if !vault_paths.contains(&canonical) {
                    vault_paths.push(canonical);
                }
            } else {
                let Some(parent) = canonical.parent() else {
                    skipped.push(json!({ "path": raw, "reason": "dropped file has no parent folder" }));
                    continue;
                };
                match attach_directory_root(vault, &mut roots, parent, &now) {
                    Ok(root_id) => {
                        new_roots.push(root_id);
                        if !roots_to_scan.contains(&root_id) {
                            roots_to_scan.push(root_id);
                        }
                        if !vault_paths.contains(&canonical) {
                            vault_paths.push(canonical);
                        }
                    }
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                    }
                }
            }
        } else if canonical.is_dir() {
            if copy_policy {
                let (root_id, month_dir) = match ensure_import_library_month(
                    vault,
                    &mut roots,
                    &mut new_roots,
                    &mut library_root,
                    &now,
                ) {
                    Ok(found) => found,
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                        continue;
                    }
                };
                match copy_directory_into_unique(&month_dir, &canonical) {
                    Ok((destination, copied_files)) => {
                        imported_files += copied_files;
                        if !roots_to_scan.contains(&root_id) {
                            roots_to_scan.push(root_id);
                        }
                        if !vault_paths.contains(&destination) {
                            vault_paths.push(destination);
                        }
                    }
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                    }
                }
            } else if let Some((root_id, root_abs)) = find_containing_root(&roots, &canonical) {
                if dir_has_unindexed_file(vault, root_id, &root_abs, &canonical)?
                    && !roots_to_scan.contains(&root_id)
                {
                    roots_to_scan.push(root_id);
                }
                if !vault_paths.contains(&canonical) {
                    vault_paths.push(canonical);
                }
            } else {
                match attach_directory_root(vault, &mut roots, &canonical, &now) {
                    Ok(root_id) => {
                        new_roots.push(root_id);
                        if !roots_to_scan.contains(&root_id) {
                            roots_to_scan.push(root_id);
                        }
                        if !vault_paths.contains(&canonical) {
                            vault_paths.push(canonical);
                        }
                    }
                    Err(err) => {
                        skipped.push(json!({ "path": raw, "reason": err.to_string() }));
                    }
                }
            }
        } else {
            skipped.push(json!({
                "path": raw,
                "reason": "path does not exist as a file or directory"
            }));
        }
    }

    Ok((
        json!({
            "policy": effective_policy,
            "imported_files": imported_files,
            "attached_roots": new_roots,
            "roots_to_scan": roots_to_scan,
            "vault_paths": vault_paths
                .iter()
                .map(|path| path.to_string_lossy().to_string())
                .collect::<Vec<_>>(),
            "skipped": skipped,
        }),
        StateDelta {
            facets_dirty: true,
            ..Default::default()
        },
    ))
}

fn provision_gallery_vault(
    vault_dir: &str,
    name: &str,
    roots: &[GalleryRootSpec],
) -> Result<(Value, StateDelta), CoreError> {
    let vault_path = Path::new(vault_dir);
    let existed = vault_path.join("vault.sqlite").is_file();
    let detached = if existed {
        VaultDb::open(vault_path)?
    } else {
        VaultDb::create(vault_path, name)?
    };
    let _ = detached.writer.execute(
        "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_kind', 'gallery')",
        [],
    );
    let now = now_iso();
    let mut attached_roots = 0usize;
    let mut existing_roots = 0usize;
    let mut skipped: Vec<Value> = Vec::new();

    for root in roots {
        let root_path = Path::new(root.path.trim());
        if !root_path.is_dir() {
            skipped.push(json!({ "path": root.path, "reason": "folder does not exist" }));
            continue;
        }
        let canonical = fs::canonicalize(root_path)?;
        let canonical_str = canonical.to_string_lossy().to_string();
        let already: bool = detached.reader.query_row(
            "SELECT EXISTS(SELECT 1 FROM roots WHERE abs_path = ?1)",
            rusqlite::params![canonical_str],
            |r| r.get(0),
        )?;
        if already {
            existing_roots += 1;
            continue;
        }
        let overlaps = {
            let mut stmt = detached.reader.prepare("SELECT abs_path FROM roots")?;
            let mut overlap = false;
            for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
                let existing = PathBuf::from(row?);
                if canonical.starts_with(&existing) || existing.starts_with(&canonical) {
                    overlap = true;
                    break;
                }
            }
            overlap
        };
        if overlaps {
            skipped.push(json!({
                "path": root.path,
                "reason": "folder overlaps an already attached root",
            }));
            continue;
        }
        let label = root.label.trim();
        let label = if label.is_empty() {
            canonical
                .file_name()
                .and_then(|file_name| file_name.to_str())
                .unwrap_or("Gallery Folder")
        } else {
            label
        };
        detached.writer.execute(
            "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, created_at)
             VALUES (?1, ?2, 1, 0, ?3)",
            rusqlite::params![label, canonical_str, now],
        )?;
        attached_roots += 1;
    }

    Ok((
        json!({
            "created": !existed,
            "vault_dir": detached.vault_dir.to_string_lossy(),
            "name": detached.vault_name()?,
            "attached_roots": attached_roots,
            "existing_roots": existing_roots,
            "skipped": skipped,
        }),
        StateDelta::default(),
    ))
}

pub fn handle_root_action(db: &mut Option<VaultDb>, action: RootAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        RootAction::Add {
            label,
            abs_path,
            watch_enabled,
            shadow_enabled,
            mirror_folders,
        } => {
            if label.trim().is_empty() {
                return Err(CoreError::Validation("root label cannot be empty".into()));
            }
            let root_path = Path::new(&abs_path);
            if !root_path.exists() || !root_path.is_dir() {
                return Err(CoreError::Validation(format!(
                    "root path does not exist or is not a directory: {abs_path}"
                )));
            }
            let canonical = std::fs::canonicalize(root_path)?
                .to_string_lossy()
                .to_string();
            let vol =
                shadow::check_same_volume(Path::new(&canonical), &vault.vault_dir.join("shadow"));
            if shadow_enabled && !vol.hardlink_supported {
                return Err(CoreError::Validation(vol.reason));
            }
            let now = now_iso();
            let cloud_provider =
                crate::cloud_hydration::detect_cloud_folder(Path::new(&canonical));
            vault.writer.execute(
                "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, cloud_provider, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                rusqlite::params![label.trim(), canonical, i64::from(watch_enabled), i64::from(shadow_enabled), i64::from(mirror_folders), cloud_provider.map(|provider| provider.id()), now],
            )?;
            let root_id = vault.writer.last_insert_rowid();
            Ok((
                json!({
                    "root_id": root_id,
                    "label": label.trim(),
                    "abs_path": canonical,
                    "watch_enabled": watch_enabled,
                    "shadow_enabled": shadow_enabled,
                    "mirror_folders": mirror_folders,
                    "same_volume_shadow": vol.hardlink_supported,
                    "cloud_provider": cloud_provider.map(|provider| provider.id()),
                    "cloud_provider_label": cloud_provider.map(|provider| provider.label()),
                }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: mirror_folders,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RootAction::Update {
            root_id,
            label,
            watch_enabled,
            shadow_enabled,
            mirror_folders,
        } => {
            let existing: Option<(String, i64, i64, i64, String)> = vault
                .reader
                .query_row(
                    "SELECT label, watch_enabled, shadow_enabled, mirror_folders, abs_path FROM roots WHERE id = ?1",
                    rusqlite::params![root_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .ok();
            let (cur_label, cur_watch, cur_shadow, cur_mirror, abs_path) =
                existing.ok_or_else(|| CoreError::NotFound(format!("root {root_id} not found")))?;
            let new_label = label.unwrap_or(cur_label);
            let new_watch = watch_enabled.map(i64::from).unwrap_or(cur_watch);
            let new_shadow = shadow_enabled.map(i64::from).unwrap_or(cur_shadow);
            let new_mirror = mirror_folders.map(i64::from).unwrap_or(cur_mirror);
            if new_shadow != 0 {
                let vol = shadow::check_same_volume(
                    Path::new(&abs_path),
                    &vault.vault_dir.join("shadow"),
                );
                if !vol.hardlink_supported {
                    return Err(CoreError::Validation(vol.reason));
                }
            }
            vault.writer.execute(
                "UPDATE roots SET label = ?1, watch_enabled = ?2, shadow_enabled = ?3, mirror_folders = ?4 WHERE id = ?5",
                rusqlite::params![new_label.trim(), new_watch, new_shadow, new_mirror, root_id],
            )?;
            Ok((
                json!({
                    "root_id": root_id,
                    "label": new_label.trim(),
                    "watch_enabled": new_watch != 0,
                    "shadow_enabled": new_shadow != 0,
                    "mirror_folders": new_mirror != 0
                }),
                StateDelta {
                    folders_dirty: new_mirror != cur_mirror,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RootAction::UpdateRules {
            root_id,
            ignore_globs,
        } => {
            let cleaned: Vec<String> = ignore_globs
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            let json_str = serde_json::to_string(&cleaned).unwrap_or_else(|_| "[]".into());
            let changed = vault.writer.execute(
                "UPDATE roots SET ignore_globs = ?1 WHERE id = ?2",
                rusqlite::params![json_str, root_id],
            )?;
            if changed == 0 {
                return Err(CoreError::NotFound(format!("root {root_id} not found")));
            }
            Ok((
                json!({ "updated": true, "root_id": root_id, "ignore_globs": cleaned }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        RootAction::Remove { root_id } => {
            let tx = vault.writer.transaction()?;
            let mut stmt = tx.prepare("SELECT id FROM entries WHERE root_id = ?1")?;
            let entry_ids: Vec<i64> = stmt
                .query_map(rusqlite::params![root_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);
            for eid in &entry_ids {
                tx.execute(
                    "DELETE FROM entries_fts WHERE entry_id = ?1",
                    rusqlite::params![eid],
                )?;
            }
            let affected = tx.execute(
                "DELETE FROM roots WHERE id = ?1",
                rusqlite::params![root_id],
            )?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("root {root_id} not found")));
            }
            tx.commit()?;
            Ok((
                json!({ "removed_root_id": root_id, "removed_entries": entry_ids.len() }),
                StateDelta {
                    removed_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RootAction::Scan { root_id } => {
            let (mut payload, mut delta) = scan_roots(vault, root_id)?;
            if let Ok((pruned, conflicts)) =
                crate::fs_engine::reconcile_gallery_standards_for_root(vault, root_id)
            {
                if pruned > 0 {
                    delta.facets_dirty = true;
                    delta.folders_dirty = true;
                }
                if let Some(obj) = payload.as_object_mut() {
                    obj.insert("gallery_pruned_count".into(), json!(pruned));
                    obj.insert("gallery_hygiene_conflicts".into(), json!(conflicts));
                }
            }
            Ok((payload, delta, vec![], None))
        }
        RootAction::RelinkApply {
            entry_id,
            new_root_id,
            new_rel_path,
        } => {
            let (payload, delta) = relink_apply(vault, entry_id, new_root_id, &new_rel_path)?;
            Ok((payload, delta, vec![], None))
        }
        RootAction::RelinkAutoBatch {
            entry_ids,
            min_confidence,
        } => {
            let (payload, delta) =
                relink_auto_batch(vault, &entry_ids, min_confidence.as_deref())?;
            Ok((payload, delta, vec![], None))
        }
        RootAction::RelinkManualFile { entry_id, abs_path } => {
            let (payload, delta) = relink_manual_file(vault, entry_id, &abs_path)?;
            Ok((payload, delta, vec![], None))
        }
        RootAction::RelinkRemapPrefix {
            old_prefix,
            new_prefix,
            entry_ids,
            dry_run,
        } => {
            let (payload, delta) =
                relink_remap_prefix(vault, &old_prefix, &new_prefix, &entry_ids, dry_run)?;
            Ok((payload, delta, vec![], None))
        }
        RootAction::RelinkPurgeMissing { entry_ids, mode } => {
            let (payload, delta) = relink_purge_missing(vault, &entry_ids, mode.as_deref())?;
            Ok((payload, delta, vec![], None))
        }
    }
}

pub fn query_vault(
    db: Option<&VaultDb>,
    processed_messages: u64,
    q: VaultQueryOp,
) -> Result<Value, CoreError> {
    match q {
        VaultQueryOp::Stats => {
            let (vault_open, vault_dir, total_entries, total_roots, total_tags, total_folders) =
                if let Some(v) = db {
                    let entries: i64 = v
                        .reader
                        .query_row(
                            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    let roots: i64 = v
                        .reader
                        .query_row("SELECT COUNT(*) FROM roots", [], |r| r.get(0))
                        .unwrap_or(0);
                    let tags: i64 = v
                        .reader
                        .query_row("SELECT COUNT(*) FROM tags", [], |r| r.get(0))
                        .unwrap_or(0);
                    let folders: i64 = v
                        .reader
                        .query_row(
                            "SELECT COUNT(*) FROM folders WHERE deletion_date IS NULL",
                            [],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    (
                        true,
                        Some(v.vault_dir.to_string_lossy().to_string()),
                        entries as u64,
                        roots as u64,
                        tags as u64,
                        folders as u64,
                    )
                } else {
                    (false, None, 0, 0, 0, 0)
                };

            let stats = VaultStatsDto {
                engine_version: env!("CARGO_PKG_VERSION").to_string(),
                dispatch_model: "nested-enum-sequential-dispatcher".to_string(),
                processed_messages,
                registered_ops: op_catalog().len(),
                vault_open,
                vault_dir,
                total_entries,
                total_roots,
                total_tags,
                total_folders,
            };
            Ok(serde_json::to_value(stats)?)
        }
        VaultQueryOp::Info => {
            let (vault_open, vault_dir, vault_name, vault_kind) = if let Some(v) = db {
                let is_gal = crate::fs_engine::is_gallery_vault(&v.reader);
                (
                    true,
                    Some(v.vault_dir.to_string_lossy().to_string()),
                    Some(v.vault_name()?),
                    if is_gal { "gallery" } else { "standard" },
                )
            } else {
                (false, None, None, "standard")
            };
            Ok(json!({
                "vault_open": vault_open,
                "vault_dir": vault_dir,
                "vault_name": vault_name,
                "vault_kind": vault_kind,
                "zero_sidecars": true,
                "min_asset_target": 10000
            }))
        }
        VaultQueryOp::OpsCatalog => Ok(serde_json::to_value(op_catalog())?),
        VaultQueryOp::Settings => {
            let vault = db.ok_or(CoreError::VaultNotOpen)?;
            let mut stmt = vault
                .reader
                .prepare("SELECT key, value_json FROM settings ORDER BY key")?;
            let mut map = serde_json::Map::new();
            let rows = stmt.query_map([], |r| {
                let k: String = r.get(0)?;
                let v: String = r.get(1)?;
                Ok((k, v))
            })?;
            for row in rows {
                let (k, raw) = row?;
                let parsed = serde_json::from_str(&raw).unwrap_or(Value::String(raw));
                map.insert(k, parsed);
            }
            let ai_config = crate::app_config::load_or_migrate_ai_config(vault)?;
            map.insert(crate::app_config::AI_CONFIG_KEY.to_string(), ai_config);
            map.insert(
                crate::labs::LABS_CONFIG_KEY.to_string(),
                crate::labs::get_labs_config_value(),
            );
            Ok(Value::Object(map))
        }
        VaultQueryOp::Themes => {
            let vault = db.ok_or(CoreError::VaultNotOpen)?;
            let mut stmt = vault
                .reader
                .prepare("SELECT id, name, tokens_json FROM themes ORDER BY name")?;
            let items: Vec<Value> = stmt
                .query_map([], |r| {
                    let id: String = r.get(0)?;
                    let name: String = r.get(1)?;
                    let raw: String = r.get(2)?;
                    let tokens = serde_json::from_str(&raw).unwrap_or(json!({}));
                    Ok(json!({ "id": id, "name": name, "tokens": tokens }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(items))
        }
        VaultQueryOp::Discover => Ok(discover_vaults_and_presets()),
        VaultQueryOp::CheckPaths { paths } => {
            let results: Vec<Value> = paths
                .into_iter()
                .map(|p| {
                    let path = Path::new(&p);
                    if !path.join("vault.sqlite").is_file() {
                        return json!({
                            "vault_dir": p,
                            "exists": false,
                            "name": Value::Null,
                            "entry_count": Value::Null,
                        });
                    }
                    if let Ok(vdb) = VaultDb::open_readonly(path) {
                        let name = vdb.vault_name().unwrap_or_else(|_| "Vault".into());
                        let entry_count: i64 = vdb
                            .reader
                            .query_row(
                                "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
                                [],
                                |r| r.get(0),
                            )
                            .unwrap_or(0);
                        json!({
                            "vault_dir": p,
                            "exists": true,
                            "name": name,
                            "entry_count": entry_count,
                        })
                    } else {
                        json!({
                            "vault_dir": p,
                            "exists": false,
                            "name": Value::Null,
                            "entry_count": Value::Null,
                        })
                    }
                })
                .collect();
            Ok(Value::Array(results))
        }
        VaultQueryOp::ResolvePaths { paths } => {
            let vault = db.ok_or(CoreError::VaultNotOpen)?;
            let roots = list_roots(vault)?;
            let mut entry_ids: HashSet<i64> = HashSet::new();
            let mut unresolved: Vec<String> = Vec::new();

            for raw in paths {
                let canonical = match fs::canonicalize(Path::new(&raw)) {
                    Ok(path) => path,
                    Err(_) => {
                        unresolved.push(raw);
                        continue;
                    }
                };
                let Some((root_id, root_abs)) = find_containing_root(&roots, &canonical) else {
                    unresolved.push(raw);
                    continue;
                };
                let rel = normalized_rel(&root_abs, &canonical);

                if canonical.is_file() {
                    let entry_id: Option<i64> = vault
                        .reader
                        .query_row(
                            "SELECT id FROM entries
                             WHERE root_id = ?1 AND rel_path = ?2 AND deletion_date IS NULL
                             LIMIT 1",
                            rusqlite::params![root_id, rel],
                            |r| r.get(0),
                        )
                        .ok();
                    if let Some(entry_id) = entry_id {
                        entry_ids.insert(entry_id);
                    } else {
                        unresolved.push(raw);
                    }
                } else if canonical.is_dir() {
                    let mut stmt = vault.reader.prepare(
                        "SELECT id, rel_path FROM entries
                         WHERE root_id = ?1 AND deletion_date IS NULL AND rel_path IS NOT NULL",
                    )?;
                    let child_prefix = format!("{rel}/");
                    let mut found = false;
                    for row in stmt.query_map(rusqlite::params![root_id], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })? {
                        let (entry_id, entry_rel) = row?;
                        if rel.is_empty()
                            || entry_rel == rel
                            || entry_rel.starts_with(&child_prefix)
                        {
                            entry_ids.insert(entry_id);
                            found = true;
                        }
                    }
                    if !found {
                        unresolved.push(raw);
                    }
                } else {
                    unresolved.push(raw);
                }
            }

            let mut entry_ids: Vec<i64> = entry_ids.into_iter().collect();
            entry_ids.sort_unstable();
            Ok(json!({ "entry_ids": entry_ids, "unresolved": unresolved }))
        }
        VaultQueryOp::GalleryHygieneConflicts => {
            let vault = db.ok_or(CoreError::VaultNotOpen)?;
            let conflicts = crate::fs_engine::list_gallery_hygiene_conflicts(vault)?;
            Ok(Value::Array(conflicts))
        }
    }
}

fn discover_vaults_and_presets() -> Value {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let documents = home.join("Documents");
    let appdata = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".config"));
    let presets = vec![
        json!({
            "id": "documents",
            "label": "Documents",
            "path": documents.join("vVault").to_string_lossy(),
            "base_dir": documents.to_string_lossy(),
        }),
        json!({
            "id": "appdata",
            "label": "AppData",
            "path": appdata.join("vVault").to_string_lossy(),
            "base_dir": appdata.to_string_lossy(),
        }),
        json!({
            "id": "user",
            "label": "User Folder",
            "path": home.join("vVault").to_string_lossy(),
            "base_dir": home.to_string_lossy(),
        }),
    ];

    let ghost_vault_dir = crate::app_paths::ghost_vault_dir();
    let ghost_canon =
        fs::canonicalize(&ghost_vault_dir).unwrap_or_else(|_| ghost_vault_dir.clone());

    let mut candidates: Vec<PathBuf> = Vec::new();
    let scan_parents = [documents.clone(), appdata.clone(), home.clone()];
    for parent in &scan_parents {
        if !parent.is_dir() {
            continue;
        }
        if parent.join("vault.sqlite").is_file() {
            candidates.push(parent.clone());
        }
        if let Ok(rd) = fs::read_dir(parent) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_dir() && p.join("vault.sqlite").is_file() {
                    candidates.push(p);
                }
            }
        }
    }
    for extra_parent in [
        documents.join("vVault"),
        appdata.join("vVault"),
        home.join("vVault"),
    ] {
        if extra_parent.is_dir() {
            if let Ok(rd) = fs::read_dir(&extra_parent) {
                for ent in rd.flatten() {
                    let p = ent.path();
                    if p.is_dir() && p.join("vault.sqlite").is_file() {
                        candidates.push(p);
                    }
                }
            }
        }
    }

    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut detected: Vec<Value> = Vec::new();
    for dir in candidates {
        let canon = fs::canonicalize(&dir).unwrap_or_else(|_| dir.clone());
        if canon == ghost_canon
            || canon
                .file_name()
                .and_then(|s| s.to_str())
                .is_some_and(|n| n == "ghost_eagle_preview")
        {
            continue;
        }
        if !seen.insert(canon.clone()) {
            continue;
        }
        if let Ok(vdb) = VaultDb::open_readonly(&dir) {
            let name = vdb.vault_name().unwrap_or_else(|_| "Vault".into());
            let entry_count: i64 = vdb
                .reader
                .query_row(
                    "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            detected.push(json!({
                "vault_dir": dir.to_string_lossy(),
                "name": name,
                "entry_count": entry_count,
            }));
        }
    }

    json!({
        "presets": presets,
        "detected": detected,
        "ghost_vault_dir": ghost_vault_dir.to_string_lossy(),
        "gallery_vault": gallery_vault_info(),
    })
}

fn user_home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn push_gallery_root(candidates: &mut Vec<(String, PathBuf)>, label: &str, path: PathBuf) {
    if !path.is_dir() {
        return;
    }
    let canonical = fs::canonicalize(&path).unwrap_or(path);
    if candidates
        .iter()
        .any(|(_, existing)| existing == &canonical)
    {
        return;
    }
    if candidates
        .iter()
        .any(|(_, existing)| canonical.starts_with(existing))
    {
        return;
    }
    candidates.push((label.to_string(), canonical));
}

fn gallery_root_candidates() -> Vec<(String, PathBuf)> {
    let mut candidates: Vec<(String, PathBuf)> = Vec::new();
    let home = user_home_dir();
    let documents = home.join("Documents");

    push_gallery_root(&mut candidates, "Pictures", home.join("Pictures"));
    push_gallery_root(
        &mut candidates,
        "Screenshots",
        home.join("Pictures").join("Screenshots"),
    );
    push_gallery_root(
        &mut candidates,
        "Camera Roll",
        home.join("Pictures").join("Camera Roll"),
    );
    push_gallery_root(&mut candidates, "Videos", home.join("Videos"));
    push_gallery_root(&mut candidates, "Downloads", home.join("Downloads"));
    push_gallery_root(&mut candidates, "ShareX", documents.join("ShareX"));
    push_gallery_root(
        &mut candidates,
        "ShareX Screenshots",
        documents.join("ShareX").join("Screenshots"),
    );

    let google_drive = home.join("Google Drive");
    let google_drive_my_drive = google_drive.join("My Drive");
    if google_drive_my_drive.is_dir() {
        push_gallery_root(&mut candidates, "Google Drive", google_drive_my_drive);
    } else {
        push_gallery_root(&mut candidates, "Google Drive", google_drive);
    }

    let dropbox = home.join("Dropbox");
    let dropbox_camera_uploads = dropbox.join("Camera Uploads");
    let dropbox_screenshots = dropbox.join("Screenshots");
    let has_dropbox_photo_folders =
        dropbox_camera_uploads.is_dir() || dropbox_screenshots.is_dir();
    if dropbox_camera_uploads.is_dir() {
        push_gallery_root(&mut candidates, "Dropbox Camera Uploads", dropbox_camera_uploads);
    }
    if dropbox_screenshots.is_dir() {
        push_gallery_root(&mut candidates, "Dropbox Screenshots", dropbox_screenshots);
    }
    if !has_dropbox_photo_folders {
        push_gallery_root(&mut candidates, "Dropbox", dropbox);
    }

    push_gallery_root(&mut candidates, "iCloud Photos", home.join("iCloudPhotos"));
    let icloud_drive = home.join("iCloud Drive");
    push_gallery_root(
        &mut candidates,
        "iCloud Drive Photos",
        icloud_drive.join("iCloud Photos"),
    );
    push_gallery_root(
        &mut candidates,
        "iCloud Drive Photos",
        icloud_drive.join("Photos"),
    );
    push_gallery_root(
        &mut candidates,
        "iCloud Photos",
        home.join("Pictures").join("iCloud Photos"),
    );

    let mut one_drive_dirs: Vec<PathBuf> = Vec::new();
    for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Some(path) = std::env::var_os(var).map(PathBuf::from) {
            one_drive_dirs.push(path);
        }
    }
    if let Ok(entries) = fs::read_dir(&home) {
        for entry in entries.flatten() {
            let path = entry.path();
            let is_one_drive = path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.to_ascii_lowercase().starts_with("onedrive"));
            if is_one_drive && path.is_dir() {
                one_drive_dirs.push(path);
            }
        }
    }
    let mut seen_one_drive: HashSet<PathBuf> = HashSet::new();
    for one_drive in one_drive_dirs {
        let canonical = fs::canonicalize(&one_drive).unwrap_or(one_drive.clone());
        if !seen_one_drive.insert(canonical) {
            continue;
        }
        let pictures = one_drive.join("Pictures");
        push_gallery_root(&mut candidates, "OneDrive Pictures", pictures.clone());
        push_gallery_root(
            &mut candidates,
            "OneDrive Screenshots",
            pictures.join("Screenshots"),
        );
        push_gallery_root(
            &mut candidates,
            "OneDrive Camera Roll",
            pictures.join("Camera Roll"),
        );
    }

    candidates
}

fn gallery_vault_info() -> Value {
    let home = user_home_dir();
    let vault_dir = home.join("Documents").join("vVault").join("Gallery Vault");
    let roots: Vec<Value> = gallery_root_candidates()
        .into_iter()
        .map(|(label, path)| {
            json!({
                "label": label,
                "path": path.to_string_lossy(),
            })
        })
        .collect();
    let db_exists = vault_dir.join("vault.sqlite").is_file();
    let needs_update = if db_exists {
        VaultDb::open_readonly(&vault_dir)
            .ok()
            .map(|db| {
                let cur: String = db
                    .reader
                    .query_row(
                        "SELECT value FROM vault_meta WHERE key = 'gallery_standards_version'",
                        [],
                        |r| r.get(0),
                    )
                    .unwrap_or_default();
                cur != crate::fs_engine::GALLERY_STANDARDS_VERSION
            })
            .unwrap_or(true)
    } else {
        true
    };
    json!({
        "label": "Gallery Vault",
        "vault_dir": vault_dir.to_string_lossy(),
        "exists": db_exists,
        "needs_update": needs_update,
        "roots": roots,
    })
}

pub fn query_root(db: Option<&VaultDb>, q: RootQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        RootQuery::List => {
            let shadow_dir = vault.vault_dir.join("shadow");
            let mut stmt = vault.reader.prepare(
                "SELECT r.id, r.label, r.abs_path, r.watch_enabled, r.shadow_enabled, r.mirror_folders, r.status, r.created_at,
                        r.cloud_provider, COALESCE(r.ignore_globs, '[]'),
                        (SELECT COUNT(*) FROM entries e WHERE e.root_id = r.id AND e.deletion_date IS NULL)
                 FROM roots r
                 ORDER BY r.id",
            )?;
            let rows: Vec<Value> = stmt
                .query_map([], |r| {
                    let abs_path: String = r.get(2)?;
                    let vol = shadow::check_same_volume(Path::new(&abs_path), &shadow_dir);
                    let stored_provider: Option<String> = r.get(8)?;
                    let raw_globs: String = r.get(9)?;
                    let ignore_globs: Vec<String> = serde_json::from_str(&raw_globs).unwrap_or_default();
                    let cloud_provider = stored_provider
                        .as_deref()
                        .and_then(crate::cloud_hydration::CloudProvider::from_id)
                        .or_else(|| {
                            crate::cloud_hydration::detect_cloud_folder(Path::new(&abs_path))
                        });
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "label": r.get::<_, String>(1)?,
                        "abs_path": abs_path,
                        "watch_enabled": r.get::<_, i64>(3)? != 0,
                        "shadow_enabled": r.get::<_, i64>(4)? != 0,
                        "mirror_folders": r.get::<_, i64>(5)? != 0,
                        "same_volume_shadow": vol.hardlink_supported,
                        "volume_reason": vol.reason,
                        "status": r.get::<_, String>(6)?,
                        "created_at": r.get::<_, String>(7)?,
                        "entry_count": r.get::<_, i64>(10)?,
                        "cloud_provider": cloud_provider.map(|provider| provider.id()),
                        "cloud_provider_label": cloud_provider.map(|provider| provider.label()),
                        "ignore_globs": ignore_globs,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(rows))
        }
        RootQuery::RelinkQueue => {
            let mut stmt = vault.reader.prepare(
                "SELECT e.id, e.root_id, r.label, e.rel_path, e.filename, e.ext,
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        e.size_bytes, e.quick_hash_blake3, e.link_status,
                        e.last_known_abs_path, e.original_missing_since, e.shadow_mode
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.link_status != 'ok' AND e.deletion_date IS NULL
                 ORDER BY e.id",
            )?;
            let mut rows: Vec<Value> = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "entry_id": r.get::<_, i64>(0)?,
                        "root_id": r.get::<_, Option<i64>>(1)?,
                        "root_label": r.get::<_, Option<String>>(2)?,
                        "rel_path": r.get::<_, Option<String>>(3)?,
                        "filename": r.get::<_, String>(4)?,
                        "ext": r.get::<_, String>(5)?,
                        "thumb_key": r.get::<_, String>(6)?,
                        "size_bytes": r.get::<_, i64>(7)?,
                        "quick_hash_blake3": r.get::<_, Option<String>>(8)?,
                        "link_status": r.get::<_, String>(9)?,
                        "last_known_abs_path": r.get::<_, Option<String>>(10)?,
                        "original_missing_since": r.get::<_, Option<String>>(11)?,
                        "shadow_mode": r.get::<_, String>(12)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut folder_stmt = vault.reader.prepare(
                "SELECT f.name
                 FROM entry_folders ef
                 JOIN folders f ON f.id = ef.folder_id
                 WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL
                 ORDER BY f.name",
            )?;
            let mut hash_cand_stmt = vault.reader.prepare(
                "SELECT e.id, e.root_id, r.label, e.rel_path, e.filename
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.link_status = 'ok' AND e.quick_hash_blake3 = ?1 AND e.size_bytes = ?2 AND e.deletion_date IS NULL",
            )?;
            let mut name_cand_stmt = vault.reader.prepare(
                "SELECT e.id, e.root_id, r.label, e.rel_path, e.filename
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.link_status = 'ok' AND lower(e.filename) = lower(?1) AND e.size_bytes = ?2 AND e.deletion_date IS NULL
                 LIMIT 8",
            )?;
            for item in &mut rows {
                let eid = item.get("entry_id").and_then(Value::as_i64).unwrap_or(0);
                let folder_names: Vec<String> = folder_stmt
                    .query_map(rusqlite::params![eid], |r| r.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let qh = item
                    .get("quick_hash_blake3")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let sz = item.get("size_bytes").and_then(Value::as_i64).unwrap_or(-1);
                let fname = item
                    .get("filename")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();

                let mut candidates: Vec<Value> = if let Some(ref h) = qh {
                    type HashCandRow = (i64, Option<i64>, Option<String>, Option<String>, String);
                    let raw: Vec<HashCandRow> =
                        hash_cand_stmt
                            .query_map(rusqlite::params![h, sz], |r| {
                                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                            })?
                            .collect::<Result<Vec<_>, _>>()?;
                    let conf = if raw.len() == 1 {
                        "exact_blake3"
                    } else {
                        "hash_size"
                    };
                    let reason = if raw.len() == 1 {
                        "Unique BLAKE3 + file size match"
                    } else {
                        "Multiple BLAKE3 + file size matches"
                    };
                    raw.into_iter()
                        .map(|(cid, rid, rlabel, relp, cfile)| {
                            json!({
                                "entry_id": cid,
                                "root_id": rid,
                                "root_label": rlabel,
                                "rel_path": relp,
                                "filename": cfile,
                                "confidence": conf,
                                "match_reason": reason,
                            })
                        })
                        .collect()
                } else {
                    vec![]
                };

                if candidates.is_empty() && !fname.is_empty() && sz >= 0 {
                    candidates = name_cand_stmt
                        .query_map(rusqlite::params![fname, sz], |r| {
                            Ok(json!({
                                "entry_id": r.get::<_, i64>(0)?,
                                "root_id": r.get::<_, Option<i64>>(1)?,
                                "root_label": r.get::<_, Option<String>>(2)?,
                                "rel_path": r.get::<_, Option<String>>(3)?,
                                "filename": r.get::<_, String>(4)?,
                                "confidence": "name_size",
                                "match_reason": "Filename + size match",
                            }))
                        })?
                        .collect::<Result<Vec<_>, _>>()?;
                }

                if let Some(obj) = item.as_object_mut() {
                    obj.insert(
                        "folder_names".into(),
                        Value::Array(folder_names.into_iter().map(Value::String).collect()),
                    );
                    obj.insert("candidates".into(), Value::Array(candidates));
                }
            }
            Ok(Value::Array(rows))
        }
        RootQuery::PreviewRules {
            root_id,
            ignore_globs,
            vault_rules,
            limit,
        } => crate::fs_engine::preview_root_rules(
            vault,
            root_id,
            &ignore_globs,
            vault_rules.as_deref(),
            limit.unwrap_or(2000),
        ),
    }
}
