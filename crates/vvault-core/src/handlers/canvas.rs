use rusqlite::params;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{now_iso, VaultDb};
use crate::handlers::HandlerResult;
use crate::messages::{CanvasAction, CanvasQuery, StateDelta};
use crate::CoreError;

fn parse_board_json(raw: &str) -> Value {
    serde_json::from_str::<Value>(raw).unwrap_or_else(|_| {
        json!({
            "version": 1,
            "viewport": { "x": 0, "y": 0, "zoom": 1 },
            "items": [],
            "groups": [],
            "notes": [],
        })
    })
}

fn ensure_board_items_array(obj: &mut serde_json::Map<String, Value>) -> &mut Vec<Value> {
    if !obj.get("items").is_some_and(Value::is_array) {
        obj.insert("items".into(), json!([]));
    }
    obj.get_mut("items").and_then(Value::as_array_mut).unwrap()
}

fn item_count_of(raw: &str) -> usize {
    parse_board_json(raw)
        .get("items")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0)
}

fn default_board_with_entries(entry_ids: &[i64], start_x: f64, start_y: f64) -> Value {
    let mut items = Vec::with_capacity(entry_ids.len());
    let cols = ((entry_ids.len().max(1) as f64).sqrt().ceil() as usize).clamp(1, 5);
    let card_w = 280.0;
    let card_h = 240.0;
    let gap = 24.0;
    for (idx, &eid) in entry_ids.iter().enumerate() {
        let col = (idx % cols) as f64;
        let row = (idx / cols) as f64;
        items.push(json!({
            "id": Uuid::new_v4().to_string(),
            "entryId": eid,
            "x": start_x + col * (card_w + gap),
            "y": start_y + row * (card_h + gap),
            "w": card_w,
            "h": card_h,
            "rotation": 0,
            "zIndex": (idx + 1) as i64,
            "grayscale": false,
            "flipX": false,
            "locked": false,
            "hidden": false,
            "groupId": null,
        }));
    }
    json!({
        "version": 1,
        "viewport": { "x": 40, "y": 40, "zoom": 1 },
        "items": items,
        "groups": [],
        "notes": [],
    })
}

