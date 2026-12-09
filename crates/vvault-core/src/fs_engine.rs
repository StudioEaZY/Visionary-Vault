use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use ignore::WalkBuilder;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use rayon::prelude::*;
use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, now_iso, refresh_entry_fts, VaultDb};
use crate::handlers::UndoRecord;
use crate::media::{generate_thumbnail_and_palette, is_animated_file, probe_dimensions};
use crate::messages::{EntryAction, InternalAction, StateDelta, VaultMessage};
use crate::CoreError;

const CHUNK_SIZE: usize = 65_536;

#[derive(Debug, Clone)]
pub struct FsWatchEvent {
    pub root_id: i64,
    pub path: PathBuf,
    pub kind: String,
}

/// Non-blocking filesystem watcher over active vault roots (never writes inside monitored roots).
pub struct VaultWatcher {
    _watcher: RecommendedWatcher,
    events: Arc<Mutex<Vec<FsWatchEvent>>>,
}

impl VaultWatcher {
    pub fn start(roots: &[(i64, PathBuf)]) -> Result<Self, CoreError> {
        let events: Arc<Mutex<Vec<FsWatchEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = Arc::clone(&events);
        let root_map: Vec<(i64, PathBuf)> = roots.to_vec();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(ev) = res {
                let kind = format!("{:?}", ev.kind);
                if let Ok(mut guard) = events_cb.lock() {
                    for p in ev.paths {
                        let matched_root = root_map
                            .iter()
                            .find(|(_, rp)| p.starts_with(rp))
                            .map(|(id, _)| *id)
                            .unwrap_or(0);
                        guard.push(FsWatchEvent {
                            root_id: matched_root,
                            path: p,
                            kind: kind.clone(),
                        });
                    }
                }
            }
        })
        .map_err(|e| CoreError::Validation(format!("watcher init failed: {e}")))?;

        for (_, path) in roots {
            if path.exists() && path.is_dir() {
                watcher
                    .watch(path, RecursiveMode::Recursive)
                    .map_err(|e| CoreError::Validation(format!("watch failed for {}: {e}", path.display())))?;
            }
        }

        Ok(Self {
            _watcher: watcher,
            events,
        })
    }

    pub fn drain_events(&self) -> Vec<FsWatchEvent> {
        self.events
            .lock()
            .map(|mut g| std::mem::take(&mut *g))
            .unwrap_or_default()
    }
}

/// Fast two-tier BLAKE3 fingerprint: hashes file size + head 64KB + middle 64KB + tail 64KB.
pub fn compute_quick_hash_blake3(path: &Path) -> Result<(String, u64), CoreError> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let mut hasher = blake3::Hasher::new();
    hasher.update(&size.to_le_bytes());

    let mut buf = vec![0u8; CHUNK_SIZE];
    let n = file.read(&mut buf)?;
    hasher.update(&buf[..n]);

    if size > (CHUNK_SIZE as u64) * 2 {
        let mid_off = (size / 2).saturating_sub((CHUNK_SIZE as u64) / 2);
        file.seek(SeekFrom::Start(mid_off))?;
        let n_mid = file.read(&mut buf)?;
        hasher.update(&buf[..n_mid]);
    }
    if size > CHUNK_SIZE as u64 {
        let tail_off = size.saturating_sub(CHUNK_SIZE as u64);
        file.seek(SeekFrom::Start(tail_off))?;
        let n_tail = file.read(&mut buf)?;
        hasher.update(&buf[..n_tail]);
    }

    Ok((hasher.finalize().to_hex().to_string(), size))
}

pub fn compute_full_hash_blake3(path: &Path) -> Result<String, CoreError> {
    let mut file = File::open(path)?;
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().to_hex().to_string())
}

#[derive(Debug)]
struct ScannedFile {
    rel_path: String,
    filename: String,
    ext: String,
    title: String,
    size_bytes: u64,
    mtime_ms: i64,
    quick_hash: String,
    width: u32,
    height: u32,
    is_animated: bool,
    palette: Vec<String>,
}

