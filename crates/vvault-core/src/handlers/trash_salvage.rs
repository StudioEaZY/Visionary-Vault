use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{SalvageAction, SalvageQuery, StateDelta, TrashAction, TrashQuery, VaultMessage};
use crate::CoreError;

const VALID_POLICIES: [&str; 6] = ["today", "7d", "14d", "30d", "60d", "forever"];

fn validate_policy(policy: &str) -> Result<String, CoreError> {
    let clean = policy.trim().to_ascii_lowercase();
    if !VALID_POLICIES.contains(&clean.as_str()) {
        return Err(CoreError::Validation(format!(
            "invalid deletion policy '{policy}' (expected today, 7d, 14d, 30d, 60d, or forever)"
        )));
    }
    Ok(clean)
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
        TrashAction::SoftDeleteEntries { entry_ids, policy } => {
            let pol = validate_policy(&policy)?;
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            for &eid in &entry_ids {
                tx.execute(
                    "UPDATE entries SET deletion_date = ?1, deletion_policy = ?2 WHERE id = ?3",
                    params![now, pol, eid],
                )?;
                capture_salvage_if_palette(&tx, eid, &now)?;
            }
            tx.commit()?;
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
                }),
            };
            Ok((
                json!({ "trashed_entries": entry_ids.len(), "policy": pol }),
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
            tx.commit()?;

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
                tx.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![eid])?;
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
    }
}

pub fn query_trash(db: Option<&VaultDb>, q: TrashQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        TrashQuery::ListByPolicy => {
            let mut e_stmt = vault.reader.prepare(
                "SELECT e.id, e.title, e.ext, e.deletion_date, COALESCE(e.deletion_policy, '14d'),
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        (SELECT COALESCE(json_group_array(ef.folder_id), '[]')
                         FROM entry_folders ef WHERE ef.entry_id = e.id),
                        (SELECT COALESCE(json_group_array(el.url), '[]')
                         FROM entry_links el WHERE el.entry_id = e.id)
                 FROM entries e
                 WHERE e.deletion_date IS NOT NULL
                 ORDER BY e.deletion_date DESC",
            )?;
            let entries: Vec<Value> = e_stmt
                .query_map([], |r| {
                    let folder_ids_json = r.get::<_, String>(6)?;
                    let links_json = r.get::<_, String>(7)?;
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "title": r.get::<_, String>(1)?,
                        "ext": r.get::<_, String>(2)?,
                        "deletion_date": r.get::<_, String>(3)?,
                        "deletion_policy": r.get::<_, String>(4)?,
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