pub fn handle_canvas_action(db: &mut Option<VaultDb>, action: CanvasAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    let now = now_iso();
    match action {
        CanvasAction::Create { name, entry_ids } => {
            let clean_name = name.trim();
            if clean_name.is_empty() {
                return Err(CoreError::Validation("canvas name cannot be empty".into()));
            }
            let board_id = format!("canvas-{}", Uuid::new_v4());
            let folder_id = format!("fld-canvas-{}", Uuid::new_v4());
            let board_val = default_board_with_entries(&entry_ids, 0.0, 0.0);
            let board_str = serde_json::to_string(&board_val)?;

            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT INTO folders (id, name, parent_id, icon, color, sort_order)
                 VALUES (?1, ?2, NULL, 'canvas', '#60a5fa', 0)",
                params![folder_id, clean_name],
            )?;
            tx.execute(
                "INSERT INTO canvas_boards (id, folder_id, name, board_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![board_id, folder_id, clean_name, board_str, now],
            )?;
            for &eid in &entry_ids {
                let _ = tx.execute(
                    "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                    params![eid, folder_id],
                );
            }
            tx.commit()?;

            Ok((
                json!({
                    "id": board_id,
                    "folder_id": folder_id,
                    "name": clean_name,
                    "board_json": board_val,
                    "entry_ids": entry_ids,
                    "updated_at": now,
                }),
                StateDelta {
                    folders_dirty: true,
                    updated_entry_ids: entry_ids,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        CanvasAction::SaveState {
            board_id,
            board_json,
        } => {
            let raw = serde_json::to_string(&board_json)?;
            let updated = vault.writer.execute(
                "UPDATE canvas_boards SET board_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![raw, now, board_id],
            )?;
            if updated == 0 {
                return Err(CoreError::NotFound(format!("canvas board {board_id} not found")));
            }
            Ok((
                json!({ "id": board_id, "updated_at": now }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        CanvasAction::AddEntries {
            board_id,
            entry_ids,
            drop_x,
            drop_y,
        } => {
            let (folder_id, raw_board): (Option<String>, String) = vault.reader.query_row(
                "SELECT folder_id, board_json FROM canvas_boards WHERE id = ?1",
                params![board_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let mut board = parse_board_json(&raw_board);
            let mut added_ids = Vec::new();
            let base_x = drop_x.unwrap_or(60.0);
            let base_y = drop_y.unwrap_or(60.0);

            if let Some(obj) = board.as_object_mut() {
                let items = ensure_board_items_array(obj);
                let mut existing: std::collections::HashSet<i64> = items
                    .iter()
                    .filter_map(|it| it.get("entryId").and_then(Value::as_i64))
                    .collect();
                let mut max_z = items
                    .iter()
                    .filter_map(|it| it.get("zIndex").and_then(Value::as_i64))
                    .max()
                    .unwrap_or(0);
                let cols = ((entry_ids.len().max(1) as f64).sqrt().ceil() as usize).clamp(1, 5);
                let offset_idx_start = items.len();
                for (i, &eid) in entry_ids.iter().enumerate() {
                    if !existing.insert(eid) {
                        continue;
                    }
                    max_z += 1;
                    let col = (i % cols) as f64;
                    let row = (i / cols) as f64;
                    let jitter = if drop_x.is_none() {
                        (offset_idx_start as f64) * 18.0
                    } else {
                        0.0
                    };
                    items.push(json!({
                        "id": Uuid::new_v4().to_string(),
                        "entryId": eid,
                        "x": base_x + jitter + col * 304.0,
                        "y": base_y + jitter + row * 264.0,
                        "w": 280.0,
                        "h": 240.0,
                        "rotation": 0,
                        "zIndex": max_z,
                        "grayscale": false,
                        "flipX": false,
                        "locked": false,
                        "hidden": false,
                        "groupId": null,
                    }));
                    added_ids.push(eid);
                }
            }

            let raw_out = serde_json::to_string(&board)?;
            let tx = vault.writer.transaction()?;
            tx.execute(
                "UPDATE canvas_boards SET board_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![raw_out, now, board_id],
            )?;
            if let Some(ref fid) = folder_id {
                for &eid in &entry_ids {
                    let _ = tx.execute(
                        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                        params![eid, fid],
                    );
                }
            }
            tx.commit()?;

            Ok((
                json!({
                    "id": board_id,
                    "folder_id": folder_id,
                    "added_count": added_ids.len(),
                    "added_ids": added_ids,
                    "board_json": board,
                    "updated_at": now,
                }),
                StateDelta {
                    folders_dirty: true,
                    updated_entry_ids: entry_ids,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        CanvasAction::RemoveEntries {
            board_id,
            entry_ids,
        } => {
            let (folder_id, raw_board): (Option<String>, String) = vault.reader.query_row(
                "SELECT folder_id, board_json FROM canvas_boards WHERE id = ?1",
                params![board_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let id_set: std::collections::HashSet<i64> = entry_ids.iter().copied().collect();
            let mut board = parse_board_json(&raw_board);
            if let Some(items) = board.get_mut("items").and_then(Value::as_array_mut) {
                items.retain(|it| {
                    it.get("entryId")
                        .and_then(Value::as_i64)
                        .is_none_or(|id| !id_set.contains(&id))
                });
            }
            let raw_out = serde_json::to_string(&board)?;
            let tx = vault.writer.transaction()?;
            tx.execute(
                "UPDATE canvas_boards SET board_json = ?1, updated_at = ?2 WHERE id = ?3",
                params![raw_out, now, board_id],
            )?;
            if let Some(ref fid) = folder_id {
                for &eid in &entry_ids {
                    let _ = tx.execute(
                        "DELETE FROM entry_folders WHERE entry_id = ?1 AND folder_id = ?2",
                        params![eid, fid],
                    );
                }
            }
            tx.commit()?;

            Ok((
                json!({
                    "id": board_id,
                    "removed_count": entry_ids.len(),
                    "board_json": board,
                    "updated_at": now,
                }),
                StateDelta {
                    folders_dirty: true,
                    updated_entry_ids: entry_ids,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        CanvasAction::Rename { board_id, name } => {
            let clean = name.trim();
            if clean.is_empty() {
                return Err(CoreError::Validation("canvas name cannot be empty".into()));
            }
            let folder_id: Option<String> = vault
                .reader
                .query_row(
                    "SELECT folder_id FROM canvas_boards WHERE id = ?1",
                    params![board_id],
                    |r| r.get(0),
                )
                .ok()
                .flatten();
            let tx = vault.writer.transaction()?;
            let updated = tx.execute(
                "UPDATE canvas_boards SET name = ?1, updated_at = ?2 WHERE id = ?3",
                params![clean, now, board_id],
            )?;
            if updated == 0 {
                return Err(CoreError::NotFound(format!("canvas board {board_id} not found")));
            }
            if let Some(ref fid) = folder_id {
                let _ = tx.execute(
                    "UPDATE folders SET name = ?1 WHERE id = ?2",
                    params![clean, fid],
                );
            }
            tx.commit()?;
            Ok((
                json!({ "id": board_id, "name": clean, "updated_at": now }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        CanvasAction::Delete { board_id } => {
            let folder_id: Option<String> = vault
                .reader
                .query_row(
                    "SELECT folder_id FROM canvas_boards WHERE id = ?1",
                    params![board_id],
                    |r| r.get(0),
                )
                .ok()
                .flatten();
            let tx = vault.writer.transaction()?;
            tx.execute("DELETE FROM canvas_boards WHERE id = ?1", params![board_id])?;
            if let Some(ref fid) = folder_id {
                let _ = tx.execute("DELETE FROM folders WHERE id = ?1", params![fid]);
            }
            tx.commit()?;
            Ok((
                json!({ "deleted": board_id }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn query_canvas(db: Option<&VaultDb>, q: CanvasQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        CanvasQuery::List => {
            let mut stmt = vault.reader.prepare(
                "SELECT b.id, b.folder_id, b.name, b.board_json, b.updated_at
                 FROM canvas_boards b
                 LEFT JOIN folders f ON f.id = b.folder_id
                 WHERE f.deletion_date IS NULL OR b.folder_id IS NULL
                 ORDER BY b.updated_at DESC",
            )?;
            let items: Vec<Value> = stmt
                .query_map([], |r| {
                    let raw: String = r.get(3)?;
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "folder_id": r.get::<_, Option<String>>(1)?,
                        "name": r.get::<_, String>(2)?,
                        "item_count": item_count_of(&raw),
                        "updated_at": r.get::<_, String>(4)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(items))
        }
        CanvasQuery::Get { board_id } => {
            let row: (String, Option<String>, String, String, String) = vault.reader.query_row(
                "SELECT id, folder_id, name, board_json, updated_at
                 FROM canvas_boards WHERE id = ?1",
                params![board_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )?;
            let board = parse_board_json(&row.3);
            let entry_ids: Vec<i64> = board
                .get("items")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|it| it.get("entryId").and_then(Value::as_i64))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({
                "id": row.0,
                "folder_id": row.1,
                "name": row.2,
                "board_json": board,
                "updated_at": row.4,
                "entry_ids": entry_ids,
            }))
        }
        CanvasQuery::GetByFolder { folder_id } => {
            let row: (String, Option<String>, String, String, String) = vault.reader.query_row(
                "SELECT id, folder_id, name, board_json, updated_at
                 FROM canvas_boards WHERE folder_id = ?1",
                params![folder_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )?;
            let board = parse_board_json(&row.3);
            let entry_ids: Vec<i64> = board
                .get("items")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|it| it.get("entryId").and_then(Value::as_i64))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({
                "id": row.0,
                "folder_id": row.1,
                "name": row.2,
                "board_json": board,
                "updated_at": row.4,
                "entry_ids": entry_ids,
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canvas_board_crud_and_folder_link_round_trip() {
        let tmp = std::env::temp_dir().join(format!("vvault_canvas_test_{}", Uuid::new_v4()));
        let mut db = Some(VaultDb::create(&tmp, "Canvas Test").unwrap());
        let root_id: i64 = {
            let v = db.as_mut().unwrap();
            v.writer
                .execute(
                    "INSERT INTO roots (label, abs_path, created_at) VALUES ('R', ?1, ?2)",
                    params![tmp.to_string_lossy().to_string(), now_iso()],
                )
                .unwrap();
            v.writer.last_insert_rowid()
        };
        let entry_id: i64 = {
            let v = db.as_mut().unwrap();
            let now = now_iso();
            v.writer
                .execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, size_bytes, created_at, modified_at, indexed_at)
                     VALUES (?1, 'a.png', 'a.png', 'png', 'Alpha', 100, ?2, ?2, ?2)",
                    params![root_id, now],
                )
                .unwrap();
            v.writer.last_insert_rowid()
        };

        let (created, _, _, _) = handle_canvas_action(
            &mut db,
            CanvasAction::Create {
                name: "Moodboard".into(),
                entry_ids: vec![entry_id],
            },
        )
        .unwrap();
        let board_id = created.get("id").and_then(Value::as_str).unwrap().to_string();
        let folder_id = created.get("folder_id").and_then(Value::as_str).unwrap().to_string();

        let by_folder = query_canvas(
            db.as_ref(),
            CanvasQuery::GetByFolder {
                folder_id: folder_id.clone(),
            },
        )
        .unwrap();
        assert_eq!(by_folder.get("id").and_then(Value::as_str), Some(board_id.as_str()));

        let (_, _, _, _) = handle_canvas_action(
            &mut db,
            CanvasAction::SaveState {
                board_id: board_id.clone(),
                board_json: json!({
                    "version": 1,
                    "viewport": { "x": 12, "y": 34, "zoom": 1.5 },
                    "items": [{ "id": "i1", "entryId": entry_id, "x": 10, "y": 20, "w": 200, "h": 150, "rotation": 0, "zIndex": 1 }],
                    "groups": [],
                    "notes": [{ "id": "n1", "text": "Hello", "color": "#fef08a", "x": 5, "y": 5, "w": 100, "h": 80, "zIndex": 2 }],
                }),
            },
        )
        .unwrap();

        let fetched = query_canvas(
            db.as_ref(),
            CanvasQuery::Get {
                board_id: board_id.clone(),
            },
        )
        .unwrap();
        assert_eq!(fetched.pointer("/board_json/viewport/zoom").and_then(Value::as_f64), Some(1.5));

        let (_, _, _, _) = handle_canvas_action(
            &mut db,
            CanvasAction::Delete {
                board_id: board_id.clone(),
            },
        )
        .unwrap();
        let list = query_canvas(db.as_ref(), CanvasQuery::List).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 0);

        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
