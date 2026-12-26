use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

use ignore::WalkBuilder;
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use rayon::prelude::*;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::db::{hex_to_rgb_oklab, now_iso, refresh_entry_fts, VaultDb};
use crate::handlers::UndoRecord;
use crate::media::{
    extract_colors_from_text, generate_entry_thumbnail_and_palette, is_animated_file,
    probe_dimensions,
};
use crate::storage::{resolve_existing_thumb, strip_windows_verbatim};
use crate::messages::{EntryAction, InternalAction, StateDelta, VaultMessage};
use crate::shadow;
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

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScanProgressEvent {
    pub phase: String,
    pub root_id: Option<i64>,
    pub processed: usize,
    pub total: usize,
    pub inserted: usize,
    pub updated: usize,
    pub relinked: usize,
    pub missing: usize,
    pub ignored_junk: usize,
    pub eagle_libraries_detected: Vec<String>,
}

pub type ScanProgressCallback<'a> = &'a mut dyn FnMut(ScanProgressEvent);

#[derive(Debug)]
struct ScannedFile {
    rel_path: String,
    filename: String,
    ext: String,
    title: String,
    size_bytes: u64,
    mtime_ms: i64,
    created_iso: String,
    modified_iso: String,
    quick_hash: String,
    width: u32,
    height: u32,
    is_animated: bool,
    link_status: &'static str,
    palette: Vec<String>,
}

fn system_time_to_iso(t: std::time::SystemTime) -> String {
    chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339()
}

fn is_os_or_eagle_junk(path: &Path, root_path: &Path, eagle_libs: &[PathBuf]) -> bool {
    let fname_lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if matches!(
        fname_lower.as_str(),
        "desktop.ini" | "thumbs.db" | "ehthumbs.db" | ".ds_store" | ".localized"
    ) {
        return true;
    }

    for lib in eagle_libs {
        if let Ok(rel) = path.strip_prefix(lib) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if matches!(
                rel_str.as_str(),
                "metadata.json" | "mtime.json" | "actions.json" | "saved-filters.json" | "tags.json"
            ) || rel_str.starts_with("backup/")
            {
                return true;
            }
            if rel_str.starts_with("images/")
                && (fname_lower == "metadata.json" || fname_lower.ends_with("_thumbnail.png"))
            {
                return true;
            }
        }
    }

    // Even if user attached `<lib>/images` directly without root `metadata.json`:
    if let Ok(rel) = path.strip_prefix(root_path) {
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if rel_str.contains(".info/")
            && (fname_lower == "metadata.json" || fname_lower.ends_with("_thumbnail.png"))
        {
            return true;
        }
    }
    false
}

fn detect_eagle_libraries_in_root(root_path: &Path) -> Vec<PathBuf> {
    let mut libs = Vec::new();
    if root_path.join("metadata.json").is_file() && root_path.join("images").is_dir() {
        libs.push(root_path.to_path_buf());
        return libs;
    }
    if let Ok(entries) = fs::read_dir(root_path) {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() && p.join("metadata.json").is_file() && p.join("images").is_dir() {
                libs.push(p);
            }
        }
    }
    libs
}

/// Scans one or all attached roots in parallel using `ignore` + `rayon`.
/// Never writes any file inside monitored root directories!
pub fn scan_roots(
    vault: &mut VaultDb,
    target_root_id: Option<i64>,
) -> Result<(Value, StateDelta), CoreError> {
    scan_roots_with_progress(vault, target_root_id, None)
}

