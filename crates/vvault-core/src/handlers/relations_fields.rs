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

const VALID_FIELD_TYPES: [&str; 8] = [
    "text",
    "multiline",
    "dropdown",
    "number",
    "date",
    "url",
    "boolean",
    "rating",
];

/// Normalizes any explicit relation predicate into one of the 3 concrete user-facing kinds.
/// Preserves backward compatibility with legacy predicates (`inspired_by`, `variant_of`, `same_source`).
pub fn normalize_relation_kind(predicate: &str) -> &'static str {
    match predicate.trim().to_ascii_lowercase().as_str() {
        "sequence_next" | "sequence" | "next_in_sequence" => "sequence",
        "derived_from" | "variant_of" | "same_source" | "source_of" => "source_variant",
        _ => "reference",
    }
}

fn serialize_relation_meta(meta: Option<&Value>) -> String {
    match meta {
        Some(v) if !v.is_null() => serde_json::to_string(v).unwrap_or_else(|_| "{}".into()),
        _ => "{}".into(),
    }
}

pub fn handle_relation_action(db: &mut Option<VaultDb>, action: RelationAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        RelationAction::Add {
            subject_kind,
            subject_id,
            predicate,
            object_kind,
            object_id,
            metadata_json,
        } => {
            if predicate.trim().is_empty() {
                return Err(CoreError::Validation("predicate cannot be empty".into()));
            }
            let now = now_iso();
            let meta_str = serialize_relation_meta(metadata_json.as_ref());
            let clean_pred = predicate.trim();
            vault.writer.execute(
                "INSERT INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(subject_kind, subject_id, predicate, object_kind, object_id)
                 DO UPDATE SET metadata_json = CASE WHEN excluded.metadata_json != '{}' THEN excluded.metadata_json ELSE relations.metadata_json END",
                params![
                    subject_kind.trim(),
                    subject_id.trim(),
                    clean_pred,
                    object_kind.trim(),
                    object_id.trim(),
                    meta_str,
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
            if object_kind == "entry" {
                if let Ok(eid) = object_id.parse::<i64>() {
                    if !updated.contains(&eid) {
                        updated.push(eid);
                    }
                }
            }
            Ok((
                json!({
                    "relation_id": relation_id,
                    "subject_kind": subject_kind.trim(),
                    "subject_id": subject_id.trim(),
                    "predicate": clean_pred,
                    "relation_kind": normalize_relation_kind(clean_pred),
                    "object_kind": object_kind.trim(),
                    "object_id": object_id.trim(),
                    "metadata_json": meta_str,
                }),
                StateDelta {
                    updated_entry_ids: updated,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RelationAction::AddBatch {
            subject_ids,
            predicate,
            object_ids,
            metadata_json,
        } => {
            let clean_pred = predicate.trim();
            if clean_pred.is_empty() {
                return Err(CoreError::Validation("predicate cannot be empty".into()));
            }
            let meta_str = serialize_relation_meta(metadata_json.as_ref());
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut added_count = 0usize;
            let mut updated_ids: HashSet<i64> = HashSet::new();
            for &sid in &subject_ids {
                for &oid in &object_ids {
                    if sid == oid {
                        continue;
                    }
                    let changed = tx.execute(
                        "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
                         VALUES ('entry', ?1, ?2, 'entry', ?3, ?4, ?5)",
                        params![sid.to_string(), clean_pred, oid.to_string(), meta_str, now],
                    )?;
                    if changed > 0 {
                        added_count += 1;
                    }
                    updated_ids.insert(sid);
                    updated_ids.insert(oid);
                }
            }
            tx.commit()?;
            Ok((
                json!({
                    "added_count": added_count,
                    "predicate": clean_pred,
                    "relation_kind": normalize_relation_kind(clean_pred),
                }),
                StateDelta {
                    updated_entry_ids: updated_ids.into_iter().collect(),
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        RelationAction::ChainSequence {
            entry_ids,
            label,
            replace_existing,
        } => {
            let mut deduped: Vec<i64> = Vec::with_capacity(entry_ids.len());
            let mut seen: HashSet<i64> = HashSet::new();
            for eid in entry_ids {
                if seen.insert(eid) {
                    deduped.push(eid);
                }
            }
            if deduped.len() < 2 {
                return Err(CoreError::Validation(
                    "sequence requires at least 2 distinct entries".into(),
                ));
            }
            let now = now_iso();
            let meta_val = match label.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                Some(l) => json!({ "label": l }),
                None => json!({}),
            };
            let meta_str = serde_json::to_string(&meta_val).unwrap_or_else(|_| "{}".into());
            let tx = vault.writer.transaction()?;
            if replace_existing.unwrap_or(false) {
                for &eid in &deduped {
                    let s = eid.to_string();
                    tx.execute(
                        "DELETE FROM relations
                         WHERE predicate = 'sequence_next'
                           AND subject_kind = 'entry' AND object_kind = 'entry'
                           AND (subject_id = ?1 OR object_id = ?1)",
                        params![s],
                    )?;
                }
            }
            let mut added_count = 0usize;
            for pair in deduped.windows(2) {
                let from = pair[0];
                let to = pair[1];
                let changed = tx.execute(
                    "INSERT INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
                     VALUES ('entry', ?1, 'sequence_next', 'entry', ?2, ?3, ?4)
                     ON CONFLICT(subject_kind, subject_id, predicate, object_kind, object_id)
                     DO UPDATE SET metadata_json = CASE WHEN excluded.metadata_json != '{}' THEN excluded.metadata_json ELSE relations.metadata_json END",
                    params![from.to_string(), to.to_string(), meta_str, now],
                )?;
                if changed > 0 {
                    added_count += 1;
                }
            }
            tx.commit()?;
            Ok((
                json!({
                    "chained_count": added_count,
                    "entry_ids": deduped,
                    "label": meta_val.get("label").cloned().unwrap_or(Value::Null),
                }),
                StateDelta {
                    updated_entry_ids: deduped,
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
        RelationAction::PortImplicit { entry_id, limit } => {
            let candidates = detect_portable_relations(&vault.reader, entry_id)?;
            let max_port = limit.unwrap_or(100).clamp(1, 500) as usize;
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut ported = 0usize;
            let mut updated_ids: HashSet<i64> = HashSet::new();
            for c in candidates.into_iter().take(max_port) {
                let inserted = tx.execute(
                    "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
                     VALUES ('entry', ?1, ?2, 'entry', ?3, ?4, ?5)",
                    params![
                        c.from_id.to_string(),
                        c.predicate,
                        c.to_id.to_string(),
                        json!({ "ported_reason": c.reason }).to_string(),
                        now
                    ],
                )?;
                if inserted > 0 {
                    ported += 1;
                    updated_ids.insert(c.from_id);
                    updated_ids.insert(c.to_id);
                }
            }
            tx.commit()?;
            Ok((
                json!({ "ported_count": ported }),
                StateDelta {
                    updated_entry_ids: updated_ids.into_iter().collect(),
                    ..Default::default()
                },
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
                    let pred: String = r.get(3)?;
                    Ok(json!({
                        "id": r.get::<_, i64>(0)?,
                        "subject_kind": r.get::<_, String>(1)?,
                        "subject_id": r.get::<_, String>(2)?,
                        "predicate": pred,
                        "relation_kind": normalize_relation_kind(&pred),
                        "object_kind": r.get::<_, String>(4)?,
                        "object_id": r.get::<_, String>(5)?,
                        "metadata_json": r.get::<_, String>(6)?,
                        "created_at": r.get::<_, String>(7)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(list))
        }
        RelationQuery::GetSequence { entry_id } => {
            let mut prev_map: HashMap<i64, i64> = HashMap::new();
            let mut next_map: HashMap<i64, i64> = HashMap::new();
            let mut seq_label: Option<String> = None;
            {
                let mut stmt = vault.reader.prepare(
                    "SELECT subject_id, object_id, metadata_json
                     FROM relations
                     WHERE predicate = 'sequence_next'
                       AND subject_kind = 'entry' AND object_kind = 'entry'
                     ORDER BY id ASC",
                )?;
                let rows = stmt.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?;
                for (s, o, m) in rows.flatten() {
                    if let (Ok(from), Ok(to)) = (s.parse::<i64>(), o.parse::<i64>()) {
                        if from == to {
                            continue;
                        }
                        next_map.entry(from).or_insert(to);
                        prev_map.entry(to).or_insert(from);
                        if seq_label.is_none() && (from == entry_id || to == entry_id) {
                            if let Ok(v) = serde_json::from_str::<Value>(&m) {
                                if let Some(l) = v.get("label").and_then(Value::as_str) {
                                    if !l.trim().is_empty() {
                                        seq_label = Some(l.trim().to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if !next_map.contains_key(&entry_id) && !prev_map.contains_key(&entry_id) {
                return Ok(json!({
                    "label": Value::Null,
                    "current_index": 0,
                    "items": [],
                }));
            }

            // Walk backward to the head with cycle protection
            let mut head = entry_id;
            let mut back_seen: HashSet<i64> = HashSet::new();
            back_seen.insert(head);
            while let Some(&p) = prev_map.get(&head) {
                if !back_seen.insert(p) {
                    break;
                }
                head = p;
            }

            // Walk forward to collect ordered chain with cycle protection
            let mut ordered: Vec<i64> = Vec::new();
            let mut fwd_seen: HashSet<i64> = HashSet::new();
            let mut cur = head;
            while fwd_seen.insert(cur) {
                ordered.push(cur);
                match next_map.get(&cur) {
                    Some(&nxt) => cur = nxt,
                    None => break,
                }
            }
            if !ordered.contains(&entry_id) {
                ordered.push(entry_id);
            }

            let mut items: Vec<Value> = Vec::with_capacity(ordered.len());
            let mut current_index = 0usize;
            for (idx, eid) in ordered.iter().enumerate() {
                if *eid == entry_id {
                    current_index = idx;
                }
                let info = vault
                    .reader
                    .query_row(
                        "SELECT COALESCE(NULLIF(title, ''), filename), ext FROM entries WHERE id = ?1",
                        params![eid],
                        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                    )
                    .unwrap_or_else(|_| (format!("Asset #{eid}"), String::new()));
                items.push(json!({
                    "id": eid,
                    "title": info.0,
                    "ext": info.1,
                }));
            }

            Ok(json!({
                "label": seq_label,
                "current_index": current_index,
                "items": items,
            }))
        }
        RelationQuery::GraphNeighborhood {
            center_kind,
            center_id,
            depth,
            layers,
        } => {
            let active_layers = parse_graph_layers(&layers);
            let max_depth = depth.min(4);
            let mut visited: HashSet<(String, String)> = HashSet::new();
            let mut frontier: VecDeque<(String, String, u8)> = VecDeque::new();
            let mut edge_ids: HashSet<i64> = HashSet::new();
            let mut edges: Vec<Value> = Vec::new();
            let mut synth_id: i64 = -1;

            let start = (center_kind.clone(), center_id.clone());
            visited.insert(start.clone());
            frontier.push_back((start.0, start.1, 0));

            if active_layers.contains("explicit") {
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
                            let rkind = normalize_relation_kind(&pred);
                            edges.push(json!({
                                "id": rid,
                                "subject": format!("{sk}:{sid}"),
                                "predicate": pred,
                                "relation_kind": rkind,
                                "object": format!("{ok}:{oid}"),
                                "layer": "explicit",
                                "implicit": false,
                            }));
                        }
                        for next in [(sk, sid), (ok, oid)] {
                            if visited.insert(next.clone()) {
                                frontier.push_back((next.0, next.1, d + 1));
                            }
                        }
                    }
                }
            }

            if center_kind == "entry" {
                if let Ok(eid) = center_id.parse::<i64>() {
                    if active_layers.contains("tags") {
                        let mut stmt = vault.reader.prepare(
                            "SELECT t.id FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 LIMIT 20",
                        )?;
                        for tid in stmt.query_map(params![eid], |r| r.get::<_, i64>(0))?.flatten() {
                            let tid_s = tid.to_string();
                            visited.insert(("tag".into(), tid_s.clone()));
                            edges.push(json!({
                                "id": synth_id,
                                "subject": format!("entry:{eid}"),
                                "predicate": "has_tag",
                                "object": format!("tag:{tid_s}"),
                                "layer": "tags",
                                "implicit": true,
                            }));
                            synth_id -= 1;
                        }
                    }
                    if active_layers.contains("folders") {
                        let mut stmt = vault.reader.prepare(
                            "SELECT f.id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL LIMIT 16",
                        )?;
                        for fid in stmt.query_map(params![eid], |r| r.get::<_, String>(0))?.flatten() {
                            visited.insert(("folder".into(), fid.clone()));
                            edges.push(json!({
                                "id": synth_id,
                                "subject": format!("entry:{eid}"),
                                "predicate": "in_folder",
                                "object": format!("folder:{fid}"),
                                "layer": "folders",
                                "implicit": true,
                            }));
                            synth_id -= 1;
                        }
                    }
                    if active_layers.contains("colors") {
                        if let Ok(hex) = vault.reader.query_row(
                            "SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank ASC LIMIT 1",
                            params![eid],
                            |r| r.get::<_, String>(0),
                        ) {
                            visited.insert(("color".into(), hex.clone()));
                            edges.push(json!({
                                "id": synth_id,
                                "subject": format!("entry:{eid}"),
                                "predicate": "dominant_color",
                                "object": format!("color:{hex}"),
                                "layer": "colors",
                                "implicit": true,
                            }));
                            synth_id -= 1;
                        }
                    }
                    if active_layers.contains("domains") {
                        let mut stmt = vault.reader.prepare(
                            "SELECT url FROM entry_links WHERE entry_id = ?1 LIMIT 10",
                        )?;
                        let mut seen_hosts = HashSet::new();
                        for url in stmt.query_map(params![eid], |r| r.get::<_, String>(0))?.flatten() {
                            if let Some(host) = extract_url_host(&url) {
                                if seen_hosts.insert(host.clone()) {
                                    visited.insert(("domain".into(), host.clone()));
                                    edges.push(json!({
                                        "id": synth_id,
                                        "subject": format!("entry:{eid}"),
                                        "predicate": "from_domain",
                                        "object": format!("domain:{host}"),
                                        "layer": "domains",
                                        "implicit": true,
                                    }));
                                    synth_id -= 1;
                                }
                            }
                        }
                    }
                }
            }

            let nodes: Vec<Value> = visited
                .into_iter()
                .map(|(k, id)| {
                    let label = resolve_node_label(&vault.reader, &k, &id);
                    let color = if k == "color" { Some(id.clone()) } else { None };
                    json!({
                        "key": format!("{k}:{id}"),
                        "kind": k,
                        "id": id,
                        "label": label,
                        "color": color,
                    })
                })
                .collect();

            Ok(json!({ "nodes": nodes, "edges": edges, "layers": active_layers.into_iter().collect::<Vec<_>>() }))
        }
        RelationQuery::DetectPortable { entry_id } => {
            let candidates = detect_portable_relations(&vault.reader, entry_id)?;
            let preview: Vec<Value> = candidates
                .iter()
                .take(40)
                .map(|c| {
                    json!({
                        "from_id": c.from_id,
                        "to_id": c.to_id,
                        "predicate": c.predicate,
                        "reason": c.reason,
                    })
                })
                .collect();
            Ok(json!({
                "portable_count": candidates.len(),
                "preview": preview,
            }))
        }
        RelationQuery::GraphOverview {
            limit,
            max_degree,
            layers,
        } => {
            let active_layers = parse_graph_layers(&layers);
            let max_nodes = limit.unwrap_or(280).clamp(10, 800) as usize;

            // Load explicit relations if layer enabled
            let all_rels: Vec<(i64, String, String, String, String, String)> =
                if active_layers.contains("explicit") {
                    let mut rel_stmt = vault.reader.prepare(
                        "SELECT id, subject_kind, subject_id, predicate, object_kind, object_id
                         FROM relations
                         ORDER BY id",
                    )?;
                    let list = rel_stmt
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
                    list
                } else {
                    vec![]
                };

            let mut degree_by_key: HashMap<String, usize> = HashMap::new();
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
            let mut included_entry_ids: Vec<i64> = Vec::new();
            let mut primary_color_by_entry: HashMap<i64, String> = HashMap::new();
            let mut nodes: Vec<Value> = Vec::new();
            for (deg, (eid, title, filename, ext, thumb_key, color)) in
                scored_entries.into_iter().take(max_nodes)
            {
                let key = format!("entry:{eid}");
                included_keys.insert(key.clone());
                included_entry_ids.push(eid);
                if let Some(ref c) = color {
                    primary_color_by_entry.insert(eid, c.clone());
                }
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
                let rkind = normalize_relation_kind(&pred);
                edges.push(json!({
                    "id": rid,
                    "subject": s_key,
                    "predicate": pred,
                    "relation_kind": rkind,
                    "object": o_key,
                    "layer": "explicit",
                    "implicit": false,
                }));
            }

            let mut synth_id: i64 = -1;
            let included_set: HashSet<i64> = included_entry_ids.iter().copied().collect();

            // Implicit layer: shared tags
            if active_layers.contains("tags") && !included_set.is_empty() {
                let mut stmt = vault.reader.prepare(
                    "SELECT et.entry_id, et.tag_id FROM entry_tags et ORDER BY et.tag_id LIMIT 1500",
                )?;
                for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))?.flatten() {
                    if !included_set.contains(&row.0) {
                        continue;
                    }
                    let tkey = format!("tag:{}", row.1);
                    let ekey = format!("entry:{}", row.0);
                    extra_keys.entry(tkey.clone()).or_insert(("tag".into(), row.1.to_string()));
                    *degree_by_key.entry(ekey.clone()).or_insert(0) += 1;
                    *degree_by_key.entry(tkey.clone()).or_insert(0) += 1;
                    edges.push(json!({
                        "id": synth_id,
                        "subject": ekey,
                        "predicate": "has_tag",
                        "object": tkey,
                        "layer": "tags",
                        "implicit": true,
                    }));
                    synth_id -= 1;
                }
            }

            // Implicit layer: folders
            if active_layers.contains("folders") && !included_set.is_empty() {
                let mut stmt = vault.reader.prepare(
                    "SELECT ef.entry_id, ef.folder_id
                     FROM entry_folders ef
                     JOIN folders f ON f.id = ef.folder_id
                     WHERE f.deletion_date IS NULL
                     LIMIT 1500",
                )?;
                for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.flatten() {
                    if !included_set.contains(&row.0) {
                        continue;
                    }
                    let fkey = format!("folder:{}", row.1);
                    let ekey = format!("entry:{}", row.0);
                    extra_keys.entry(fkey.clone()).or_insert(("folder".into(), row.1));
                    *degree_by_key.entry(ekey.clone()).or_insert(0) += 1;
                    *degree_by_key.entry(fkey.clone()).or_insert(0) += 1;
                    edges.push(json!({
                        "id": synth_id,
                        "subject": ekey,
                        "predicate": "in_folder",
                        "object": fkey,
                        "layer": "folders",
                        "implicit": true,
                    }));
                    synth_id -= 1;
                }
            }

            // Implicit layer: dominant palette colors shared by 2+ included entries
            if active_layers.contains("colors") && !primary_color_by_entry.is_empty() {
                let mut by_hex: HashMap<String, Vec<i64>> = HashMap::new();
                for (eid, hex) in &primary_color_by_entry {
                    by_hex.entry(hex.to_ascii_lowercase()).or_default().push(*eid);
                }
                for (hex, eids) in by_hex {
                    if eids.len() < 2 {
                        continue;
                    }
                    let ckey = format!("color:{hex}");
                    extra_keys.entry(ckey.clone()).or_insert(("color".into(), hex.clone()));
                    for eid in eids.into_iter().take(40) {
                        let ekey = format!("entry:{eid}");
                        *degree_by_key.entry(ekey.clone()).or_insert(0) += 1;
                        *degree_by_key.entry(ckey.clone()).or_insert(0) += 1;
                        edges.push(json!({
                            "id": synth_id,
                            "subject": ekey,
                            "predicate": "dominant_color",
                            "object": ckey,
                            "layer": "colors",
                            "implicit": true,
                        }));
                        synth_id -= 1;
                    }
                }
            }

            // Implicit layer: shared link domains
            if active_layers.contains("domains") && !included_set.is_empty() {
                let mut stmt = vault.reader.prepare(
                    "SELECT entry_id, url FROM entry_links LIMIT 1500",
                )?;
                let mut by_host: HashMap<String, Vec<i64>> = HashMap::new();
                for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?.flatten() {
                    if !included_set.contains(&row.0) {
                        continue;
                    }
                    if let Some(host) = extract_url_host(&row.1) {
                        let list = by_host.entry(host).or_default();
                        if !list.contains(&row.0) {
                            list.push(row.0);
                        }
                    }
                }
                for (host, eids) in by_host {
                    let dkey = format!("domain:{host}");
                    extra_keys.entry(dkey.clone()).or_insert(("domain".into(), host));
                    for eid in eids.into_iter().take(40) {
                        let ekey = format!("entry:{eid}");
                        *degree_by_key.entry(ekey.clone()).or_insert(0) += 1;
                        *degree_by_key.entry(dkey.clone()).or_insert(0) += 1;
                        edges.push(json!({
                            "id": synth_id,
                            "subject": ekey,
                            "predicate": "from_domain",
                            "object": dkey,
                            "layer": "domains",
                            "implicit": true,
                        }));
                        synth_id -= 1;
                    }
                }
            }

            // Refresh entry node degrees & recompute orphan/connected stats with active layers
            let mut new_connected = 0usize;
            let mut new_orphan = 0usize;
            let mut new_low = 0usize;
            for node in &mut nodes {
                if let Some(k) = node.get("key").and_then(Value::as_str) {
                    let deg = degree_by_key.get(k).copied().unwrap_or(0);
                    if deg == 0 {
                        new_orphan += 1;
                    } else {
                        new_connected += 1;
                        if deg <= 2 {
                            new_low += 1;
                        }
                    }
                    if let Some(obj) = node.as_object_mut() {
                        obj.insert("degree".into(), Value::from(deg));
                    }
                }
            }
            if active_layers.len() > 1 || !active_layers.contains("explicit") {
                connected_count = new_connected;
                orphan_count = new_orphan;
                low_degree_count = new_low;
            }

            for (key, (kind, id)) in extra_keys {
                let deg = degree_by_key.get(&key).copied().unwrap_or(1);
                let label = resolve_node_label(&vault.reader, &kind, &id);
                let color = if kind == "color" { Some(id.clone()) } else { None };
                nodes.push(json!({
                    "key": key,
                    "kind": kind,
                    "id": id,
                    "label": label,
                    "color": color,
                    "degree": deg,
                }));
            }

            let final_edge_count = edges.len();
            Ok(json!({
                "nodes": nodes,
                "edges": edges,
                "total_entries": total_entries,
                "connected_count": connected_count,
                "orphan_count": orphan_count,
                "low_degree_count": low_degree_count,
                "edge_count": final_edge_count,
                "layers": active_layers.into_iter().collect::<Vec<_>>(),
                "truncated": total_entries > max_nodes && max_degree.is_none(),
            }))
        }
    }
}

struct PortableCandidate {
    from_id: i64,
    to_id: i64,
    predicate: &'static str,
    reason: String,
}

/// Detects ONLY verifiable implicit connections (shared exact URL, shared link domain,
/// or exact Eagle-style multi-folder membership with identical stem) that are not yet
/// stored in the `relations` table. Never invents speculative edges.
fn detect_portable_relations(
    conn: &rusqlite::Connection,
    focus_entry_id: Option<i64>,
) -> Result<Vec<PortableCandidate>, CoreError> {
    let mut existing: HashSet<(i64, i64)> = HashSet::new();
    if let Ok(mut stmt) = conn.prepare(
        "SELECT subject_id, object_id FROM relations WHERE subject_kind = 'entry' AND object_kind = 'entry'",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for (s, o) in rows.flatten() {
                if let (Ok(a), Ok(b)) = (s.parse::<i64>(), o.parse::<i64>()) {
                    existing.insert((a.min(b), a.max(b)));
                }
            }
        }
    }

    let mut seen_pairs: HashSet<(i64, i64)> = HashSet::new();
    let mut out: Vec<PortableCandidate> = Vec::new();
    let mut push_pair = |a: i64, b: i64, pred: &'static str, reason: String| {
        if a == b {
            return;
        }
        if let Some(fid) = focus_entry_id {
            if a != fid && b != fid {
                return;
            }
        }
        let key = (a.min(b), a.max(b));
        if existing.contains(&key) || !seen_pairs.insert(key) {
            return;
        }
        out.push(PortableCandidate {
            from_id: key.0,
            to_id: key.1,
            predicate: pred,
            reason,
        });
    };

    // 1. Exact shared URL
    if let Ok(mut stmt) = conn.prepare(
        "SELECT el.url, el.entry_id
         FROM entry_links el
         JOIN entries e ON e.id = el.entry_id AND e.deletion_date IS NULL
         WHERE LENGTH(TRIM(el.url)) > 8",
    ) {
        let mut by_url: HashMap<String, Vec<i64>> = HashMap::new();
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
            for (url, eid) in rows.flatten() {
                let norm = url.trim().trim_end_matches('/').to_ascii_lowercase();
                let list = by_url.entry(norm).or_default();
                if !list.contains(&eid) && list.len() < 12 {
                    list.push(eid);
                }
            }
        }
        for (url, eids) in by_url {
            if eids.len() < 2 {
                continue;
            }
            let anchor = eids[0];
            for &other in &eids[1..] {
                push_pair(anchor, other, "references", format!("Shared source URL: {url}"));
            }
        }
    }

    // 2. Shared folder + exact matching base title/stem (e.g. PNG/PSD/SVG pairs or variants)
    if let Ok(mut stmt) = conn.prepare(
        "SELECT ef.folder_id, LOWER(TRIM(e.title)), e.id
         FROM entry_folders ef
         JOIN entries e ON e.id = ef.entry_id AND e.deletion_date IS NULL
         JOIN folders f ON f.id = ef.folder_id AND f.deletion_date IS NULL
         WHERE LENGTH(TRIM(e.title)) >= 3",
    ) {
        let mut by_folder_title: HashMap<(String, String), Vec<i64>> = HashMap::new();
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
        }) {
            for (fid, title, eid) in rows.flatten() {
                let list = by_folder_title.entry((fid, title)).or_default();
                if !list.contains(&eid) && list.len() < 10 {
                    list.push(eid);
                }
            }
        }
        for ((_fid, title), eids) in by_folder_title {
            if eids.len() < 2 {
                continue;
            }
            let anchor = eids[0];
            for &other in &eids[1..] {
                push_pair(anchor, other, "derived_from", format!("Same folder & title: {title}"));
            }
        }
    }

    Ok(out)
}

fn parse_graph_layers(layers: &[String]) -> HashSet<String> {
    if layers.is_empty() {
        return ["explicit", "tags", "folders", "colors", "domains"]
            .into_iter()
            .map(String::from)
            .collect();
    }
    layers
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect()
}

fn extract_url_host(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let without_scheme = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);
    let host_part = without_scheme.split(['/', '?', '#']).next()?;
    let host = host_part.split(':').next()?.trim().to_ascii_lowercase();
    if host.is_empty() || !host.contains('.') {
        return None;
    }
    Some(host.strip_prefix("www.").unwrap_or(&host).to_string())
}

fn resolve_node_label(conn: &rusqlite::Connection, kind: &str, id: &str) -> String {
    match kind {
        "tag" => id
            .parse::<i64>()
            .ok()
            .and_then(|tid| {
                conn.query_row("SELECT name FROM tags WHERE id = ?1", params![tid], |r| r.get(0))
                    .ok()
            })
            .unwrap_or_else(|| format!("tag:{id}")),
        "folder" => conn
            .query_row("SELECT name FROM folders WHERE id = ?1", params![id], |r| r.get(0))
            .ok()
            .unwrap_or_else(|| format!("folder:{id}")),
        "entry" => id
            .parse::<i64>()
            .ok()
            .and_then(|eid| {
                conn.query_row(
                    "SELECT COALESCE(NULLIF(title, ''), filename) FROM entries WHERE id = ?1",
                    params![eid],
                    |r| r.get(0),
                )
                .ok()
            })
            .unwrap_or_else(|| format!("entry:{id}")),
        "color" => id.to_ascii_uppercase(),
        "domain" => id.to_string(),
        _ => format!("{kind}:{id}"),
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
            scope,
            entry_ids,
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
            let is_local = scope
                .as_deref()
                .is_some_and(|s| s.trim().eq_ignore_ascii_case("local"));
            let opts_json = serde_json::to_string(&options)?;
            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT INTO field_defs (key, label, field_type, options_json, searchable, default_hidden)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    clean_key,
                    label.trim(),
                    clean_type,
                    opts_json,
                    i64::from(searchable),
                    i64::from(is_local)
                ],
            )?;
            let field_id = tx.last_insert_rowid();
            if is_local {
                for eid in &entry_ids {
                    tx.execute(
                        "INSERT INTO entry_field_visibility (entry_id, field_def_id, is_hidden)
                         VALUES (?1, ?2, 0)
                         ON CONFLICT(entry_id, field_def_id) DO UPDATE SET is_hidden = 0",
                        params![eid, field_id],
                    )?;
                }
            }
            tx.commit()?;
            Ok((
                json!({
                    "field_id": field_id,
                    "key": clean_key,
                    "label": label.trim(),
                    "field_type": clean_type,
                    "options": options,
                    "searchable": searchable,
                    "default_hidden": is_local,
                }),
                StateDelta {
                    updated_entry_ids: if is_local { entry_ids } else { vec![] },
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
            let affected_entries: Vec<i64> = vault
                .reader
                .prepare("SELECT entry_id FROM entry_fields WHERE field_def_id = ?1")?
                .query_map(params![field_id], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()
                .unwrap_or_default();
            let followups = if affected_entries.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: affected_entries.clone(),
                })]
            };
            Ok((
                json!({ "field_id": field_id, "label": next_label.trim() }),
                StateDelta {
                    updated_entry_ids: affected_entries,
                    facets_dirty: true,
                    ..Default::default()
                },
                followups,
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
            let followups = if affected_entries.is_empty() {
                vec![]
            } else {
                vec![VaultMessage::Internal(InternalAction::RefreshFtsBatch {
                    entry_ids: affected_entries.clone(),
                })]
            };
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
            } else if field_type == "rating" {
                let n = value.as_f64().ok_or_else(|| {
                    CoreError::Validation("rating field value must be a number between 0 and 5".into())
                })?;
                if !(0.0..=5.0).contains(&n) {
                    return Err(CoreError::Validation("rating field value must be between 0 and 5".into()));
                }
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
        FieldAction::SetVisibility {
            entry_ids,
            field_def_id,
            hidden,
        } => {
            if entry_ids.is_empty() {
                return Ok((json!({ "updated": 0 }), StateDelta::default(), vec![], None));
            }
            let exists: bool = vault.reader.query_row(
                "SELECT EXISTS(SELECT 1 FROM field_defs WHERE id = ?1)",
                params![field_def_id],
                |r| r.get(0),
            )?;
            if !exists {
                return Err(CoreError::NotFound(format!("field_def {field_def_id} not found")));
            }
            let tx = vault.writer.transaction()?;
            let flag = i64::from(hidden);
            for eid in &entry_ids {
                tx.execute(
                    "INSERT INTO entry_field_visibility (entry_id, field_def_id, is_hidden)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT(entry_id, field_def_id) DO UPDATE SET is_hidden = excluded.is_hidden",
                    params![eid, field_def_id, flag],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({
                    "field_def_id": field_def_id,
                    "hidden": hidden,
                    "updated": entry_ids.len(),
                }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FieldAction::ImportSchema { schema_json } => {
            let fields = schema_json
                .get("fields")
                .and_then(Value::as_array)
                .ok_or_else(|| CoreError::Validation("schema_json.fields must be an array".into()))?;
            let pinned_keys: Vec<String> = schema_json
                .get("pinned_field_keys")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();

            let tx = vault.writer.transaction()?;
            let mut created = 0usize;
            let mut skipped = 0usize;
            for f in fields {
                let Some(key) = f.get("key").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
                    skipped += 1;
                    continue;
                };
                let label = f
                    .get("label")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(key);
                let field_type = f
                    .get("field_type")
                    .and_then(Value::as_str)
                    .map(|s| s.trim().to_ascii_lowercase())
                    .unwrap_or_else(|| "text".into());
                if !VALID_FIELD_TYPES.contains(&field_type.as_str()) {
                    skipped += 1;
                    continue;
                }
                let opts_vec: Vec<String> = f
                    .get("options")
                    .and_then(Value::as_array)
                    .map(|arr| arr.iter().filter_map(Value::as_str).map(String::from).collect())
                    .unwrap_or_default();
                let opts_json = serde_json::to_string(&opts_vec).unwrap_or_else(|_| "[]".into());
                let searchable = f.get("searchable").and_then(Value::as_bool).unwrap_or(true);
                let default_hidden = f.get("default_hidden").and_then(Value::as_bool).unwrap_or(false);
                let sort_order = f.get("sort_order").and_then(Value::as_i64).unwrap_or(0);
                let changed = tx.execute(
                    "INSERT OR IGNORE INTO field_defs (key, label, field_type, options_json, searchable, sort_order, default_hidden)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        key,
                        label,
                        field_type,
                        opts_json,
                        i64::from(searchable),
                        sort_order,
                        i64::from(default_hidden)
                    ],
                )?;
                if changed > 0 {
                    created += 1;
                } else {
                    skipped += 1;
                }
            }

            let mut pinned_ids: Vec<i64> = Vec::new();
            if !pinned_keys.is_empty() {
                let mut existing_ids: Vec<i64> = tx
                    .query_row(
                        "SELECT value_json FROM settings WHERE key = 'pinned_field_ids'",
                        [],
                        |r| r.get::<_, String>(0),
                    )
                    .ok()
                    .and_then(|raw| serde_json::from_str::<Vec<i64>>(&raw).ok())
                    .unwrap_or_default();
                for pk in &pinned_keys {
                    if let Ok(fid) = tx.query_row(
                        "SELECT id FROM field_defs WHERE key = ?1",
                        params![pk],
                        |r| r.get::<_, i64>(0),
                    ) {
                        if !existing_ids.contains(&fid) {
                            existing_ids.push(fid);
                        }
                    }
                }
                pinned_ids = existing_ids;
                tx.execute(
                    "INSERT INTO settings (key, value_json) VALUES ('pinned_field_ids', ?1)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    params![serde_json::to_string(&pinned_ids).unwrap_or_else(|_| "[]".into())],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({
                    "created_count": created,
                    "skipped_count": skipped,
                    "pinned_field_ids": pinned_ids,
                }),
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

pub fn query_field(db: Option<&VaultDb>, q: FieldQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        FieldQuery::ListDefs => {
            let mut stmt = vault.reader.prepare(
                "SELECT id, key, label, field_type, options_json, searchable, sort_order, default_hidden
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
                        "default_hidden": r.get::<_, i64>(7)? != 0,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(defs))
        }
        FieldQuery::ExportSchema => {
            let mut stmt = vault.reader.prepare(
                "SELECT id, key, label, field_type, options_json, searchable, sort_order, default_hidden
                 FROM field_defs
                 ORDER BY sort_order, label",
            )?;
            let mut key_by_id: HashMap<i64, String> = HashMap::new();
            let fields: Vec<Value> = stmt
                .query_map([], |r| {
                    let id: i64 = r.get(0)?;
                    let key: String = r.get(1)?;
                    let opts_raw: String = r.get(4)?;
                    let opts: Vec<String> = serde_json::from_str(&opts_raw).unwrap_or_default();
                    Ok((
                        id,
                        key.clone(),
                        json!({
                            "key": key,
                            "label": r.get::<_, String>(2)?,
                            "field_type": r.get::<_, String>(3)?,
                            "options": opts,
                            "searchable": r.get::<_, i64>(5)? != 0,
                            "sort_order": r.get::<_, i64>(6)?,
                            "default_hidden": r.get::<_, i64>(7)? != 0,
                        }),
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .map(|(id, key, val)| {
                    key_by_id.insert(id, key);
                    val
                })
                .collect();

            let pinned_ids: Vec<i64> = vault
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'pinned_field_ids'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| serde_json::from_str::<Vec<i64>>(&raw).ok())
                .unwrap_or_default();
            let pinned_field_keys: Vec<String> = pinned_ids
                .into_iter()
                .filter_map(|id| key_by_id.get(&id).cloned())
                .collect();

            Ok(json!({
                "version": 1,
                "fields": fields,
                "pinned_field_keys": pinned_field_keys,
            }))
        }
    }
}

#[cfg(test)]
mod relations_rethink_tests {
    use super::*;
    use crate::dispatcher::Dispatcher;
    use crate::messages::{EntryAction, VaultAction, VaultQuery};

    fn make_test_vault(name: &str) -> (std::path::PathBuf, Dispatcher, Vec<i64>) {
        let tmp = std::env::temp_dir().join(format!(
            "vvault_rel_rethink_{}_{}",
            name,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut d = Dispatcher::new();
        d.dispatch(VaultMessage::Vault(VaultAction::Create {
            vault_dir: tmp.to_string_lossy().into_owned(),
            name: "Rel Test".into(),
        }))
        .unwrap();
        let mut ids = Vec::new();
        for i in 1..=4 {
            let res = d
                .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
                    title: format!("Step {i}"),
                    file_type: "png".into(),
                    note: None,
                    folder_ids: vec![],
                }))
                .unwrap();
            ids.push(res.payload["entry_id"].as_i64().unwrap());
        }
        (tmp, d, ids)
    }

    #[test]
    fn normalize_relation_kind_maps_canonical_and_legacy_predicates() {
        assert_eq!(normalize_relation_kind("sequence_next"), "sequence");
        assert_eq!(normalize_relation_kind("derived_from"), "source_variant");
        assert_eq!(normalize_relation_kind("variant_of"), "source_variant");
        assert_eq!(normalize_relation_kind("same_source"), "source_variant");
        assert_eq!(normalize_relation_kind("references"), "reference");
        assert_eq!(normalize_relation_kind("inspired_by"), "reference");
        assert_eq!(normalize_relation_kind("custom_link"), "reference");
    }

    #[test]
    fn chain_sequence_and_get_sequence_handle_order_and_cycles() {
        let (tmp, mut d, ids) = make_test_vault("chain");
        d.dispatch(VaultMessage::Relation(RelationAction::ChainSequence {
            entry_ids: vec![ids[0], ids[1], ids[2], ids[1]],
            label: Some("Paint Process".into()),
            replace_existing: Some(false),
        }))
        .unwrap();

        let seq = d
            .query(VaultQuery::Relation(RelationQuery::GetSequence { entry_id: ids[1] }))
            .unwrap();
        assert_eq!(seq["label"], json!("Paint Process"));
        assert_eq!(seq["current_index"], json!(1));
        let items = seq["items"].as_array().unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0]["id"], json!(ids[0]));
        assert_eq!(items[1]["id"], json!(ids[1]));
        assert_eq!(items[2]["id"], json!(ids[2]));

        // Inject a cycle back from ids[2] -> ids[0] and ensure GetSequence terminates cleanly
        d.dispatch(VaultMessage::Relation(RelationAction::Add {
            subject_kind: "entry".into(),
            subject_id: ids[2].to_string(),
            predicate: "sequence_next".into(),
            object_kind: "entry".into(),
            object_id: ids[0].to_string(),
            metadata_json: None,
        }))
        .unwrap();
        let cyclic = d
            .query(VaultQuery::Relation(RelationQuery::GetSequence { entry_id: ids[1] }))
            .unwrap();
        assert_eq!(cyclic["items"].as_array().unwrap().len(), 3);

        // Replace existing order
        d.dispatch(VaultMessage::Relation(RelationAction::ChainSequence {
            entry_ids: vec![ids[2], ids[0], ids[3]],
            label: Some("Reordered".into()),
            replace_existing: Some(true),
        }))
        .unwrap();
        let replaced = d
            .query(VaultQuery::Relation(RelationQuery::GetSequence { entry_id: ids[0] }))
            .unwrap();
        assert_eq!(replaced["label"], json!("Reordered"));
        assert_eq!(replaced["current_index"], json!(1));
        let r_items = replaced["items"].as_array().unwrap();
        assert_eq!(r_items.len(), 3);
        assert_eq!(r_items[0]["id"], json!(ids[2]));
        assert_eq!(r_items[2]["id"], json!(ids[3]));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn add_batch_and_schema_export_import_are_idempotent() {
        let (tmp, mut d, ids) = make_test_vault("batch_schema");
        let added = d
            .dispatch(VaultMessage::Relation(RelationAction::AddBatch {
                subject_ids: vec![ids[0], ids[1]],
                predicate: "derived_from".into(),
                object_ids: vec![ids[2]],
                metadata_json: Some(json!({ "role": "export" })),
            }))
            .unwrap();
        assert_eq!(added.payload["added_count"], json!(2));
        assert_eq!(added.payload["relation_kind"], json!("source_variant"));

        let f_res = d
            .dispatch(VaultMessage::Field(FieldAction::Define {
                key: "project".into(),
                label: "Project".into(),
                field_type: "text".into(),
                options: vec![],
                searchable: true,
                scope: None,
                entry_ids: vec![],
            }))
            .unwrap();
        let fid = f_res.payload["field_id"].as_i64().unwrap();
        d.dispatch(VaultMessage::Settings(crate::messages::SettingsAction::Set {
            key: "pinned_field_ids".into(),
            value: json!([fid]),
        }))
        .unwrap();

        let exported = d
            .query(VaultQuery::Field(FieldQuery::ExportSchema))
            .unwrap();
        assert_eq!(exported["pinned_field_keys"], json!(["project"]));

        // Re-importing should be idempotent (0 created, 1 skipped)
        let reimport = d
            .dispatch(VaultMessage::Field(FieldAction::ImportSchema {
                schema_json: exported,
            }))
            .unwrap();
        assert_eq!(reimport.payload["created_count"], json!(0));
        assert_eq!(reimport.payload["skipped_count"], json!(1));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
