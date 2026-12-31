use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{SalvageAction, SalvageQuery, StateDelta, TrashAction, TrashQuery, VaultMessage};
use crate::CoreError;

const VALID_POLICIES: [&str; 6] = ["today", "7d", "14d", "30d", "60d", "forever"];
const VALID_TRASH_MODES: [&str; 3] = ["graveyard", "expire_vault_copy", "recycle_bin"];

fn purge_entries_from_ai_queues(
    tx: &rusqlite::Transaction<'_>,
    entry_ids: &[i64],
) -> Result<(), CoreError> {
    for &eid in entry_ids {
        let _ = tx.execute("DELETE FROM semantic_index_queue WHERE entry_id = ?1", params![eid]);
        let _ = tx.execute("DELETE FROM heavy_thumb_queue WHERE entry_id = ?1", params![eid]);
        let _ = tx.execute("DELETE FROM asset_pipeline_state WHERE entry_id = ?1", params![eid]);
    }
    Ok(())
}

fn validate_policy(policy: &str) -> Result<String, CoreError> {
    let clean = policy.trim().to_ascii_lowercase();
    if !VALID_POLICIES.contains(&clean.as_str()) {
        return Err(CoreError::Validation(format!(
            "invalid deletion policy '{policy}' (expected today, 7d, 14d, 30d, 60d, or forever)"
        )));
    }
    Ok(clean)
}

