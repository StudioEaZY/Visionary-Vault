use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::fs_engine::compute_quick_hash_blake3;
use crate::handlers::trash_salvage::handle_trash_action;
use crate::messages::{StateDelta, TrashAction};
use crate::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VolumeCheckInfo {
    pub same_volume: bool,
    pub src_volume: String,
    pub dst_volume: String,
    pub hardlink_supported: bool,
    pub reason: String,
}

fn nearest_existing_dir(path: &Path) -> PathBuf {
    let mut cur = path.to_path_buf();
    while !cur.exists() {
        if let Some(parent) = cur.parent() {
            cur = parent.to_path_buf();
        } else {
            break;
        }
    }
    cur
}

#[cfg(windows)]
fn extract_volume_label(path: &Path) -> String {
    let existing = nearest_existing_dir(path);
    let canon = fs::canonicalize(&existing).unwrap_or(existing);
    let raw = canon.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    if let Some(unc) = stripped.strip_prefix(r"UNC\") {
        let mut parts = unc.split('\\');
        let srv = parts.next().unwrap_or("");
        let share = parts.next().unwrap_or("");
        return format!(r"\\{}\{}", srv.to_ascii_lowercase(), share.to_ascii_lowercase());
    }
    if let Some(colon_idx) = stripped.find(':') {
        if colon_idx == 1 {
            return stripped[..2].to_ascii_uppercase();
        }
    }
    stripped.to_string()
}

#[cfg(unix)]
fn extract_volume_label(path: &Path) -> String {
    use std::os::unix::fs::MetadataExt;
    let existing = nearest_existing_dir(path);
    match fs::metadata(&existing) {
        Ok(m) => format!("dev:{}", m.dev()),
        Err(_) => existing.to_string_lossy().to_string(),
    }
}

/// Checks honestly whether two paths share the same filesystem volume so zero-KB OS hardlinks work.
pub fn check_same_volume(src: &Path, dst_dir: &Path) -> VolumeCheckInfo {
    let src_vol = extract_volume_label(src);
    let dst_vol = extract_volume_label(dst_dir);
    let same = !src_vol.is_empty() && src_vol == dst_vol;
    let reason = if same {
        format!("Same volume ({src_vol}); zero-KB OS hardlinks supported for delete/rename protection.")
    } else {
        format!(
            "Different volumes ({src_vol} vs {dst_vol}); OS hardlinks cannot span drives (EXDEV). Use metadata-only tracking or opt-in physical copy."
        )
    };
    VolumeCheckInfo {
        same_volume: same,
        src_volume: src_vol,
        dst_volume: dst_vol,
        hardlink_supported: same,
        reason,
    }
}

/// Creates a zero-KB OS hardlink inside `<vault_dir>/shadow/YYYY-MM/` pointing to `src_path`.
/// Returns the relative shadow path (`YYYY-MM/<hash>_<id>.<ext>`).
pub fn ensure_shadow_hardlink(
    vault_dir: &Path,
    entry_id: i64,
    src_path: &Path,
    ext: &str,
    quick_hash: &str,
) -> Result<String, CoreError> {
    if !src_path.is_file() {
        return Err(CoreError::NotFound(format!(
            "source file missing for hardlink: {}",
            src_path.display()
        )));
    }
    let month = crate::storage::current_month_bucket();
    let month_dir = crate::storage::shadow_month_dir(vault_dir, &month);
    fs::create_dir_all(&month_dir)?;

    let hash_prefix: String = quick_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(12)
        .collect();
    let prefix = if hash_prefix.is_empty() {
        "item".to_string()
    } else {
        hash_prefix
    };
    let clean_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let filename = if clean_ext.is_empty() {
        format!("{prefix}_{entry_id}")
    } else {
        format!("{prefix}_{entry_id}.{clean_ext}")
    };
    let shadow_path = month_dir.join(&filename);
    if !shadow_path.exists() {
        if let Err(err) = fs::hard_link(src_path, &shadow_path) {
            return Err(CoreError::Validation(format!(
                "hardlink failed ({} -> {}): {err}",
                src_path.display(),
                shadow_path.display()
            )));
        }
    }
    Ok(format!("{month}/{filename}"))
}

