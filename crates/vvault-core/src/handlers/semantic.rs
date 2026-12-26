use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::handlers::HandlerResult;
use crate::messages::{SemanticAction, SemanticQuery, StateDelta};
use crate::storage::resolve_existing_thumb;
use crate::CoreError;

fn compute_payload_hash(
    quick_hash: Option<&str>,
    title: &str,
    note: &str,
    tags_joined: &str,
    folders_joined: &str,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(quick_hash.unwrap_or("").as_bytes());
    hasher.update(b"\0");
    hasher.update(title.as_bytes());
    hasher.update(b"\0");
    hasher.update(note.as_bytes());
    hasher.update(b"\0");
    hasher.update(tags_joined.as_bytes());
    hasher.update(b"\0");
    hasher.update(folders_joined.as_bytes());
    hasher.finalize().to_hex()[..16].to_string()
}

pub fn handle_semantic_action(db: &mut Option<VaultDb>, action: SemanticAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        SemanticAction::EnqueueDirty {
            entry_ids,
            force,
            model_id,
        } => {
            let filter_set: std::collections::HashSet<i64> = entry_ids.into_iter().collect();
            let now = now_iso();
            let rows: Vec<(i64, Option<String>, String, String)> = {
                let mut stmt = vault.reader.prepare(
                    "SELECT id, quick_hash_blake3, title, note
                     FROM entries
                     WHERE deletion_date IS NULL
                     ORDER BY id",
                )?;
                let collected = stmt
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
                    .collect::<Result<Vec<_>, _>>()?
                    .into_iter()
                    .filter(|(id, _, _, _)| filter_set.is_empty() || filter_set.contains(id))
                    .collect();
                collected
            };

            let mut enqueued = 0usize;
            let mut unchanged = 0usize;
            let tx = vault.writer.transaction()?;
            let mut tag_stmt = tx.prepare(
                "SELECT t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 ORDER BY t.name",
            )?;
            let mut folder_stmt = tx.prepare(
                "SELECT f.name FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL ORDER BY f.name",
            )?;

            for (eid, qh, title, note) in rows {
                let tags: Vec<String> = tag_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let folders: Vec<String> = folder_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let phash = compute_payload_hash(
                    qh.as_deref(),
                    &title,
                    &note,
                    &tags.join(","),
                    &folders.join(","),
                );
                let thumb_key = qh.clone().unwrap_or_else(|| eid.to_string());
                let thumb_path = resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                    .map(|p| p.to_string_lossy().to_string());

                let existing: Option<(String, Option<String>, Option<String>)> = tx
                    .query_row(
                        "SELECT status, payload_hash, model_id FROM semantic_index_queue WHERE entry_id = ?1",
                        params![eid],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    )
                    .ok();

                let needs_enqueue = if force {
                    true
                } else {
                    match existing {
                        None => true,
                        Some((status, old_hash, old_model)) => {
                            let model_mismatch = model_id
                                .as_deref()
                                .is_some_and(|m| old_model.as_deref() != Some(m));
                            status == "failed" || old_hash.as_deref() != Some(&phash) || model_mismatch
                        }
                    }
                };

                if !needs_enqueue {
                    unchanged += 1;
                    continue;
                }

                tx.execute(
                    "INSERT INTO semantic_index_queue (entry_id, status, model_id, thumb_path, payload_hash, attempts, last_error, updated_at)
                     VALUES (?1, 'pending', ?2, ?3, ?4, 0, NULL, ?5)
                     ON CONFLICT(entry_id) DO UPDATE SET
                       status = 'pending',
                       model_id = COALESCE(excluded.model_id, semantic_index_queue.model_id),
                       thumb_path = COALESCE(excluded.thumb_path, semantic_index_queue.thumb_path),
                       payload_hash = excluded.payload_hash,
                       last_error = NULL,
                       updated_at = excluded.updated_at",
                    params![eid, model_id, thumb_path, phash, now],
                )?;
                enqueued += 1;
            }
            drop(tag_stmt);
            drop(folder_stmt);
            tx.commit()?;

            Ok((
                json!({
                    "enqueued_count": enqueued,
                    "unchanged_count": unchanged
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::AckBatch { items, model_id } => {
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut updated = 0usize;
            for item in items {
                let status = match item.status.trim().to_ascii_lowercase().as_str() {
                    "done" | "indexed" | "ok" => "done",
                    "failed" | "error" => "failed",
                    "pending" | "retry" => "pending",
                    other => {
                        return Err(CoreError::Validation(format!(
                            "invalid semantic ack status '{other}'"
                        )));
                    }
                };
                let eff_model = item.model_id.as_deref().or(model_id.as_deref());
                let affected = tx.execute(
                    "UPDATE semantic_index_queue
                     SET status = ?1,
                         model_id = COALESCE(?2, model_id),
                         last_error = ?3,
                         attempts = attempts + 1,
                         updated_at = ?4
                     WHERE entry_id = ?5",
                    params![status, eff_model, item.error, now, item.entry_id],
                )?;
                updated += affected;
            }
            tx.commit()?;
            Ok((
                json!({ "acked_count": updated }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
    }
}

pub fn query_semantic(db: Option<&VaultDb>, q: SemanticQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SemanticQuery::QueueStatus => {
            let total_entries: i64 = vault
                .reader
                .query_row(
                    "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let mut pending = 0i64;
            let mut processing = 0i64;
            let mut done = 0i64;
            let mut failed = 0i64;
            let mut stmt = vault
                .reader
                .prepare("SELECT status, COUNT(*) FROM semantic_index_queue GROUP BY status")?;
            for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
                let (st, cnt) = row?;
                match st.as_str() {
                    "pending" => pending = cnt,
                    "processing" => processing = cnt,
                    "done" => done = cnt,
                    "failed" => failed = cnt,
                    _ => {}
                }
            }
            let mut mstmt = vault.reader.prepare(
                "SELECT DISTINCT model_id FROM semantic_index_queue WHERE model_id IS NOT NULL ORDER BY model_id",
            )?;
            let models: Vec<String> = mstmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!({
                "total_entries": total_entries,
                "queued_total": pending + processing + done + failed,
                "pending": pending,
                "processing": processing,
                "done": done,
                "failed": failed,
                "default_batch_size": 32,
                "models": models
            }))
        }
        SemanticQuery::NextBatch {
            batch_size,
            model_id,
        } => {
            let limit = batch_size.unwrap_or(32).clamp(1, 128) as i64;
            let mut stmt = vault.reader.prepare(
                "SELECT q.entry_id, q.thumb_path, q.payload_hash, q.attempts, q.model_id,
                        e.title, e.filename, e.ext, e.note, e.width, e.height,
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                 FROM semantic_index_queue q
                 JOIN entries e ON e.id = q.entry_id
                 WHERE q.status = 'pending' AND e.deletion_date IS NULL
                   AND (?1 IS NULL OR q.model_id IS NULL OR q.model_id = ?1)
                 ORDER BY q.updated_at ASC, q.entry_id ASC
                 LIMIT ?2",
            )?;
            let mut tag_stmt = vault.reader.prepare(
                "SELECT t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 ORDER BY t.name",
            )?;
            let mut folder_stmt = vault.reader.prepare(
                "SELECT f.name FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL ORDER BY f.name",
            )?;
            let mut color_stmt = vault.reader.prepare(
                "SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank ASC LIMIT 5",
            )?;

            let mut items: Vec<Value> = Vec::new();
            let rows = stmt.query_map(params![model_id, limit], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, i64>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, String>(11)?,
                ))
            })?;

            for row in rows {
                let (
                    eid,
                    stored_thumb,
                    phash,
                    attempts,
                    item_model,
                    title,
                    filename,
                    ext,
                    note,
                    width,
                    height,
                    thumb_key,
                ) = row?;
                let thumb_path = stored_thumb.or_else(|| {
                    resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                        .map(|p| p.to_string_lossy().to_string())
                });
                let tags: Vec<String> = tag_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let folders: Vec<String> = folder_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let colors: Vec<String> = color_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                items.push(json!({
                    "entry_id": eid,
                    "thumb_path": thumb_path,
                    "max_thumb_px": 384,
                    "payload_hash": phash,
                    "attempts": attempts,
                    "model_id": item_model,
                    "title": title,
                    "filename": filename,
                    "ext": ext,
                    "note": note,
                    "tags": tags,
                    "folders": folders,
                    "colors": colors,
                    "width": width,
                    "height": height
                }));
            }

            Ok(json!({
                "batch_size": items.len(),
                "items": items
            }))
        }
    }
}
