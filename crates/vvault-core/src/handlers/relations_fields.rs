use std::collections::{HashSet, VecDeque};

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