/// Copies `src_path` into `<vault_dir>/shadow/YYYY-MM/` when cross-volume physical safety copy is explicitly selected.
/// Returns the relative shadow path (`YYYY-MM/<hash>_<id>.<ext>`).
pub fn ensure_shadow_copy(
    vault_dir: &Path,
    entry_id: i64,
    src_path: &Path,
    ext: &str,
    quick_hash: &str,
) -> Result<String, CoreError> {
    if !src_path.is_file() {
        return Err(CoreError::NotFound(format!(
            "source file missing for copy: {}",
            src_path.display()
        )));
    }
    let month = crate::storage::current_month_bucket();
    let month_dir = crate::storage::shadow_month_dir(vault_dir, &month);
    fs::create_dir_all(&month_dir)?;
    let hash_prefix: String = quick_hash
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(12)
        .collect();
    let prefix = if hash_prefix.is_empty() {
        "item".to_string()
    } else {
        hash_prefix
    };
    let clean_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let filename = if clean_ext.is_empty() {
        format!("{prefix}_{entry_id}")
    } else {
        format!("{prefix}_{entry_id}.{clean_ext}")
    };
    let shadow_path = month_dir.join(&filename);
    if !shadow_path.exists() {
        let tmp_path = month_dir.join(format!("{filename}.tmp"));
        fs::copy(src_path, &tmp_path)?;
        fs::rename(&tmp_path, &shadow_path)?;
    }
    Ok(format!("{month}/{filename}"))
}

/// Sweeps entries with an active shadow link and marks vanished originals cleanly (`nlink >= 1` kept in shadow).
pub fn reconcile_shadow_entries(vault: &mut VaultDb) -> Result<(Value, StateDelta), CoreError> {
    let rows: Vec<(i64, String, String, String)> = {
        let mut stmt = vault.reader.prepare(
            "SELECT e.id, r.abs_path, e.rel_path, e.shadow_rel_path
             FROM entries e
             JOIN roots r ON r.id = e.root_id
             WHERE e.shadow_rel_path IS NOT NULL
               AND e.rel_path IS NOT NULL
               AND e.deletion_date IS NULL",
        )?;
        let out = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        out
    };

    let now = now_iso();
    let shadow_root = vault.vault_dir.join("shadow");
    let tx = vault.writer.transaction()?;
    let mut newly_missing = 0usize;
    let mut recovered_on_disk = 0usize;
    let mut changed_ids = Vec::new();

    for (eid, root_abs, rel_path, shadow_rel) in rows {
        let orig_path = Path::new(&root_abs).join(&rel_path);
        let shadow_path = shadow_root.join(&shadow_rel);
        if !orig_path.is_file() && shadow_path.is_file() {
            let affected = tx.execute(
                "UPDATE entries
                 SET link_status = 'missing',
                     original_missing_since = COALESCE(original_missing_since, ?1)
                 WHERE id = ?2 AND (link_status != 'missing' OR original_missing_since IS NULL)",
                params![now, eid],
            )?;
            if affected > 0 {
                newly_missing += 1;
                changed_ids.push(eid);
            }
        } else if orig_path.is_file() {
            let affected = tx.execute(
                "UPDATE entries
                 SET link_status = 'ok', original_missing_since = NULL
                 WHERE id = ?1 AND link_status = 'missing'",
                params![eid],
            )?;
            if affected > 0 {
                recovered_on_disk += 1;
                changed_ids.push(eid);
            }
        }
    }
    tx.commit()?;

    let queue_len: i64 = vault.reader.query_row(
        "SELECT COUNT(*) FROM entries
         WHERE link_status = 'missing' AND shadow_rel_path IS NOT NULL AND deletion_date IS NULL",
        [],
        |r| r.get(0),
    )?;

    Ok((
        json!({
            "newly_missing": newly_missing,
            "recovered_on_disk": recovered_on_disk,
            "pending_count": queue_len,
        }),
        StateDelta {
            updated_entry_ids: changed_ids,
            facets_dirty: newly_missing > 0 || recovered_on_disk > 0,
            ..Default::default()
        },
    ))
}