fn is_vault_owned_path(rel_path: Option<&str>, root_abs: Option<&str>, vault_dir: &std::path::Path) -> bool {
    if let Some(rel) = rel_path {
        let norm = rel.replace('\\', "/").to_ascii_lowercase();
        if norm.starts_with("library/files/") || norm.starts_with("library/clipboard/") || norm.starts_with("files/") || norm.starts_with("clipboard/") {
            return true;
        }
    }
    if let Some(ra) = root_abs {
        let ra_norm = ra.trim_start_matches(r"\\?\").replace('\\', "/").to_ascii_lowercase();
        let vd_norm = vault_dir
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('\\', "/")
            .to_ascii_lowercase();
        if ra_norm.starts_with(&format!("{vd_norm}/library")) || ra_norm == format!("{vd_norm}/library") {
            return true;
        }
    }
    false
}

/// Sends a file to the OS Recycle Bin (never permanently unlinks!).
#[cfg(windows)]
pub fn send_path_to_recycle_bin(path: &std::path::Path) -> Result<(), CoreError> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    if !path.exists() {
        return Ok(());
    }
    let mut wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .collect();
    // SHFileOperationW requires double-null-terminated string list.
    wide.push(0);
    wide.push(0);
    let mut op = SHFILEOPSTRUCTW {
        hwnd: Default::default(),
        wFunc: FO_DELETE,
        pFrom: windows::core::PCWSTR(wide.as_ptr()),
        pTo: windows::core::PCWSTR::null(),
        fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_NOERRORUI.0 | FOF_SILENT.0) as u16,
        fAnyOperationsAborted: false.into(),
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: windows::core::PCWSTR::null(),
    };
    let rc = unsafe { SHFileOperationW(&mut op) };
    if rc != 0 {
        return Err(CoreError::Io(std::io::Error::other(format!(
            "SHFileOperationW recycle bin failed (code {rc}) for {}",
            path.display()
        ))));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn send_path_to_recycle_bin(path: &std::path::Path) -> Result<(), CoreError> {
    Err(CoreError::Validation(format!(
        "Recycle Bin send not implemented on this OS for {}",
        path.display()
    )))
}

fn capture_salvage_if_palette(
    tx: &rusqlite::Transaction<'_>,
    entry_id: i64,
    now: &str,
) -> Result<(), CoreError> {
    let title: String = tx.query_row(
        "SELECT title FROM entries WHERE id = ?1",
        params![entry_id],
        |r| r.get(0),
    )?;
    let mut stmt = tx.prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
    let colors: Vec<String> = stmt
        .query_map(params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if colors.is_empty() {
        return Ok(());
    }
    let colors_json = serde_json::to_string(&colors)?;
    tx.execute(
        "INSERT INTO salvage_palettes (title, date_of_death, cause_of_death, colors_json, source_entry_id)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(source_entry_id) DO UPDATE SET
           title = excluded.title,
           date_of_death = excluded.date_of_death,
           colors_json = excluded.colors_json",
        params![title, now, "Moved to Trash", colors_json, entry_id],
    )?;
    Ok(())
}

pub fn handle_trash_action(db: &mut Option<VaultDb>, action: TrashAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        TrashAction::SoftDeleteEntries {
            entry_ids,
            policy,
            trash_mode,
        } => {
            let pol = validate_policy(&policy)?;
            let requested_mode = trash_mode
                .as_deref()
                .map(|m| m.trim().to_ascii_lowercase())
                .filter(|m| VALID_TRASH_MODES.contains(&m.as_str()));
            let now = now_iso();
            let vault_dir = vault.vault_dir.clone();
            let tx = vault.writer.transaction()?;
            let mut mode_counts = serde_json::Map::new();
            for &eid in &entry_ids {
                let row: Option<(Option<String>, Option<String>)> = tx
                    .query_row(
                        "SELECT e.rel_path, r.abs_path FROM entries e LEFT JOIN roots r ON r.id = e.root_id WHERE e.id = ?1",
                        params![eid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .ok();
                let owned = row
                    .as_ref()
                    .is_some_and(|(rel, ra)| is_vault_owned_path(rel.as_deref(), ra.as_deref(), &vault_dir));
                let eff_mode = match requested_mode.as_deref() {
                    Some("recycle_bin") => "recycle_bin",
                    Some("expire_vault_copy") => "expire_vault_copy",
                    Some("graveyard") => "graveyard",
                    _ if owned => "expire_vault_copy",
                    _ => "graveyard",
                };
                let eff_pol = if eff_mode == "graveyard" { "forever" } else { pol.as_str() };
                // Encode 3-bucket state cleanly in deletion_policy (`graveyard` stored as `forever`,
                // `expire_vault_copy` and `recycle_bin` stored with retention prefix if non-standard).
                let stored_policy = match eff_mode {
                    "recycle_bin" => format!("recycle:{eff_pol}"),
                    "expire_vault_copy" => format!("copy:{eff_pol}"),
                    _ => "forever".to_string(),
                };
                tx.execute(
                    "UPDATE entries SET deletion_date = ?1, deletion_policy = ?2 WHERE id = ?3",
                    params![now, stored_policy, eid],
                )?;
                capture_salvage_if_palette(&tx, eid, &now)?;
                let c = mode_counts
                    .get(eff_mode)
                    .and_then(Value::as_u64)
                    .unwrap_or(0)
                    + 1;
                mode_counts.insert(eff_mode.to_string(), Value::from(c));
            }
            purge_entries_from_ai_queues(&tx, &entry_ids)?;
            tx.commit()?;
            crate::brain_telemetry::notify_status_changed(true);
            let undo = UndoRecord {
                label: "Soft delete entries".into(),
                undo_msg: VaultMessage::Trash(TrashAction::Restore {
                    entry_ids: entry_ids.clone(),
                    folder_ids: vec![],
                    restore_contents: None,
                }),
                redo_msg: VaultMessage::Trash(TrashAction::SoftDeleteEntries {
                    entry_ids: entry_ids.clone(),
                    policy: pol.clone(),
                    trash_mode: requested_mode,
                }),
            };
            Ok((
                json!({ "trashed_entries": entry_ids.len(), "policy": pol, "modes": mode_counts }),
                StateDelta {
                    removed_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                Some(undo),
            ))
        }
        TrashAction::SoftDeleteFolder { folder_id, policy } => {
            let pol = validate_policy(&policy)?;
            let now = now_iso();
            let tx = vault.writer.transaction()?;

            let sub_folders: Vec<String> = {
                let mut stmt = tx.prepare(
                    "WITH RECURSIVE sub(id) AS (
                         SELECT id FROM folders WHERE id = ?1
                         UNION ALL
                         SELECT f.id FROM folders f JOIN sub s ON f.parent_id = s.id
                     )
                     SELECT id FROM sub",
                )?;
                let ids = stmt
                    .query_map(params![folder_id], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                ids
            };
            if sub_folders.is_empty() {
                return Err(CoreError::NotFound(format!("folder {folder_id} not found")));
            }
            for fid in &sub_folders {
                tx.execute(
                    "UPDATE folders SET deletion_date = ?1, deletion_policy = ?2 WHERE id = ?3 AND deletion_date IS NULL",
                    params![now, pol, fid],
                )?;
            }

            // Trash entries belonging to these folders only if they have no remaining active parent folder
            let placeholders = (1..=sub_folders.len())
                .map(|i| format!("?{i}"))
                .collect::<Vec<_>>()
                .join(",");
            let orphan_sql = format!(
                "SELECT DISTINCT ef.entry_id
                 FROM entry_folders ef
                 JOIN entries e ON e.id = ef.entry_id
                 WHERE e.deletion_date IS NULL
                   AND ef.folder_id IN ({placeholders})
                   AND NOT EXISTS (
                     SELECT 1 FROM entry_folders ef2
                     JOIN folders f2 ON f2.id = ef2.folder_id
                     WHERE ef2.entry_id = ef.entry_id AND f2.deletion_date IS NULL
                   )"
            );
            let orphan_entries: Vec<i64> = {
                let mut stmt = tx.prepare(&orphan_sql)?;
                let ids = stmt
                    .query_map(rusqlite::params_from_iter(sub_folders.iter()), |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                ids
            };

            for &eid in &orphan_entries {
                tx.execute(
                    "UPDATE entries SET deletion_date = ?1, deletion_policy = ?2 WHERE id = ?3",
                    params![now, pol, eid],
                )?;
                capture_salvage_if_palette(&tx, eid, &now)?;
            }
            purge_entries_from_ai_queues(&tx, &orphan_entries)?;
            tx.commit()?;
            crate::brain_telemetry::notify_status_changed(true);

            Ok((
                json!({
                    "trashed_folders": sub_folders.len(),
                    "trashed_entries": orphan_entries.len(),
                    "policy": pol
                }),
                StateDelta {
                    removed_entry_ids: orphan_entries,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TrashAction::Restore {
            entry_ids,
            folder_ids,
            restore_contents,
        } => {
            let restore_contents = restore_contents.unwrap_or(true);
            let tx = vault.writer.transaction()?;
            let mut restored_entries = entry_ids.clone();

            for &eid in &entry_ids {
                tx.execute(
                    "UPDATE entries SET deletion_date = NULL, deletion_policy = NULL WHERE id = ?1",
                    params![eid],
                )?;
                tx.execute(
                    "DELETE FROM salvage_palettes WHERE source_entry_id = ?1",
                    params![eid],
                )?;
            }

            // Restore folders, rescuing orphaned folders to root if their parent is still trashed
            for fid in &folder_ids {
                let parent_trashed: Option<bool> = tx
                    .query_row(
                        "SELECT p.deletion_date IS NOT NULL
                         FROM folders f
                         LEFT JOIN folders p ON p.id = f.parent_id
                         WHERE f.id = ?1",
                        params![fid],
                        |r| r.get(0),
                    )
                    .ok();
                if parent_trashed == Some(true) {
                    tx.execute(
                        "UPDATE folders SET parent_id = NULL, deletion_date = NULL, deletion_policy = NULL WHERE id = ?1",
                        params![fid],
                    )?;
                } else {
                    tx.execute(
                        "UPDATE folders SET deletion_date = NULL, deletion_policy = NULL WHERE id = ?1",
                        params![fid],
                    )?;
                }

                // Restore entries linked to this folder unless the caller explicitly
                // requested a folder-only restoration.
                if restore_contents {
                    let mut estmt =
                        tx.prepare("SELECT entry_id FROM entry_folders WHERE folder_id = ?1")?;
                    let f_entries: Vec<i64> = estmt
                        .query_map(params![fid], |r| r.get(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    drop(estmt);
                    for eid in f_entries {
                        tx.execute(
                            "UPDATE entries SET deletion_date = NULL, deletion_policy = NULL WHERE id = ?1",
                            params![eid],
                        )?;
                        tx.execute(
                            "DELETE FROM salvage_palettes WHERE source_entry_id = ?1",
                            params![eid],
                        )?;
                        restored_entries.push(eid);
                    }
                }
            }
            tx.commit()?;
            if !restored_entries.is_empty() {
                let _ = crate::pipeline_brain::reconcile_vault_pipeline(
                    vault,
                    Some(&restored_entries),
                    false,
                    false,
                );
                crate::brain_telemetry::notify_status_changed(true);
            }

            Ok((
                json!({
                    "restored_entries": restored_entries.len(),
                    "restored_folders": folder_ids.len()
                }),
                StateDelta {
                    updated_entry_ids: restored_entries,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TrashAction::SetPolicy {
            entry_ids,
            folder_ids,
            policy,
        } => {
            let pol = validate_policy(&policy)?;
            let tx = vault.writer.transaction()?;
            for &eid in &entry_ids {
                tx.execute(
                    "UPDATE entries SET deletion_policy = ?1 WHERE id = ?2 AND deletion_date IS NOT NULL",
                    params![pol, eid],
                )?;
            }
            for fid in &folder_ids {
                tx.execute(
                    "UPDATE folders SET deletion_policy = ?1 WHERE id = ?2 AND deletion_date IS NOT NULL",
                    params![pol, fid],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({ "policy": pol, "updated_entries": entry_ids.len(), "updated_folders": folder_ids.len() }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        TrashAction::Purge {
            entry_ids,
            folder_ids,
        } => {
            let mut shadow_rels: Vec<String> = Vec::new();
            let mut thumb_keys: Vec<String> = Vec::new();
            {
                let mut stmt = vault.reader.prepare(
                    "SELECT shadow_rel_path, COALESCE(quick_hash_blake3, CAST(id AS TEXT)) FROM entries WHERE id = ?1 AND deletion_date IS NOT NULL",
                )?;
                for &eid in &entry_ids {
                    if let Ok((srel, tkey)) = stmt.query_row(params![eid], |r| {
                        Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?))
                    }) {
                        if let Some(rel) = srel {
                            shadow_rels.push(rel);
                        }
                        thumb_keys.push(tkey);
                    }
                }
            }

            let tx = vault.writer.transaction()?;
            for &eid in &entry_ids {
                tx.execute("DELETE FROM entries_fts WHERE rowid = ?1 OR entry_id = ?1", params![eid])?;
                let _ = tx.execute("DELETE FROM entries_trigram WHERE rowid = ?1 OR entry_id = ?1", params![eid]);
                tx.execute(
                    "DELETE FROM entries WHERE id = ?1 AND deletion_date IS NOT NULL",
                    params![eid],
                )?;
            }
            for fid in &folder_ids {
                tx.execute(
                    "DELETE FROM folders WHERE id = ?1 AND deletion_date IS NOT NULL",
                    params![fid],
                )?;
            }
            tx.commit()?;
            crate::brain_telemetry::notify_status_changed(true);

            let shadow_root = vault.vault_dir.join("shadow");
            for rel in shadow_rels {
                let p = shadow_root.join(&rel);
                if p.is_file() {
                    let _ = std::fs::remove_file(&p);
                }
            }
            for tkey in thumb_keys {
                crate::storage::remove_entry_storage(&vault.vault_dir, &tkey);
            }
            Ok((
                json!({ "purged_entries": entry_ids.len(), "purged_folders": folder_ids.len() }),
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
        TrashAction::RecycleNow { entry_ids } => {
            let mut recycled = Vec::new();
            let mut failed: Vec<Value> = Vec::new();
            let mut paths_to_recycle: Vec<(i64, std::path::PathBuf, Option<String>, String)> = Vec::new();
            for &eid in &entry_ids {
                if let Ok(row) = vault.reader.query_row(
                    "SELECT r.abs_path, e.rel_path, e.shadow_rel_path, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                     FROM entries e LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.id = ?1",
                    params![eid],
                    |r| {
                        Ok((
                            r.get::<_, Option<String>>(0)?,
                            r.get::<_, Option<String>>(1)?,
                            r.get::<_, Option<String>>(2)?,
                            r.get::<_, String>(3)?,
                        ))
                    },
                ) {
                    if let (Some(ra), Some(rel)) = (row.0, row.1) {
                        let abs = crate::storage::join_normalized_path(&ra, &rel);
                        paths_to_recycle.push((eid, abs, row.2, row.3));
                    }
                }
            }
            for (eid, abs_path, shadow_rel, tkey) in paths_to_recycle {
                match send_path_to_recycle_bin(&abs_path) {
                    Ok(()) => {
                        recycled.push(eid);
                        if let Some(srel) = shadow_rel {
                            let sp = vault.vault_dir.join("shadow").join(srel);
                            if sp.is_file() {
                                let _ = std::fs::remove_file(&sp);
                            }
                        }
                        crate::storage::remove_entry_storage(&vault.vault_dir, &tkey);
                    }
                    Err(err) => {
                        failed.push(json!({ "entry_id": eid, "error": err.to_string() }));
                    }
                }
            }
            if !recycled.is_empty() {
                let tx = vault.writer.transaction()?;
                for &eid in &recycled {
                    let _ = tx.execute("DELETE FROM entries_fts WHERE rowid = ?1 OR entry_id = ?1", params![eid]);
                    let _ = tx.execute("DELETE FROM entries_trigram WHERE rowid = ?1 OR entry_id = ?1", params![eid]);
                    let _ = tx.execute("DELETE FROM entries WHERE id = ?1", params![eid]);
                }
                tx.commit()?;
                crate::brain_telemetry::notify_status_changed(true);
            }
            Ok((
                json!({ "recycled_count": recycled.len(), "recycled_ids": recycled, "failed": failed }),
                StateDelta {
                    removed_entry_ids: recycled,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TrashAction::SweepExpired => {
            let now_dt = chrono::Utc::now();
            let mut expired_recycle_ids: Vec<i64> = Vec::new();
            let mut stmt = vault.reader.prepare(
                "SELECT id, deletion_date, COALESCE(deletion_policy, 'forever')
                 FROM entries
                 WHERE deletion_date IS NOT NULL",
            )?;
            for row in stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })? {
                let (eid, ddate, raw_pol) = row?;
                let (bucket, pol) = if let Some(rest) = raw_pol.strip_prefix("recycle:") {
                    ("recycle_bin", rest)
                } else if let Some(rest) = raw_pol.strip_prefix("copy:") {
                    ("expire_vault_copy", rest)
                } else {
                    ("graveyard", raw_pol.as_str())
                };
                if bucket == "graveyard" || pol == "forever" {
                    continue;
                }
                let days = match pol {
                    "today" => 0i64,
                    "7d" => 7,
                    "14d" => 14,
                    "30d" => 30,
                    "60d" => 60,
                    _ => continue,
                };
                if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&ddate) {
                    if now_dt.signed_duration_since(dt.with_timezone(&chrono::Utc)).num_days() >= days {
                        expired_recycle_ids.push(eid);
                    }
                }
            }
            drop(stmt);
            if expired_recycle_ids.is_empty() {
                return Ok((
                    json!({ "swept_count": 0 }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }
            handle_trash_action(
                db,
                TrashAction::RecycleNow {
                    entry_ids: expired_recycle_ids,
                },
            )
        }
    }
}

pub fn query_trash(db: Option<&VaultDb>, q: TrashQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        TrashQuery::ListByPolicy => {
            let mut e_stmt = vault.reader.prepare(
                "SELECT e.id, e.title, e.ext, e.deletion_date, COALESCE(e.deletion_policy, 'forever'),
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        (SELECT COALESCE(json_group_array(ef.folder_id), '[]')
                         FROM entry_folders ef WHERE ef.entry_id = e.id),
                        (SELECT COALESCE(json_group_array(el.url), '[]')
                         FROM entry_links el WHERE el.entry_id = e.id),
                        e.rel_path, r.abs_path
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.deletion_date IS NOT NULL
                 ORDER BY e.deletion_date DESC",
            )?;
            let vault_dir_ref = vault.vault_dir.clone();
            let entries: Vec<Value> = e_stmt
                .query_map([], |r| {
                    let folder_ids_json = r.get::<_, String>(6)?;
                    let links_json = r.get::<_, String>(7)?;
                    let raw_pol = r.get::<_, String>(4)?;
                    let rel_path = r.get::<_, Option<String>>(8)?;
                    let root_abs = r.get::<_, Option<String>>(9)?;
                    let owned = is_vault_owned_path(rel_path.as_deref(), root_abs.as_deref(), &vault_dir_ref);
                    let (trash_mode, display_pol) = if let Some(rest) = raw_pol.strip_prefix("recycle:") {
                        ("recycle_bin", rest.to_string())
                    } else if let Some(rest) = raw_pol.strip_prefix("copy:") {
                        ("expire_vault_copy", rest.to_string())
                    } else if owned && raw_pol != "forever" {
                        ("expire_vault_copy", raw_pol)
                    } else {
                        ("graveyard", "forever".to_string())
                    };
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "title": r.get::<_, String>(1)?,
                        "ext": r.get::<_, String>(2)?,
                        "deletion_date": r.get::<_, String>(3)?,
                        "deletion_policy": display_pol,
                        "trash_mode": trash_mode,
                        "is_vault_owned": owned,
                        "thumb_key": r.get::<_, String>(5)?,
                        "folder_ids": serde_json::from_str::<Vec<String>>(&folder_ids_json).unwrap_or_default(),
                        "links": serde_json::from_str::<Vec<String>>(&links_json).unwrap_or_default(),
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut f_stmt = vault.reader.prepare(
                "SELECT id, name, parent_id, deletion_date, COALESCE(deletion_policy, '14d')
                 FROM folders WHERE deletion_date IS NOT NULL ORDER BY deletion_date DESC",
            )?;
            let folders: Vec<Value> = f_stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "parent_id": r.get::<_, Option<String>>(2)?,
                        "deletion_date": r.get::<_, String>(3)?,
                        "deletion_policy": r.get::<_, String>(4)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            Ok(json!({ "entries": entries, "folders": folders }))
        }
    }
}

pub fn handle_salvage_action(db: &mut Option<VaultDb>, action: SalvageAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        SalvageAction::RestorePalette { salvage_id } => {
            let source_entry_id: Option<i64> = vault
                .reader
                .query_row(
                    "SELECT source_entry_id FROM salvage_palettes WHERE id = ?1",
                    params![salvage_id],
                    |r| r.get(0),
                )
                .map_err(|_| CoreError::NotFound(format!("salvage palette {salvage_id} not found")))?;

            if let Some(eid) = source_entry_id {
                let tx = vault.writer.transaction()?;
                tx.execute(
                    "UPDATE entries SET deletion_date = NULL, deletion_policy = NULL WHERE id = ?1",
                    params![eid],
                )?;
                tx.execute(
                    "DELETE FROM salvage_palettes WHERE id = ?1",
                    params![salvage_id],
                )?;
                tx.commit()?;
                return Ok((
                    json!({ "restored_entry_id": eid, "salvage_id": salvage_id }),
                    StateDelta {
                        updated_entry_ids: vec![eid],
                        facets_dirty: true,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ));
            }
            vault
                .writer
                .execute("DELETE FROM salvage_palettes WHERE id = ?1", params![salvage_id])?;
            Ok((
                json!({ "deleted_salvage_id": salvage_id }),
                StateDelta {
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        SalvageAction::Delete { salvage_id } => {
            let affected = vault
                .writer
                .execute("DELETE FROM salvage_palettes WHERE id = ?1", params![salvage_id])?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("salvage palette {salvage_id} not found")));
            }
            Ok((
                json!({ "deleted_salvage_id": salvage_id }),
                StateDelta {
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn query_salvage(db: Option<&VaultDb>, q: SalvageQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SalvageQuery::ListWindow { offset, limit } => {
            let capped = limit.clamp(1, 500) as i64;
            let total_count: i64 = vault
                .reader
                .query_row("SELECT COUNT(*) FROM salvage_palettes", [], |r| r.get(0))?;
            let mut stmt = vault.reader.prepare(
                "SELECT id, title, date_of_death, cause_of_death, colors_json, source_entry_id, lore
                 FROM salvage_palettes
                 ORDER BY id DESC
                 LIMIT ?1 OFFSET ?2",
            )?;
            let window: Vec<Value> = stmt
                .query_map(params![capped, offset as i64], |r| {
                    let raw_colors: String = r.get(4)?;
                    let colors: Vec<String> = serde_json::from_str(&raw_colors).unwrap_or_default();
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "title": r.get::<_, String>(1)?,
                        "date_of_death": r.get::<_, String>(2)?,
                        "cause_of_death": r.get::<_, String>(3)?,
                        "colors": colors,
                        "source_entry_id": r.get::<_, Option<i64>>(5)?,
                        "lore": r.get::<_, Option<String>>(6)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!({ "total_count": total_count, "window": window }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soft_delete_purges_ai_queues_and_excludes_from_overview() {
        let tmp = std::env::temp_dir().join(format!("vvault_trash_ai_test_{}", uuid::Uuid::new_v4()));
        let mut db = Some(VaultDb::create(&tmp, "Trash AI Test").unwrap());
        let now = now_iso();
        let entry_id = {
            let v = db.as_mut().unwrap();
            v.writer
                .execute(
                    "INSERT INTO roots (label, abs_path, created_at) VALUES ('R', ?1, ?2)",
                    params![tmp.to_string_lossy().to_string(), now],
                )
                .unwrap();
            let rid = v.writer.last_insert_rowid();
            v.writer
                .execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, size_bytes, created_at, modified_at, indexed_at)
                     VALUES (?1, 'cat.png', 'cat.png', 'png', 'Cat', 100, ?2, ?2, ?2)",
                    params![rid, now],
                )
                .unwrap();
            let eid = v.writer.last_insert_rowid();
            v.writer
                .execute(
                    "INSERT INTO semantic_index_queue (entry_id, payload_hash, status, attempts, last_error, updated_at)
                     VALUES (?1, 'h1', 'failed', 2, 'boom', ?2)",
                    params![eid, now],
                )
                .unwrap();
            v.writer
                .execute(
                    "INSERT INTO asset_pipeline_state (entry_id, stage, status, source_sig, attempts, updated_at)
                     VALUES (?1, 'ocr', 'failed', 's1', 2, ?2)",
                    params![eid, now],
                )
                .unwrap();
            eid
        };

        let _ = handle_trash_action(
            &mut db,
            TrashAction::SoftDeleteEntries {
                entry_ids: vec![entry_id],
                policy: "14d".into(),
                trash_mode: None,
            },
        )
        .unwrap();

        let v = db.as_ref().unwrap();
        let q_left: i64 = v
            .reader
            .query_row("SELECT COUNT(*) FROM semantic_index_queue", [], |r| r.get(0))
            .unwrap();
        let p_left: i64 = v
            .reader
            .query_row("SELECT COUNT(*) FROM asset_pipeline_state", [], |r| r.get(0))
            .unwrap();
        assert_eq!(q_left, 0);
        assert_eq!(p_left, 0);

        let overview = crate::pipeline_brain::build_pipeline_overview(v);
        assert_eq!(overview.get("total_active").and_then(Value::as_i64), Some(0));

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