/// Non-blocking friendly chunked scanner (`500` rows per SQLite transaction, `<= 15 Hz` progress).
/// Defers heavy WebP decoding/palette generation to background/on-demand so queries never stall.
pub fn scan_roots_with_progress(
    vault: &mut VaultDb,
    target_root_id: Option<i64>,
    mut on_progress: Option<ScanProgressCallback<'_>>,
) -> Result<(Value, StateDelta), CoreError> {
    let roots: Vec<(i64, String, bool)> = {
        let mut stmt = if target_root_id.is_some() {
            vault
                .reader
                .prepare("SELECT id, abs_path, shadow_enabled FROM roots WHERE id = ?1")?
        } else {
            vault
                .reader
                .prepare("SELECT id, abs_path, shadow_enabled FROM roots ORDER BY id")?
        };
        let rows = if let Some(rid) = target_root_id {
            stmt.query_map(params![rid], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)))?
                .collect::<Result<Vec<_>, _>>()?
        } else {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? != 0)))?
                .collect::<Result<Vec<_>, _>>()?
        };
        rows
    };

    if let Some(rid) = target_root_id {
        if roots.is_empty() {
            return Err(CoreError::NotFound(format!("root {rid} not found")));
        }
    }

    let mut total_scanned = 0usize;
    let mut total_inserted = 0usize;
    let mut total_updated = 0usize;
    let mut total_relinked = 0usize;
    let mut total_missing = 0usize;
    let mut total_ignored_junk = 0usize;
    let mut eagle_libs_found: Vec<String> = Vec::new();
    let mut updated_ids = Vec::new();
    let mut thumb_jobs: Vec<(i64, PathBuf, String, String)> = Vec::new();
    let mut last_emit = Instant::now()
        .checked_sub(Duration::from_millis(200))
        .unwrap_or_else(Instant::now);

    for (root_id, abs_root, shadow_enabled) in roots {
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

        let root_eagle_libs = detect_eagle_libraries_in_root(&root_path);
        for lib in &root_eagle_libs {
            let s = lib.to_string_lossy().to_string();
            if !eagle_libs_found.contains(&s) {
                eagle_libs_found.push(s);
            }
        }

        // Collect non-junk files on disk (read-only)
        let mut disk_paths: Vec<PathBuf> = Vec::new();
        let walker = WalkBuilder::new(&root_path)
            .hidden(true)
            .git_ignore(false)
            .add_custom_ignore_filename(".vvaultignore")
            .build();
        for dent in walker.flatten() {
            if dent.file_type().is_some_and(|ft| ft.is_file()) {
                let p = dent.into_path();
                if is_os_or_eagle_junk(&p, &root_path, &root_eagle_libs) {
                    total_ignored_junk += 1;
                } else {
                    disk_paths.push(p);
                }
            }
        }

        if let Some(cb) = on_progress.as_deref_mut() {
            cb(ScanProgressEvent {
                phase: "hashing".into(),
                root_id: Some(root_id),
                processed: 0,
                total: disk_paths.len(),
                inserted: total_inserted,
                updated: total_updated,
                relinked: total_relinked,
                missing: total_missing,
                ignored_junk: total_ignored_junk,
                eagle_libraries_detected: eagle_libs_found.clone(),
            });
            last_emit = Instant::now();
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

        // Stage 1 Parallel: fast metadata + quick BLAKE3 hash + header-only dimension probe (no full image decode)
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
                let mtime_sys = meta.modified().ok();
                let ctime_sys = meta.created().ok().or(mtime_sys);
                let mtime_ms = mtime_sys
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let modified_iso = mtime_sys
                    .map(system_time_to_iso)
                    .unwrap_or_else(now_iso);
                let created_iso = ctime_sys
                    .map(system_time_to_iso)
                    .unwrap_or_else(|| modified_iso.clone());

                // Skip heavy hashing if unchanged
                if let Some((_, prev_sz, Some(prev_mt), Some(_))) = existing_by_rel.get(&rel_path) {
                    if *prev_sz == size_bytes as i64 && *prev_mt == mtime_ms {
                        return Some(ScannedFile {
                            rel_path,
                            filename,
                            ext,
                            title,
                            size_bytes,
                            mtime_ms,
                            created_iso,
                            modified_iso,
                            quick_hash: String::new(), // unchanged sentinel
                            width: 0,
                            height: 0,
                            is_animated: false,
                            link_status: "ok",
                            palette: vec![],
                        });
                    }
                }

                // Skip byte-reading on unhydrated cloud placeholders (OneDrive/iCloud/Google Drive)
                // so Gallery Vault scanning never stalls triggering network downloads.
                if is_cloud_placeholder(&meta) {
                    return Some(ScannedFile {
                        rel_path,
                        filename,
                        ext,
                        title,
                        size_bytes,
                        mtime_ms,
                        created_iso,
                        modified_iso,
                        quick_hash: format!("cloud_{size_bytes}_{mtime_ms}"),
                        width: 0,
                        height: 0,
                        is_animated: false,
                        link_status: "cloud_offline",
                        palette: vec![],
                    });
                }

                let quick_hash = match compute_quick_hash_blake3(p) {
                    Ok((qh, _)) => qh,
                    Err(_) => {
                        // Keep virtual cloud-drive files (e.g. GDrive/Dropbox without Win32 offline attrs)
                        // visible instead of silently dropping them from the vault index.
                        return Some(ScannedFile {
                            rel_path,
                            filename,
                            ext,
                            title,
                            size_bytes,
                            mtime_ms,
                            created_iso,
                            modified_iso,
                            quick_hash: format!("cloud_unreadable_{size_bytes}_{mtime_ms}"),
                            width: 0,
                            height: 0,
                            is_animated: false,
                            link_status: "cloud_offline",
                            palette: vec![],
                        });
                    }
                };
                let is_animated = is_animated_file(p, &ext);
                let (width, height) = probe_dimensions(p, &ext).unwrap_or((0, 0));
                let palette = if ext == "colour" {
                    let txt = fs::read_to_string(p).unwrap_or_default();
                    extract_colors_from_text(&txt).into_iter().take(7).collect()
                } else {
                    vec![]
                };

                Some(ScannedFile {
                    rel_path,
                    filename,
                    ext,
                    title,
                    size_bytes,
                    mtime_ms,
                    created_iso,
                    modified_iso,
                    quick_hash,
                    width,
                    height,
                    is_animated,
                    link_status: "ok",
                    palette,
                })
            })
            .collect();

        total_scanned += scanned_files.len();
        let seen_rels: HashSet<String> =
            scanned_files.iter().map(|s| s.rel_path.clone()).collect();
        let now = now_iso();

        // Mark vanished entries + load missing pool for 1:1 BLAKE3 relink
        let mut missing_by_hash_size: HashMap<(String, i64), Vec<i64>> = HashMap::new();
        {
            let tx = vault.writer.transaction()?;
            for (rel, (eid, _, _, _)) in &existing_by_rel {
                if !seen_rels.contains(rel) {
                    tx.execute(
                        "UPDATE entries
                         SET link_status = 'missing',
                             original_missing_since = COALESCE(original_missing_since, ?1)
                         WHERE id = ?2",
                        params![now, eid],
                    )?;
                    total_missing += 1;
                } else {
                    tx.execute(
                        "UPDATE entries
                         SET link_status = 'ok', original_missing_since = NULL
                         WHERE id = ?1 AND link_status = 'missing'",
                        params![eid],
                    )?;
                }
            }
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
            tx.commit()?;
        }

        let mut new_hash_counts: HashMap<(String, i64), usize> = HashMap::new();
        for sf in &scanned_files {
            if !sf.quick_hash.is_empty() && !existing_by_rel.contains_key(&sf.rel_path) {
                *new_hash_counts
                    .entry((sf.quick_hash.clone(), sf.size_bytes as i64))
                    .or_insert(0) += 1;
            }
        }

        // Chunked DB commits (500 rows/tx) so concurrent WAL readers see entries immediately
        let total_files = scanned_files.len();
        let mut processed_files = 0usize;
        let can_shadow = shadow_enabled
            && shadow::check_same_volume(&root_path, &vault.vault_dir.join("shadow")).hardlink_supported;

        for chunk in scanned_files.chunks(500) {
            let tx = vault.writer.transaction()?;
            for sf in chunk {
                processed_files += 1;
                if sf.quick_hash.is_empty() {
                    if let Some((eid, _, _, _)) = existing_by_rel.get(&sf.rel_path) {
                        // Backfill legacy rows where created_at == modified_at == indexed_at (scan timestamp bug)
                        let _ = tx.execute(
                            "UPDATE entries
                             SET created_at = ?1, modified_at = ?2
                             WHERE id = ?3 AND created_at = indexed_at AND modified_at = indexed_at",
                            params![sf.created_iso, sf.modified_iso, eid],
                        );
                    }
                    continue;
                }
                if let Some((eid, _, _, _)) = existing_by_rel.get(&sf.rel_path) {
                    let abs_file = root_path.join(&sf.rel_path);
                    let last_known = strip_windows_verbatim(&abs_file);
                    tx.execute(
                        "UPDATE entries
                         SET filename = ?1, ext = ?2, size_bytes = ?3, width = ?4, height = ?5,
                             file_mtime_ms = ?6, quick_hash_blake3 = ?7, is_animated = ?8,
                             link_status = ?12, original_missing_since = NULL,
                             last_known_abs_path = ?9,
                             created_at = CASE WHEN created_at = indexed_at AND modified_at = indexed_at THEN ?13 ELSE created_at END,
                             modified_at = ?14, indexed_at = ?10
                         WHERE id = ?11",
                        params![
                            sf.filename,
                            sf.ext,
                            sf.size_bytes as i64,
                            sf.width as i64,
                            sf.height as i64,
                            sf.mtime_ms,
                            sf.quick_hash,
                            i64::from(sf.is_animated),
                            last_known,
                            now,
                            eid,
                            sf.link_status,
                            sf.created_iso,
                            sf.modified_iso,
                        ],
                    )?;
                    if !sf.palette.is_empty() {
                        write_palette(&tx, *eid, &sf.palette)?;
                    }
                    refresh_entry_fts(&tx, *eid)?;
                    if can_shadow {
                        if let Ok(srel) = shadow::ensure_shadow_hardlink(
                            &vault.vault_dir,
                            *eid,
                            &abs_file,
                            &sf.ext,
                            &sf.quick_hash,
                        ) {
                            let _ = tx.execute(
                                "UPDATE entries SET shadow_rel_path = ?1, shadow_mode = 'hardlink' WHERE id = ?2",
                                params![srel, eid],
                            );
                        }
                    }
                    if needs_thumb_queue(&sf.ext, &vault.vault_dir, &sf.quick_hash) {
                        thumb_jobs.push((*eid, abs_file, sf.ext.clone(), sf.quick_hash.clone()));
                    }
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
                             is_animated = ?11, link_status = 'ok', original_missing_since = NULL,
                             modified_at = ?12, indexed_at = ?12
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
                    missing_by_hash_size.remove(&key);
                    total_missing = total_missing.saturating_sub(1);
                    continue;
                }

                let abs_file = root_path.join(&sf.rel_path);
                let last_known = strip_windows_verbatim(&abs_file);
                tx.execute(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, width, height, file_mtime_ms, quick_hash_blake3, is_animated, link_status, last_known_abs_path, created_at, modified_at, indexed_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, '', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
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
                        sf.link_status,
                        last_known,
                        sf.created_iso,
                        sf.modified_iso,
                        now
                    ],
                )?;
                let new_eid = tx.last_insert_rowid();
                if !sf.palette.is_empty() {
                    write_palette(&tx, new_eid, &sf.palette)?;
                }
                refresh_entry_fts(&tx, new_eid)?;
                if can_shadow {
                    if let Ok(srel) = shadow::ensure_shadow_hardlink(
                        &vault.vault_dir,
                        new_eid,
                        &abs_file,
                        &sf.ext,
                        &sf.quick_hash,
                    ) {
                        let _ = tx.execute(
                            "UPDATE entries SET shadow_rel_path = ?1, shadow_mode = 'hardlink' WHERE id = ?2",
                            params![srel, new_eid],
                        );
                    }
                }
                if needs_thumb_queue(&sf.ext, &vault.vault_dir, &sf.quick_hash) {
                    thumb_jobs.push((new_eid, abs_file, sf.ext.clone(), sf.quick_hash.clone()));
                }
                updated_ids.push(new_eid);
                total_inserted += 1;
            }
            tx.commit()?;

            if let Some(cb) = on_progress.as_deref_mut() {
                if last_emit.elapsed() >= Duration::from_millis(66) {
                    cb(ScanProgressEvent {
                        phase: "indexing".into(),
                        root_id: Some(root_id),
                        processed: processed_files,
                        total: total_files,
                        inserted: total_inserted,
                        updated: total_updated,
                        relinked: total_relinked,
                        missing: total_missing,
                        ignored_junk: total_ignored_junk,
                        eagle_libraries_detected: eagle_libs_found.clone(),
                    });
                    last_emit = Instant::now();
                }
            }
        }
    }

    // Stage 2: Decoupled low-priority background thumbnail & OKLab palette warm-up (zero lock contention!)
    if !thumb_jobs.is_empty() {
        let sync_small_batch = on_progress.is_none() && thumb_jobs.len() <= 24;
        let handle = spawn_background_thumb_worker_with_palettes(
            vault.vault_dir.clone(),
            vault.vault_dir.clone(),
            thumb_jobs,
        );
        if sync_small_batch {
            let _ = handle.join();
        }
    }

    Ok((
        json!({
            "scanned": total_scanned,
            "inserted": total_inserted,
            "updated": total_updated,
            "relinked": total_relinked,
            "missing": total_missing,
            "ignored_junk": total_ignored_junk,
            "eagle_libraries_detected": eagle_libs_found,
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            facets_dirty: true,
            folders_dirty: false,
            ..Default::default()
        },
    ))
}

