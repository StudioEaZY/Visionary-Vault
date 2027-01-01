use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::db::{now_iso, refresh_entry_fts, VaultDb};
use crate::fs_engine::rename_entry_on_disk;
use crate::handlers::{HandlerResult, UndoRecord};
use crate::messages::{
    EntryAction, EntryCardDto, EntryQuery, InternalAction, StateDelta, VaultMessage,
};
use crate::CoreError;

type AnnotationUpdateRow = (
    String,
    String,
    String,
    String,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    Option<f64>,
    Option<i64>,
);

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
            time_start_ms,
            time_end_ms,
            frame_index,
            fps,
        } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            if text.trim().is_empty() {
                return Err(CoreError::Validation("comment text cannot be empty".into()));
            }
            let comment_id = Uuid::new_v4().to_string();
            let now = now_iso();
            let geometry = json!({ "x": x, "y": y, "w": w, "h": h });
            let tx = vault.writer.transaction()?;
            tx.execute(
                "INSERT INTO entry_comments (id, entry_id, text, rect_x, rect_y, rect_w, rect_h, time_start_ms, time_end_ms, frame_index, fps, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![comment_id, entry_id, text.trim(), x, y, w, h, time_start_ms, time_end_ms, frame_index, fps, now],
            )?;
            tx.execute(
                "INSERT OR REPLACE INTO entry_annotations
                    (id, entry_id, kind, text, geometry_json, style_json, time_start_ms, time_end_ms, frame_index, frame_end, fps, page_index, created_at, updated_at)
                 VALUES (?1, ?2, 'region_note', ?3, ?4, '{}', ?5, ?6, ?7, NULL, ?8, NULL, ?9, ?9)",
                params![
                    comment_id,
                    entry_id,
                    text.trim(),
                    geometry.to_string(),
                    time_start_ms,
                    time_end_ms,
                    frame_index,
                    fps,
                    now
                ],
            )?;
            tx.commit()?;
            Ok((
                json!({
                    "comment_id": comment_id,
                    "entry_id": entry_id,
                    "time_start_ms": time_start_ms,
                    "time_end_ms": time_end_ms,
                    "frame_index": frame_index,
                    "fps": fps
                }),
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
            let tx = vault.writer.transaction()?;
            let deleted = tx.execute(
                "DELETE FROM entry_comments WHERE id = ?1 AND entry_id = ?2",
                params![comment_id, entry_id],
            )?;
            let deleted_annotation = tx.execute(
                "DELETE FROM entry_annotations WHERE id = ?1 AND entry_id = ?2",
                params![comment_id, entry_id],
            )?;
            tx.commit()?;
            if deleted == 0 && deleted_annotation == 0 {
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
        EntryAction::AddAnnotation {
            entry_id,
            kind,
            text,
            geometry,
            style,
            time_start_ms,
            time_end_ms,
            frame_index,
            frame_end,
            fps,
            page_index,
        } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let normalized_kind = normalize_annotation_kind(&kind).ok_or_else(|| {
                CoreError::Validation(format!("unsupported annotation kind: {kind}"))
            })?;
            let clean_text = text.trim().to_string();
            if clean_text.chars().count() > 8000 {
                return Err(CoreError::Validation(
                    "annotation text cannot exceed 8000 characters".into(),
                ));
            }
            if matches!(normalized_kind, "pin" | "note" | "text") && clean_text.is_empty() {
                return Err(CoreError::Validation(
                    "pin, note, and text annotations require text".into(),
                ));
            }
            validate_annotation_geometry(normalized_kind, &geometry)?;
            validate_annotation_times(time_start_ms, time_end_ms)?;
            let clean_style = sanitize_annotation_style(&style);
            let annotation_id = Uuid::new_v4().to_string();
            let now = now_iso();
            vault.writer.execute(
                "INSERT INTO entry_annotations
                    (id, entry_id, kind, text, geometry_json, style_json, time_start_ms, time_end_ms, frame_index, frame_end, fps, page_index, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)",
                params![
                    annotation_id,
                    entry_id,
                    normalized_kind,
                    clean_text,
                    geometry.to_string(),
                    clean_style.to_string(),
                    time_start_ms,
                    time_end_ms,
                    frame_index,
                    frame_end,
                    fps,
                    page_index,
                    now
                ],
            )?;
            Ok((
                json!({
                    "annotation_id": annotation_id,
                    "entry_id": entry_id,
                    "kind": normalized_kind,
                    "time_start_ms": time_start_ms,
                    "time_end_ms": time_end_ms,
                    "frame_index": frame_index,
                    "frame_end": frame_end,
                    "fps": fps,
                    "page_index": page_index,
                    "created_at": now
                }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::UpdateAnnotation {
            entry_id,
            annotation_id,
            kind,
            text,
            geometry,
            style,
            time_start_ms,
            time_end_ms,
            clear_time_end,
            frame_index,
            frame_end,
            fps,
            page_index,
        } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let existing: Option<AnnotationUpdateRow> = vault
                .writer
                .query_row(
                    "SELECT kind, text, geometry_json, style_json, time_start_ms, time_end_ms,
                            frame_index, frame_end, fps, page_index
                     FROM entry_annotations WHERE id = ?1 AND entry_id = ?2",
                    params![annotation_id, entry_id],
                    |row| {
                        Ok((
                            row.get(0)?,
                            row.get(1)?,
                            row.get(2)?,
                            row.get(3)?,
                            row.get(4)?,
                            row.get(5)?,
                            row.get(6)?,
                            row.get(7)?,
                            row.get(8)?,
                            row.get(9)?,
                        ))
                    },
                )
                .optional()?;
            let Some((
                existing_kind,
                existing_text,
                existing_geometry,
                existing_style,
                existing_start,
                existing_end,
                existing_frame,
                existing_frame_end,
                existing_fps,
                existing_page,
            )) = existing
            else {
                return Err(CoreError::NotFound(format!(
                    "annotation {annotation_id} on entry {entry_id} not found"
                )));
            };
            let next_kind = match kind {
                Some(value) => normalize_annotation_kind(&value).ok_or_else(|| {
                    CoreError::Validation(format!("unsupported annotation kind: {value}"))
                })?,
                None => normalize_annotation_kind(&existing_kind).ok_or_else(|| {
                    CoreError::Validation(format!(
                        "unsupported existing annotation kind: {existing_kind}"
                    ))
                })?,
            };
            let next_text = text.unwrap_or(existing_text);
            if next_text.chars().count() > 8000 {
                return Err(CoreError::Validation(
                    "annotation text cannot exceed 8000 characters".into(),
                ));
            }
            if matches!(next_kind, "pin" | "note" | "text") && next_text.trim().is_empty() {
                return Err(CoreError::Validation(
                    "pin, note, and text annotations require text".into(),
                ));
            }
            let next_geometry = geometry.unwrap_or_else(|| {
                serde_json::from_str::<Value>(&existing_geometry).unwrap_or_else(|_| json!({}))
            });
            validate_annotation_geometry(next_kind, &next_geometry)?;
            let next_style = match style {
                Some(value) => sanitize_annotation_style(&value),
                None => serde_json::from_str::<Value>(&existing_style)
                    .map(|value| sanitize_annotation_style(&value))
                    .unwrap_or_else(|_| json!({})),
            };
            let next_start = time_start_ms.or(existing_start);
            let next_end = if clear_time_end {
                None
            } else {
                time_end_ms.or(existing_end)
            };
            validate_annotation_times(next_start, next_end)?;
            let now = now_iso();
            vault.writer.execute(
                "UPDATE entry_annotations SET
                    kind = ?1, text = ?2, geometry_json = ?3, style_json = ?4,
                    time_start_ms = ?5, time_end_ms = ?6, frame_index = ?7,
                    frame_end = ?8, fps = ?9, page_index = ?10, updated_at = ?11
                 WHERE id = ?12 AND entry_id = ?13",
                params![
                    next_kind,
                    next_text,
                    next_geometry.to_string(),
                    next_style.to_string(),
                    next_start,
                    next_end,
                    frame_index.or(existing_frame),
                    frame_end.or(existing_frame_end),
                    fps.or(existing_fps),
                    page_index.or(existing_page),
                    now,
                    annotation_id,
                    entry_id
                ],
            )?;
            Ok((
                json!({
                    "annotation_id": annotation_id,
                    "entry_id": entry_id,
                    "kind": next_kind,
                    "updated_at": now
                }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::DeleteAnnotation {
            entry_id,
            annotation_id,
        } => {
            let tx = vault.writer.transaction()?;
            let deleted = tx.execute(
                "DELETE FROM entry_annotations WHERE id = ?1 AND entry_id = ?2",
                params![annotation_id, entry_id],
            )?;
            let deleted_comment = tx.execute(
                "DELETE FROM entry_comments WHERE id = ?1 AND entry_id = ?2",
                params![annotation_id, entry_id],
            )?;
            tx.commit()?;
            if deleted == 0 && deleted_comment == 0 {
                return Err(CoreError::NotFound(format!(
                    "annotation {annotation_id} on entry {entry_id} not found"
                )));
            }
            Ok((
                json!({ "deleted_annotation_id": annotation_id, "entry_id": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::ExtractExternalMetadata { entry_id } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let payload = crate::external_metadata::extract_entry_metadata(vault, entry_id)?;
            Ok((
                payload,
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::HydrateCloud { entry_id } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            let (payload, hydrated) = crate::cloud_hydration::hydrate_entry(vault, entry_id)?;
            Ok((
                payload,
                StateDelta {
                    updated_entry_ids: if hydrated { vec![entry_id] } else { vec![] },
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::ResolveDeletionReview {
            review_id,
            resolution,
            confirm,
        } => {
            let (payload, delta) = crate::mass_deletion::resolve_review(
                vault,
                review_id,
                &resolution,
                confirm.as_deref(),
            )?;
            Ok((payload, delta, vec![], None))
        }
        EntryAction::Duplicate {
            entry_ids,
            folder_override,
        } => {
            if entry_ids.is_empty() {
                return Err(CoreError::Validation("no entries selected to duplicate".into()));
            }
            let mut copied_paths: Vec<std::path::PathBuf> = Vec::new();
            let result = (|| -> Result<(Vec<i64>, bool), CoreError> {
                let tx = vault.writer.transaction()?;
                let now = now_iso();
                let mut new_ids = Vec::new();
                for entry_id in &entry_ids {
                    let source = read_duplicate_source(&tx, *entry_id)?;
                    let new_filename: String;
                    let new_rel_path: Option<String>;
                    let new_title: String;
                    let copy_title = format!("{} (Copy)", source.title);
                    if let Some(root_id) = source.root_id {
                        let root_abs = source.root_abs.clone().ok_or_else(|| {
                            CoreError::NotFound(format!(
                                "root path missing for entry {entry_id}"
                            ))
                        })?;
                        let rel_path = source.rel_path.clone().ok_or_else(|| {
                            CoreError::Validation(format!(
                                "physical entry {entry_id} has no relative path"
                            ))
                        })?;
                        let source_path = std::path::Path::new(&root_abs).join(&rel_path);
                        if !source_path.is_file() {
                            return Err(CoreError::NotFound(format!(
                                "source file is missing: {}",
                                source_path.display()
                            )));
                        }
                        let ext = source.ext.as_str();
                        let stem = std::path::Path::new(&source.filename)
                            .file_stem()
                            .and_then(|value| value.to_str())
                            .unwrap_or(source.filename.as_str());
                        let parent = rel_path
                            .rsplit_once('/')
                            .map(|(parent, _)| parent.to_string())
                            .unwrap_or_default();
                        let mut copy_index = 1usize;
                        let (candidate_filename, candidate_rel_path) = loop {
                            let suffix = if copy_index == 1 {
                                " (Copy)".to_string()
                            } else {
                                format!(" (Copy {copy_index})")
                            };
                            let candidate_filename = if ext.is_empty() {
                                format!("{stem}{suffix}")
                            } else {
                                format!("{stem}{suffix}.{ext}")
                            };
                            let candidate_rel_path = if parent.is_empty() {
                                candidate_filename.clone()
                            } else {
                                format!("{parent}/{candidate_filename}")
                            };
                            let exists_in_db: i64 = tx
                                .query_row(
                                    "SELECT COUNT(*) FROM entries WHERE root_id = ?1 AND rel_path = ?2",
                                    params![root_id, candidate_rel_path],
                                    |row| row.get(0),
                                )?;
                            let candidate_path = std::path::Path::new(&root_abs)
                                .join(&candidate_rel_path);
                            if exists_in_db == 0 && !candidate_path.exists() {
                                break (candidate_filename, candidate_rel_path);
                            }
                            copy_index += 1;
                            if copy_index > 10_000 {
                                return Err(CoreError::Validation(format!(
                                    "could not find a free copy name for {}",
                                    source.filename
                                )));
                            }
                        };
                        let destination = std::path::Path::new(&root_abs)
                            .join(&candidate_rel_path);
                        std::fs::copy(&source_path, &destination)?;
                        copied_paths.push(destination);
                        new_filename = candidate_filename;
                        new_rel_path = Some(candidate_rel_path);
                        let new_stem = std::path::Path::new(&new_filename)
                            .file_stem()
                            .and_then(|value| value.to_str())
                            .unwrap_or(new_filename.as_str());
                        new_title = new_stem.to_string();
                    } else {
                        let ext = source.ext.as_str();
                        new_title = copy_title;
                        new_filename = if ext.is_empty() {
                            new_title.clone()
                        } else {
                            format!("{new_title}.{ext}")
                        };
                        new_rel_path = None;
                    }

                    tx.execute(
                        "INSERT INTO entries
                         (root_id, rel_path, filename, ext, title, note, size_bytes, width, height,
                          duration_ms, file_mtime_ms, quick_hash_blake3, full_hash_blake3,
                          is_animated, link_status, shadow_rel_path, shadow_mode,
                          original_missing_since, source_external_id, created_at, modified_at,
                          indexed_at, deletion_date, deletion_policy)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                                 'ok', NULL, 'none', NULL, NULL, ?15, ?15, ?15, NULL, NULL)",
                        params![
                            source.root_id,
                            new_rel_path,
                            new_filename,
                            source.ext,
                            new_title,
                            source.note,
                            source.size_bytes,
                            source.width,
                            source.height,
                            source.duration_ms,
                            source.file_mtime_ms,
                            source.quick_hash_blake3,
                            source.full_hash_blake3,
                            source.is_animated,
                            now
                        ],
                    )?;
                    let new_id = tx.last_insert_rowid();
                    new_ids.push(new_id);

                    tx.execute(
                        "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at)
                         SELECT ?1, tag_id, ?2 FROM entry_tags WHERE entry_id = ?3",
                        params![new_id, now, entry_id],
                    )?;

                    if let Some(folders) = folder_override.as_ref() {
                        for folder_id in folders {
                            tx.execute(
                                "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id)
                                 VALUES (?1, ?2)",
                                params![new_id, folder_id],
                            )?;
                        }
                    } else {
                        tx.execute(
                            "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id)
                             SELECT ?1, folder_id FROM entry_folders WHERE entry_id = ?2",
                            params![new_id, entry_id],
                        )?;
                    }

                    tx.execute(
                        "INSERT INTO entry_links (entry_id, url, label)
                         SELECT ?1, url, label FROM entry_links WHERE entry_id = ?2 ORDER BY id",
                        params![new_id, entry_id],
                    )?;
                    tx.execute(
                        "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                         SELECT ?1, rank, hex, r, g, b, l, a, b_ok
                         FROM entry_palettes WHERE entry_id = ?2",
                        params![new_id, entry_id],
                    )?;
                    tx.execute(
                        "INSERT INTO entry_fields (entry_id, field_def_id, value_json, updated_at)
                         SELECT ?1, field_def_id, value_json, ?2
                         FROM entry_fields WHERE entry_id = ?3",
                        params![new_id, now, entry_id],
                    )?;
                    tx.execute(
                        "INSERT INTO entry_comments
                         (id, entry_id, text, rect_x, rect_y, rect_w, rect_h, created_at)
                         SELECT lower(hex(randomblob(16))), ?1, text, rect_x, rect_y, rect_w, rect_h, ?2
                         FROM entry_comments WHERE entry_id = ?3",
                        params![new_id, now, entry_id],
                    )?;
                    refresh_entry_fts(&tx, new_id)?;
                }
                tx.commit()?;
                Ok((new_ids, true))
            })();
            match result {
                Ok((new_entry_ids, folders_dirty)) => Ok((
                    json!({ "new_entry_ids": new_entry_ids, "count": new_entry_ids.len() }),
                    StateDelta {
                        updated_entry_ids: new_entry_ids,
                        facets_dirty: true,
                        folders_dirty,
                        ..Default::default()
                    },
                    vec![],
                    None,
                )),
                Err(err) => {
                    for path in copied_paths {
                        let _ = std::fs::remove_file(path);
                    }
                    Err(err)
                }
            }
        }
        EntryAction::RegenThumbs {
            entry_ids,
            exts,
            force,
        } => {
            let id_filter: std::collections::HashSet<i64> = entry_ids.into_iter().collect();
            let ext_filter: std::collections::HashSet<String> = exts
                .into_iter()
                .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|e| !e.is_empty())
                .collect();

            type RegenRow = (i64, String, String, String, String);
            let targets: Vec<RegenRow> = {
                let mut stmt = vault.reader.prepare(
                    "SELECT e.id, r.abs_path, e.rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                     FROM entries e
                     JOIN roots r ON r.id = e.root_id
                     WHERE e.deletion_date IS NULL AND e.rel_path IS NOT NULL
                       AND COALESCE(e.link_status, 'ok') != 'missing'
                     ORDER BY e.id",
                )?;
                let rows: Vec<RegenRow> = stmt
                    .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
                    .collect::<Result<Vec<RegenRow>, _>>()?
                    .into_iter()
                    .filter(|(id, _, _, ext, _)| {
                        (id_filter.is_empty() || id_filter.contains(id))
                            && (ext_filter.is_empty() || ext_filter.contains(&ext.to_ascii_lowercase()))
                    })
                    .collect();
                rows
            };

    // Remove the 200-item cap on RegenThumbs when running in background
    let targets: Vec<RegenRow> = targets;
            if targets.len() > 8 {
                let queued = targets.len();
                let vdir = vault.vault_dir.clone();
                let _ = std::thread::Builder::new()
                    .name("vvault-regen-thumbs".into())
                    .spawn(move || {
                        let Ok(bg_db) = VaultDb::open(&vdir) else {
                            return;
                        };
                        for (eid, root_abs, rel_path, ext, thumb_key) in targets {
                            let src = crate::storage::join_normalized_path(&root_abs, &rel_path);
                            if !src.is_file() {
                                continue;
                            }
                            if force {
                                let old = crate::storage::entry_thumb_path(&vdir, &thumb_key);
                                let _ = std::fs::remove_file(old);
                            } else if crate::storage::resolve_existing_thumb(&vdir, &thumb_key)
                                .is_some()
                            {
                                continue;
                            }
                            if let Ok(meta) = crate::media::generate_entry_thumbnail_and_palette(
                                &src, &ext, &vdir, &thumb_key, 320,
                            ) {
                                save_entry_palette_rows(&bg_db.writer, eid, &meta.palette);
                                if meta.thumb_written {
                                    let _ = crate::media::store_visual_hash_for_thumb(
                                        &bg_db.writer,
                                        &vdir,
                                        eid,
                                        &thumb_key,
                                    );
                                }
                            }
                        }
                    });
                return Ok((
                    json!({
                        "regenerated": 0,
                        "queued": queued,
                        "background": true,
                        "failed": 0,
                        "entry_ids": []
                    }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }

            let mut regenerated = 0usize;
            let mut failed = 0usize;
            let mut updated_ids = Vec::new();
            for (eid, root_abs, rel_path, ext, thumb_key) in targets {
                let src = crate::storage::join_normalized_path(&root_abs, &rel_path);
                if !src.is_file() {
                    continue;
                }
                if force {
                    let old = crate::storage::entry_thumb_path(&vault.vault_dir, &thumb_key);
                    let _ = std::fs::remove_file(old);
                } else if crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                    .is_some()
                {
                    continue;
                }
                match crate::media::generate_entry_thumbnail_and_palette(
                    &src,
                    &ext,
                    &vault.vault_dir,
                    &thumb_key,
                    320,
                ) {
                    Ok(meta) if meta.thumb_written => {
                        save_entry_palette_rows(&vault.writer, eid, &meta.palette);
                        let _ = crate::media::store_visual_hash_for_thumb(
                            &vault.writer,
                            &vault.vault_dir,
                            eid,
                            &thumb_key,
                        );
                        regenerated += 1;
                        updated_ids.push(eid);
                    }
                    _ => {
                        failed += 1;
                    }
                }
            }
            Ok((
                json!({
                    "regenerated": regenerated,
                    "failed": failed,
                    "entry_ids": updated_ids
                }),
                StateDelta {
                    updated_entry_ids: updated_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::RefreshPalettes { entry_ids, force } => {
            let id_filter: std::collections::HashSet<i64> = entry_ids.into_iter().collect();
            type PalRow = (i64, Option<String>, Option<String>, String, String);
            let rows: Vec<PalRow> = vault
                .reader
                .prepare(
                    "SELECT e.id, r.abs_path, e.rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                     FROM entries e
                     LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.deletion_date IS NULL
                       AND COALESCE(e.link_status, 'ok') != 'missing'
                     ORDER BY e.id",
                )?
                .query_map([], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })?
                .collect::<Result<Vec<_>, _>>()?
                .into_iter()
                .filter(|(id, _, _, _, _)| id_filter.is_empty() || id_filter.contains(id))
                .collect();

            let mut updated_ids = Vec::new();
            for (eid, root_abs, rel_path, ext, thumb_key) in rows {
                if !force {
                    let has_pal: bool = vault
                        .reader
                        .query_row(
                            "SELECT EXISTS(SELECT 1 FROM entry_palettes WHERE entry_id = ?1)",
                            params![eid],
                            |r| r.get(0),
                        )
                        .unwrap_or(false);
                    if has_pal {
                        continue;
                    }
                }
                // Always prefer existing cached .webp thumbnail first so >24 MP / >160 MP files stay instant!
                let palette = if let Some(thumb) =
                    crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                {
                    crate::media::open_image_sniffed(&thumb)
                        .ok()
                        .map(|img| {
                            let rgba = img.to_rgba8();
                            crate::media::extract_palette_from_rgba(rgba.as_raw(), 7)
                        })
                        .unwrap_or_default()
                } else if let (Some(abs), Some(rel)) = (root_abs, rel_path) {
                    let src = crate::storage::join_normalized_path(&abs, &rel);
                    if src.is_file() {
                        crate::media::generate_entry_thumbnail_and_palette(
                            &src,
                            &ext,
                            &vault.vault_dir,
                            &thumb_key,
                            320,
                        )
                        .map(|m| m.palette)
                        .unwrap_or_default()
                    } else {
                        vec![]
                    }
                } else {
                    vec![]
                };
                if !palette.is_empty() {
                    save_entry_palette_rows(&vault.writer, eid, &palette);
                    updated_ids.push(eid);
                }
            }
            Ok((
                json!({ "updated": updated_ids.len(), "entry_ids": updated_ids }),
                StateDelta {
                    updated_entry_ids: updated_ids,
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
        EntryAction::RunOcr { entry_ids, limit } => {
            use vvault_brain::OcrEngine;
            let max_items = limit.unwrap_or(24).clamp(1, 200) as usize;
            let id_filter: std::collections::HashSet<i64> = entry_ids.into_iter().collect();
            let max_edge_px: u32 = {
                #[cfg(feature = "nightly")]
                {
                    vault
                        .reader
                        .query_row(
                            "SELECT value_json FROM settings WHERE key = 'brain_tuning_dev'",
                            [],
                            |r| r.get::<_, String>(0),
                        )
                        .ok()
                        .and_then(|raw| {
                            serde_json::from_str::<vvault_brain::BrainTuningConfig>(&raw).ok()
                        })
                        .map(|c| c.sanitized().ocr_max_edge_px)
                        .unwrap_or(1800)
                }
                #[cfg(not(feature = "nightly"))]
                {
                    1800
                }
            };

            let targets: Vec<(i64, String, String)> = {
                let mut stmt = vault.reader.prepare(
                    "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)), lower(e.ext)
                     FROM entries e
                     WHERE e.deletion_date IS NULL
                       AND COALESCE(e.link_status, 'ok') != 'missing'
                       AND (?1 = 1 OR COALESCE(e.ocr_text, '') = '')
                       AND lower(e.ext) IN ('png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'avif', 'psd', 'psb', 'afphoto', 'afdesign', 'afpub', 'af', 'ai', 'fig', 'sketch', 'kra', 'ora', 'procreate', 'svg', 'pdf', 'mp4', 'mov', 'webm', 'mkv', 'avi', 'ogv', 'm4v')
                     ORDER BY e.id",
                )?;
                let explicit = i64::from(!id_filter.is_empty());
                let rows = stmt
                    .query_map(params![explicit], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
                    })?
                    .collect::<Result<Vec<_>, _>>()?
                    .into_iter()
                    .filter(|(id, _, _)| id_filter.is_empty() || id_filter.contains(id))
                    .take(max_items)
                    .collect();
                rows
            };

            #[cfg(not(feature = "nightly"))]
            let dev_engine: Option<String> = None;
            #[cfg(feature = "nightly")]
            let dev_engine: Option<String> = vault
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'brain_tuning_dev'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| {
                    serde_json::from_str::<vvault_brain::BrainTuningConfig>(&raw).ok()
                })
                .map(|c| c.ocr_engine);
            let paddle_installed = crate::ocr::PaddleOcrOnnxEngine {
                model_dir: crate::handlers::semantic::pack_dir(
                    crate::handlers::semantic::PADDLE_OCR_PACK_ID,
                ),
            }
            .is_installed();
            let engine_choice: String = vault
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'ocr_engine'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| serde_json::from_str::<String>(&raw).ok())
                .or(dev_engine)
                .unwrap_or_else(|| {
                    if paddle_installed {
                        "paddleocr-onnx".to_string()
                    } else {
                        "winrt".to_string()
                    }
                });
            let paddle_engine = crate::ocr::PaddleOcrOnnxEngine {
                model_dir: crate::handlers::semantic::pack_dir(
                    crate::handlers::semantic::PADDLE_OCR_PACK_ID,
                ),
            };
            let use_paddle = matches!(
                engine_choice.trim().to_ascii_lowercase().as_str(),
                "paddleocr-onnx" | "paddle_onnx"
            );
            let mut processed = 0usize;
            let mut with_text = 0usize;
            let mut failed = 0usize;
            let mut last_error: Option<String> = None;
            let mut used_engine = if use_paddle {
                "paddleocr-onnx".to_string()
            } else {
                "winrt".to_string()
            };
            let mut updated_ids = Vec::new();
            for (eid, thumb_key, ext) in targets {
                let is_video = crate::video_frames::is_video_ext(&ext);
                let res: Result<String, vvault_brain::BrainError> = if is_video {
                    let frame_dir = std::env::temp_dir().join(format!(
                        "vvault_vocr_{}_{}",
                        std::process::id(),
                        eid
                    ));
                    let mut ocr_sources: Vec<std::path::PathBuf> = Vec::new();
                    if let Ok(Some((src_path, _))) = crate::dispatcher::resolve_asset_file_for_db(vault, eid) {
                        if let Ok(frames) = crate::video_frames::extract_deduped_keyframes(&src_path, &frame_dir, false) {
                            for (_, fp, _) in frames.into_iter().take(6) {
                                ocr_sources.push(fp);
                            }
                        }
                    }
                    if ocr_sources.is_empty() {
                        if let Some(tp) = crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key) {
                            ocr_sources.push(tp);
                        }
                    }
                    if ocr_sources.is_empty() {
                        failed += 1;
                        last_error = Some(format!("no video frames or thumbnail available for entry {eid}"));
                        let _ = std::fs::remove_dir_all(&frame_dir);
                        continue;
                    }
                    processed += 1;
                    let mut seen_lines = std::collections::HashSet::<String>::new();
                    let mut combined = Vec::<String>::new();
                    let mut any_ok = false;
                    let mut last_frame_err: Option<vvault_brain::BrainError> = None;
                    for src in &ocr_sources {
                        let r = if use_paddle {
                            match paddle_engine.try_extract_paddle(src, max_edge_px) {
                                Ok(t) if !t.trim().is_empty() => Ok(t),
                                Ok(_) => crate::ocr::WinRtOcrEngine.extract_text(src, max_edge_px),
                                Err(perr) => {
                                    used_engine = format!("winrt (fallback: {perr})");
                                    crate::ocr::WinRtOcrEngine.extract_text(src, max_edge_px)
                                }
                            }
                        } else {
                            crate::ocr::WinRtOcrEngine.extract_text(src, max_edge_px)
                        };
                        match r {
                            Ok(txt) => {
                                any_ok = true;
                                for line in txt.lines() {
                                    let lt = line.trim();
                                    let lk = lt.to_ascii_lowercase();
                                    if !lt.is_empty() && seen_lines.insert(lk) {
                                        combined.push(lt.to_string());
                                    }
                                }
                            }
                            Err(e) => last_frame_err = Some(e),
                        }
                    }
                    let _ = std::fs::remove_dir_all(&frame_dir);
                    if any_ok {
                        Ok(combined.join("\n"))
                    } else {
                        Err(last_frame_err.unwrap_or_else(|| vvault_brain::BrainError::Ocr("video OCR failed".into())))
                    }
                } else {
                    let direct_ok = matches!(
                        ext.as_str(),
                        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff" | "avif" | "psd" | "psb"
                    );
                    let resolved_src = if direct_ok {
                        crate::dispatcher::resolve_asset_file_for_db(vault, eid)
                            .ok()
                            .flatten()
                            .map(|(p, _)| p)
                            .or_else(|| crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key))
                    } else {
                        crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                    };
                    let Some(src) = resolved_src else {
                        failed += 1;
                        last_error = Some(format!("no image or preview available for entry {eid}"));
                        continue;
                    };
                    processed += 1;
                    if use_paddle {
                        match paddle_engine.try_extract_paddle(&src, max_edge_px) {
                            Ok(t) if !t.trim().is_empty() => Ok(t),
                            Ok(_) => crate::ocr::WinRtOcrEngine.extract_text(&src, max_edge_px),
                            Err(perr) => {
                                used_engine = format!("winrt (fallback: {perr})");
                                crate::ocr::WinRtOcrEngine.extract_text(&src, max_edge_px)
                            }
                        }
                    } else {
                        crate::ocr::WinRtOcrEngine.extract_text(&src, max_edge_px)
                    }
                };
                match res {
                    Ok(text) => {
                        let trimmed = text.trim();
                        let _ = vault.writer.execute(
                            "UPDATE entries SET ocr_text = ?1 WHERE id = ?2",
                            params![trimmed, eid],
                        );
                        if !trimmed.is_empty() {
                            with_text += 1;
                        }
                        updated_ids.push(eid);
                    }
                    Err(err) => {
                        failed += 1;
                        last_error = Some(err.to_string());
                    }
                }
            }
            if !updated_ids.is_empty() {
                let _ = crate::db::refresh_entries_fts_batch(&vault.writer, &updated_ids);
            }
            Ok((
                json!({
                    "processed": processed,
                    "with_text": with_text,
                    "failed": failed,
                    "last_error": last_error,
                    "engine": used_engine,
                    "entry_ids": updated_ids
                }),
                StateDelta {
                    updated_entry_ids: updated_ids,
                    ..Default::default()
                },
                vec![],
                None,
            ))
        }
    }
}

pub fn save_entry_palette_rows(conn: &rusqlite::Connection, entry_id: i64, palette: &[String]) {
    if palette.is_empty() {
        return;
    }
    let _ = conn.execute("DELETE FROM entry_palettes WHERE entry_id = ?1", params![entry_id]);
    for (rank, hex) in palette.iter().enumerate() {
        if let Ok((r, g, b, l, a, b_ok)) = crate::db::hex_to_rgb_oklab(hex) {
            let _ = conn.execute(
                "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
            );
        }
    }
}

pub fn query_entry(db: Option<&VaultDb>, q: EntryQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        EntryQuery::GetDetail { entry_id } => fetch_single_detail(vault, entry_id),
        EntryQuery::GetDetailsBatch { entry_ids } => {
            let mut out = Vec::with_capacity(entry_ids.len());
            for eid in entry_ids.into_iter().take(500) {
                if let Ok(d) = fetch_single_detail(vault, eid) {
                    out.push(d);
                }
            }
            Ok(json!({ "details": out }))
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
                "SELECT id, title, ext, width, height, is_animated,
                        COALESCE(quick_hash_blake3, CAST(id AS TEXT)), size_bytes, link_status, duration_ms,
                        created_at, modified_at,
                        (SELECT ef.folder_id FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id
                         WHERE ef.entry_id = entries.id AND f.deletion_date IS NULL
                         ORDER BY f.sort_order, f.name LIMIT 1)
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
                        created_at: r.get(10)?,
                        modified_at: r.get(11)?,
                        primary_folder_id: r.get(12)?,
                        duplicate_count: 0,
                        matched_timestamp_ms: None,
                        match_confidence: None,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            attach_top_colors(&vault.reader, &mut cards)?;
            attach_duplicate_counts(&vault.reader, &mut cards)?;
            Ok(serde_json::to_value(cards)?)
        }
        EntryQuery::GetComments { entry_id } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            Ok(Value::Array(fetch_comments(&vault.reader, entry_id)?))
        }
        EntryQuery::ListAnnotation { entry_id } => {
            ensure_entry_exists(&vault.reader, entry_id)?;
            Ok(Value::Array(fetch_annotations(&vault.reader, entry_id)?))
        }
        EntryQuery::PendingDeletionReviews => {
            Ok(Value::Array(crate::mass_deletion::list_pending_reviews(vault)?))
        }
        EntryQuery::ArchivePreview { entry_id } => {
            let (path, _) = crate::resolve_asset_file_for_db(vault, entry_id)?
                .ok_or_else(|| CoreError::NotFound(format!("archive file missing for entry {entry_id}")))?;
            let file = std::fs::File::open(&path)?;
            let mut archive = zip::ZipArchive::new(file)
                .map_err(|e| CoreError::Validation(format!("archive open failed: {e}")))?;
            let mut file_count: usize = 0;
            let mut folder_count: usize = 0;
            let mut total_bytes: u64 = 0;
            let mut sample_names: Vec<String> = Vec::new();
            let total_entries = archive.len().min(4096);
            for i in 0..total_entries {
                if let Ok(entry) = archive.by_index_raw(i) {
                    let name = entry.name().to_string();
                    if entry.is_dir() || name.ends_with('/') {
                        folder_count += 1;
                    } else {
                        file_count += 1;
                        total_bytes = total_bytes.saturating_add(entry.size());
                        if sample_names.len() < 4 {
                            let base = name.rsplit('/').next().unwrap_or(&name);
                            if !base.is_empty() && !base.starts_with('.') && !name.contains("__MACOSX/") {
                                sample_names.push(base.to_string());
                            }
                        }
                    }
                }
            }
            Ok(json!({
                "file_count": file_count,
                "folder_count": folder_count,
                "total_uncompressed_bytes": total_bytes,
                "sample_names": sample_names,
                "truncated": archive.len() > total_entries,
            }))
        }
        EntryQuery::PsdInspect { entry_id } => {
            let (path, _) = crate::resolve_asset_file_for_db(vault, entry_id)?
                .ok_or_else(|| CoreError::NotFound(format!("PSD file missing for entry {entry_id}")))?;
            crate::media::inspect_psd_with_craft(&path)
        }
    }
}

fn fetch_single_detail(vault: &VaultDb, entry_id: i64) -> Result<Value, CoreError> {
    let mut row = vault
        .reader
        .query_row(
            "SELECT e.id, e.root_id, r.abs_path, e.rel_path, e.filename, e.ext, e.title, e.note,
                    e.size_bytes, e.width, e.height, e.duration_ms, e.is_animated, e.link_status,
                    e.created_at, e.modified_at, e.indexed_at, e.file_mtime_ms, e.deletion_date, e.deletion_policy,
                    e.shadow_rel_path, e.shadow_mode, e.original_missing_since,
                    e.last_known_abs_path, e.ai_description, COALESCE(e.ocr_text, '')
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
                    "indexed_at": r.get::<_, String>(16)?,
                    "file_mtime_ms": r.get::<_, Option<i64>>(17)?,
                    "deletion_date": r.get::<_, Option<String>>(18)?,
                    "deletion_policy": r.get::<_, Option<String>>(19)?,
                    "shadow_rel_path": r.get::<_, Option<String>>(20)?,
                    "shadow_mode": r.get::<_, String>(21)?,
                    "original_missing_since": r.get::<_, Option<String>>(22)?,
                    "last_known_abs_path": r.get::<_, Option<String>>(23)?,
                    "ai_description": r.get::<_, Option<String>>(24)?,
                    "ocr_text": r.get::<_, String>(25)?,
                }))
            },
        )
        .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;
    if row.get("link_status").and_then(Value::as_str) == Some("cloud_offline") {
        if let (Some(root_abs), Some(rel_path)) = (
            row.get("root_abs_path").and_then(Value::as_str),
            row.get("rel_path").and_then(Value::as_str),
        ) {
            let full_path = crate::storage::join_normalized_path(root_abs, rel_path);
            let provider = crate::cloud_hydration::detect_provider(&full_path);
            row["cloud_provider"] = json!(provider.label());
            row["cloud_provider_id"] = json!(provider.id());
        }
    }

    let ai_knowledge: Value = vault
        .reader
        .query_row(
            "SELECT summary, keywords_json, objects_json, style_mood, source, model_id, confidence, updated_at
             FROM entry_ai_knowledge WHERE entry_id = ?1",
            params![entry_id],
            |r| {
                let kw: Vec<String> = serde_json::from_str(&r.get::<_, String>(1)?).unwrap_or_default();
                let obj: Vec<String> = serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default();
                Ok(json!({
                    "summary": r.get::<_, String>(0)?,
                    "keywords": kw,
                    "objects": obj,
                    "style_mood": r.get::<_, String>(3)?,
                    "source": r.get::<_, String>(4)?,
                    "model_id": r.get::<_, String>(5)?,
                    "confidence": r.get::<_, f64>(6)?,
                    "updated_at": r.get::<_, String>(7)?,
                }))
            },
        )
        .unwrap_or(Value::Null);

    let mut direct_tags_stmt = vault.reader.prepare_cached(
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

    let mut inherited_stmt = vault.reader.prepare_cached(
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

    let mut folders_stmt = vault.reader.prepare_cached(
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

    let mut links_stmt = vault
        .reader
        .prepare_cached("SELECT url FROM entry_links WHERE entry_id = ?1 ORDER BY id")?;
    let links: Vec<String> = links_stmt
        .query_map(params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pal_stmt = vault
        .reader
        .prepare_cached("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
    let palette: Vec<String> = pal_stmt
        .query_map(params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut fields_stmt = vault.reader.prepare_cached(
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

    let subject_id_str = entry_id.to_string();
    let mut rel_stmt = vault.reader.prepare_cached(
        "SELECT r.id, r.subject_kind, r.subject_id, r.predicate, r.object_kind, r.object_id,
                r.metadata_json,
                CASE r.subject_kind
                  WHEN 'entry' THEN (SELECT title FROM entries WHERE id = CAST(r.subject_id AS INTEGER))
                  WHEN 'folder' THEN (SELECT name FROM folders WHERE id = r.subject_id)
                  WHEN 'tag' THEN (SELECT name FROM tags WHERE id = CAST(r.subject_id AS INTEGER))
                  ELSE NULL
                END AS subject_label,
                CASE r.object_kind
                  WHEN 'entry' THEN (SELECT title FROM entries WHERE id = CAST(r.object_id AS INTEGER))
                  WHEN 'folder' THEN (SELECT name FROM folders WHERE id = r.object_id)
                  WHEN 'tag' THEN (SELECT name FROM tags WHERE id = CAST(r.object_id AS INTEGER))
                  ELSE NULL
                END AS object_label
         FROM relations r
         WHERE (r.subject_kind = 'entry' AND r.subject_id = ?1)
            OR (r.object_kind = 'entry' AND r.object_id = ?1)
         ORDER BY r.id",
    )?;
    let relations: Vec<Value> = rel_stmt
        .query_map(params![subject_id_str], |r| {
            let pred: String = r.get(3)?;
            let meta_raw: String = r.get(6)?;
            Ok(json!({
                "id": r.get::<_, i64>(0)?,
                "subject_kind": r.get::<_, String>(1)?,
                "subject_id": r.get::<_, String>(2)?,
                "predicate": pred,
                "relation_kind": crate::handlers::relations_fields::normalize_relation_kind(&pred),
                "object_kind": r.get::<_, String>(4)?,
                "object_id": r.get::<_, String>(5)?,
                "metadata_json": meta_raw,
                "subject_label": r.get::<_, Option<String>>(7)?,
                "object_label": r.get::<_, Option<String>>(8)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut hidden_stmt = vault.reader.prepare_cached(
        "SELECT fd.id
         FROM field_defs fd
         LEFT JOIN entry_field_visibility efv
           ON efv.field_def_id = fd.id AND efv.entry_id = ?1
         WHERE COALESCE(efv.is_hidden, fd.default_hidden) != 0",
    )?;
    let hidden_field_ids: Vec<i64> = hidden_stmt
        .query_map(params![entry_id], |r| r.get::<_, i64>(0))?
        .collect::<Result<Vec<_>, _>>()
        .unwrap_or_default();

    let comments = fetch_comments(&vault.reader, entry_id)?;
    let annotations = fetch_annotations(&vault.reader, entry_id)?;
    let external_metadata: Option<Value> = vault
        .reader
        .query_row(
            "SELECT exif_json, xmp_json, source_hash, extracted_at, error
             FROM entry_external_metadata WHERE entry_id = ?1",
            params![entry_id],
            |row| {
                let exif_json: String = row.get(0)?;
                let xmp_json: String = row.get(1)?;
                Ok(json!({
                    "exif": serde_json::from_str::<Value>(&exif_json).unwrap_or_else(|_| json!({})),
                    "xmp": serde_json::from_str::<Value>(&xmp_json).unwrap_or_else(|_| json!({})),
                    "source_hash": row.get::<_, Option<String>>(2)?,
                    "extracted_at": row.get::<_, Option<String>>(3)?,
                    "error": row.get::<_, Option<String>>(4)?,
                }))
            },
        )
        .ok();

    let mut detail = row;
    if let Some(obj) = detail.as_object_mut() {
        obj.insert("ai_knowledge".into(), ai_knowledge);
        obj.insert("tags".into(), Value::Array(direct_tags));
        obj.insert("inherited_tags".into(), Value::Array(inherited_tags));
        obj.insert("folders".into(), Value::Array(folders));
        obj.insert("links".into(), json!(links));
        obj.insert("palette".into(), json!(palette));
        obj.insert("custom_fields".into(), Value::Array(custom_fields));
        obj.insert("hidden_field_ids".into(), json!(hidden_field_ids));
        obj.insert("relations".into(), Value::Array(relations));
        obj.insert("comments".into(), Value::Array(comments));
        obj.insert("annotations".into(), Value::Array(annotations));
        obj.insert(
            "external_metadata".into(),
            external_metadata.unwrap_or(Value::Null),
        );
    }
    Ok(detail)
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

pub fn fetch_annotations(
    conn: &rusqlite::Connection,
    entry_id: i64,
) -> Result<Vec<Value>, CoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, entry_id, kind, text, geometry_json, style_json,
                time_start_ms, time_end_ms, frame_index, frame_end, fps,
                page_index, created_at, updated_at
         FROM entry_annotations
         WHERE entry_id = ?1
         ORDER BY COALESCE(time_start_ms, -1), created_at, id",
    )?;
    let list = stmt
        .query_map(params![entry_id], |r| {
            let geometry_json: String = r.get(4)?;
            let style_json: String = r.get(5)?;
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "entry_id": r.get::<_, i64>(1)?,
                "kind": r.get::<_, String>(2)?,
                "text": r.get::<_, String>(3)?,
                "geometry": serde_json::from_str::<Value>(&geometry_json)
                    .unwrap_or_else(|_| json!({})),
                "style": serde_json::from_str::<Value>(&style_json)
                    .unwrap_or_else(|_| json!({})),
                "time_start_ms": r.get::<_, Option<i64>>(6)?,
                "time_end_ms": r.get::<_, Option<i64>>(7)?,
                "frame_index": r.get::<_, Option<i64>>(8)?,
                "frame_end": r.get::<_, Option<i64>>(9)?,
                "fps": r.get::<_, Option<f64>>(10)?,
                "page_index": r.get::<_, Option<i64>>(11)?,
                "created_at": r.get::<_, String>(12)?,
                "updated_at": r.get::<_, String>(13)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(list)
}

pub fn fetch_comments(conn: &rusqlite::Connection, entry_id: i64) -> Result<Vec<Value>, CoreError> {
    let list = fetch_annotations(conn, entry_id)?
        .into_iter()
        .filter_map(|annotation| {
            if annotation.get("kind").and_then(Value::as_str) != Some("region_note") {
                return None;
            }
            let geometry = annotation.get("geometry").cloned().unwrap_or_else(|| json!({}));
            let number = |key: &str| geometry.get(key).and_then(Value::as_f64).unwrap_or(0.0);
            Some(json!({
                "id": annotation.get("id").cloned().unwrap_or(Value::Null),
                "text": annotation.get("text").cloned().unwrap_or(json!("")),
                "rect": {
                    "x": number("x"),
                    "y": number("y"),
                    "width": number("w"),
                    "height": number("h"),
                },
                "time_start_ms": annotation.get("time_start_ms").cloned().unwrap_or(Value::Null),
                "time_end_ms": annotation.get("time_end_ms").cloned().unwrap_or(Value::Null),
                "frame_index": annotation.get("frame_index").cloned().unwrap_or(Value::Null),
                "fps": annotation.get("fps").cloned().unwrap_or(Value::Null),
                "created_at": annotation.get("created_at").cloned().unwrap_or(json!("")),
            }))
        })
        .collect();
    Ok(list)
}

fn normalize_annotation_kind(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "pin" | "pin_note" => Some("pin"),
        "note" => Some("note"),
        "rectangle" | "rect" => Some("rectangle"),
        "ellipse" | "circle" => Some("ellipse"),
        "arrow" => Some("arrow"),
        "freehand" | "path" => Some("freehand"),
        "text" => Some("text"),
        "region_note" => Some("region_note"),
        _ => None,
    }
}

fn annotation_number(geometry: &Value, key: &str) -> Option<f64> {
    geometry
        .get(key)
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite())
}

fn unit_interval(value: f64) -> bool {
    (-0.05..=1.05).contains(&value)
}

fn validate_annotation_geometry(kind: &str, geometry: &Value) -> Result<(), CoreError> {
    let Some(_object) = geometry.as_object() else {
        return Err(CoreError::Validation(
            "annotation geometry must be a JSON object".into(),
        ));
    };
    let require_point = |keys: &[&str]| -> Result<(), CoreError> {
        for key in keys {
            let Some(value) = annotation_number(geometry, key) else {
                return Err(CoreError::Validation(format!(
                    "{kind} annotation requires numeric geometry.{key}"
                )));
            };
            if !unit_interval(value) {
                return Err(CoreError::Validation(format!(
                    "annotation geometry.{key} must be normalized between 0 and 1"
                )));
            }
        }
        Ok(())
    };
    match kind {
        "pin" | "note" | "text" => require_point(&["x", "y"]),
        "rectangle" | "ellipse" => {
            require_point(&["x", "y"])?;
            let width = annotation_number(geometry, "w")
                .filter(|value| *value > 0.0001 && *value <= 1.05)
                .ok_or_else(|| {
                    CoreError::Validation(format!(
                        "{kind} annotation requires positive normalized geometry.w"
                    ))
                })?;
            let height = annotation_number(geometry, "h")
                .filter(|value| *value > 0.0001 && *value <= 1.05)
                .ok_or_else(|| {
                    CoreError::Validation(format!(
                        "{kind} annotation requires positive normalized geometry.h"
                    ))
                })?;
            let x = annotation_number(geometry, "x").unwrap_or(0.0);
            let y = annotation_number(geometry, "y").unwrap_or(0.0);
            if x + width > 1.05 || y + height > 1.05 {
                return Err(CoreError::Validation(
                    "shape annotation exceeds the normalized asset bounds".into(),
                ));
            }
            Ok(())
        }
        "region_note" => {
            require_point(&["x", "y"])?;
            for key in ["w", "h"] {
                let Some(value) = annotation_number(geometry, key) else {
                    return Err(CoreError::Validation(format!(
                        "region_note annotation requires numeric geometry.{key}"
                    )));
                };
                if !(0.0..=1.05).contains(&value) {
                    return Err(CoreError::Validation(format!(
                        "annotation geometry.{key} must be normalized between 0 and 1"
                    )));
                }
            }
            Ok(())
        }
        "arrow" => {
            require_point(&["x1", "y1", "x2", "y2"])?;
            let dx = annotation_number(geometry, "x2").unwrap_or(0.0)
                - annotation_number(geometry, "x1").unwrap_or(0.0);
            let dy = annotation_number(geometry, "y2").unwrap_or(0.0)
                - annotation_number(geometry, "y1").unwrap_or(0.0);
            if dx.abs() + dy.abs() < 0.0001 {
                return Err(CoreError::Validation(
                    "arrow annotation needs distinct start and end points".into(),
                ));
            }
            Ok(())
        }
        "freehand" => {
            let points = geometry
                .get("points")
                .and_then(Value::as_array)
                .ok_or_else(|| {
                    CoreError::Validation(
                        "freehand annotation requires a points array".into(),
                    )
                })?;
            if points.len() < 2 {
                return Err(CoreError::Validation(
                    "freehand annotation requires at least two points".into(),
                ));
            }
            if points.len() > 4000 {
                return Err(CoreError::Validation(
                    "freehand annotation cannot exceed 4000 points".into(),
                ));
            }
            for point in points {
                let (x, y) = if let Some(arr) = point.as_array() {
                    if arr.len() < 2 {
                        return Err(CoreError::Validation(
                            "freehand points require numeric x and y".into(),
                        ));
                    }
                    let px = arr[0].as_f64().filter(|v| v.is_finite()).ok_or_else(|| {
                        CoreError::Validation("freehand points require numeric x".into())
                    })?;
                    let py = arr[1].as_f64().filter(|v| v.is_finite()).ok_or_else(|| {
                        CoreError::Validation("freehand points require numeric y".into())
                    })?;
                    (px, py)
                } else {
                    let px = annotation_number(point, "x").ok_or_else(|| {
                        CoreError::Validation("freehand points require numeric x".into())
                    })?;
                    let py = annotation_number(point, "y").ok_or_else(|| {
                        CoreError::Validation("freehand points require numeric y".into())
                    })?;
                    (px, py)
                };
                if !unit_interval(x) || !unit_interval(y) {
                    return Err(CoreError::Validation(
                        "freehand points must be normalized between 0 and 1".into(),
                    ));
                }
            }
            Ok(())
        }
        _ => Err(CoreError::Validation(format!(
            "unsupported annotation kind: {kind}"
        ))),
    }
}

fn validate_annotation_times(
    time_start_ms: Option<i64>,
    time_end_ms: Option<i64>,
) -> Result<(), CoreError> {
    if time_start_ms.is_some_and(|value| value < 0) || time_end_ms.is_some_and(|value| value < 0) {
        return Err(CoreError::Validation(
            "annotation time values cannot be negative".into(),
        ));
    }
    if time_end_ms.is_some() && time_start_ms.is_none() {
        return Err(CoreError::Validation(
            "a temporal annotation range requires time_start_ms".into(),
        ));
    }
    if let (Some(start), Some(end)) = (time_start_ms, time_end_ms) {
        if end < start {
            return Err(CoreError::Validation(
                "annotation time range cannot end before it starts".into(),
            ));
        }
    }
    Ok(())
}

fn valid_annotation_color(value: &str) -> bool {
    let color = value.trim();
    if let Some(hex) = color.strip_prefix('#') {
        return matches!(hex.len(), 3 | 4 | 6 | 8)
            && hex.chars().all(|ch| ch.is_ascii_hexdigit());
    }
    (color.starts_with("rgb(") || color.starts_with("rgba(")) && color.ends_with(')')
}

fn sanitize_annotation_style(style: &Value) -> Value {
    let mut clean = serde_json::Map::new();
    if let Some(object) = style.as_object() {
        if let Some(color) = object
            .get("color")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| valid_annotation_color(value))
        {
            clean.insert("color".into(), json!(color));
        }
        if let Some(width) = object.get("strokeWidth").and_then(Value::as_f64) {
            if width.is_finite() {
                clean.insert("strokeWidth".into(), json!(width.clamp(1.0, 40.0)));
            }
        }
        if let Some(opacity) = object.get("opacity").and_then(Value::as_f64) {
            if opacity.is_finite() {
                clean.insert("opacity".into(), json!(opacity.clamp(0.0, 1.0)));
            }
        }
        if let Some(font_size) = object.get("fontSize").and_then(Value::as_f64) {
            if font_size.is_finite() {
                clean.insert("fontSize".into(), json!(font_size.clamp(8.0, 96.0)));
            }
        }
    }
    Value::Object(clean)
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

/// Computes active duplicate counts (`quick_hash_blake3` + `size_bytes`) for cards in the window.
pub fn attach_duplicate_counts(
    conn: &rusqlite::Connection,
    cards: &mut [EntryCardDto],
) -> Result<(), CoreError> {
    if cards.is_empty() {
        return Ok(());
    }
    let mut keys: Vec<(String, u64)> = Vec::new();
    let mut seen: std::collections::HashSet<(String, u64)> = std::collections::HashSet::new();
    for card in cards.iter() {
        // Real quick_hash_blake3 values are hex strings longer than simple entry IDs.
        if card.thumb_key.len() >= 16 && seen.insert((card.thumb_key.clone(), card.size_bytes)) {
            keys.push((card.thumb_key.clone(), card.size_bytes));
        }
    }
    if keys.is_empty() {
        return Ok(());
    }
    let mut counts: std::collections::HashMap<(String, u64), u32> = std::collections::HashMap::new();
    let mut stmt = conn.prepare_cached(
        "SELECT COUNT(*) FROM entries
         WHERE deletion_date IS NULL
           AND COALESCE(link_status, 'ok') != 'missing'
           AND quick_hash_blake3 = ?1
           AND size_bytes = ?2",
    )?;
    for (hash, sz) in keys {
        let cnt: i64 = stmt
            .query_row(params![hash, sz as i64], |r| r.get(0))
            .unwrap_or(1);
        if cnt > 1 {
            counts.insert((hash, sz), cnt as u32);
        }
    }
    for card in cards.iter_mut() {
        if let Some(&cnt) = counts.get(&(card.thumb_key.clone(), card.size_bytes)) {
            card.duplicate_count = cnt;
        }
    }
    Ok(())
}

struct DuplicateSource {
    root_id: Option<i64>,
    rel_path: Option<String>,
    filename: String,
    ext: String,
    title: String,
    note: String,
    size_bytes: i64,
    width: i64,
    height: i64,
    duration_ms: Option<i64>,
    file_mtime_ms: Option<i64>,
    quick_hash_blake3: Option<String>,
    full_hash_blake3: Option<String>,
    is_animated: i64,
    root_abs: Option<String>,
}

fn read_duplicate_source(
    conn: &rusqlite::Connection,
    entry_id: i64,
) -> Result<DuplicateSource, CoreError> {
    conn.query_row(
        "SELECT e.root_id, e.rel_path, e.filename, e.ext, e.title, e.note, e.size_bytes,
                e.width, e.height, e.duration_ms, e.file_mtime_ms, e.quick_hash_blake3,
                e.full_hash_blake3, e.is_animated, r.abs_path
         FROM entries e LEFT JOIN roots r ON r.id = e.root_id WHERE e.id = ?1",
        params![entry_id],
        |row| {
            Ok(DuplicateSource {
                root_id: row.get(0)?,
                rel_path: row.get(1)?,
                filename: row.get(2)?,
                ext: row.get(3)?,
                title: row.get(4)?,
                note: row.get(5)?,
                size_bytes: row.get(6)?,
                width: row.get(7)?,
                height: row.get(8)?,
                duration_ms: row.get(9)?,
                file_mtime_ms: row.get(10)?,
                quick_hash_blake3: row.get(11)?,
                full_hash_blake3: row.get(12)?,
                is_animated: row.get(13)?,
                root_abs: row.get(14)?,
            })
        },
    )
    .map_err(|err| match err {
        rusqlite::Error::QueryReturnedNoRows => {
            CoreError::NotFound(format!("entry {entry_id} not found"))
        }
        other => CoreError::Db(other),
    })
}

#[cfg(test)]
mod annotation_validation_tests {
    use super::*;

    #[test]
    fn freehand_accepts_both_object_and_tuple_points() {
        let obj_geom = json!({
            "points": [{ "x": 0.1, "y": 0.2 }, { "x": 0.5, "y": 0.7 }]
        });
        assert!(validate_annotation_geometry("freehand", &obj_geom).is_ok());

        let tuple_geom = json!({
            "points": [[0.1, 0.2], [0.5, 0.7]]
        });
        assert!(validate_annotation_geometry("freehand", &tuple_geom).is_ok());

        let bad_geom = json!({
            "points": [[0.1, "bad"], [0.5, 0.7]]
        });
        assert!(validate_annotation_geometry("freehand", &bad_geom).is_err());
    }
}
