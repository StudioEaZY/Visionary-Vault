use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde_json::{json, Value};

use crate::db::{now_iso, VaultDb};
use crate::storage::resolve_existing_thumb;
use crate::CoreError;

pub const STAGE_THUMBNAIL: &str = "thumbnail";
pub const STAGE_OKLAB: &str = "oklab";
pub const STAGE_OCR: &str = "ocr";
pub const STAGE_VISUAL_HASH: &str = "visual_hash";
pub const STAGE_SEMANTIC: &str = "semantic";
pub const STAGE_CLOUD_VISION: &str = "cloud_vision";

pub const PIPELINE_STAGES: [&str; 6] = [
    STAGE_THUMBNAIL,
    STAGE_OKLAB,
    STAGE_OCR,
    STAGE_VISUAL_HASH,
    STAGE_SEMANTIC,
    STAGE_CLOUD_VISION,
];

const VISUAL_MEDIA_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "psd", "psb", "afphoto", "afdesign",
    "afpub", "af", "ai", "svg", "pdf", "ico", "apng", "mp4", "mov", "webm", "mkv", "avi", "ogv",
];

const OCR_MEDIA_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "psd", "psb", "afphoto", "afdesign", "af",
    "ai", "svg", "pdf",
];

#[derive(Debug, Clone, Default)]
pub struct ReconcileReport {
    pub scanned_entries: usize,
    pub backfilled_ready: usize,
    pub marked_pending: usize,
    pub preserved_ready: usize,
    pub preserved_failed: usize,
}

/// Stable short signature identifying the exact content version of an entry.
/// When a file is modified (new hash, mtime, size, or extension), this signature changes
/// and the centralized Brain automatically re-queues affected stages.
pub fn compute_source_sig(
    quick_hash: Option<&str>,
    mtime_ms: Option<i64>,
    size_bytes: i64,
    ext: &str,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(quick_hash.unwrap_or("").as_bytes());
    hasher.update(b"|");
    hasher.update(mtime_ms.unwrap_or(0).to_string().as_bytes());
    hasher.update(b"|");
    hasher.update(size_bytes.to_string().as_bytes());
    hasher.update(b"|");
    hasher.update(ext.trim().to_ascii_lowercase().as_bytes());
    hasher.finalize().to_hex()[..16].to_string()
}

pub fn entry_source_sig(conn: &Connection, entry_id: i64) -> Option<String> {
    conn.query_row(
        "SELECT quick_hash_blake3, file_mtime_ms, size_bytes, ext FROM entries WHERE id = ?1",
        params![entry_id],
        |r| {
            let qh: Option<String> = r.get(0)?;
            let mtime: Option<i64> = r.get(1)?;
            let sz: i64 = r.get(2)?;
            let ext: String = r.get(3)?;
            Ok(compute_source_sig(qh.as_deref(), mtime, sz, &ext))
        },
    )
    .ok()
}

pub fn is_visual_ext(ext: &str) -> bool {
    let lower = ext.trim().to_ascii_lowercase();
    VISUAL_MEDIA_EXTS.contains(&lower.as_str())
}

pub fn is_ocr_ext(ext: &str) -> bool {
    let lower = ext.trim().to_ascii_lowercase();
    OCR_MEDIA_EXTS.contains(&lower.as_str())
}

pub fn is_brain_paused(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT value_json FROM settings WHERE key = 'brain_paused'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|raw| serde_json::from_str::<bool>(&raw).ok())
    .unwrap_or(false)
}

pub fn set_brain_paused(conn: &Connection, paused: bool) -> Result<(), CoreError> {
    let val = if paused { "true" } else { "false" };
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES ('brain_paused', ?1)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![val],
    )?;
    Ok(())
}

pub fn get_cloud_vision_mode(conn: &Connection) -> String {
    let raw = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'cloud_vision_mode'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str::<String>(&s).ok())
        .unwrap_or_else(|| "manual".to_string());
    if raw == "automatic" {
        "automatic".to_string()
    } else {
        "manual".to_string()
    }
}