/// Scans one or all attached roots in parallel using `ignore` + `rayon`.
/// Never writes any file inside monitored root directories!
pub fn scan_roots(
    vault: &mut VaultDb,
    target_root_id: Option<i64>,
) -> Result<(Value, StateDelta), CoreError> {
    let roots: Vec<(i64, String)> = {
        let mut stmt = if target_root_id.is_some() {
            vault
                .reader
                .prepare("SELECT id, abs_path FROM roots WHERE id = ?1")?
        } else {
            vault
                .reader
                .prepare("SELECT id, abs_path FROM roots ORDER BY id")?
        };
        let rows = if let Some(rid) = target_root_id {
            stmt.query_map(params![rid], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?
        } else {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?
        };
        rows
    };

    if let Some(rid) = target_root_id {
        if roots.is_empty() {
            return Err(CoreError::NotFound(format!("root {rid} not found")));
        }
    }

    let thumbs_dir = vault.vault_dir.join("thumbs");
    let mut total_scanned = 0usize;
    let mut total_inserted = 0usize;
    let mut total_updated = 0usize;
    let mut total_relinked = 0usize;
    let mut total_missing = 0usize;
    let mut updated_ids = Vec::new();

    for (root_id, abs_root) in roots {
        let root_path = PathBuf::from(&abs_root);
        if !root_path.exists() || !root_path.is_dir() {
            vault.writer.execute(
                "UPDATE roots SET status = 'missing' WHERE id = ?1",
                params![root_id],
            )?;
            continue;
        }
        vault.writer.execute(
            "UPDATE roots SET status = 'ok' WHERE id = ?1",
            params![root_id],
        )?;

        // Collect all files on disk (read-only)
        let mut disk_paths: Vec<PathBuf> = Vec::new();
        let walker = WalkBuilder::new(&root_path)
            .hidden(true)
            .git_ignore(false)
            .add_custom_ignore_filename(".vvaultignore")
            .build();
        for dent in walker.flatten() {
            if dent.file_type().is_some_and(|ft| ft.is_file()) {
                disk_paths.push(dent.into_path());
            }
        }

        // Load existing DB entries for this root to skip unchanged files quickly
        let mut existing_by_rel: HashMap<String, (i64, i64, Option<i64>, Option<String>)> =
            HashMap::new();
        {
            let mut stmt = vault.reader.prepare(
                "SELECT id, rel_path, size_bytes, file_mtime_ms, quick_hash_blake3
                 FROM entries WHERE root_id = ?1 AND rel_path IS NOT NULL",
            )?;
            for row in stmt.query_map(params![root_id], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, Option<i64>>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })? {
                let (id, rel, sz, mtime, qh) = row?;
                existing_by_rel.insert(rel, (id, sz, mtime, qh));
            }
        }

        // Parallel metadata, hashing, thumbnailing & palette extraction
        let scanned_files: Vec<ScannedFile> = disk_paths
            .par_iter()
            .filter_map(|p| {
                let rel_os = p.strip_prefix(&root_path).ok()?;
                let rel_path = rel_os.to_string_lossy().replace('\\', "/");
                let filename = p.file_name()?.to_string_lossy().to_string();
                let ext = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let title = p
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&filename)
                    .to_string();
                let meta = fs::metadata(p).ok()?;
                let size_bytes = meta.len();
                let mtime_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);

                // Skip heavy hashing/thumbing if unchanged
                if let Some((_, prev_sz, Some(prev_mt), Some(_))) = existing_by_rel.get(&rel_path) {
                    if *prev_sz == size_bytes as i64 && *prev_mt == mtime_ms {
                        return Some(ScannedFile {
                            rel_path,
                            filename,
                            ext,
                            title,
                            size_bytes,
                            mtime_ms,
                            quick_hash: String::new(), // unchanged sentinel
                            width: 0,
                            height: 0,
                            is_animated: false,
                            palette: vec![],
                        });
                    }
                }

                let (quick_hash, _) = compute_quick_hash_blake3(p).ok()?;
                let is_animated = is_animated_file(p, &ext);
                let dims = probe_dimensions(p, &ext);
                let thumb_res =
                    generate_thumbnail_and_palette(p, &ext, &thumbs_dir, &quick_hash, 320)
                        .unwrap_or_default();
                let (width, height) = dims.unwrap_or((thumb_res.width, thumb_res.height));

                Some(ScannedFile {
                    rel_path,
                    filename,
                    ext,
                    title,
                    size_bytes,
                    mtime_ms,
                    quick_hash,
                    width,
                    height,
                    is_animated,
                    palette: thumb_res.palette,
                })
            })
            .collect();

        total_scanned += scanned_files.len();
        let seen_rels: HashSet<String> =
            scanned_files.iter().map(|s| s.rel_path.clone()).collect();
        let now = now_iso();

        let tx = vault.writer.transaction()?;

        // 1. Mark vanished entries in this root as 'missing'
        for (rel, (eid, _, _, _)) in &existing_by_rel {
            if !seen_rels.contains(rel) {
                tx.execute(
                    "UPDATE entries SET link_status = 'missing' WHERE id = ?1",
                    params![eid],
                )?;
                total_missing += 1;
            } else {
                tx.execute(
                    "UPDATE entries SET link_status = 'ok' WHERE id = ?1 AND link_status = 'missing'",
                    params![eid],
                )?;
            }
        }

        // Load missing entries across ALL roots for smart BLAKE3 auto-relink
        let mut missing_by_hash_size: HashMap<(String, i64), Vec<i64>> = HashMap::new();
        {
            let mut mstmt = tx.prepare(
                "SELECT id, quick_hash_blake3, size_bytes
                 FROM entries
                 WHERE link_status = 'missing' AND quick_hash_blake3 IS NOT NULL AND deletion_date IS NULL",
            )?;
            for row in mstmt.query_map([], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
            })? {
                let (eid, qh, sz) = row?;
                missing_by_hash_size.entry((qh, sz)).or_default().push(eid);
            }
        }

        // Count how many brand-new disk files claim each (quick_hash, size) so we only auto-relink 1:1 unambiguous matches
        let mut new_hash_counts: HashMap<(String, i64), usize> = HashMap::new();
        for sf in &scanned_files {
            if !existing_by_rel.contains_key(&sf.rel_path) {
                *new_hash_counts
                    .entry((sf.quick_hash.clone(), sf.size_bytes as i64))
                    .or_insert(0) += 1;
            }
        }

        // 2. Process scanned files: skip unchanged, update modified, auto-relink unique moves/renames, or insert new
        for sf in scanned_files {
            if sf.quick_hash.is_empty() {
                // Unchanged on disk
                continue;
            }
            if let Some((eid, _, _, _)) = existing_by_rel.get(&sf.rel_path) {
                tx.execute(
                    "UPDATE entries
                     SET filename = ?1, ext = ?2, size_bytes = ?3, width = ?4, height = ?5,
                         file_mtime_ms = ?6, quick_hash_blake3 = ?7, is_animated = ?8,
                         link_status = 'ok', indexed_at = ?9
                     WHERE id = ?10",
                    params![
                        sf.filename,
                        sf.ext,
                        sf.size_bytes as i64,
                        sf.width as i64,
                        sf.height as i64,
                        sf.mtime_ms,
                        sf.quick_hash,
                        i64::from(sf.is_animated),
                        now,
                        eid
                    ],
                )?;
                if !sf.palette.is_empty() {
                    write_palette(&tx, *eid, &sf.palette)?;
                }
                refresh_entry_fts(&tx, *eid)?;
                updated_ids.push(*eid);
                total_updated += 1;
                continue;
            }

            let key = (sf.quick_hash.clone(), sf.size_bytes as i64);
            let is_unique_new = new_hash_counts.get(&key).copied().unwrap_or(0) == 1;
            let missing_candidates = missing_by_hash_size.get(&key).map(Vec::as_slice).unwrap_or(&[]);

            if is_unique_new && missing_candidates.len() == 1 {
                let relink_eid = missing_candidates[0];
                let abs_file = root_path.join(&sf.rel_path);
                let full_hash = compute_full_hash_blake3(&abs_file).ok();
                tx.execute(
                    "UPDATE entries
                     SET root_id = ?1, rel_path = ?2, filename = ?3, ext = ?4,
                         size_bytes = ?5, width = ?6, height = ?7, file_mtime_ms = ?8,
                         quick_hash_blake3 = ?9, full_hash_blake3 = COALESCE(?10, full_hash_blake3),
                         is_animated = ?11, link_status = 'ok', modified_at = ?12, indexed_at = ?12
                     WHERE id = ?13",
                    params![
                        root_id,
                        sf.rel_path,
                        sf.filename,
                        sf.ext,
                        sf.size_bytes as i64,
                        sf.width as i64,
                        sf.height as i64,
                        sf.mtime_ms,
                        sf.quick_hash,
                        full_hash,
                        i64::from(sf.is_animated),
                        now,
                        relink_eid
                    ],
                )?;
                refresh_entry_fts(&tx, relink_eid)?;
                updated_ids.push(relink_eid);
                total_relinked += 1;
                // Remove from missing map so it isn't reused
                missing_by_hash_size.remove(&key);
                total_missing = total_missing.saturating_sub(1);
                continue;
            }

            // Brand new file
            tx.execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, width, height, file_mtime_ms, quick_hash_blake3, is_animated, link_status, created_at, modified_at, indexed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, ?7, ?8, ?9, ?10, ?11, 'ok', ?12, ?12, ?12)",
                params![
                    root_id,
                    sf.rel_path,
                    sf.filename,
                    sf.ext,
                    sf.title,
                    sf.size_bytes as i64,
                    sf.width as i64,
                    sf.height as i64,
                    sf.mtime_ms,
                    sf.quick_hash,
                    i64::from(sf.is_animated),
                    now
                ],
            )?;
            let new_eid = tx.last_insert_rowid();
            if !sf.palette.is_empty() {
                write_palette(&tx, new_eid, &sf.palette)?;
            }
            refresh_entry_fts(&tx, new_eid)?;
            updated_ids.push(new_eid);
            total_inserted += 1;
        }

        tx.commit()?;
    }

    Ok((
        json!({
            "scanned": total_scanned,
            "inserted": total_inserted,
            "updated": total_updated,
            "relinked": total_relinked,
            "missing": total_missing,
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            facets_dirty: true,
            folders_dirty: false,
            ..Default::default()
        },
    ))
}

