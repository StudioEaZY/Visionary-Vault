use std::collections::{HashMap, HashSet, VecDeque};

use rusqlite::params;
use serde_json::{json, Value};

use crate::db::now_iso;
use crate::db::VaultDb;
use crate::handlers::entries::ensure_entry_exists;
use crate::handlers::HandlerResult;
use crate::messages::{
    FieldAction, FieldQuery, InternalAction, RelationAction, RelationQuery, StateDelta, VaultMessage,
};
use crate::CoreError;

const VALID_FIELD_TYPES: [&str; 7] = [
    "text",
    "multiline",
    "dropdown",
    "number",
    "date",
    "url",
    "boolean",
];

pub fn handle_relation_action(db: &mut Option<VaultDb>, action: RelationAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        RelationAction::Add {
            subject_kind,
            subject_id,
            predicate,
            object_kind,
            object_id,
        } => {
            if predicate.trim().is_empty() {
                return Err(CoreError::Validation("predicate cannot be empty".into()));
            }
            let now = now_iso();
            vault.writer.execute(
                "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    subject_kind.trim(),
                    subject_id.trim(),
                    predicate.trim(),
                    object_kind.trim(),
                    object_id.trim(),
                    now
                ],
            )?;
            let relation_id = vault.writer.last_insert_rowid();
            let mut updated = Vec::new();
            if subject_kind == "entry" {
                if let Ok(eid) = subject_id.parse::<i64>() {
                    updated.push(eid);
                }
            }
            Ok((
                json!({
                    "relation_id": relation_id,
                    "subject_kind": subject_kind.trim(),
                    "subject_id": subject_id.trim(),
                    "predicate": predicate.trim(),
                    "object_kind": object_kind.trim(),
                    "object_id": object_id.trim(),
                }),
                StateDelta {
                    updated_entry_ids: updated,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RelationAction::Remove { relation_id } => {
            let affected = vault.writer.execute(
                "DELETE FROM relations WHERE id = ?1",
                params![relation_id],
            )?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("relation {relation_id} not found")));
            }
            Ok((
                json!({ "removed_relation_id": relation_id }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
    }
}

pub fn query_relation(db: Option<&VaultDb>, q: RelationQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        RelationQuery::ListForSubject {
            subject_kind,
            subject_id,
        } => {
            let mut stmt = vault.reader.prepare(
                "SELECT id, subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at
                 FROM relations
                 WHERE subject_kind = ?1 AND subject_id = ?2
                 ORDER BY id",
            )?;
            let list: Vec<Value> = stmt
                .query_map(params![subject_kind, subject_id], |r| {
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "subject_kind": r.get::<_, String>(1)?,
                        "subject_id": r.get::<_, String>(2)?,
                        "predicate": r.get::<_, String>(3)?,
                        "object_kind": r.get::<_, String>(4)?,
                        "object_id": r.get::<_, String>(5)?,
                        "metadata_json": r.get::<_, String>(6)?,
                        "created_at": r.get::<_, String>(7)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(list))
        }
        RelationQuery::GraphNeighborhood {
            center_kind,
            center_id,
            depth,
        } => {
            let max_depth = depth.min(4);
            let mut visited: HashSet<(String, String)> = HashSet::new();
            let mut frontier: VecDeque<(String, String, u8)> = VecDeque::new();
            let mut edge_ids: HashSet<i64> = HashSet::new();
            let mut edges: Vec<Value> = Vec::new();

            let start = (center_kind, center_id);
            visited.insert(start.clone());
            frontier.push_back((start.0, start.1, 0));

            let mut stmt = vault.reader.prepare(
                "SELECT id, subject_kind, subject_id, predicate, object_kind, object_id
                 FROM relations
                 WHERE (subject_kind = ?1 AND subject_id = ?2)
                    OR (object_kind = ?1 AND object_id = ?2)",
            )?;

            while let Some((kind, id, d)) = frontier.pop_front() {
                if d >= max_depth {
                    continue;
                }
                let rows = stmt.query_map(params![kind, id], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                    ))
                })?;
                for row in rows {
                    let (rid, sk, sid, pred, ok, oid) = row?;
                    if edge_ids.insert(rid) {
                        edges.push(json!({
                            "id": rid,
                            "subject": format!("{sk}:{sid}"),
                            "predicate": pred,
                            "object": format!("{ok}:{oid}"),
                        }));
                    }
                    for next in [(sk, sid), (ok, oid)] {
                        if visited.insert(next.clone()) {
                            frontier.push_back((next.0, next.1, d + 1));
                        }
                    }
                }
            }

            let nodes: Vec<Value> = visited
                .into_iter()
                .map(|(k, id)| json!({ "key": format!("{k}:{id}"), "kind": k, "id": id }))
                .collect();

            Ok(json!({ "nodes": nodes, "edges": edges }))
        }
        RelationQuery::GraphOverview { limit, max_degree } => {
            let max_nodes = limit.unwrap_or(280).clamp(10, 800) as usize;

            // Load all relations once and compute undirected entry degree map.
            let mut rel_stmt = vault.reader.prepare(
                "SELECT id, subject_kind, subject_id, predicate, object_kind, object_id
                 FROM relations
                 ORDER BY id",
            )?;
            let all_rels: Vec<(i64, String, String, String, String, String)> = rel_stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut degree_by_key: HashMap<String, usize> = HashMap::new();
            let edge_count = all_rels.len();
            for (_, sk, sid, _, ok, oid) in &all_rels {
                *degree_by_key.entry(format!("{sk}:{sid}")).or_insert(0) += 1;
                *degree_by_key.entry(format!("{ok}:{oid}")).or_insert(0) += 1;
            }

            // Load active entries with thumbnail key and primary palette color.
            let mut ent_stmt = vault.reader.prepare(
                "SELECT e.id, e.title, e.filename, e.ext,
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        (SELECT ep.hex FROM entry_palettes ep WHERE ep.entry_id = e.id ORDER BY ep.rank ASC LIMIT 1)
                 FROM entries e
                 WHERE e.deletion_date IS NULL
                 ORDER BY e.id DESC",
            )?;
            type EntryRow = (i64, String, String, String, String, Option<String>);
            let entries: Vec<EntryRow> = ent_stmt
                .query_map([], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let total_entries = entries.len();
            let mut orphan_count = 0usize;
            let mut low_degree_count = 0usize;
            let mut connected_count = 0usize;

            let mut scored_entries: Vec<(usize, EntryRow)> = Vec::with_capacity(entries.len());
            for row in entries {
                let key = format!("entry:{}", row.0);
                let deg = degree_by_key.get(&key).copied().unwrap_or(0);
                if deg == 0 {
                    orphan_count += 1;
                } else {
                    connected_count += 1;
                    if deg <= 2 {
                        low_degree_count += 1;
                    }
                }
                if let Some(md) = max_degree {
                    if deg > md as usize {
                        continue;
                    }
                }
                scored_entries.push((deg, row));
            }

            // Put connected entries first so clusters always appear even under a node cap.
            scored_entries.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.0.cmp(&a.1.0)));

            let mut included_keys: HashSet<String> = HashSet::new();
            let mut nodes: Vec<Value> = Vec::new();
            for (deg, (eid, title, filename, ext, thumb_key, color)) in
                scored_entries.into_iter().take(max_nodes)
            {
                let key = format!("entry:{eid}");
                included_keys.insert(key.clone());
                let display_label = if !title.trim().is_empty() {
                    title
                } else {
                    filename
                };
                nodes.push(json!({
                    "key": key,
                    "kind": "entry",
                    "id": eid.to_string(),
                    "label": display_label,
                    "ext": ext,
                    "thumb_key": thumb_key,
                    "color": color,
                    "degree": deg,
                }));
            }

            // Include edges touching at least one included entry, pulling in neighbor nodes (tags/folders/entries).
            let mut edges: Vec<Value> = Vec::new();
            let mut extra_keys: HashMap<String, (String, String)> = HashMap::new();
            for (rid, sk, sid, pred, ok, oid) in all_rels {
                let s_key = format!("{sk}:{sid}");
                let o_key = format!("{ok}:{oid}");
                let s_in = included_keys.contains(&s_key);
                let o_in = included_keys.contains(&o_key);
                if !s_in && !o_in {
                    continue;
                }
                if !s_in {
                    extra_keys.entry(s_key.clone()).or_insert((sk, sid));
                }
                if !o_in {
                    extra_keys.entry(o_key.clone()).or_insert((ok, oid));
                }
                edges.push(json!({
                    "id": rid,
                    "subject": s_key,
                    "predicate": pred,
                    "object": o_key,
                }));
            }

            for (key, (kind, id)) in extra_keys {
                let deg = degree_by_key.get(&key).copied().unwrap_or(1);
                let label: String = match kind.as_str() {
                    "tag" => id
                        .parse::<i64>()
                        .ok()
                        .and_then(|tid| {
                            vault
                                .reader
                                .query_row("SELECT name FROM tags WHERE id = ?1", params![tid], |r| r.get(0))
                                .ok()
                        })
                        .unwrap_or_else(|| format!("tag:{id}")),
                    "folder" => vault
                        .reader
                        .query_row("SELECT name FROM folders WHERE id = ?1", params![id], |r| r.get(0))
                        .ok()
                        .unwrap_or_else(|| format!("folder:{id}")),
                    "entry" => id
                        .parse::<i64>()
                        .ok()
                        .and_then(|eid| {
                            vault
                                .reader
                                .query_row("SELECT COALESCE(NULLIF(title, ''), filename) FROM entries WHERE id = ?1", params![eid], |r| r.get(0))
                                .ok()
                        })
                        .unwrap_or_else(|| format!("entry:{id}")),
                    _ => format!("{kind}:{id}"),
                };
                nodes.push(json!({
                    "key": key,
                    "kind": kind,
                    "id": id,
                    "label": label,
                    "degree": deg,
                }));
            }

            Ok(json!({
                "nodes": nodes,
                "edges": edges,
                "total_entries": total_entries,
                "connected_count": connected_count,
                "orphan_count": orphan_count,
                "low_degree_count": low_degree_count,
                "edge_count": edge_count,
                "truncated": total_entries > max_nodes && max_degree.is_none(),
            }))
        }
    }
}