pub fn set_cloud_vision_mode(conn: &Connection, mode: &str) -> Result<String, CoreError> {
    let norm = if mode.trim().eq_ignore_ascii_case("automatic") {
        "automatic"
    } else {
        "manual"
    };
    let json_val = serde_json::to_string(norm).unwrap_or_else(|_| "\"manual\"".into());
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES ('cloud_vision_mode', ?1)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![json_val],
    )?;
    Ok(norm.to_string())
}

/// Records the outcome of a single pipeline stage for one entry.
pub fn mark_stage(
    conn: &Connection,
    entry_id: i64,
    stage: &str,
    status: &str,
    source_sig: &str,
    last_error: Option<&str>,
) -> Result<(), CoreError> {
    let now = now_iso();
    let inc_attempt = if status == "failed" || status == "ready" || status == "skipped" {
        1i64
    } else {
        0i64
    };
    conn.execute(
        "INSERT INTO asset_pipeline_state (entry_id, stage, status, source_sig, attempts, last_error, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(entry_id, stage) DO UPDATE SET
           status = excluded.status,
           source_sig = CASE WHEN excluded.source_sig != '' THEN excluded.source_sig ELSE asset_pipeline_state.source_sig END,
           attempts = CASE
             WHEN excluded.status = 'pending' AND asset_pipeline_state.source_sig != excluded.source_sig THEN 0
             WHEN excluded.status = 'pending' THEN asset_pipeline_state.attempts
             ELSE asset_pipeline_state.attempts + ?5
           END,
           last_error = excluded.last_error,
           updated_at = excluded.updated_at",
        params![entry_id, stage, status, source_sig, inc_attempt, last_error, now],
    )?;
    Ok(())
}