fn write_palette(
    tx: &rusqlite::Transaction<'_>,
    entry_id: i64,
    colors: &[String],
) -> Result<(), CoreError> {
    tx.execute(
        "DELETE FROM entry_palettes WHERE entry_id = ?1",
        params![entry_id],
    )?;
    for (rank, hex) in colors.iter().enumerate() {
        let (r, g, b, l, a, b_ok) = hex_to_rgb_oklab(hex)?;
        tx.execute(
            "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
        )?;
    }
    Ok(())
}

pub fn relink_apply(
    vault: &mut VaultDb,
    entry_id: i64,
    new_root_id: i64,
    new_rel_path: &str,
) -> Result<(Value, StateDelta), CoreError> {
    let root_abs: String = vault
        .reader
        .query_row(
            "SELECT abs_path FROM roots WHERE id = ?1",
            params![new_root_id],
            |r| r.get(0),
        )
        .map_err(|_| CoreError::NotFound(format!("root {new_root_id} not found")))?;

    let clean_rel = new_rel_path.trim().replace('\\', "/");
    let full_path = Path::new(&root_abs).join(&clean_rel);
    if !full_path.exists() || !full_path.is_file() {
        return Err(CoreError::NotFound(format!(
            "target file does not exist on disk: {}",
            full_path.display()
        )));
    }
    let filename = full_path
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| clean_rel.clone());
    let ext = full_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let (quick_hash, size_bytes) = compute_quick_hash_blake3(&full_path)?;
    let full_hash = compute_full_hash_blake3(&full_path)?;
    let now = now_iso();

    let affected = vault.writer.execute(
        "UPDATE entries
         SET root_id = ?1, rel_path = ?2, filename = ?3, ext = ?4,
             size_bytes = ?5, quick_hash_blake3 = ?6, full_hash_blake3 = ?7,
             link_status = 'ok', modified_at = ?8
         WHERE id = ?9",
        params![
            new_root_id,
            clean_rel,
            filename,
            ext,
            size_bytes as i64,
            quick_hash,
            full_hash,
            now,
            entry_id
        ],
    )?;
    if affected == 0 {
        return Err(CoreError::NotFound(format!("entry {entry_id} not found")));
    }
    refresh_entry_fts(&vault.writer, entry_id)?;
    Ok((
        json!({ "relinked_entry_id": entry_id, "root_id": new_root_id, "rel_path": clean_rel }),
        StateDelta {
            updated_entry_ids: vec![entry_id],
            facets_dirty: true,
            ..Default::default()
        },
    ))
}