/// Enables or disables zero-KB shadow hardlinks on an attached root and syncs existing entries when enabled.
pub fn set_root_shadow_enabled(
    vault: &mut VaultDb,
    root_id: i64,
    enabled: bool,
) -> Result<(Value, StateDelta), CoreError> {
    let root_abs: String = vault
        .reader
        .query_row(
            "SELECT abs_path FROM roots WHERE id = ?1",
            params![root_id],
            |r| r.get(0),
        )
        .map_err(|_| CoreError::NotFound(format!("root {root_id} not found")))?;

    let shadow_dir = vault.vault_dir.join("shadow");
    fs::create_dir_all(&shadow_dir)?;
    let vol = check_same_volume(Path::new(&root_abs), &shadow_dir);
    if enabled && !vol.hardlink_supported {
        return Err(CoreError::Validation(vol.reason));
    }

    let mut linked_count = 0usize;
    let mut updated_ids = Vec::new();
    let mut conflicts_preserved = 0usize;
    let mut removed_shadow_links = 0usize;
    let mut cleanup_errors: Vec<String> = Vec::new();

    if !enabled {
        let candidates: Vec<(i64, String, Option<String>)> = {
            let mut stmt = vault.reader.prepare(
                "SELECT id, rel_path, shadow_rel_path
                 FROM entries
                 WHERE root_id = ?1 AND rel_path IS NOT NULL AND deletion_date IS NULL
                   AND shadow_rel_path IS NOT NULL",
            )?;
            let out = stmt
                .query_map(params![root_id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            out
        };
        let tx = vault.writer.transaction()?;
        for (eid, rel, shadow_rel) in candidates {
            let Some(shadow_rel) = shadow_rel else {
                continue;
            };
            let shadow_path = shadow_dir.join(&shadow_rel);
            let orig_path = Path::new(&root_abs).join(&rel);
            let now = now_iso();
            if !shadow_path.is_file() {
                tx.execute(
                    "UPDATE entries SET shadow_rel_path = NULL, shadow_mode = 'none' WHERE id = ?1",
                    params![eid],
                )?;
                tx.execute(
                    "DELETE FROM shadow_conflicts WHERE entry_id = ?1",
                    params![eid],
                )?;
                updated_ids.push(eid);
                continue;
            }
            if !orig_path.is_file() {
                tx.execute(
                    "INSERT INTO shadow_conflicts (entry_id, reason, details_json, detected_at)
                     VALUES (?1, 'original_missing', ?2, ?3)
                     ON CONFLICT(entry_id) DO UPDATE SET reason = excluded.reason,
                        details_json = excluded.details_json, detected_at = excluded.detected_at",
                    params![
                        eid,
                        json!({ "shadow_rel_path": shadow_rel }).to_string(),
                        now
                    ],
                )?;
                conflicts_preserved += 1;
                updated_ids.push(eid);
                continue;
            }
            let original_hash = compute_quick_hash_blake3(&orig_path).ok().map(|(h, _)| h);
            let shadow_hash = compute_quick_hash_blake3(&shadow_path).ok().map(|(h, _)| h);
            match (original_hash, shadow_hash) {
                (Some(orig_h), Some(sh_h)) if orig_h == sh_h => {
                    // Both paths point at identical content (normally the same hardlink).
                    // Remove only the redundant vault-owned link; the original stays untouched.
                    if let Err(err) = fs::remove_file(&shadow_path) {
                        cleanup_errors.push(format!("{}: {err}", shadow_path.display()));
                        tx.execute(
                            "INSERT INTO shadow_conflicts (entry_id, reason, details_json, detected_at)
                             VALUES (?1, 'remove_failed', ?2, ?3)
                             ON CONFLICT(entry_id) DO UPDATE SET reason = excluded.reason,
                                details_json = excluded.details_json, detected_at = excluded.detected_at",
                            params![
                                eid,
                                json!({ "shadow_rel_path": shadow_rel }).to_string(),
                                now
                            ],
                        )?;
                        conflicts_preserved += 1;
                    } else {
                        tx.execute(
                            "UPDATE entries SET shadow_rel_path = NULL, shadow_mode = 'none' WHERE id = ?1",
                            params![eid],
                        )?;
                        tx.execute(
                            "DELETE FROM shadow_conflicts WHERE entry_id = ?1",
                            params![eid],
                        )?;
                        removed_shadow_links += 1;
                    }
                }
                (Some(_), Some(_)) => {
                    tx.execute(
                        "INSERT INTO shadow_conflicts (entry_id, reason, details_json, detected_at)
                         VALUES (?1, 'content_diverged', ?2, ?3)
                         ON CONFLICT(entry_id) DO UPDATE SET reason = excluded.reason,
                            details_json = excluded.details_json, detected_at = excluded.detected_at",
                        params![
                            eid,
                            json!({ "shadow_rel_path": shadow_rel }).to_string(),
                            now
                        ],
                    )?;
                    conflicts_preserved += 1;
                }
                _ => {
                    tx.execute(
                        "INSERT INTO shadow_conflicts (entry_id, reason, details_json, detected_at)
                         VALUES (?1, 'compare_failed', ?2, ?3)
                         ON CONFLICT(entry_id) DO UPDATE SET reason = excluded.reason,
                            details_json = excluded.details_json, detected_at = excluded.detected_at",
                        params![
                            eid,
                            json!({ "shadow_rel_path": shadow_rel }).to_string(),
                            now
                        ],
                    )?;
                    conflicts_preserved += 1;
                }
            }
            updated_ids.push(eid);
        }
        tx.execute(
            "UPDATE roots
             SET shadow_enabled = 0,
                 storage_policy = CASE WHEN storage_policy = 'shadow_guard' THEN 'reference' ELSE storage_policy END
             WHERE id = ?1",
            params![root_id],
        )?;
        tx.commit()?;
        return Ok((
            json!({
                "root_id": root_id,
                "shadow_enabled": false,
                "removed_shadow_links": removed_shadow_links,
                "conflicts_preserved": conflicts_preserved,
                "cleanup_errors": cleanup_errors,
                "volume": vol,
            }),
            StateDelta {
                updated_entry_ids: updated_ids,
                ..Default::default()
            },
        ));
    }

    vault.writer.execute(
        "UPDATE roots SET shadow_enabled = 1, storage_policy = 'shadow_guard' WHERE id = ?1",
        params![root_id],
    )?;
    if enabled {
        let candidates: Vec<(i64, String, String, Option<String>)> = {
            let mut stmt = vault.reader.prepare(
                "SELECT id, rel_path, ext, quick_hash_blake3
                 FROM entries
                 WHERE root_id = ?1 AND rel_path IS NOT NULL AND deletion_date IS NULL
                   AND (shadow_rel_path IS NULL OR shadow_mode != 'hardlink')",
            )?;
            let out = stmt
                .query_map(params![root_id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            out
        };

        let tx = vault.writer.transaction()?;
        for (eid, rel, ext, qh) in candidates {
            let src = Path::new(&root_abs).join(&rel);
            if !src.is_file() {
                continue;
            }
            let hash = match qh {
                Some(h) if !h.is_empty() => h,
                _ => compute_quick_hash_blake3(&src)
                    .map(|(h, _)| h)
                    .unwrap_or_else(|_| eid.to_string()),
            };
            if let Ok(shadow_rel) = ensure_shadow_hardlink(&vault.vault_dir, eid, &src, &ext, &hash) {
                tx.execute(
                    "UPDATE entries SET shadow_rel_path = ?1, shadow_mode = 'hardlink', quick_hash_blake3 = COALESCE(quick_hash_blake3, ?2) WHERE id = ?3",
                    params![shadow_rel, hash, eid],
                )?;
                linked_count += 1;
                updated_ids.push(eid);
            }
        }
        tx.commit()?;
    }

    Ok((
        json!({
            "root_id": root_id,
            "shadow_enabled": enabled,
            "linked_entries": linked_count,
            "conflicts_preserved": conflicts_preserved,
            "volume": vol,
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            ..Default::default()
        },
    ))
}

pub fn query_shadow_reconcile_queue(vault: &VaultDb) -> Result<Value, CoreError> {
    let mut stmt = vault.reader.prepare(
        "SELECT e.id, e.title, e.filename, e.ext, r.abs_path, e.rel_path, e.size_bytes,
                e.shadow_rel_path, e.shadow_mode, e.original_missing_since,
                COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
         FROM entries e
         LEFT JOIN roots r ON r.id = e.root_id
         WHERE e.link_status = 'missing'
           AND e.shadow_rel_path IS NOT NULL
           AND e.deletion_date IS NULL
         ORDER BY COALESCE(e.original_missing_since, e.modified_at) DESC, e.id",
    )?;
    let shadow_root = vault.vault_dir.join("shadow");
    let items: Vec<Value> = stmt
        .query_map([], |r| {
            let root_abs: Option<String> = r.get(4)?;
            let rel: Option<String> = r.get(5)?;
            let shadow_rel: String = r.get(7)?;
            let orig_path = match (root_abs, rel.as_ref()) {
                (Some(a), Some(rp)) => Path::new(&a).join(rp).to_string_lossy().to_string(),
                _ => rel.clone().unwrap_or_default(),
            };
            let parent_dir = rel
                .as_deref()
                .and_then(|rp| Path::new(rp).parent())
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                orig_path,
                parent_dir,
                r.get::<_, i64>(6)?,
                shadow_rel,
                r.get::<_, String>(8)?,
                r.get::<_, Option<String>>(9)?,
                r.get::<_, String>(10)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter_map(
            |(id, title, filename, ext, original_path, parent_dir, size_bytes, shadow_rel, shadow_mode, missing_since, thumb_key)| {
                let shadow_available = shadow_root.join(&shadow_rel).is_file();
                if !shadow_available {
                    return None;
                }
                Some(json!({
                    "entry_id": id,
                    "title": title,
                    "filename": filename,
                    "ext": ext,
                    "original_path": original_path,
                    "parent_dir": if parent_dir.is_empty() { "Root".to_string() } else { parent_dir },
                    "size_bytes": size_bytes,
                    "shadow_rel_path": shadow_rel,
                    "shadow_mode": shadow_mode,
                    "original_missing_since": missing_since,
                    "thumb_key": thumb_key,
                }))
            },
        )
        .collect();
    Ok(Value::Array(items))
}

type ShadowResolveMap = HashMap<i64, (Option<String>, Option<String>, Option<String>)>;

pub fn resolve_shadow_batch(
    db: &mut Option<VaultDb>,
    entry_ids: &[i64],
    resolution: &str,
    policy: Option<&str>,
) -> Result<(Value, StateDelta), CoreError> {
    if entry_ids.is_empty() {
        return Ok((json!({ "resolved": 0 }), StateDelta::default()));
    }
    let clean_res = resolution.trim().to_ascii_lowercase();
    match clean_res.as_str() {
        "restore" | "keep_managed" => {
            let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
            let mut rows: ShadowResolveMap = HashMap::new();
            {
                let mut stmt = vault.reader.prepare(
                    "SELECT e.id, r.abs_path, e.rel_path, e.shadow_rel_path
                     FROM entries e
                     LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.id = ?1",
                )?;
                for &eid in entry_ids {
                    if let Ok(row) = stmt.query_row(params![eid], |r| {
                        Ok((
                            r.get::<_, Option<String>>(1)?,
                            r.get::<_, Option<String>>(2)?,
                            r.get::<_, Option<String>>(3)?,
                        ))
                    }) {
                        rows.insert(eid, row);
                    }
                }
            }

            let shadow_root = vault.vault_dir.join("shadow");
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut restored_hardlink = 0usize;
            let mut restored_copy = 0usize;
            let mut kept_managed = 0usize;
            let mut errors: Vec<String> = Vec::new();
            let mut updated_ids = Vec::new();

            for &eid in entry_ids {
                let Some((root_abs, rel_path, Some(shadow_rel))) = rows.get(&eid).cloned() else {
                    continue;
                };
                let shadow_path = shadow_root.join(&shadow_rel);
                if !shadow_path.is_file() {
                    errors.push(format!("entry {eid}: shadow file missing"));
                    continue;
                }
                if clean_res == "restore" {
                    let (Some(abs), Some(rel)) = (root_abs, rel_path) else {
                        errors.push(format!("entry {eid}: missing original root path"));
                        continue;
                    };
                    let orig_path = Path::new(&abs).join(&rel);
                    if let Some(parent) = orig_path.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    if !orig_path.exists() {
                        if fs::hard_link(&shadow_path, &orig_path).is_ok() {
                            restored_hardlink += 1;
                        } else if let Err(copy_err) = fs::copy(&shadow_path, &orig_path) {
                            errors.push(format!("entry {eid}: restore failed: {copy_err}"));
                            continue;
                        } else {
                            restored_copy += 1;
                        }
                    }
                    tx.execute(
                        "UPDATE entries SET link_status = 'ok', original_missing_since = NULL, modified_at = ?1 WHERE id = ?2",
                        params![now, eid],
                    )?;
                    tx.execute(
                        "DELETE FROM shadow_conflicts WHERE entry_id = ?1",
                        params![eid],
                    )?;
                    updated_ids.push(eid);
                } else {
                    let preserved_last = root_abs
                        .zip(rel_path)
                        .map(|(abs, rel)| {
                            crate::storage::strip_windows_verbatim(&Path::new(&abs).join(&rel))
                        });
                    tx.execute(
                        "UPDATE entries
                         SET last_known_abs_path = COALESCE(?1, last_known_abs_path),
                             root_id = NULL, rel_path = NULL, link_status = 'ok',
                             original_missing_since = NULL, modified_at = ?2
                         WHERE id = ?3",
                        params![preserved_last, now, eid],
                    )?;
                    tx.execute(
                        "DELETE FROM shadow_conflicts WHERE entry_id = ?1",
                        params![eid],
                    )?;
                    kept_managed += 1;
                    updated_ids.push(eid);
                }
            }
            tx.commit()?;
            Ok((
                json!({
                    "resolution": clean_res,
                    "resolved": updated_ids.len(),
                    "restored_hardlink": restored_hardlink,
                    "restored_copy": restored_copy,
                    "kept_managed": kept_managed,
                    "errors": errors,
                }),
                StateDelta {
                    updated_entry_ids: updated_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
            ))
        }
        "trash" => {
            let pol = policy.unwrap_or("14d").to_string();
            let (payload, delta, _, _) = handle_trash_action(
                db,
                TrashAction::SoftDeleteEntries {
                    entry_ids: entry_ids.to_vec(),
                    policy: pol,
                    trash_mode: None,
                },
            )?;
            if let Some(vault) = db.as_ref() {
                for eid in entry_ids {
                    let _ = vault.writer.execute(
                        "DELETE FROM shadow_conflicts WHERE entry_id = ?1",
                        params![eid],
                    );
                }
            }
            Ok((payload, delta))
        }
        _ => Err(CoreError::Validation(format!(
            "unsupported shadow resolution '{resolution}'; expected 'restore' | 'keep_managed' | 'trash'"
        ))),
    }
}