/// Reconciles active non-missing entries with `asset_pipeline_state`.
/// - Existing `ready` rows matching `source_sig` are preserved untouched (zero wasted work).
/// - Existing `failed` rows matching `source_sig` are preserved honestly (no infinite retry loops).
/// - Existing artifacts on disk/SQLite are backfilled as `ready` if no row exists yet.
/// - New (`N+1`) or modified entries (changed `source_sig`) are marked `pending`.
/// - When `force == true`, stages are reset to `pending` so everything rebuilds from scratch.
pub fn reconcile_vault_pipeline(
    vault: &mut VaultDb,
    entry_ids: Option<&[i64]>,
    force: bool,
    include_cloud_vision_force: bool,
) -> Result<ReconcileReport, CoreError> {
    let mut report = ReconcileReport::default();
    let filter_set: Option<HashSet<i64>> =
        entry_ids.map(|ids| ids.iter().copied().collect());

    type EntryRow = (i64, Option<String>, Option<i64>, i64, String, String);
    let entries: Vec<EntryRow> = {
        let mut stmt = vault.reader.prepare(
            "SELECT id, quick_hash_blake3, file_mtime_ms, size_bytes, lower(ext), COALESCE(ocr_text, '')
             FROM entries
             WHERE deletion_date IS NULL
               AND COALESCE(link_status, 'ok') != 'missing'
             ORDER BY id",
        )?;
        let collected = stmt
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
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|row| filter_set.as_ref().is_none_or(|s| s.contains(&row.0)))
            .collect();
        collected
    };

    if entries.is_empty() {
        return Ok(report);
    }

    let palettes_set: HashSet<i64> = {
        let mut stmt = vault
            .reader
            .prepare("SELECT DISTINCT entry_id FROM entry_palettes")?;
        let out = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<Result<HashSet<_>, _>>()?;
        out
    };
    let hashes_set: HashSet<i64> = {
        let mut stmt = vault
            .reader
            .prepare("SELECT DISTINCT entry_id FROM entry_visual_hashes")?;
        let out = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<Result<HashSet<_>, _>>()?;
        out
    };
    let embeddings_set: HashSet<i64> = {
        let mut stmt = vault
            .reader
            .prepare("SELECT DISTINCT entry_id FROM entry_embeddings")?;
        let out = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<Result<HashSet<_>, _>>()?;
        out
    };
    let ai_knowledge_set: HashSet<i64> = {
        let mut stmt = vault
            .reader
            .prepare("SELECT DISTINCT entry_id FROM entry_ai_knowledge")?;
        let out = stmt
            .query_map([], |r| r.get::<_, i64>(0))?
            .collect::<Result<HashSet<_>, _>>()?;
        out
    };

    let mut existing: HashMap<(i64, String), (String, String)> = HashMap::new();
    {
        let mut stmt = vault
            .reader
            .prepare("SELECT entry_id, stage, status, source_sig FROM asset_pipeline_state")?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })? {
            let (eid, stage, status, sig) = row?;
            existing.insert((eid, stage), (status, sig));
        }
    }

    let now = now_iso();
    let tx = vault.writer.transaction()?;
    if entry_ids.is_none() {
        let _ = tx.execute(
            "DELETE FROM asset_pipeline_state WHERE entry_id NOT IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            [],
        );
        let _ = tx.execute(
            "DELETE FROM semantic_index_queue WHERE entry_id NOT IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            [],
        );
        let _ = tx.execute(
            "DELETE FROM heavy_thumb_queue WHERE entry_id NOT IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            [],
        );
    }
    let mut upsert = tx.prepare(
        "INSERT INTO asset_pipeline_state (entry_id, stage, status, source_sig, attempts, last_error, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, NULL, ?5)
         ON CONFLICT(entry_id, stage) DO UPDATE SET
           status = excluded.status,
           source_sig = excluded.source_sig,
           attempts = 0,
           last_error = NULL,
           updated_at = excluded.updated_at",
    )?;

    for (eid, qh, mtime_ms, size_bytes, ext, ocr_text) in entries {
        report.scanned_entries += 1;
        let sig = compute_source_sig(qh.as_deref(), mtime_ms, size_bytes, &ext);
        let visual = is_visual_ext(&ext);
        let ocr_eligible = is_ocr_ext(&ext);
        let thumb_key = qh.clone().unwrap_or_else(|| eid.to_string());
        let has_thumb = visual && resolve_existing_thumb(&vault.vault_dir, &thumb_key).is_some();

        for stage in PIPELINE_STAGES {
            let force_stage = force && (stage != STAGE_CLOUD_VISION || include_cloud_vision_force);
            if !force_stage {
                if let Some((old_status, old_sig)) = existing.get(&(eid, stage.to_string())) {
                    if old_sig == &sig {
                        if old_status == "ready" || old_status == "skipped" {
                            report.preserved_ready += 1;
                            continue;
                        }
                        if old_status == "failed" {
                            report.preserved_failed += 1;
                            continue;
                        }
                        if old_status == "pending" {
                            continue;
                        }
                    }
                }
            }

            let next_status = match stage {
                STAGE_THUMBNAIL => {
                    if !visual {
                        "skipped"
                    } else if !force_stage && has_thumb {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                STAGE_OKLAB => {
                    if !visual {
                        "skipped"
                    } else if !force_stage && palettes_set.contains(&eid) {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                STAGE_OCR => {
                    if !ocr_eligible {
                        "skipped"
                    } else if !force_stage && !ocr_text.is_empty() {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                STAGE_VISUAL_HASH => {
                    if !visual {
                        "skipped"
                    } else if !force_stage && hashes_set.contains(&eid) {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                STAGE_SEMANTIC => {
                    if !visual {
                        "skipped"
                    } else if !force_stage && embeddings_set.contains(&eid) {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                STAGE_CLOUD_VISION => {
                    if !visual {
                        "skipped"
                    } else if !force_stage && ai_knowledge_set.contains(&eid) {
                        "ready"
                    } else {
                        "pending"
                    }
                }
                _ => "pending",
            };

            if next_status == "ready" || next_status == "skipped" {
                report.backfilled_ready += 1;
            } else {
                report.marked_pending += 1;
            }

            upsert.execute(params![eid, stage, next_status, sig, now])?;
        }
    }
    drop(upsert);
    tx.commit()?;
    Ok(report)
}

/// Resets failed rows (for one stage, or all stages when `stage` is None) back to `pending`.
pub fn retry_failed_stage(vault: &mut VaultDb, stage: Option<&str>) -> Result<usize, CoreError> {
    let now = now_iso();
    let updated = if let Some(st) = stage {
        vault.writer.execute(
            "UPDATE asset_pipeline_state
             SET status = 'pending', attempts = 0, last_error = NULL, updated_at = ?1
             WHERE stage = ?2 AND status = 'failed'
               AND entry_id IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            params![now, st],
        )?
    } else {
        vault.writer.execute(
            "UPDATE asset_pipeline_state
             SET status = 'pending', attempts = 0, last_error = NULL, updated_at = ?1
             WHERE status = 'failed'
               AND entry_id IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            params![now],
        )?
    };
    if stage.is_none() || stage == Some(STAGE_SEMANTIC) {
        let _ = vault.writer.execute(
            "UPDATE semantic_index_queue
             SET status = 'pending', attempts = 0, last_error = NULL, updated_at = ?1
             WHERE status = 'failed'
               AND entry_id IN (SELECT id FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing')",
            params![now],
        );
    }
    Ok(updated)
}

pub fn list_stage_failed_items(
    conn: &Connection,
    stage: Option<&str>,
    limit: usize,
) -> Result<Vec<Value>, CoreError> {
    let max_rows = limit.clamp(1, 500) as i64;
    let sql = if stage.is_some() {
        "SELECT p.entry_id, p.stage, e.title, e.filename, p.attempts, p.last_error, p.updated_at
         FROM asset_pipeline_state p
         JOIN entries e ON e.id = p.entry_id
         WHERE p.status = 'failed'
           AND p.stage = ?1
           AND e.deletion_date IS NULL
           AND COALESCE(e.link_status, 'ok') != 'missing'
         ORDER BY p.updated_at DESC
         LIMIT ?2"
    } else {
        "SELECT p.entry_id, p.stage, e.title, e.filename, p.attempts, p.last_error, p.updated_at
         FROM asset_pipeline_state p
         JOIN entries e ON e.id = p.entry_id
         WHERE p.status = 'failed'
           AND e.deletion_date IS NULL
           AND COALESCE(e.link_status, 'ok') != 'missing'
         ORDER BY p.updated_at DESC
         LIMIT ?1"
    };
    let mut stmt = conn.prepare(sql)?;
    let map_row = |r: &rusqlite::Row<'_>| {
        Ok(json!({
            "entry_id": r.get::<_, i64>(0)?,
            "stage": r.get::<_, String>(1)?,
            "title": r.get::<_, Option<String>>(2)?,
            "filename": r.get::<_, Option<String>>(3)?,
            "attempts": r.get::<_, i64>(4)?,
            "last_error": r.get::<_, Option<String>>(5)?,
            "updated_at": r.get::<_, String>(6)?,
        }))
    };
    let items: Vec<Value> = if let Some(st) = stage {
        stmt.query_map(params![st, max_rows], map_row)?
            .collect::<Result<Vec<_>, _>>()?
    } else {
        stmt.query_map(params![max_rows], map_row)?
            .collect::<Result<Vec<_>, _>>()?
    };
    Ok(items)
}

/// Returns a complete live snapshot of every stage in the centralized Asset Brain.
pub fn build_pipeline_overview(vault: &VaultDb) -> Value {
    let total_active: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let pipeline_row_count: i64 = vault
        .reader
        .query_row("SELECT COUNT(*) FROM asset_pipeline_state", [], |r| r.get(0))
        .unwrap_or(0);

    let mut stage_counts: HashMap<String, (i64, i64, i64, i64)> = HashMap::new();
    if pipeline_row_count > 0 {
        if let Ok(mut stmt) = vault.reader.prepare(
            "SELECT p.stage, p.status, COUNT(*)
             FROM asset_pipeline_state p
             JOIN entries e ON e.id = p.entry_id
             WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'
             GROUP BY p.stage, p.status",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            }) {
                for row in rows.flatten() {
                    let (stage, status, cnt) = row;
                    let entry = stage_counts.entry(stage).or_insert((0, 0, 0, 0));
                    match status.as_str() {
                        "ready" => entry.0 += cnt,
                        "pending" => entry.1 += cnt,
                        "failed" => entry.2 += cnt,
                        "skipped" => entry.3 += cnt,
                        _ => {}
                    }
                }
            }
        }
    } else if total_active > 0 {
        // Fallback live table counts so Overview always matches Local Semantic Brain
        // even before the first reconcile pass populates `asset_pipeline_state`.
        let palettes: i64 = vault
            .reader
            .query_row(
                "SELECT COUNT(DISTINCT ep.entry_id) FROM entry_palettes ep JOIN entries e ON e.id = ep.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let ocr_done: i64 = vault
            .reader
            .query_row(
                "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing' AND COALESCE(ocr_text, '') != ''",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let hashes: i64 = vault
            .reader
            .query_row(
                "SELECT COUNT(DISTINCT vh.entry_id) FROM entry_visual_hashes vh JOIN entries e ON e.id = vh.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let embeddings: i64 = vault
            .reader
            .query_row(
                "SELECT COUNT(DISTINCT emb.entry_id) FROM entry_embeddings emb JOIN entries e ON e.id = emb.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let ai_done: i64 = vault
            .reader
            .query_row(
                "SELECT COUNT(DISTINCT ak.entry_id) FROM entry_ai_knowledge ak JOIN entries e ON e.id = ak.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0);
        stage_counts.insert(STAGE_THUMBNAIL.into(), (total_active.min(palettes.max(embeddings)), (total_active - palettes.max(embeddings)).max(0), 0, 0));
        stage_counts.insert(STAGE_OKLAB.into(), (palettes, (total_active - palettes).max(0), 0, 0));
        stage_counts.insert(STAGE_OCR.into(), (ocr_done, (total_active - ocr_done).max(0), 0, 0));
        stage_counts.insert(STAGE_VISUAL_HASH.into(), (hashes, (total_active - hashes).max(0), 0, 0));
        stage_counts.insert(STAGE_SEMANTIC.into(), (embeddings, (total_active - embeddings).max(0), 0, 0));
        stage_counts.insert(STAGE_CLOUD_VISION.into(), (ai_done, (total_active - ai_done).max(0), 0, 0));
    }

    let stages: Vec<Value> = PIPELINE_STAGES
        .iter()
        .map(|&stage| {
            let (ready, pending, failed, skipped) =
                stage_counts.get(stage).copied().unwrap_or((0, 0, 0, 0));
            let label = match stage {
                STAGE_THUMBNAIL => "Thumbnails",
                STAGE_OKLAB => "OKLab Color",
                STAGE_OCR => "OCR Text",
                STAGE_VISUAL_HASH => "Visual PDQ",
                STAGE_SEMANTIC => "Semantic Vectors",
                STAGE_CLOUD_VISION => "Vision Handoff",
                _ => stage,
            };
            json!({
                "stage": stage,
                "label": label,
                "total": total_active,
                "ready": ready,
                "pending": pending,
                "failed": failed,
                "skipped": skipped,
            })
        })
        .collect();

    json!({
        "paused": is_brain_paused(&vault.reader),
        "cloud_vision_mode": get_cloud_vision_mode(&vault.reader),
        "total_active": total_active,
        "stages": stages,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_vault(name: &str) -> (std::path::PathBuf, VaultDb) {
        let dir = std::env::temp_dir().join(format!("vvault_brain_{}_{}", name, uuid::Uuid::new_v4()));
        let _ = std::fs::remove_dir_all(&dir);
        let db = VaultDb::create(&dir, name).unwrap();
        (dir, db)
    }

    fn insert_entry(db: &VaultDb, filename: &str, hash: &str, size: i64) -> i64 {
        let now = now_iso();
        db.writer
            .execute(
                "INSERT INTO entries (filename, ext, title, quick_hash_blake3, size_bytes, file_mtime_ms, link_status, created_at, modified_at, indexed_at)
                 VALUES (?1, 'png', ?1, ?2, ?3, 1000, 'ok', ?4, ?4, ?4)",
                params![filename, hash, size, now],
            )
            .unwrap();
        db.writer.last_insert_rowid()
    }

    #[test]
    fn reconcile_preserves_ready_and_failed_and_detects_new_and_modified() {
        let (dir, mut db) = make_vault("reconcile_smart");
        let e1 = insert_entry(&db, "good.png", "hash_good_1", 100);
        let e2 = insert_entry(&db, "corrupt.png", "hash_bad_1", 200);

        let r1 = reconcile_vault_pipeline(&mut db, None, false, false).unwrap();
        assert_eq!(r1.scanned_entries, 2);
        assert!(r1.marked_pending > 0);

        let sig1 = entry_source_sig(&db.reader, e1).unwrap();
        let sig2 = entry_source_sig(&db.reader, e2).unwrap();
        mark_stage(&db.writer, e1, STAGE_OKLAB, "ready", &sig1, None).unwrap();
        mark_stage(&db.writer, e2, STAGE_OKLAB, "failed", &sig2, Some("corrupt header")).unwrap();

        // Reconcile again with no changes: ready and failed must stay untouched.
        let r2 = reconcile_vault_pipeline(&mut db, None, false, false).unwrap();
        assert!(r2.preserved_ready >= 1);
        assert!(r2.preserved_failed >= 1);
        let st2: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e2],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(st2, "failed");

        // Modify e1 and add e3 (N+1). Only e1 and e3 should become pending for oklab.
        db.writer
            .execute(
                "UPDATE entries SET quick_hash_blake3 = 'hash_good_2', size_bytes = 150 WHERE id = ?1",
                params![e1],
            )
            .unwrap();
        let e3 = insert_entry(&db, "new.png", "hash_new_3", 300);

        reconcile_vault_pipeline(&mut db, None, false, false).unwrap();
        let st1_after: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e1],
                |r| r.get(0),
            )
            .unwrap();
        let st2_after: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e2],
                |r| r.get(0),
            )
            .unwrap();
        let st3_after: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e3],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(st1_after, "pending");
        assert_eq!(st2_after, "failed");
        assert_eq!(st3_after, "pending");

        // Retry failed resets e2 back to pending.
        let retried = retry_failed_stage(&mut db, Some(STAGE_OKLAB)).unwrap();
        assert_eq!(retried, 1);
        let st2_retry: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e2],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(st2_retry, "pending");

        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn force_reconcile_resets_ready_stages() {
        let (dir, mut db) = make_vault("reconcile_force");
        let e1 = insert_entry(&db, "a.png", "h1", 10);
        reconcile_vault_pipeline(&mut db, None, false, false).unwrap();
        let sig = entry_source_sig(&db.reader, e1).unwrap();
        mark_stage(&db.writer, e1, STAGE_OKLAB, "ready", &sig, None).unwrap();

        reconcile_vault_pipeline(&mut db, None, true, true).unwrap();
        let st: String = db
            .reader
            .query_row(
                "SELECT status FROM asset_pipeline_state WHERE entry_id = ?1 AND stage = 'oklab'",
                params![e1],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(st, "pending");
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_v8_vault_upgrades_to_v9_and_creates_asset_pipeline_state() {
        let (dir, db) = make_vault("v8_upgrade");
        let _ = insert_entry(&db, "legacy.png", "leg1", 42);
        // Simulate an older v8 database that lacks asset_pipeline_state.
        db.writer.execute_batch("DROP TABLE IF EXISTS asset_pipeline_state; PRAGMA user_version = 8;").unwrap();
        drop(db);

        let mut reopened = VaultDb::open(&dir).unwrap();
        let uv: i64 = reopened
            .reader
            .query_row("PRAGMA user_version;", [], |r| r.get(0))
            .unwrap();
        assert!(uv >= 10);
        let has_vf: i64 = reopened
            .reader
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'entry_video_frames'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(has_vf, 1);
        let rep = reconcile_vault_pipeline(&mut reopened, None, false, false).unwrap();
        assert_eq!(rep.scanned_entries, 1);

        drop(reopened);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