/// Atomically renames a physical file on disk AND updates SQLite + FTS5, with Undo support.
pub fn rename_entry_on_disk(
    vault: &mut VaultDb,
    entry_id: i64,
    new_filename: &str,
) -> Result<(Value, StateDelta, Vec<VaultMessage>, Option<UndoRecord>), CoreError> {
    let trimmed = new_filename.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed
            .chars()
            .any(|c| matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
    {
        return Err(CoreError::Validation(format!(
            "invalid filename for rename_on_disk: '{new_filename}'"
        )));
    }

    let (root_id, rel_path, old_filename, old_title): (Option<i64>, Option<String>, String, String) =
        vault
            .reader
            .query_row(
                "SELECT root_id, rel_path, filename, title FROM entries WHERE id = ?1",
                params![entry_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

    let (Some(rid), Some(old_rel)) = (root_id, rel_path) else {
        return Err(CoreError::Validation(
            "virtual entries have no file on disk; use entry.update_meta".into(),
        ));
    };

    let root_abs: String = vault.reader.query_row(
        "SELECT abs_path FROM roots WHERE id = ?1",
        params![rid],
        |r| r.get(0),
    )?;
    let old_abs = Path::new(&root_abs).join(&old_rel);
    if !old_abs.exists() {
        return Err(CoreError::NotFound(format!(
            "source file missing on disk: {}",
            old_abs.display()
        )));
    }

    let new_abs = old_abs
        .parent()
        .map(|p| p.join(trimmed))
        .unwrap_or_else(|| PathBuf::from(trimmed));
    if new_abs.exists() {
        return Err(CoreError::Validation(format!(
            "target file already exists on disk: {}",
            new_abs.display()
        )));
    }

    fs::rename(&old_abs, &new_abs)?;

    let new_rel = new_abs
        .strip_prefix(&root_abs)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| trimmed.to_string());
    let new_ext = new_abs
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let old_stem = Path::new(&old_filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&old_filename);
    let new_stem = new_abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(trimmed);
    let next_title = if old_title == old_filename || old_title == old_stem {
        new_stem.to_string()
    } else {
        old_title
    };
    let now = now_iso();

    vault.writer.execute(
        "UPDATE entries SET rel_path = ?1, filename = ?2, ext = ?3, title = ?4, modified_at = ?5 WHERE id = ?6",
        params![new_rel, trimmed, new_ext, next_title, now, entry_id],
    )?;

    let undo = UndoRecord {
        label: format!("Rename '{old_filename}' -> '{trimmed}' on disk"),
        undo_msg: VaultMessage::Entry(EntryAction::RenameOnDisk {
            entry_id,
            new_filename: old_filename.clone(),
        }),
        redo_msg: VaultMessage::Entry(EntryAction::RenameOnDisk {
            entry_id,
            new_filename: trimmed.to_string(),
        }),
    };

    Ok((
        json!({
            "entry_id": entry_id,
            "old_filename": old_filename,
            "new_filename": trimmed,
            "new_rel_path": new_rel,
            "title": next_title
        }),
        StateDelta {
            updated_entry_ids: vec![entry_id],
            facets_dirty: true,
            ..Default::default()
        },
        vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
        Some(undo),
    ))
}

pub fn resolve_entry_disk_path(vault: &VaultDb, entry_id: i64) -> Result<(PathBuf, String, String), CoreError> {
    let (root_id, rel_path, ext, quick_hash): (Option<i64>, Option<String>, String, Option<String>) =
        vault
            .reader
            .query_row(
                "SELECT root_id, rel_path, ext, quick_hash_blake3 FROM entries WHERE id = ?1",
                params![entry_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

    let (Some(rid), Some(rel)) = (root_id, rel_path) else {
        return Err(CoreError::Validation("virtual entry has no disk file".into()));
    };
    let root_abs: String = vault.reader.query_row(
        "SELECT abs_path FROM roots WHERE id = ?1",
        params![rid],
        |r| r.get(0),
    )?;
    let thumb_key = quick_hash.unwrap_or_else(|| entry_id.to_string());
    Ok((Path::new(&root_abs).join(rel), ext, thumb_key))
}