pub fn is_cloud_placeholder(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
        const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
        const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
        let attrs = meta.file_attributes();
        (attrs
            & (FILE_ATTRIBUTE_OFFLINE
                | FILE_ATTRIBUTE_RECALL_ON_OPEN
                | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS))
            != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

fn needs_thumb_queue(ext: &str, vault_dir: &Path, quick_hash: &str) -> bool {
    if quick_hash.is_empty() || quick_hash.starts_with("cloud_") {
        return false;
    }
    let supported = matches!(
        ext,
        "jpg" | "jpeg" | "png" | "apng" | "webp" | "gif" | "bmp" | "ico" | "tiff" | "tif" | "psd" | "psb"
    );
    supported && resolve_existing_thumb(vault_dir, quick_hash).is_none()
}

static BG_THUMB_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
static HEAVY_THUMB_LOCK: Mutex<()> = Mutex::new(());

fn bg_thumb_pool() -> &'static rayon::ThreadPool {
    BG_THUMB_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(2)
            .thread_name(|i| format!("vvault-bg-thumb-{i}"))
            .build()
            .expect("bg thumb pool")
    })
}

fn is_heavy_thumb_ext(ext: &str) -> bool {
    matches!(
        ext.trim().trim_start_matches('.').to_ascii_lowercase().as_str(),
        "psd" | "psb" | "afphoto" | "afdesign" | "afpub" | "af" | "mp4" | "mov" | "webm" | "mkv" | "avi" | "ogv" | "pdf" | "ai"
    )
}