pub fn handle_field_action(db: &mut Option<VaultDb>, action: FieldAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        FieldAction::Define {
            key,
            label,
            field_type,
            options,
            searchable,
        } => {
            let clean_key = key.trim();
            let clean_type = field_type.trim().to_ascii_lowercase();
            if clean_key.is_empty() || label.trim().is_empty() {
                return Err(CoreError::Validation("field key and label cannot be empty".into()));
            }
            if !VALID_FIELD_TYPES.contains(&clean_type.as_str()) {
                return Err(CoreError::Validation(format!(
                    "unsupported field_type '{field_type}' (valid: {})",
                    VALID_FIELD_TYPES.join(", ")
                )));
            }
            let opts_json = serde_json::to_string(&options)?;
            vault.writer.execute(
                "INSERT INTO field_defs (key, label, field_type, options_json, searchable)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![clean_key, label.trim(), clean_type, opts_json, i64::from(searchable)],
            )?;
            let field_id = vault.writer.last_insert_rowid();
            Ok((
                json!({
                    "field_id": field_id,
                    "key": clean_key,
                    "label": label.trim(),
                    "field_type": clean_type,
                    "options": options,
                    "searchable": searchable,
                }),
                StateDelta {
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FieldAction::Update {
            field_id,
            label,
            options,
        } => {
            let (cur_label, cur_opts): (String, String) = vault
                .reader
                .query_row(
                    "SELECT label, options_json FROM field_defs WHERE id = ?1",
                    params![field_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("field_def {field_id} not found")))?;
            let next_label = label.unwrap_or(cur_label);
            let next_opts = match options {
                Some(v) => serde_json::to_string(&v)?,
                None => cur_opts,
            };
            vault.writer.execute(
                "UPDATE field_defs SET label = ?1, options_json = ?2 WHERE id = ?3",
                params![next_label.trim(), next_opts, field_id],
            )?;
            Ok((
                json!({ "field_id": field_id, "label": next_label.trim() }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        FieldAction::Delete { field_id } => {
            let mut stmt = vault
                .reader
                .prepare("SELECT entry_id FROM entry_fields WHERE field_def_id = ?1")?;
            let affected_entries: Vec<i64> = stmt
                .query_map(params![field_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);

            let deleted = vault
                .writer
                .execute("DELETE FROM field_defs WHERE id = ?1", params![field_id])?;
            if deleted == 0 {
                return Err(CoreError::NotFound(format!("field_def {field_id} not found")));
            }
            let followups = affected_entries
                .iter()
                .map(|&entry_id| VaultMessage::Internal(InternalAction::RefreshFts { entry_id }))
                .collect();
            Ok((
                json!({ "deleted_field_id": field_id }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
                None,
            ))
        }
        FieldAction::SetValue {
            entry_id,
            field_id,
            value,
        } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let (field_type, opts_json): (String, String) = vault
                .reader
                .query_row(
                    "SELECT field_type, options_json FROM field_defs WHERE id = ?1",
                    params![field_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("field_def {field_id} not found")))?;

            if field_type == "dropdown" {
                let allowed: Vec<String> = serde_json::from_str(&opts_json).unwrap_or_default();
                let selected = value.as_str().ok_or_else(|| {
                    CoreError::Validation("dropdown field value must be a string".into())
                })?;
                if !allowed.is_empty() && !allowed.iter().any(|o| o == selected) {
                    return Err(CoreError::Validation(format!(
                        "value '{selected}' is not in dropdown options"
                    )));
                }
            } else if field_type == "number" && !value.is_number() {
                return Err(CoreError::Validation("number field value must be numeric".into()));
            } else if field_type == "boolean" && !value.is_boolean() {
                return Err(CoreError::Validation("boolean field value must be boolean".into()));
            }

            let val_json = serde_json::to_string(&value)?;
            let now = now_iso();
            vault.writer.execute(
                "INSERT INTO entry_fields (entry_id, field_def_id, value_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(entry_id, field_def_id)
                 DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![entry_id, field_id, val_json, now],
            )?;

            Ok((
                json!({ "entry_id": entry_id, "field_id": field_id, "value": value }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
                None,
            ))
        }
    }
}

pub fn query_field(db: Option<&VaultDb>, q: FieldQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        FieldQuery::ListDefs => {
            let mut stmt = vault.reader.prepare(
                "SELECT id, key, label, field_type, options_json, searchable, sort_order
                 FROM field_defs
                 ORDER BY sort_order, label",
            )?;
            let defs: Vec<Value> = stmt
                .query_map([], |r| {
                    let opts_raw: String = r.get(4)?;
                    let opts: Vec<String> = serde_json::from_str(&opts_raw).unwrap_or_default();
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "key": r.get::<_, String>(1)?,
                        "label": r.get::<_, String>(2)?,
                        "field_type": r.get::<_, String>(3)?,
                        "options": opts,
                        "searchable": r.get::<_, i64>(5)? != 0,
                        "sort_order": r.get::<_, i64>(6)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(defs))
        }
    }
}
