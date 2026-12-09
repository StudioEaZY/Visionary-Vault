use rusqlite::params;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{now_iso, refresh_entry_fts, VaultDb};
use crate::fs_engine::rename_entry_on_disk;
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{
    EntryAction, EntryCardDto, EntryQuery, InternalAction, StateDelta, VaultMessage,
};
use crate::CoreError;

pub fn handle_entry_action(db: &mut Option<VaultDb>, action: EntryAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        EntryAction::CreateVirtual {
            title,
            file_type,
            note,
            folder_ids,
        } => {
            if title.trim().is_empty() {
                return Err(CoreError::Validation("entry title cannot be empty".into()));
            }
            let ext = file_type.trim().trim_start_matches('.').to_ascii_lowercase();
            if ext.is_empty() {
                return Err(CoreError::Validation("file_type cannot be empty".into()));
            }
            let now = now_iso();
            let note_val = note.unwrap_or_default();
            let size_bytes = note_val.len() as i64;
            let filename = format!("{}.{}", title.trim(), ext);
            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, created_at, modified_at, indexed_at)
                 VALUES (NULL, NULL, ?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)",
                params![filename, ext, title.trim(), note_val, size_bytes, now],
            )?;
            let entry_id = tx.last_insert_rowid();
            for fid in &folder_ids {
                tx.execute(
                    "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                    params![entry_id, fid],
                )?;
            }
            refresh_entry_fts(&tx, entry_id)?;
            tx.commit()?;
            Ok((
                json!({ "entry_id": entry_id, "title": title.trim(), "ext": ext }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    folders_dirty: !folder_ids.is_empty(),
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::UpdateMeta {
            entry_id,
            title,
            note,
        } => {
            let (prev_title, prev_note): (String, String) = vault
                .reader
                .query_row(
                    "SELECT title, note FROM entries WHERE id = ?1",
                    params![entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

            let next_title = title.clone().unwrap_or_else(|| prev_title.clone());
            let next_note = note.clone().unwrap_or_else(|| prev_note.clone());
            let now = now_iso();

            vault.writer.execute(
                "UPDATE entries SET title = ?1, note = ?2, modified_at = ?3 WHERE id = ?4",
                params![next_title, next_note, now, entry_id],
            )?;

            let undo = UndoRecord {
                label: format!("Update entry {entry_id} metadata"),
                undo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                    entry_id,
                    title: Some(prev_title),
                    note: Some(prev_note),
                }),
                redo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                    entry_id,
                    title: Some(next_title.clone()),
                    note: Some(next_note.clone()),
                }),
            };

            Ok((
                json!({ "entry_id": entry_id, "title": next_title, "note": next_note }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
                Some(undo),
            ))
        }
        EntryAction::RenameOnDisk {
            entry_id,
            new_filename,
        } => rename_entry_on_disk(vault, entry_id, &new_filename),
        EntryAction::SetLinks { entry_id, links } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let tx = vault.writer.transaction()?;
            tx.execute("DELETE FROM entry_links WHERE entry_id = ?1", params![entry_id])?;
            for url in &links {
                let clean = url.trim();
                if !clean.is_empty() {
                    tx.execute(
                        "INSERT INTO entry_links (entry_id, url, label) VALUES (?1, ?2, '')",
                        params![entry_id, clean],
                    )?;
                }
            }
            tx.execute(
                "UPDATE entries SET modified_at = ?1 WHERE id = ?2",
                params![now_iso(), entry_id],
            )?;
            tx.commit()?;
            Ok((
                json!({ "entry_id": entry_id, "links": links }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
                None,
            ))
        }
        EntryAction::AddComment {
            entry_id,
            text,
            x,
            y,
            w,
            h,
        } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            if text.trim().is_empty() {
                return Err(CoreError::Validation("comment text cannot be empty".into()));
            }
            let comment_id = Uuid::new_v4().to_string();
            let now = now_iso();
            vault.writer.execute(
                "INSERT INTO entry_comments (id, entry_id, text, rect_x, rect_y, rect_w, rect_h, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![comment_id, entry_id, text.trim(), x, y, w, h, now],
            )?;
            Ok((
                json!({ "comment_id": comment_id, "entry_id": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::DeleteComment {
            entry_id,
            comment_id,
        } => {
            let deleted = vault.writer.execute(
                "DELETE FROM entry_comments WHERE id = ?1 AND entry_id = ?2",
                params![comment_id, entry_id],
            )?;
            if deleted == 0 {
                return Err(CoreError::NotFound(format!(
                    "comment {comment_id} on entry {entry_id} not found"
                )));
            }
            Ok((
                json!({ "deleted_comment_id": comment_id, "entry_id": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn query_entry(db: Option<&VaultDb>, q: EntryQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        EntryQuery::GetDetail { entry_id } => {
            let row = vault
                .reader
                .query_row(
                    "SELECT e.id, e.root_id, r.abs_path, e.rel_path, e.filename, e.ext, e.title, e.note,
                            e.size_bytes, e.width, e.height, e.duration_ms, e.is_animated, e.link_status,
                            e.created_at, e.modified_at, e.deletion_date, e.deletion_policy
                     FROM entries e
                     LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.id = ?1",
                    params![entry_id],
                    |r| {
                        Ok(json!({
                            "id": r.get::<_, i64>(0)?,
                            "root_id": r.get::<_, Option<i64>>(1)?,
                            "root_abs_path": r.get::<_, Option<String>>(2)?,
                            "rel_path": r.get::<_, Option<String>>(3)?,
                            "filename": r.get::<_, String>(4)?,
                            "ext": r.get::<_, String>(5)?,
                            "title": r.get::<_, String>(6)?,
                            "note": r.get::<_, String>(7)?,
                            "size_bytes": r.get::<_, i64>(8)?,
                            "width": r.get::<_, i64>(9)?,
                            "height": r.get::<_, i64>(10)?,
                            "duration_ms": r.get::<_, Option<i64>>(11)?,
                            "is_animated": r.get::<_, i64>(12)? != 0,
                            "link_status": r.get::<_, String>(13)?,
                            "created_at": r.get::<_, String>(14)?,
                            "modified_at": r.get::<_, String>(15)?,
                            "deletion_date": r.get::<_, Option<String>>(16)?,
                            "deletion_policy": r.get::<_, Option<String>>(17)?,
                        }))
                    },
                )
                .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

            // Direct tags
            let mut direct_tags_stmt = vault.reader.prepare(
                "SELECT t.id, t.name, t.color, t.group_id
                 FROM tags t
                 JOIN entry_tags et ON et.tag_id = t.id
                 WHERE et.entry_id = ?1
                 ORDER BY t.name",
            )?;
            let direct_tags: Vec<Value> = direct_tags_stmt
                .query_map(params![entry_id], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "color": r.get::<_, Option<String>>(2)?,
                        "group_id": r.get::<_, Option<String>>(3)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            // Inherited ancestor tags
            let mut inherited_stmt = vault.reader.prepare(
                "WITH RECURSIVE anc(tid) AS (
                     SELECT tp.parent_tag_id
                     FROM tag_parents tp
                     JOIN entry_tags et ON et.tag_id = tp.child_tag_id
                     WHERE et.entry_id = ?1
                     UNION
                     SELECT tp.parent_tag_id
                     FROM tag_parents tp
                     JOIN anc ON tp.child_tag_id = anc.tid
                 )
                 SELECT DISTINCT t.id, t.name, t.color
                 FROM tags t
                 JOIN anc ON anc.tid = t.id
                 WHERE t.id NOT IN (SELECT tag_id FROM entry_tags WHERE entry_id = ?1)
                 ORDER BY t.name",
            )?;
            let inherited_tags: Vec<Value> = inherited_stmt
                .query_map(params![entry_id], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "color": r.get::<_, Option<String>>(2)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            // Folders
            let mut folders_stmt = vault.reader.prepare(
                "SELECT f.id, f.name, f.color
                 FROM folders f
                 JOIN entry_folders ef ON ef.folder_id = f.id
                 WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL
                 ORDER BY f.name",
            )?;
            let folders: Vec<Value> = folders_stmt
                .query_map(params![entry_id], |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "color": r.get::<_, Option<String>>(2)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            // Links
            let mut links_stmt = vault
                .reader
                .prepare("SELECT url FROM entry_links WHERE entry_id = ?1 ORDER BY id")?;
            let links: Vec<String> = links_stmt
                .query_map(params![entry_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;

            // Palette
            let mut pal_stmt = vault
                .reader
                .prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
            let palette: Vec<String> = pal_stmt
                .query_map(params![entry_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;

            // Custom fields
            let mut fields_stmt = vault.reader.prepare(
                "SELECT fd.id, fd.key, fd.label, fd.field_type, ef.value_json
                 FROM entry_fields ef
                 JOIN field_defs fd ON fd.id = ef.field_def_id
                 WHERE ef.entry_id = ?1
                 ORDER BY fd.sort_order, fd.label",
            )?;
            let custom_fields: Vec<Value> = fields_stmt
                .query_map(params![entry_id], |r| {
                    let raw: String = r.get(4)?;
                    let val: Value = serde_json::from_str(&raw).unwrap_or(Value::String(raw));
                    Ok(json!({
                        "field_id": r.get::<_, i64>(0)?,
                        "key": r.get::<_, String>(1)?,
                        "label": r.get::<_, String>(2)?,
                        "field_type": r.get::<_, String>(3)?,
                        "value": val,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            // Relations
            let subject_id_str = entry_id.to_string();
            let mut rel_stmt = vault.reader.prepare(
                "SELECT id, subject_kind, subject_id, predicate, object_kind, object_id
                 FROM relations
                 WHERE (subject_kind = 'entry' AND subject_id = ?1)
                    OR (object_kind = 'entry' AND object_id = ?1)
                 ORDER BY id",
            )?;
            let relations: Vec<Value> = rel_stmt
                .query_map(params![subject_id_str], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "subject_kind": r.get::<_, String>(1)?,
                        "subject_id": r.get::<_, String>(2)?,
                        "predicate": r.get::<_, String>(3)?,
                        "object_kind": r.get::<_, String>(4)?,
                        "object_id": r.get::<_, String>(5)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            // Comments
            let comments = fetch_comments(&vault.reader, entry_id)?;

            let mut detail = row;
            if let Some(obj) = detail.as_object_mut() {
                obj.insert("tags".into(), Value::Array(direct_tags));
                obj.insert("inherited_tags".into(), Value::Array(inherited_tags));
                obj.insert("folders".into(), Value::Array(folders));
                obj.insert("links".into(), json!(links));
                obj.insert("palette".into(), json!(palette));
                obj.insert("custom_fields".into(), Value::Array(custom_fields));
                obj.insert("relations".into(), Value::Array(relations));
                obj.insert("comments".into(), Value::Array(comments));
            }
            Ok(detail)
        }
        EntryQuery::GetBatchCards { entry_ids } => {
            if entry_ids.is_empty() {
                return Ok(Value::Array(vec![]));
            }
            let placeholders = (1..=entry_ids.len())
                .map(|i| format!("?{i}"))
                .collect::<Vec<_>>()
                .join(",");
            let sql = format!(
                "SELECT id, title, ext, width, height, is_animated, COALESCE(quick_hash_blake3, CAST(id AS TEXT)), size_bytes, link_status, duration_ms
                 FROM entries
                 WHERE id IN ({placeholders})"
            );
            let mut stmt = vault.reader.prepare(&sql)?;
            let params_iter = rusqlite::params_from_iter(entry_ids.iter());
            let mut cards: Vec<EntryCardDto> = stmt
                .query_map(params_iter, |r| {
                    Ok(EntryCardDto {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        ext: r.get(2)?,
                        w: r.get::<_, i64>(3)?.max(0) as u32,
                        h: r.get::<_, i64>(4)?.max(0) as u32,
                        is_animated: r.get::<_, i64>(5)? != 0,
                        thumb_key: r.get(6)?,
                        size_bytes: r.get::<_, i64>(7)?.max(0) as u64,
                        top_colors: vec![],
                        link_status: r.get(8)?,
                        duration_ms: r.get::<_, Option<i64>>(9)?.map(|d| d.max(0) as u64),
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            attach_top_colors(&vault.reader, &mut cards)?;
            Ok(serde_json::to_value(cards)?)
        }
        EntryQuery::GetComments { entry_id } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            Ok(Value::Array(fetch_comments(&vault.reader, entry_id)?))
        }
    }
}

pub fn ensure_entry_exists(conn: &rusqlite::Connection, entry_id: i64) -> Result<(), CoreError> {
    let exists: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM entries WHERE id = ?1)",
            params![entry_id],
            |r| r.get(0),
        )?;
    if !exists {
        return Err(CoreError::NotFound(format!("entry {entry_id} not found")));
    }
    Ok(())
}

pub fn fetch_comments(conn: &rusqlite::Connection, entry_id: i64) -> Result<Vec<Value>, CoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, text, rect_x, rect_y, rect_w, rect_h, created_at
         FROM entry_comments
         WHERE entry_id = ?1
         ORDER BY created_at",
    )?;
    let list = stmt
        .query_map(params![entry_id], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "text": r.get::<_, String>(1)?,
                "rect": {
                    "x": r.get::<_, f64>(2)?,
                    "y": r.get::<_, f64>(3)?,
                    "width": r.get::<_, f64>(4)?,
                    "height": r.get::<_, f64>(5)?,
                },
                "created_at": r.get::<_, String>(6)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

pub fn attach_top_colors(
    conn: &rusqlite::Connection,
    cards: &mut [EntryCardDto],
) -> Result<(), CoreError> {
    if cards.is_empty() {
        return Ok(());
    }
    let placeholders = (1..=cards.len())
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT entry_id, hex FROM entry_palettes
         WHERE entry_id IN ({placeholders}) AND rank < 3
         ORDER BY entry_id, rank"
    );
    let mut stmt = conn.prepare(&sql)?;
    let ids: Vec<i64> = cards.iter().map(|c| c.id).collect();
    let mut map: std::collections::HashMap<i64, Vec<String>> = std::collections::HashMap::new();
    let rows = stmt.query_map(rusqlite::params_from_iter(ids.iter()), |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (eid, hex) = row?;
        map.entry(eid).or_default().push(hex);
    }
    for card in cards {
        if let Some(colors) = map.remove(&card.id) {
            card.top_colors = colors;
        }
    }
    Ok(())
}
