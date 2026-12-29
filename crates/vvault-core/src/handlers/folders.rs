use std::collections::HashMap;

use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{now_iso, VaultDb};
use crate::emmet::{analyze_emmet_tree, normalize_folder_path, parse_folder_emmet, EmmetNode};
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{
    FolderAction, FolderQuery, SmartFolderAction, SmartFolderQuery, StateDelta, VaultMessage,
};
use crate::CoreError;

pub fn handle_folder_action(db: &mut Option<VaultDb>, action: FolderAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        FolderAction::Create { name, parent_id } => {
            if name.trim().is_empty() {
                return Err(CoreError::Validation("folder name cannot be empty".into()));
            }
            if let Some(ref pid) = parent_id {
                ensure_folder_exists(&vault.reader, pid)?;
            }
            let id = Uuid::new_v4().to_string();
            vault.writer.execute(
                "INSERT INTO folders (id, name, parent_id) VALUES (?1, ?2, ?3)",
                params![id, name.trim(), parent_id],
            )?;
            Ok((
                json!({ "folder_id": id, "name": name.trim(), "parent_id": parent_id }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::EnsurePath { path, entry_ids } => {
            let segments: Vec<String> = path
                .split('/')
                .map(str::trim)
                .filter(|segment| !segment.is_empty())
                .map(ToString::to_string)
                .collect();
            if segments.is_empty() {
                return Err(CoreError::Validation(
                    "folder path cannot be empty".into(),
                ));
            }
            if segments.len() > 16 {
                return Err(CoreError::Validation(
                    "folder path cannot be deeper than 16 levels".into(),
                ));
            }
            if segments.iter().any(|segment| segment.chars().count() > 120) {
                return Err(CoreError::Validation(
                    "folder path segments cannot exceed 120 characters".into(),
                ));
            }
            let tx = vault.writer.transaction()?;
            let mut parent_id: Option<String> = None;
            let mut leaf_id: Option<String> = None;
            let mut created = 0usize;
            for segment in &segments {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT id FROM folders
                         WHERE deletion_date IS NULL
                           AND ((?1 IS NULL AND parent_id IS NULL) OR parent_id = ?1)
                           AND LOWER(TRIM(name)) = LOWER(?2)
                         ORDER BY sort_order, name
                         LIMIT 1",
                        params![parent_id, segment],
                        |row| row.get(0),
                    )
                    .optional()?;
                let folder_id = if let Some(existing) = existing {
                    existing
                } else {
                    let new_id = Uuid::new_v4().to_string();
                    tx.execute(
                        "INSERT INTO folders (id, name, parent_id) VALUES (?1, ?2, ?3)",
                        params![new_id, segment, parent_id],
                    )?;
                    created += 1;
                    new_id
                };
                parent_id = Some(folder_id.clone());
                leaf_id = Some(folder_id);
            }
            let folder_id = leaf_id.ok_or_else(|| {
                CoreError::Validation("folder path did not resolve to a folder".into())
            })?;
            for entry_id in &entry_ids {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM entries WHERE id = ?1 AND deletion_date IS NULL)",
                    params![entry_id],
                    |row| row.get(0),
                )?;
                if !exists {
                    return Err(CoreError::NotFound(format!(
                        "active entry {entry_id} not found"
                    )));
                }
                tx.execute(
                    "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                    params![entry_id, folder_id],
                )?;
            }
            tx.commit()?;
            let undo = if entry_ids.is_empty() {
                None
            } else {
                Some(UndoRecord {
                    label: "Create folder path and assign entries".into(),
                    undo_msg: VaultMessage::Folder(FolderAction::UnassignEntries {
                        folder_id: folder_id.clone(),
                        entry_ids: entry_ids.clone(),
                    }),
                    redo_msg: VaultMessage::Folder(FolderAction::AssignEntries {
                        folder_id: folder_id.clone(),
                        entry_ids: entry_ids.clone(),
                    }),
                })
            };
            Ok((
                json!({
                    "folder_id": folder_id,
                    "path": segments.join("/"),
                    "created_folders": created,
                    "assigned": entry_ids.len()
                }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                undo,
            ))
        }
        FolderAction::Rename { folder_id, name } => {
            if name.trim().is_empty() {
                return Err(CoreError::Validation("folder name cannot be empty".into()));
            }
            let prev_name: String = vault
                .reader
                .query_row(
                    "SELECT name FROM folders WHERE id = ?1",
                    params![folder_id],
                    |r| r.get(0),
                )
                .map_err(|_| CoreError::NotFound(format!("folder {folder_id} not found")))?;
            vault.writer.execute(
                "UPDATE folders SET name = ?1 WHERE id = ?2",
                params![name.trim(), folder_id],
            )?;
            let undo = UndoRecord {
                label: format!("Rename folder {folder_id}"),
                undo_msg: VaultMessage::Folder(FolderAction::Rename {
                    folder_id: folder_id.clone(),
                    name: prev_name,
                }),
                redo_msg: VaultMessage::Folder(FolderAction::Rename {
                    folder_id: folder_id.clone(),
                    name: name.trim().to_string(),
                }),
            };
            Ok((
                json!({ "folder_id": folder_id, "name": name.trim() }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                Some(undo),
            ))
        }
        FolderAction::Move {
            folder_id,
            new_parent_id,
        } => {
            ensure_folder_exists(&vault.reader, &folder_id)?;
            if let Some(ref npid) = new_parent_id {
                if npid == &folder_id {
                    return Err(CoreError::Validation("cannot move folder into itself".into()));
                }
                ensure_folder_exists(&vault.reader, npid)?;
                // Check cycle: npid cannot be a descendant of folder_id
                let is_descendant: bool = vault.reader.query_row(
                    "WITH RECURSIVE desc(id) AS (
                         SELECT id FROM folders WHERE parent_id = ?1
                         UNION ALL
                         SELECT f.id FROM folders f JOIN desc d ON f.parent_id = d.id
                     )
                     SELECT EXISTS(SELECT 1 FROM desc WHERE id = ?2)",
                    params![folder_id, npid],
                    |r| r.get(0),
                )?;
                if is_descendant {
                    return Err(CoreError::Validation(
                        "cannot move folder into its own descendant".into(),
                    ));
                }
            }
            vault.writer.execute(
                "UPDATE folders SET parent_id = ?1 WHERE id = ?2",
                params![new_parent_id, folder_id],
            )?;
            Ok((
                json!({ "folder_id": folder_id, "new_parent_id": new_parent_id }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::Customize {
            folder_id,
            icon,
            color,
            line_color,
        } => {
            let (cur_icon, cur_color, cur_line): (String, Option<String>, Option<String>) = vault
                .reader
                .query_row(
                    "SELECT icon, color, line_color FROM folders WHERE id = ?1",
                    params![folder_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("folder {folder_id} not found")))?;
            let next_icon = icon.unwrap_or(cur_icon);
            let next_color = color.or(cur_color);
            let next_line = line_color.or(cur_line);
            vault.writer.execute(
                "UPDATE folders SET icon = ?1, color = ?2, line_color = ?3 WHERE id = ?4",
                params![next_icon, next_color, next_line, folder_id],
            )?;
            Ok((
                json!({ "folder_id": folder_id, "icon": next_icon, "color": next_color, "line_color": next_line }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::AssignEntries {
            folder_id,
            entry_ids,
        } => {
            ensure_folder_exists(&vault.reader, &folder_id)?;
            let tx = vault.writer.transaction()?;
            for eid in &entry_ids {
                tx.execute(
                    "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                    params![eid, folder_id],
                )?;
            }
            tx.commit()?;
            let undo = UndoRecord {
                label: "Assign entries to folder".into(),
                undo_msg: VaultMessage::Folder(FolderAction::UnassignEntries {
                    folder_id: folder_id.clone(),
                    entry_ids: entry_ids.clone(),
                }),
                redo_msg: VaultMessage::Folder(FolderAction::AssignEntries {
                    folder_id: folder_id.clone(),
                    entry_ids: entry_ids.clone(),
                }),
            };
            Ok((
                json!({ "folder_id": folder_id, "assigned": entry_ids.len() }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                Some(undo),
            ))
        }
        FolderAction::UnassignEntries {
            folder_id,
            entry_ids,
        } => {
            ensure_folder_exists(&vault.reader, &folder_id)?;
            let tx = vault.writer.transaction()?;
            for eid in &entry_ids {
                tx.execute(
                    "DELETE FROM entry_folders WHERE entry_id = ?1 AND folder_id = ?2",
                    params![eid, folder_id],
                )?;
            }
            tx.commit()?;
            let undo = UndoRecord {
                label: "Unassign entries from folder".into(),
                undo_msg: VaultMessage::Folder(FolderAction::AssignEntries {
                    folder_id: folder_id.clone(),
                    entry_ids: entry_ids.clone(),
                }),
                redo_msg: VaultMessage::Folder(FolderAction::UnassignEntries {
                    folder_id: folder_id.clone(),
                    entry_ids: entry_ids.clone(),
                }),
            };
            Ok((
                json!({ "folder_id": folder_id, "unassigned": entry_ids.len() }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                Some(undo),
            ))
        }
        FolderAction::UnassignAllEntries { entry_ids } => {
            let tx = vault.writer.transaction()?;
            let mut removed = 0usize;
            for eid in &entry_ids {
                removed += tx.execute(
                    "DELETE FROM entry_folders WHERE entry_id = ?1",
                    params![eid],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({ "unassigned": entry_ids.len(), "folder_links_removed": removed }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::Duplicate {
            folder_ids,
            target_parent_id,
        } => {
            if folder_ids.is_empty() {
                return Err(CoreError::Validation("no folders selected to duplicate".into()));
            }
            if let Some(ref parent_id) = target_parent_id {
                ensure_folder_exists(&vault.reader, parent_id)?;
            }
            let tx = vault.writer.transaction()?;
            let mut created_ids: Vec<String> = Vec::new();
            let mut roots: Vec<String> = Vec::new();
            fn clone_folder(
                tx: &rusqlite::Transaction<'_>,
                source_id: &str,
                parent_id: Option<&str>,
                created_ids: &mut Vec<String>,
            ) -> Result<String, CoreError> {
                let (name, icon, color, line_color, sort_order): (
                    String,
                    String,
                    Option<String>,
                    Option<String>,
                    i64,
                ) = tx
                    .query_row(
                        "SELECT name, icon, color, line_color, sort_order
                         FROM folders WHERE id = ?1 AND deletion_date IS NULL",
                        params![source_id],
                        |row| {
                            Ok((
                                row.get(0)?,
                                row.get(1)?,
                                row.get(2)?,
                                row.get(3)?,
                                row.get(4)?,
                            ))
                        },
                    )
                    .map_err(|_| {
                        CoreError::NotFound(format!(
                            "active folder {source_id} not found"
                        ))
                    })?;
                let new_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO folders (id, name, parent_id, icon, color, line_color, sort_order)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![new_id, name, parent_id, icon, color, line_color, sort_order],
                )?;
                created_ids.push(new_id.clone());
                let children: Vec<String> = {
                    let mut stmt = tx.prepare(
                        "SELECT id FROM folders
                         WHERE parent_id = ?1 AND deletion_date IS NULL
                         ORDER BY sort_order, name",
                    )?;
                    let rows = stmt
                        .query_map(params![source_id], |row| row.get(0))?
                        .collect::<Result<Vec<String>, _>>()?;
                    rows
                };
                for child in children {
                    clone_folder(tx, &child, Some(&new_id), created_ids)?;
                }
                Ok(new_id)
            }
            for source_id in &folder_ids {
                let root_id = clone_folder(
                    &tx,
                    source_id,
                    target_parent_id.as_deref(),
                    &mut created_ids,
                )?;
                roots.push(root_id);
            }
            tx.commit()?;
            Ok((
                json!({
                    "folder_ids": roots,
                    "created_folder_ids": created_ids,
                    "created_count": created_ids.len()
                }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::ApplyAssignments {
            entry_ids,
            add_folder_ids,
            remove_folder_ids,
        } => {
            for folder_id in add_folder_ids.iter().chain(remove_folder_ids.iter()) {
                ensure_folder_exists(&vault.reader, folder_id)?;
            }
            let tx = vault.writer.transaction()?;
            let mut added = 0usize;
            let mut removed = 0usize;
            for entry_id in &entry_ids {
                for folder_id in &remove_folder_ids {
                    removed += tx.execute(
                        "DELETE FROM entry_folders WHERE entry_id = ?1 AND folder_id = ?2",
                        params![entry_id, folder_id],
                    )?;
                }
                for folder_id in &add_folder_ids {
                    added += tx.execute(
                        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id)
                         VALUES (?1, ?2)",
                        params![entry_id, folder_id],
                    )?;
                }
            }
            tx.commit()?;
            Ok((
                json!({
                    "entry_count": entry_ids.len(),
                    "added_links": added,
                    "removed_links": removed
                }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::MoveEntries {
            entry_ids,
            from_folder_id,
            to_folder_id,
        } => {
            ensure_folder_exists(&vault.reader, &to_folder_id)?;
            if let Some(ref from_id) = from_folder_id {
                ensure_folder_exists(&vault.reader, from_id)?;
            }
            let tx = vault.writer.transaction()?;
            for entry_id in &entry_ids {
                if let Some(ref from_id) = from_folder_id {
                    tx.execute(
                        "DELETE FROM entry_folders WHERE entry_id = ?1 AND folder_id = ?2",
                        params![entry_id, from_id],
                    )?;
                }
                tx.execute(
                    "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                    params![entry_id, to_folder_id],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({
                    "moved": entry_ids.len(),
                    "from_folder_id": from_folder_id,
                    "to_folder_id": to_folder_id
                }),
                StateDelta {
                    updated_entry_ids: entry_ids,
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::Reorder {
            parent_id,
            ordered_ids,
        } => {
            if let Some(ref pid) = parent_id {
                ensure_folder_exists(&vault.reader, pid)?;
            }
            let tx = vault.writer.transaction()?;
            for (index, folder_id) in ordered_ids.iter().enumerate() {
                let actual_parent: Option<String> = tx
                    .query_row(
                        "SELECT parent_id FROM folders WHERE id = ?1 AND deletion_date IS NULL",
                        params![folder_id],
                        |row| row.get(0),
                    )
                    .map_err(|_| {
                        CoreError::NotFound(format!("active folder {folder_id} not found"))
                    })?;
                if actual_parent != parent_id {
                    return Err(CoreError::Validation(format!(
                        "folder {folder_id} is not a child of the requested parent"
                    )));
                }
                tx.execute(
                    "UPDATE folders SET sort_order = ?1 WHERE id = ?2",
                    params![index as i64, folder_id],
                )?;
            }
            tx.commit()?;
            Ok((
                json!({ "parent_id": parent_id, "ordered_ids": ordered_ids }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        FolderAction::EmmetApply {
            expr,
            parent_id,
            assign_entry_ids,
        } => {
            if let Some(ref pid) = parent_id {
                ensure_folder_exists(&vault.reader, pid)?;
            }
            let nodes = parse_folder_emmet(&expr)?;
            let tx = vault.writer.transaction()?;
            let mut created_ids = Vec::new();
            let mut leaf_ids = Vec::new();

            fn apply_nodes(
                tx: &rusqlite::Transaction<'_>,
                nodes: &[EmmetNode],
                parent: Option<&str>,
                created_ids: &mut Vec<String>,
                leaf_ids: &mut Vec<String>,
            ) -> Result<(), CoreError> {
                let existing: Vec<(String, String)> = {
                    let mut stmt = if parent.is_some() {
                        tx.prepare("SELECT id, name FROM folders WHERE parent_id = ?1 AND deletion_date IS NULL")?
                    } else {
                        tx.prepare("SELECT id, name FROM folders WHERE parent_id IS NULL AND deletion_date IS NULL")?
                    };
                    let rows = if let Some(p) = parent {
                        stmt.query_map(params![p], |r| Ok((r.get(0)?, r.get(1)?)))?
                            .collect::<Result<Vec<_>, _>>()?
                    } else {
                        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                            .collect::<Result<Vec<_>, _>>()?
                    };
                    rows
                };

                for node in nodes {
                    let norm_name = normalize_folder_path(&node.name);
                    let fid = if let Some((existing_id, _)) = existing
                        .iter()
                        .find(|(_, ename)| normalize_folder_path(ename) == norm_name)
                    {
                        existing_id.clone()
                    } else {
                        let new_id = Uuid::new_v4().to_string();
                        tx.execute(
                            "INSERT INTO folders (id, name, parent_id) VALUES (?1, ?2, ?3)",
                            params![new_id, node.name.trim(), parent],
                        )?;
                        created_ids.push(new_id.clone());
                        new_id
                    };

                    if node.children.is_empty() {
                        leaf_ids.push(fid);
                    } else {
                        apply_nodes(tx, &node.children, Some(&fid), created_ids, leaf_ids)?;
                    }
                }
                Ok(())
            }

            apply_nodes(
                &tx,
                &nodes,
                parent_id.as_deref(),
                &mut created_ids,
                &mut leaf_ids,
            )?;

            for eid in &assign_entry_ids {
                for fid in &leaf_ids {
                    tx.execute(
                        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
                        params![eid, fid],
                    )?;
                }
            }
            tx.commit()?;

            Ok((
                json!({
                    "created_folder_ids": created_ids,
                    "created_count": created_ids.len(),
                    "leaf_folder_ids": leaf_ids,
                }),
                StateDelta {
                    updated_entry_ids: assign_entry_ids,
                    folders_dirty: true,
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn query_folder(db: Option<&VaultDb>, q: FolderQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        FolderQuery::TreeWithCounts => {
            #[derive(Clone)]
            struct Row {
                id: String,
                name: String,
                parent_id: Option<String>,
                icon: String,
                color: Option<String>,
                line_color: Option<String>,
                sort_order: i64,
                direct_count: i64,
            }

            let mut stmt = vault.reader.prepare(
                "SELECT f.id, f.name, f.parent_id, f.icon, f.color, f.line_color, f.sort_order,
                        (SELECT COUNT(*)
                         FROM entry_folders ef
                         JOIN entries e ON e.id = ef.entry_id
                         WHERE ef.folder_id = f.id AND e.deletion_date IS NULL)
                 FROM folders f
                 WHERE f.deletion_date IS NULL
                 ORDER BY f.sort_order, f.name",
            )?;
            let rows: Vec<Row> = stmt
                .query_map([], |r| {
                    Ok(Row {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        parent_id: r.get(2)?,
                        icon: r.get(3)?,
                        color: r.get(4)?,
                        line_color: r.get(5)?,
                        sort_order: r.get(6)?,
                        direct_count: r.get(7)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;

            let mut children_map: HashMap<Option<String>, Vec<Row>> = HashMap::new();
            for row in rows {
                children_map
                    .entry(row.parent_id.clone())
                    .or_default()
                    .push(row);
            }

            fn build_node(
                row: &Row,
                children_map: &HashMap<Option<String>, Vec<Row>>,
            ) -> (Value, i64) {
                let kids = children_map.get(&Some(row.id.clone())).cloned().unwrap_or_default();
                let mut child_nodes = Vec::with_capacity(kids.len());
                let mut subtree_sum = row.direct_count;
                for k in &kids {
                    let (node, c_count) = build_node(k, children_map);
                    subtree_sum += c_count;
                    child_nodes.push(node);
                }
                let node = json!({
                    "id": row.id,
                    "name": row.name,
                    "parent_id": row.parent_id,
                    "icon": row.icon,
                    "color": row.color,
                    "line_color": row.line_color,
                    "sort_order": row.sort_order,
                    "direct_count": row.direct_count,
                    "count": subtree_sum,
                    "children": child_nodes,
                });
                (node, subtree_sum)
            }

            let roots = children_map.get(&None).cloned().unwrap_or_default();
            let tree: Vec<Value> = roots
                .iter()
                .map(|r| build_node(r, &children_map).0)
                .collect();
            Ok(Value::Array(tree))
        }
        FolderQuery::DeleteImpactPreview { folder_id } => {
            ensure_folder_exists(&vault.reader, &folder_id)?;
            let affected_folders: Vec<String> = {
                let mut stmt = vault.reader.prepare(
                    "WITH RECURSIVE sub(id) AS (
                         SELECT id FROM folders WHERE id = ?1
                         UNION ALL
                         SELECT f.id FROM folders f JOIN sub s ON f.parent_id = s.id WHERE f.deletion_date IS NULL
                     )
                     SELECT id FROM sub",
                )?;
                let ids = stmt
                    .query_map(params![folder_id], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                ids
            };
            let placeholders = (1..=affected_folders.len())
                .map(|i| format!("?{i}"))
                .collect::<Vec<_>>()
                .join(",");

            // Entries inside these folders that have NO other active folder outside this subtree -> will be trashed
            let sql_trash = format!(
                "SELECT COUNT(DISTINCT ef.entry_id)
                 FROM entry_folders ef
                 JOIN entries e ON e.id = ef.entry_id
                 WHERE e.deletion_date IS NULL
                   AND ef.folder_id IN ({placeholders})
                   AND NOT EXISTS (
                     SELECT 1 FROM entry_folders ef2
                     JOIN folders f2 ON f2.id = ef2.folder_id
                     WHERE ef2.entry_id = ef.entry_id
                       AND f2.deletion_date IS NULL
                       AND ef2.folder_id NOT IN ({placeholders})
                   )"
            );
            let will_trash_count: i64 = vault
                .reader
                .query_row(&sql_trash, rusqlite::params_from_iter(affected_folders.iter()), |r| r.get(0))?;

            let sql_total = format!(
                "SELECT COUNT(DISTINCT ef.entry_id)
                 FROM entry_folders ef
                 JOIN entries e ON e.id = ef.entry_id
                 WHERE e.deletion_date IS NULL
                   AND ef.folder_id IN ({placeholders})"
            );
            let total_in_subtree: i64 = vault
                .reader
                .query_row(&sql_total, rusqlite::params_from_iter(affected_folders.iter()), |r| r.get(0))?;

            Ok(json!({
                "folder_id": folder_id,
                "affected_folder_count": affected_folders.len(),
                "will_trash_count": will_trash_count,
                "preserved_count": (total_in_subtree - will_trash_count).max(0),
            }))
        }
        FolderQuery::BatchAssignments { entry_ids } => {
            let mut by_entry: HashMap<i64, Vec<String>> = entry_ids
                .iter()
                .map(|entry_id| (*entry_id, Vec::new()))
                .collect();
            if !entry_ids.is_empty() {
                let placeholders = (1..=entry_ids.len())
                    .map(|i| format!("?{i}"))
                    .collect::<Vec<_>>()
                    .join(",");
                let sql = format!(
                    "SELECT entry_id, folder_id FROM entry_folders
                     WHERE entry_id IN ({placeholders}) ORDER BY entry_id, folder_id"
                );
                let mut stmt = vault.reader.prepare(&sql)?;
                let rows = stmt.query_map(
                    rusqlite::params_from_iter(entry_ids.iter()),
                    |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
                )?;
                for row in rows {
                    let (entry_id, folder_id) = row?;
                    by_entry.entry(entry_id).or_default().push(folder_id);
                }
            }
            let assignments: Vec<Value> = entry_ids
                .iter()
                .map(|entry_id| {
                    json!({
                        "entry_id": entry_id,
                        "folder_ids": by_entry.get(entry_id).cloned().unwrap_or_default(),
                    })
                })
                .collect();
            Ok(json!({ "assignments": assignments }))
        }
        FolderQuery::EmmetPreview { expr } => {
            let nodes = parse_folder_emmet(&expr)?;
            let existing_paths = collect_all_folder_paths(&vault.reader)?;
            let analysis = analyze_emmet_tree(&nodes, &existing_paths);
            Ok(json!({ "nodes": nodes, "analysis": analysis }))
        }
    }
}

pub fn ensure_folder_exists(conn: &rusqlite::Connection, folder_id: &str) -> Result<(), CoreError> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ?1)",
        params![folder_id],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(CoreError::NotFound(format!("folder {folder_id} not found")));
    }
    Ok(())
}

fn collect_all_folder_paths(conn: &rusqlite::Connection) -> Result<Vec<String>, CoreError> {
    let mut stmt = conn.prepare(
        "WITH RECURSIVE paths(id, full_path) AS (
             SELECT id, name FROM folders WHERE parent_id IS NULL AND deletion_date IS NULL
             UNION ALL
             SELECT f.id, p.full_path || '/' || f.name
             FROM folders f JOIN paths p ON f.parent_id = p.id
             WHERE f.deletion_date IS NULL
         )
         SELECT full_path FROM paths",
    )?;
    let list = stmt
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

pub fn handle_smart_folder_action(
    db: &mut Option<VaultDb>,
    action: SmartFolderAction,
) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    let now = now_iso();
    match action {
        SmartFolderAction::Create {
            name,
            icon,
            color,
            filter_json,
        } => {
            if name.trim().is_empty() {
                return Err(CoreError::Validation(
                    "smart folder name cannot be empty".into(),
                ));
            }
            let id = Uuid::new_v4().to_string();
            let fj = serde_json::to_string(&filter_json)?;
            let eff_icon = icon.unwrap_or_else(|| "filter".into());
            vault.writer.execute(
                "INSERT INTO smart_folders (id, name, icon, color, filter_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![id, name.trim(), eff_icon, color, fj, now],
            )?;
            Ok((
                json!({
                    "id": id,
                    "name": name.trim(),
                    "icon": eff_icon,
                    "color": color,
                    "filter_json": filter_json,
                    "created_at": now,
                    "updated_at": now
                }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        SmartFolderAction::Update {
            id,
            name,
            icon,
            color,
            filter_json,
        } => {
            let existing: (String, String, Option<String>, String) = vault
                .reader
                .query_row(
                    "SELECT name, icon, color, filter_json FROM smart_folders WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("smart folder {id} not found")))?;
            let new_name = name.unwrap_or(existing.0);
            let new_icon = icon.unwrap_or(existing.1);
            let new_color = color.or(existing.2);
            let new_fj = match filter_json {
                Some(v) => serde_json::to_string(&v)?,
                None => existing.3,
            };
            vault.writer.execute(
                "UPDATE smart_folders SET name = ?1, icon = ?2, color = ?3, filter_json = ?4, updated_at = ?5 WHERE id = ?6",
                params![new_name.trim(), new_icon, new_color, new_fj, now, id],
            )?;
            Ok((
                json!({
                    "id": id,
                    "name": new_name.trim(),
                    "icon": new_icon,
                    "color": new_color,
                    "updated_at": now
                }),
                StateDelta {
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        SmartFolderAction::Delete { id } => {
            let affected = vault
                .writer
                .execute("DELETE FROM smart_folders WHERE id = ?1", params![id])?;
            if affected == 0 {
                return Err(CoreError::NotFound(format!("smart folder {id} not found")));
            }
            Ok((
                json!({ "deleted_id": id }),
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

pub fn query_smart_folder(db: Option<&VaultDb>, q: SmartFolderQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SmartFolderQuery::List => {
            let mut stmt = vault.reader.prepare(
                "SELECT id, name, icon, color, filter_json, sort_order, created_at, updated_at
                 FROM smart_folders
                 ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
            )?;
            let rows: Vec<Value> = stmt
                .query_map([], |r| {
                    let raw_json: String = r.get(4)?;
                    let parsed: Value = serde_json::from_str(&raw_json).unwrap_or(json!({}));
                    Ok(json!({
                        "id": r.get::<_, String>(0)?,
                        "name": r.get::<_, String>(1)?,
                        "icon": r.get::<_, String>(2)?,
                        "color": r.get::<_, Option<String>>(3)?,
                        "filter_json": parsed,
                        "sort_order": r.get::<_, i64>(5)?,
                        "created_at": r.get::<_, String>(6)?,
                        "updated_at": r.get::<_, String>(7)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Value::Array(rows))
        }
    }
}
