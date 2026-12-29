use std::path::Path;

use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::messages::StateDelta;
use crate::CoreError;

fn setting_value(vault: &VaultDb, key: &str) -> Option<Value> {
    vault
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

fn setting_bool(vault: &VaultDb, key: &str, default: bool) -> bool {
    match setting_value(vault, key) {
        Some(Value::Bool(value)) => value,
        Some(Value::String(value)) => value.eq_ignore_ascii_case("true"),
        Some(Value::Number(value)) => value.as_i64().unwrap_or(0) != 0,
        _ => default,
    }
}

pub fn review_enabled(vault: &VaultDb) -> bool {
    setting_bool(vault, "mass_deletion_review_enabled", true)
}

pub fn review_threshold(vault: &VaultDb) -> usize {
    let raw = match setting_value(vault, "mass_deletion_threshold") {
        Some(Value::Number(value)) => value
            .as_u64()
            .map(|value| value as usize)
            .unwrap_or(10),
        Some(Value::String(value)) => value.trim().parse::<usize>().unwrap_or(10),
        _ => 10,
    };
    raw.clamp(1, 10_000)
}

pub fn maybe_create_review(
    vault: &mut VaultDb,
    root_id: i64,
    root_path: &Path,
    newly_missing: &[(i64, String)],
) -> Result<bool, CoreError> {
    if !review_enabled(vault) || newly_missing.len() < review_threshold(vault) {
        return Ok(false);
    }
    let mut still_missing = Vec::new();
    {
        let mut check = vault.reader.prepare(
            "SELECT EXISTS(
                SELECT 1 FROM entries
                WHERE id = ?1 AND link_status = 'missing' AND deletion_date IS NULL
             )",
        )?;
        for (entry_id, rel_path) in newly_missing {
            let exists: bool = check.query_row(params![entry_id], |row| row.get(0))?;
            if exists {
                still_missing.push((*entry_id, rel_path.clone()));
            }
        }
    }
    if still_missing.len() < review_threshold(vault) {
        return Ok(false);
    }
    let now = now_iso();
    let tx = vault.writer.transaction()?;
    tx.execute(
        "INSERT INTO deletion_reviews (root_id, reason, status, created_at)
         VALUES (?1, 'external_mass_delete', 'pending', ?2)",
        params![root_id, now],
    )?;
    let review_id = tx.last_insert_rowid();
    for (entry_id, rel_path) in still_missing {
        tx.execute(
            "INSERT OR IGNORE INTO deletion_review_entries (review_id, entry_id, original_path)
             VALUES (?1, ?2, ?3)",
            params![
                review_id,
                entry_id,
                root_path.join(rel_path).to_string_lossy().to_string()
            ],
        )?;
    }
    tx.commit()?;
    Ok(true)
}

pub fn list_pending_reviews(vault: &VaultDb) -> Result<Vec<Value>, CoreError> {
    let mut reviews_stmt = vault.reader.prepare(
        "SELECT id, root_id, reason, created_at
         FROM deletion_reviews
         WHERE status = 'pending'
         ORDER BY id DESC",
    )?;
    let reviews: Vec<(i64, Option<i64>, String, String)> = reviews_stmt
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut entries_stmt = vault.reader.prepare(
        "SELECT dre.entry_id, COALESCE(e.title, ''), COALESCE(e.filename, ''),
                COALESCE(e.rel_path, ''), dre.original_path, COALESCE(e.size_bytes, 0),
                COALESCE(e.link_status, 'missing'), COALESCE(e.ext, '')
         FROM deletion_review_entries dre
         LEFT JOIN entries e ON e.id = dre.entry_id
         WHERE dre.review_id = ?1
         ORDER BY dre.entry_id",
    )?;
    let mut out = Vec::new();
    for (id, root_id, reason, created_at) in reviews {
        let entries: Vec<Value> = entries_stmt
            .query_map(params![id], |row| {
                Ok(json!({
                    "entry_id": row.get::<_, i64>(0)?,
                    "title": row.get::<_, String>(1)?,
                    "filename": row.get::<_, String>(2)?,
                    "rel_path": row.get::<_, String>(3)?,
                    "original_path": row.get::<_, Option<String>>(4)?,
                    "size_bytes": row.get::<_, i64>(5)?,
                    "link_status": row.get::<_, String>(6)?,
                    "ext": row.get::<_, String>(7)?,
                }))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        out.push(json!({
            "id": id,
            "root_id": root_id,
            "reason": reason,
            "status": "pending",
            "created_at": created_at,
            "entries": entries,
        }));
    }
    Ok(out)
}

pub fn resolve_review(
    vault: &mut VaultDb,
    review_id: i64,
    resolution: &str,
    confirm: Option<&str>,
) -> Result<(Value, StateDelta), CoreError> {
    let (status, label): (String, String) = vault
        .reader
        .query_row(
            "SELECT status, reason FROM deletion_reviews WHERE id = ?1",
            params![review_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| CoreError::NotFound(format!("deletion review {review_id} not found")))?;
    if status != "pending" {
        return Err(CoreError::Validation(format!(
            "deletion review {review_id} is already {status}"
        )));
    }
    let entry_ids: Vec<i64> = {
        let mut stmt = vault.reader.prepare(
            "SELECT entry_id FROM deletion_review_entries WHERE review_id = ?1 ORDER BY entry_id",
        )?;
        let collected = stmt
            .query_map(params![review_id], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        collected
    };
    let normalized = resolution.trim().to_ascii_lowercase();
    let now = now_iso();
    match normalized.as_str() {
        "restore" | "keep" | "relink_later" => {
            vault.writer.execute(
                "UPDATE deletion_reviews
                 SET status = 'resolved', resolution = 'restored', resolved_at = ?1
                 WHERE id = ?2",
                params![now, review_id],
            )?;
            Ok((
                json!({
                    "review_id": review_id,
                    "resolution": "restored",
                    "entries_kept": entry_ids.len(),
                    "reason": label,
                }),
                StateDelta::default(),
            ))
        }
        "remove" | "trash" | "move_to_trash" => {
            if confirm != Some("REMOVE") {
                return Err(CoreError::Validation(
                    "moving a mass-deletion review batch to Trash requires confirm = REMOVE".into(),
                ));
            }
            let tx = vault.writer.transaction()?;
            let mut trashed = Vec::new();
            for entry_id in &entry_ids {
                let changed = tx.execute(
                    "UPDATE entries
                     SET deletion_date = ?1, deletion_policy = 'forever'
                     WHERE id = ?2 AND deletion_date IS NULL",
                    params![now, entry_id],
                )?;
                if changed > 0 {
                    trashed.push(*entry_id);
                }
            }
            tx.execute(
                "UPDATE deletion_reviews
                 SET status = 'resolved', resolution = 'removed', resolved_at = ?1
                 WHERE id = ?2",
                params![now, review_id],
            )?;
            tx.commit()?;
            Ok((
                json!({
                    "review_id": review_id,
                    "resolution": "removed",
                    "moved_to_trash": trashed.len(),
                    "removed_entry_ids": trashed,
                    "reason": label,
                }),
                StateDelta {
                    removed_entry_ids: trashed,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
            ))
        }
        other => Err(CoreError::Validation(format!(
            "unknown deletion review resolution '{other}' (expected restore or remove)"
        ))),
    }
}