/// Decoupled background thumbnail generator: renders missing WebP thumbnails into
/// `<vault_dir>/library/items/<key>.info/thumb.webp` without blocking SQLite queries.
pub fn spawn_background_thumb_worker(vault_dir: PathBuf, jobs: Vec<(PathBuf, String, String)>) {
    std::thread::spawn(move || {
        bg_thumb_pool().install(|| {
            jobs.into_par_iter().for_each(|(path, ext, thumb_key)| {
                if resolve_existing_thumb(&vault_dir, &thumb_key).is_some() || !path.is_file() {
                    return;
                }
                let _heavy_guard = if is_heavy_thumb_ext(&ext) {
                    Some(HEAVY_THUMB_LOCK.lock().unwrap_or_else(|e| e.into_inner()))
                } else {
                    None
                };
                if let Err(err) =
                    generate_entry_thumbnail_and_palette(&path, &ext, &vault_dir, &thumb_key, 320)
                {
                    eprintln!("vvault-core bg thumb failed for {}: {err}", path.display());
                }
            });
        });
    });
}

/// Decoupled background Stage 2 worker that renders thumbnails in parallel AND persists extracted
/// OKLab color palettes into SQLite in short WAL batches without blocking concurrent queries.
pub fn spawn_background_thumb_worker_with_palettes(
    vault_dir: PathBuf,
    _thumbs_dir: PathBuf,
    jobs: Vec<(i64, PathBuf, String, String)>,
) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let extracted: Vec<(i64, Vec<String>)> = bg_thumb_pool().install(|| {
            jobs.into_par_iter()
                .filter_map(|(entry_id, path, ext, thumb_key)| {
                    if !path.is_file() {
                        return None;
                    }
                    let _heavy_guard = if is_heavy_thumb_ext(&ext) {
                        Some(HEAVY_THUMB_LOCK.lock().unwrap_or_else(|e| e.into_inner()))
                    } else {
                        None
                    };
                    let res = match generate_entry_thumbnail_and_palette(
                        &path, &ext, &vault_dir, &thumb_key, 320,
                    ) {
                        Ok(r) => r,
                        Err(err) => {
                            eprintln!("vvault-core bg thumb failed for {}: {err}", path.display());
                            return None;
                        }
                    };
                    if res.palette.is_empty() {
                        None
                    } else {
                        Some((entry_id, res.palette))
                    }
                })
                .collect()
        });

        if extracted.is_empty() {
            return;
        }
        if let Ok(mut db) = VaultDb::open(&vault_dir) {
            for chunk in extracted.chunks(500) {
                if let Ok(tx) = db.writer.transaction() {
                    for (entry_id, pal) in chunk {
                        let existing_count: i64 = tx
                            .query_row(
                                "SELECT COUNT(*) FROM entry_palettes WHERE entry_id = ?1",
                                params![entry_id],
                                |r| r.get(0),
                            )
                            .unwrap_or(0);
                        if existing_count == 0 {
                            let _ = write_palette(&tx, *entry_id, pal);
                        }
                    }
                    let _ = tx.commit();
                }
            }
        }
    })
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

    let last_known = strip_windows_verbatim(&full_path);
    let affected = vault.writer.execute(
        "UPDATE entries
         SET root_id = ?1, rel_path = ?2, filename = ?3, ext = ?4,
             size_bytes = ?5, quick_hash_blake3 = ?6, full_hash_blake3 = ?7,
             link_status = 'ok', original_missing_since = NULL,
             last_known_abs_path = ?8, modified_at = ?9
         WHERE id = ?10",
        params![
            new_root_id,
            clean_rel,
            filename,
            ext,
            size_bytes as i64,
            quick_hash,
            full_hash,
            last_known,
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

    let last_known = strip_windows_verbatim(&new_abs);
    vault.writer.execute(
        "UPDATE entries SET rel_path = ?1, filename = ?2, ext = ?3, title = ?4, last_known_abs_path = ?5, modified_at = ?6 WHERE id = ?7",
        params![new_rel, trimmed, new_ext, next_title, last_known, now, entry_id],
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
