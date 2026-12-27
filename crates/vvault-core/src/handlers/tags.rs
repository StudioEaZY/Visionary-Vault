use rusqlite::params;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{now_iso, refresh_entry_fts, slugify_tag, VaultDb};
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{InternalAction, StateDelta, TagAction, TagQuery, VaultMessage};
use crate::CoreError;

pub fn handle_tag_action(db: &mut Option<VaultDb>, action: TagAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        TagAction::Create {
            name,
            group_id,
            color,
        } => {
            let clean = name.trim();
            if clean.is_empty() {
                return Err(CoreError::Validation("tag name cannot be empty".into()));
            }
            let slug = slugify_tag(clean);
            if slug.is_empty() {
                return Err(CoreError::Validation("tag slug cannot be empty".into()));
            }
            vault.writer.execute(
                "INSERT INTO tags (name, slug, group_id, color) VALUES (?1, ?2, ?3, ?4)",
                params![clean, slug, group_id, color],
            )?;
            let tag_id = vault.writer.last_insert_rowid();
            Ok((
                json!({ "tag_id": tag_id, "name": clean, "slug": slug, "group_id": group_id, "color": color }),
                StateDelta {
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TagAction::Update {
            tag_id,
            name,
            color,
            group_id,
            description,
            aliases,
        } => {
            let (cur_name, cur_color, cur_group_id, cur_desc): (String, Option<String>, Option<String>, String) = vault
                .reader
                .query_row(
                    "SELECT name, color, group_id, description FROM tags WHERE id = ?1",
                    params![tag_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("tag {tag_id} not found")))?;

            let next_name = name.map(|s| s.trim().to_string()).unwrap_or(cur_name);
            if next_name.is_empty() {
                return Err(CoreError::Validation("tag name cannot be empty".into()));
            }
            let next_slug = slugify_tag(&next_name);
            let next_color = color.or(cur_color);
            let next_group_id = match group_id {
                Some(raw) if raw.trim().is_empty() => None,
                Some(raw) => Some(raw),
                None => cur_group_id,
            };
            let next_desc = description.unwrap_or(cur_desc);

            let tx = vault.writer.transaction()?;
            tx.execute(
                "UPDATE tags SET name = ?1, slug = ?2, color = ?3, group_id = ?4, description = ?5 WHERE id = ?6",
                params![next_name, next_slug, next_color, next_group_id, next_desc, tag_id],
            )?;
            if let Some(ref alias_list) = aliases {
                tx.execute("DELETE FROM tag_aliases WHERE tag_id = ?1", params![tag_id])?;
                for a in alias_list {
                    let clean_a = a.trim();
                    if !clean_a.is_empty() {
                        tx.execute(
                            "INSERT OR IGNORE INTO tag_aliases (tag_id, alias) VALUES (?1, ?2)",
                            params![tag_id, clean_a],
                        )?;
                    }
                }
            }
            let affected_entries = entries_with_tag_or_descendant(&tx, tag_id)?;
            tx.commit()?;

            let followups = if affected_entries.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: affected_entries.clone(),
                })]
            };

            Ok((
                json!({ "tag_id": tag_id, "name": next_name, "slug": next_slug }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                None,
            ))
        }
        TagAction::Delete { tag_id } => {
            let affected_entries = entries_with_tag_or_descendant(&vault.reader, tag_id)?;
            let deleted = vault
                .writer
                .execute("DELETE FROM tags WHERE id = ?1", params![tag_id])?;
            if deleted == 0 {
                return Err(CoreError::NotFound(format!("tag {tag_id} not found")));
            }
            let followups = if affected_entries.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: affected_entries.clone(),
                })]
            };
            Ok((
                json!({ "deleted_tag_id": tag_id }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                None,
            ))
        }
        TagAction::Merge {
            source_tag_id,
            target_tag_id,
        } => {
            if source_tag_id == target_tag_id {
                return Err(CoreError::Validation("cannot merge a tag into itself".into()));
            }
            ensure_tag_exists(&vault.reader, source_tag_id)?;
            ensure_tag_exists(&vault.reader, target_tag_id)?;
            let affected_entries = entries_with_tag_or_descendant(&vault.reader, source_tag_id)?;

            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at)
                 SELECT entry_id, ?2, added_at FROM entry_tags WHERE tag_id = ?1",
                params![source_tag_id, target_tag_id],
            )?;
            tx.execute(
                "INSERT OR IGNORE INTO tag_aliases (tag_id, alias)
                 SELECT ?2, alias FROM tag_aliases WHERE tag_id = ?1",
                params![source_tag_id, target_tag_id],
            )?;
            tx.execute(
                "INSERT OR IGNORE INTO tag_aliases (tag_id, alias)
                 SELECT ?2, name FROM tags WHERE id = ?1",
                params![source_tag_id, target_tag_id],
            )?;
            tx.execute(
                "INSERT OR IGNORE INTO tag_parents (child_tag_id, parent_tag_id)
                 SELECT ?2, parent_tag_id FROM tag_parents WHERE child_tag_id = ?1 AND parent_tag_id != ?2",
                params![source_tag_id, target_tag_id],
            )?;
            tx.execute("DELETE FROM tags WHERE id = ?1", params![source_tag_id])?;
            for &eid in &affected_entries {
                refresh_entry_fts(&tx, eid)?;
            }
            tx.commit()?;

            Ok((
                json!({ "merged_from": source_tag_id, "into": target_tag_id, "updated_entries": affected_entries.len() }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TagAction::Assign { entry_ids, tag_ids } => {
            let tx = vault.writer.transaction()?;
            let now = now_iso();
            for &eid in &entry_ids {
                for &tid in &tag_ids {
                    tx.execute(
                        "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at) VALUES (?1, ?2, ?3)",
                        params![eid, tid, now],
                    )?;
                }
            }
            tx.commit()?;

            let followups = if entry_ids.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: entry_ids.clone(),
                })]
            };
            let undo = UndoRecord {
                label: "Assign tags".into(),
                undo_msg: VaultMessage::Tag(TagAction::Unassign {
                    entry_ids: entry_ids.clone(),
                    tag_ids: tag_ids.clone(),
                }),
                redo_msg: VaultMessage::Tag(TagAction::Assign {
                    entry_ids: entry_ids.clone(),
                    tag_ids: tag_ids.clone(),
                }),
            };
            Ok((
                json!({ "assigned_entries": entry_ids.len(), "tag_ids": tag_ids }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                Some(undo),
            ))
        }
        TagAction::Unassign { entry_ids, tag_ids } => {
            let tx = vault.writer.transaction()?;
            for &eid in &entry_ids {
                for &tid in &tag_ids {
                    tx.execute(
                        "DELETE FROM entry_tags WHERE entry_id = ?1 AND tag_id = ?2",
                        params![eid, tid],
                    )?;
                }
            }
            tx.commit()?;

            let followups = if entry_ids.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: entry_ids.clone(),
                })]
            };
            let undo = UndoRecord {
                label: "Unassign tags".into(),
                undo_msg: VaultMessage::Tag(TagAction::Assign {
                    entry_ids: entry_ids.clone(),
                    tag_ids: tag_ids.clone(),
                }),
                redo_msg: VaultMessage::Tag(TagAction::Unassign {
                    entry_ids: entry_ids.clone(),
                    tag_ids: tag_ids.clone(),
                }),
            };
            Ok((
                json!({ "unassigned_entries": entry_ids.len(), "tag_ids": tag_ids }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                Some(undo),
            ))
        }
        TagAction::ClearEntries { entry_ids } => {
            let tx = vault.writer.transaction()?;
            let mut cleared = 0usize;
            for eid in &entry_ids {
                cleared += tx.execute(
                    "DELETE FROM entry_tags WHERE entry_id = ?1",
                    params![eid],
                )?;
                refresh_entry_fts(&tx, *eid)?;
            }
            tx.commit()?;
            Ok((
                json!({ "cleared_entries": entry_ids.len(), "tag_links_removed": cleared }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TagAction::CreateGroup { name, color } => {
            if name.trim().is_empty() {
                return Err(CoreError::Validation("tag group name cannot be empty".into()));
            }
            let id = Uuid::new_v4().to_string();
            vault.writer.execute(
                "INSERT INTO tag_groups (id, name, color) VALUES (?1, ?2, ?3)",
                params![id, name.trim(), color],
            )?;
            Ok((
                json!({ "group_id": id, "name": name.trim(), "color": color }),
                StateDelta {
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        TagAction::UpdateGroup {
            group_id,
            name,
            color,
        } => {
            let (cur_name, cur_color): (String, String) = vault
                .reader
                .query_row(
                    "SELECT name, color FROM tag_groups WHERE id = ?1",
                    params![group_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("tag group {group_id} not found")))?;
            let next_name = name.unwrap_or(cur_name);
            let next_color = color.unwrap_or(cur_color);
            vault.writer.execute(
                "UPDATE tag_groups SET name = ?1, color = ?2 WHERE id = ?3",
                params![next_name.trim(), next_color, group_id],
            )?;
            Ok((
                json!({ "group_id": group_id, "name": next_name.trim(), "color": next_color }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        TagAction::LinkParent {
            child_tag_id,
            parent_tag_id,
        } => {
            if child_tag_id == parent_tag_id {
                return Err(CoreError::Validation("tag cannot be its own parent".into()));
            }
            ensure_tag_exists(&vault.reader, child_tag_id)?;
            ensure_tag_exists(&vault.reader, parent_tag_id)?;
            // Cycle guard: child_tag_id must not already be an ancestor of parent_tag_id
            let creates_cycle: bool = vault.reader.query_row(
                "WITH RECURSIVE anc(tid) AS (
                     SELECT parent_tag_id FROM tag_parents WHERE child_tag_id = ?1
                     UNION
                     SELECT tp.parent_tag_id FROM tag_parents tp JOIN anc ON tp.child_tag_id = anc.tid
                 )
                 SELECT EXISTS(SELECT 1 FROM anc WHERE tid = ?2)",
                params![parent_tag_id, child_tag_id],
                |r| r.get(0),
            )?;
            if creates_cycle {
                return Err(CoreError::Validation(
                    "linking parent tag would create a cycle".into(),
                ));
            }
            vault.writer.execute(
                "INSERT OR IGNORE INTO tag_parents (child_tag_id, parent_tag_id) VALUES (?1, ?2)",
                params![child_tag_id, parent_tag_id],
            )?;
            let affected_entries = entries_with_tag_or_descendant(&vault.reader, child_tag_id)?;
            let followups = if affected_entries.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: affected_entries.clone(),
                })]
            };
            Ok((
                json!({ "child_tag_id": child_tag_id, "parent_tag_id": parent_tag_id }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                None,
            ))
        }
    }
}

pub fn query_tag(db: Option<&VaultDb>, q: TagQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        TagQuery::ListAll => {
            let mut stmt = vault.reader.prepare(
                "SELECT t.id, t.name, t.slug, t.group_id, t.color, t.icon, t.description,
                        (SELECT COUNT(*) FROM entry_tags et JOIN entries e ON e.id = et.entry_id WHERE et.tag_id = t.id AND e.deletion_date IS NULL)
                 FROM tags t
                 ORDER BY t.name",
            )?;
            let mut list: Vec<Value> = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "slug": r.get::<_, String>(2)?,
                        "group_id": r.get::<_, Option<String>>(3)?,
                        "color": r.get::<_, Option<String>>(4)?,
                        "icon": r.get::<_, Option<String>>(5)?,
                        "description": r.get::<_, String>(6)?,
                        "count": r.get::<_, i64>(7)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut alias_stmt = vault
                .reader
                .prepare("SELECT tag_id, alias FROM tag_aliases ORDER BY alias")?;
            let mut alias_map: std::collections::HashMap<i64, Vec<String>> = Default::default();
            for row in alias_stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
                let (tid, alias) = row?;
                alias_map.entry(tid).or_default().push(alias);
            }

            let mut parent_stmt = vault
                .reader
                .prepare("SELECT child_tag_id, parent_tag_id FROM tag_parents")?;
            let mut parent_map: std::collections::HashMap<i64, Vec<i64>> = Default::default();
            for row in parent_stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
                let (cid, pid) = row?;
                parent_map.entry(cid).or_default().push(pid);
            }

            for item in &mut list {
                if let Some(obj) = item.as_object_mut() {
                    let tid = obj.get("id").and_then(Value::as_i64).unwrap_or_default();
                    obj.insert("aliases".into(), json!(alias_map.remove(&tid).unwrap_or_default()));
                    obj.insert("parent_ids".into(), json!(parent_map.remove(&tid).unwrap_or_default()));
                }
            }
            Ok(Value::Array(list))
        }
        TagQuery::ListGroups => {
            let mut stmt = vault
                .reader
                .prepare("SELECT id, name, color, sort_order FROM tag_groups ORDER BY sort_order, name")?;
            let groups: Vec<Value> = stmt
                .query_map([], |r| {
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "color": r.get::<_, String>(2)?,
                        "sort_order": r.get::<_, i64>(3)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(groups))
        }
    }
}

fn ensure_tag_exists(conn: &rusqlite::Connection, tag_id: i64) -> Result<(), CoreError> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM tags WHERE id = ?1)",
        params![tag_id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(CoreError::NotFound(format!("tag {tag_id} not found")));
    }
    Ok(())
}

fn entries_with_tag_or_descendant(
    conn: &rusqlite::Connection,
    tag_id: i64,
) -> Result<Vec<i64>, CoreError> {
    let mut stmt = conn.prepare(
        "WITH RECURSIVE desc(tid) AS (
             SELECT ?1
             UNION
             SELECT tp.child_tag_id FROM tag_parents tp JOIN desc d ON tp.parent_tag_id = d.tid
         )
         SELECT DISTINCT et.entry_id FROM entry_tags et JOIN desc d ON et.tag_id = d.tid",
    )?;
    let ids = stmt
        .query_map(params![tag_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}
