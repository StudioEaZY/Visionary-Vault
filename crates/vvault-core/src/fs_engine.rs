use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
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
        Self::start_with_wake(roots, None)
    }

    pub fn start_with_wake(
        roots: &[(i64, PathBuf)],
        wake: Option<Arc<(Mutex<u64>, Condvar)>>,
    ) -> Result<Self, CoreError> {
        let events: Arc<Mutex<Vec<FsWatchEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let events_cb = Arc::clone(&events);
        let root_map: Vec<(i64, PathBuf)> = roots.to_vec();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(ev) = res {
                let kind = format!("{:?}", ev.kind);
                let mut pushed = false;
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
                        pushed = true;
                    }
                }
                if pushed {
                    if let Some(ref w) = wake {
                        if let Ok(mut seq) = w.0.lock() {
                            *seq = seq.wrapping_add(1);
                            w.1.notify_all();
                        }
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

fn simple_glob_match(pattern: &str, text: &str) -> bool {
    let p = pattern.trim().to_ascii_lowercase().replace('\\', "/");
    let t = text.to_ascii_lowercase().replace('\\', "/");
    if p.is_empty() {
        return false;
    }
    if !p.contains('*') && !p.contains('?') {
        let fname = t.rsplit('/').next().unwrap_or(&t);
        return fname == p || t.contains(&p);
    }
    let pb: Vec<char> = p.chars().collect();
    let tb: Vec<char> = t.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_idx: Option<usize> = None;
    let mut match_idx = 0usize;
    while ti < tb.len() {
        if pi < pb.len() && (pb[pi] == '?' || pb[pi] == tb[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < pb.len() && pb[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < pb.len() && pb[pi] == '*' {
        pi += 1;
    }
    pi == pb.len()
}

/// Evaluates smart auto-ignore defaults plus structured watched-folder rules.
/// Supported rule forms:
/// - Standard glob or path pattern (e.g. `*.tmp`, `node_modules/**`, `.git/**`)
/// - `ext:a,b,c` (ignore matching extensions)
/// - `!ext:a,b,c` (explicitly allow matching extensions, overriding `ext:` and size/default rules)
/// - `min_size:<bytes>` (ignore files strictly smaller than `<bytes>`)
/// - `max_size:<bytes>` (ignore files strictly larger than `<bytes>`)
///
/// Returns `Some(reason)` when ignored, or `None` when kept.
pub fn evaluate_ignore_rules(
    path: &Path,
    root_path: &Path,
    eagle_libs: &[PathBuf],
    extra_globs: &[String],
) -> Option<String> {
    let fname_lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let ext_lower = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let rel_display = path
        .strip_prefix(root_path)
        .ok()
        .map(|r| r.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();

    // Check explicit !ext: allowlist first and explicit glob rules second.
    let mut allowed_by_rule = false;
    let file_size_opt = fs::metadata(path).ok().map(|m| m.len());
    for raw in extra_globs {
        let pat = raw.trim();
        if pat.is_empty() || pat.starts_with('#') {
            continue;
        }
        let lower = pat.to_ascii_lowercase();
        if let Some(exts_str) = lower.strip_prefix("!ext:") {
            if exts_str
                .split(',')
                .any(|e| e.trim().trim_start_matches('.') == ext_lower && !ext_lower.is_empty())
            {
                allowed_by_rule = true;
            }
            continue;
        }
        if let Some(exts_str) = lower.strip_prefix("ext:") {
            if exts_str
                .split(',')
                .any(|e| e.trim().trim_start_matches('.') == ext_lower && !ext_lower.is_empty())
            {
                return Some(format!("rule: {pat}"));
            }
            continue;
        }
        if let Some(min_str) = lower.strip_prefix("min_size:") {
            if let Ok(min_bytes) = min_str.trim().parse::<u64>() {
                if let Some(sz) = file_size_opt {
                    if sz < min_bytes {
                        return Some(format!("rule: {pat} ({sz}B)"));
                    }
                }
            }
            continue;
        }
        if let Some(max_str) = lower.strip_prefix("max_size:") {
            if let Ok(max_bytes) = max_str.trim().parse::<u64>() {
                if let Some(sz) = file_size_opt {
                    if sz > max_bytes {
                        return Some(format!("rule: {pat} ({sz}B)"));
                    }
                }
            }
            continue;
        }
        if simple_glob_match(pat, &fname_lower) || simple_glob_match(pat, &rel_display) {
            return Some(format!("glob: {pat}"));
        }
    }

    if allowed_by_rule {
        return None;
    }

    if matches!(
        fname_lower.as_str(),
        "desktop.ini"
            | "folder.ini"
            | "folders.ini"
            | "thumbs.db"
            | "ehthumbs.db"
            | ".ds_store"
            | ".localized"
            | "history.json"
            | "applicationconfig.json"
            | "hotkeysconfig.json"
            | "tasksettings.json"
            | "uploadersconfig.json"
    ) {
        return Some("system/config file".to_string());
    }
    if fname_lower.starts_with("~$")
        || fname_lower.ends_with(".tmp")
        || fname_lower.ends_with(".part")
        || fname_lower.ends_with(".crdownload")
        || fname_lower.ends_with(".lnk")
        || fname_lower.ends_with(".sxcu")
        || fname_lower.ends_with(".db")
        || fname_lower.ends_with(".sqlite")
        || fname_lower.ends_with(".sqlite3")
        || fname_lower.ends_with("-wal")
        || fname_lower.ends_with("-shm")
        || fname_lower.ends_with("-journal")
    {
        return Some("temp/database/sidecar file".to_string());
    }
    // Ignore strictly 0-byte .txt files (preserve all non-empty notes/texts)
    if fname_lower.ends_with(".txt") {
        if let Some(sz) = file_size_opt {
            if sz == 0 {
                return Some("empty 0-byte .txt".to_string());
            }
        }
    }

    for lib in eagle_libs {
        if let Ok(rel) = path.strip_prefix(lib) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if matches!(
                rel_str.as_str(),
                "metadata.json" | "mtime.json" | "actions.json" | "saved-filters.json" | "tags.json"
            ) || rel_str.starts_with("backup/")
            {
                return Some("eagle library metadata".to_string());
            }
            if rel_str.starts_with("images/")
                && (fname_lower == "metadata.json" || fname_lower.ends_with("_thumbnail.png"))
            {
                return Some("eagle item sidecar".to_string());
            }
        }
    }

    // Even if user attached `<lib>/images` directly without root `metadata.json`:
    if rel_display.contains(".info/")
        && (fname_lower == "metadata.json" || fname_lower.ends_with("_thumbnail.png"))
    {
        return Some("eagle item sidecar".to_string());
    }
    None
}

pub fn is_smart_auto_ignored(
    path: &Path,
    root_path: &Path,
    eagle_libs: &[PathBuf],
    extra_globs: &[String],
) -> bool {
    evaluate_ignore_rules(path, root_path, eagle_libs, extra_globs).is_some()
}

/// Previews how candidate root + vault ignore/include rules would classify files in a monitored root.
pub fn preview_root_rules(
    vault: &VaultDb,
    root_id: i64,
    candidate_root_rules: &[String],
    candidate_vault_rules: Option<&[String]>,
    limit: usize,
) -> Result<Value, CoreError> {
    let abs_root: String = vault
        .reader
        .query_row("SELECT abs_path FROM roots WHERE id = ?1", params![root_id], |r| r.get(0))
        .map_err(|_| CoreError::NotFound(format!("root {root_id} not found")))?;
    let root_path = PathBuf::from(&abs_root);
    if !root_path.is_dir() {
        return Err(CoreError::NotFound(format!("root folder not accessible: {abs_root}")));
    }
    let mut combined: Vec<String> = match candidate_vault_rules {
        Some(rules) => rules.to_vec(),
        None => load_vault_ignore_globs(&vault.reader),
    };
    combined.extend(candidate_root_rules.iter().cloned());

    let eagle_libs = detect_eagle_libraries_in_root(&root_path);
    let max_walk = limit.clamp(1, 5000);
    let walker = WalkBuilder::new(&root_path)
        .hidden(true)
        .git_ignore(false)
        .add_custom_ignore_filename(".vvaultignore")
        .build();

    let mut total_checked = 0usize;
    let mut would_keep = 0usize;
    let mut would_ignore = 0usize;
    let mut sample_ignored: Vec<Value> = Vec::new();
    let mut sample_kept: Vec<String> = Vec::new();

    for dent in walker.flatten() {
        if total_checked >= max_walk {
            break;
        }
        if !dent.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let p = dent.into_path();
        total_checked += 1;
        let rel = p
            .strip_prefix(&root_path)
            .ok()
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .unwrap_or_else(|| p.to_string_lossy().to_string());
        if let Some(reason) = evaluate_ignore_rules(&p, &root_path, &eagle_libs, &combined) {
            would_ignore += 1;
            if sample_ignored.len() < 25 {
                sample_ignored.push(json!({ "rel_path": rel, "reason": reason }));
            }
        } else {
            would_keep += 1;
            if sample_kept.len() < 15 {
                sample_kept.push(rel);
            }
        }
    }

    Ok(json!({
        "root_id": root_id,
        "total_checked": total_checked,
        "would_keep": would_keep,
        "would_ignore": would_ignore,
        "sample_ignored": sample_ignored,
        "sample_kept": sample_kept,
    }))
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
    let roots: Vec<(i64, String, String, bool, bool, String)> = {
        let mut stmt = if target_root_id.is_some() {
            vault.reader.prepare(
                "SELECT id, label, abs_path, shadow_enabled, mirror_folders, COALESCE(ignore_globs, '[]') FROM roots WHERE id = ?1",
            )?
        } else {
            vault.reader.prepare(
                "SELECT id, label, abs_path, shadow_enabled, mirror_folders, COALESCE(ignore_globs, '[]') FROM roots ORDER BY id",
            )?
        };
        let rows = if let Some(rid) = target_root_id {
            stmt.query_map(params![rid], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get::<_, i64>(3)? != 0,
                    r.get::<_, i64>(4)? != 0,
                    r.get(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?
        } else {
            stmt.query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get::<_, i64>(3)? != 0,
                    r.get::<_, i64>(4)? != 0,
                    r.get(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?
        };
        rows
    };

    let vault_ignore_globs: Vec<String> = vault
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'vault_ignore_rules'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default();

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
    let mut deletion_reviews_created = 0usize;
    let mut folders_dirty = false;
    let mut eagle_libs_found: Vec<String> = Vec::new();
    let mut updated_ids = Vec::new();
    let mut thumb_jobs: Vec<(i64, PathBuf, String, String)> = Vec::new();
    let mut metadata_jobs: Vec<(i64, PathBuf, String, String)> = Vec::new();
    let mut last_emit = Instant::now()
        .checked_sub(Duration::from_millis(200))
        .unwrap_or_else(Instant::now);

    for (root_id, root_label, abs_root, shadow_enabled, mirror_folders, root_ignore_json) in roots {
        let mut combined_globs: Vec<String> = vault_ignore_globs.clone();
        if let Ok(rg) = serde_json::from_str::<Vec<String>>(&root_ignore_json) {
            combined_globs.extend(rg);
        }
        let root_path = PathBuf::from(&abs_root);
        if !root_path.exists() || !root_path.is_dir() {
            vault.writer.execute(
                "UPDATE roots SET status = 'missing' WHERE id = ?1",
                params![root_id],
            )?;
            continue;
        }
        let cloud_provider = crate::cloud_hydration::detect_cloud_folder(&root_path)
            .map(|provider| provider.id());
        vault.writer.execute(
            "UPDATE roots SET status = 'ok', cloud_provider = ?1 WHERE id = ?2",
            params![cloud_provider, root_id],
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
                if is_smart_auto_ignored(&p, &root_path, &root_eagle_libs, &combined_globs) {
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

                let placeholder = is_cloud_placeholder(&meta);

                // Skip heavy hashing if unchanged, but recompute when a file moved between
                // local and cloud-placeholder state so link_status and dedupe keys stay honest.
                if let Some((_, prev_sz, Some(prev_mt), Some(prev_qh))) =
                    existing_by_rel.get(&rel_path)
                {
                    if *prev_sz == size_bytes as i64
                        && *prev_mt == mtime_ms
                        && placeholder == prev_qh.starts_with("cloud_")
                    {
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
                if placeholder {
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

        let mut newly_missing_ids: Vec<(i64, String)> = Vec::new();

        // Mark vanished entries + load missing pool for 1:1 BLAKE3 relink
        let mut missing_by_hash_size: HashMap<(String, i64), Vec<i64>> = HashMap::new();
        {
            let tx = vault.writer.transaction()?;
            for (rel, (eid, _, _, _)) in &existing_by_rel {
                if !seen_rels.contains(rel) {
                    let changed = tx.execute(
                        "UPDATE entries
                         SET link_status = 'missing',
                             original_missing_since = COALESCE(original_missing_since, ?1)
                         WHERE id = ?2 AND link_status != 'missing'",
                        params![now, eid],
                    )?;
                    if changed > 0 {
                        newly_missing_ids.push((*eid, rel.clone()));
                    }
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
        let mut ensured_dirs: HashMap<String, String> = HashMap::new();
        let root_folder_id = format!("srcroot_{root_id}");
        if mirror_folders && !scanned_files.is_empty() {
            let clean_label = if root_label.trim().is_empty() {
                "Source Root"
            } else {
                root_label.trim()
            };
            let inserted = vault.writer.execute(
                "INSERT OR IGNORE INTO folders (id, name, parent_id, icon) VALUES (?1, ?2, NULL, 'folder')",
                params![root_folder_id, clean_label],
            )?;
            if inserted > 0 {
                folders_dirty = true;
            }
            ensured_dirs.insert(String::new(), root_folder_id.clone());
        }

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
                    if existing_by_rel
                        .get(&sf.rel_path)
                        .and_then(|(_, _, _, prev_qh)| prev_qh.as_deref())
                        != Some(sf.quick_hash.as_str())
                    {
                        let _ = tx.execute("DELETE FROM entry_embeddings WHERE entry_id = ?1", params![eid]);
                        let _ = tx.execute(
                            "INSERT INTO semantic_index_queue (entry_id, status, attempts, last_error, updated_at)
                             VALUES (?1, 'pending', 0, NULL, ?2)
                             ON CONFLICT(entry_id) DO UPDATE SET status = 'pending', last_error = NULL, updated_at = excluded.updated_at",
                            params![eid, now],
                        );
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
                    let has_palette = tx
                        .query_row(
                            "SELECT EXISTS(SELECT 1 FROM entry_palettes WHERE entry_id = ?1)",
                            params![*eid],
                            |r| r.get::<_, i64>(0),
                        )
                        .unwrap_or(0)
                        != 0;
                    if needs_media_warmup_queue(
                        &sf.ext,
                        &vault.vault_dir,
                        &sf.quick_hash,
                        has_palette,
                    ) {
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
                    metadata_jobs.push((
                        relink_eid,
                        abs_file.clone(),
                        sf.ext.clone(),
                        sf.quick_hash.clone(),
                    ));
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
                let _ = tx.execute(
                    "INSERT INTO semantic_index_queue (entry_id, status, attempts, last_error, updated_at)
                     VALUES (?1, 'pending', 0, NULL, ?2)
                     ON CONFLICT(entry_id) DO NOTHING",
                    params![new_eid, now],
                );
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
                if needs_media_warmup_queue(
                    &sf.ext,
                    &vault.vault_dir,
                    &sf.quick_hash,
                    !sf.palette.is_empty(),
                ) {
                    thumb_jobs.push((new_eid, abs_file, sf.ext.clone(), sf.quick_hash.clone()));
                }
                metadata_jobs.push((
                    new_eid,
                    root_path.join(&sf.rel_path),
                    sf.ext.clone(),
                    sf.quick_hash.clone(),
                ));
                if mirror_folders
                    && ensure_and_assign_mirrored_folder(
                        &tx,
                        root_id,
                        &root_folder_id,
                        &root_path,
                        &sf.rel_path,
                        new_eid,
                        &mut ensured_dirs,
                    )?
                {
                    folders_dirty = true;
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

        if !newly_missing_ids.is_empty()
            && crate::mass_deletion::maybe_create_review(
                vault,
                root_id,
                &root_path,
                &newly_missing_ids,
            )?
        {
            deletion_reviews_created += 1;
        }
    }

    if !metadata_jobs.is_empty() {
        let _ = crate::external_metadata::spawn_background_metadata_worker(
            vault.vault_dir.clone(),
            metadata_jobs,
        );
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

    // Reconcile centralized Asset Brain so newly added (N+1) or modified entries are
    // marked pending across all stages while leaving ready and failed rows intact.
    if total_inserted > 0 || total_updated > 0 || total_relinked > 0 {
        let _ = crate::pipeline_brain::reconcile_vault_pipeline(vault, None, false, false);
        crate::idle_scheduler::mark_enrichment_dirty();
    }

    Ok((
        json!({
            "scanned": total_scanned,
            "inserted": total_inserted,
            "updated": total_updated,
            "relinked": total_relinked,
            "missing": total_missing,
            "ignored_junk": total_ignored_junk,
            "deletion_reviews_created": deletion_reviews_created,
            "eagle_libraries_detected": eagle_libs_found,
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            facets_dirty: true,
            folders_dirty,
            ..Default::default()
        },
    ))
}

fn read_ini_text_lossy(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16s: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return Some(String::from_utf16_lossy(&u16s));
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// Reads optional folder color hints from Windows `desktop.ini`, `folder.ini`, or `folders.ini`.
/// Never overrides user-selected vVault folder colors.
pub fn read_windows_folder_ini_color(dir: &Path) -> Option<String> {
    for name in ["folder.ini", "folders.ini", "desktop.ini"] {
        let candidate = dir.join(name);
        if !candidate.is_file() {
            continue;
        }
        let Some(text) = read_ini_text_lossy(&candidate) else {
            continue;
        };
        for raw_line in text.lines() {
            let line = raw_line.trim();
            if let Some((k, v)) = line.split_once('=') {
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim().trim_matches('"');
                if matches!(key.as_str(), "color" | "iconcolor" | "foldercolor") {
                    let clean = val.trim_start_matches('#');
                    if clean.len() == 6 && clean.bytes().all(|b| b.is_ascii_hexdigit()) {
                        return Some(format!("#{}", clean.to_ascii_uppercase()));
                    }
                }
                if key == "iconresource" || key == "iconfile" {
                    let low = val.to_ascii_lowercase();
                    for (word, hex) in [
                        ("red", "#EF4444"),
                        ("orange", "#F97316"),
                        ("yellow", "#EAB308"),
                        ("green", "#22C55E"),
                        ("teal", "#14B8A6"),
                        ("cyan", "#06B6D4"),
                        ("blue", "#3B82F6"),
                        ("purple", "#A855F7"),
                        ("violet", "#8B5CF6"),
                        ("pink", "#EC4899"),
                        ("gray", "#64748B"),
                        ("grey", "#64748B"),
                    ] {
                        if low.contains(word) {
                            return Some(hex.to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

fn ensure_and_assign_mirrored_folder(
    tx: &rusqlite::Transaction<'_>,
    root_id: i64,
    root_folder_id: &str,
    root_path: &Path,
    rel_path: &str,
    entry_id: i64,
    cache: &mut HashMap<String, String>,
) -> Result<bool, CoreError> {
    let norm = rel_path.replace('\\', "/");
    let parts: Vec<&str> = norm.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return Ok(false);
    }
    // Skip Eagle .info/.library internal paths and vVault internal storage folders
    if parts.iter().any(|p| {
        let lc = p.to_ascii_lowercase();
        lc.ends_with(".library")
            || lc.ends_with(".info")
            || matches!(
                lc.as_str(),
                "shadow" | "shadows" | "clipboard" | ".vvault" | "thumbs" | "snapshots"
            )
    }) {
        return Ok(false);
    }
    let dir_parts = &parts[..parts.len().saturating_sub(1)];
    let mut created_any = false;
    let mut parent_id = root_folder_id.to_string();
    let mut accum = String::new();
    for seg in dir_parts {
        if !accum.is_empty() {
            accum.push('/');
        }
        accum.push_str(seg);
        if let Some(existing_id) = cache.get(&accum) {
            parent_id = existing_id.clone();
            continue;
        }
        let h = blake3::hash(format!("{root_id}:{accum}").as_bytes());
        let fid = format!("src_{root_id}_{}", &h.to_hex()[..12]);
        let ini_color = read_windows_folder_ini_color(&root_path.join(&accum));
        let ins = tx.execute(
            "INSERT OR IGNORE INTO folders (id, name, parent_id, icon, color) VALUES (?1, ?2, ?3, 'folder', ?4)",
            params![fid, seg, parent_id, ini_color],
        )?;
        if ins > 0 {
            created_any = true;
        } else if let Some(ref c) = ini_color {
            let _ = tx.execute(
                "UPDATE folders SET color = ?1 WHERE id = ?2 AND (color IS NULL OR color = '')",
                params![c, fid],
            );
        }
        cache.insert(accum.clone(), fid.clone());
        parent_id = fid;
    }
    let link_ins = tx.execute(
        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id) VALUES (?1, ?2)",
        params![entry_id, parent_id],
    )?;
    Ok(created_any || link_ins > 0)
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

fn needs_media_warmup_queue(
    ext: &str,
    vault_dir: &Path,
    quick_hash: &str,
    has_palette: bool,
) -> bool {
    if quick_hash.is_empty() || quick_hash.starts_with("cloud_") {
        return false;
    }
    let supported = matches!(
        ext,
        "jpg" | "jpeg" | "png" | "apng" | "webp" | "gif" | "bmp" | "ico" | "tiff" | "tif"
            | "psd" | "psb" | "af" | "afphoto" | "afdesign" | "afpub" | "ai" | "fig" | "pdf"
    );
    supported && (resolve_existing_thumb(vault_dir, quick_hash).is_none() || !has_palette)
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
                        if let Ok(Some(tkey)) = tx
                            .query_row(
                                "SELECT COALESCE(quick_hash_blake3, CAST(id AS TEXT)) FROM entries WHERE id = ?1",
                                params![entry_id],
                                |r| r.get::<_, String>(0),
                            )
                            .map(Some)
                        {
                            let _ = crate::media::store_visual_hash_for_thumb(
                                &tx,
                                &vault_dir,
                                *entry_id,
                                &tkey,
                            );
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

struct RelinkOutcome {
    surviving_id: i64,
    merged: bool,
    clean_rel: String,
}

fn system_time_to_iso_string(st: std::time::SystemTime) -> String {
    chrono::DateTime::<chrono::Utc>::from(st)
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn normalize_path_key(p: &str) -> String {
    let cleaned = p
        .trim()
        .trim_start_matches(r"\\?\")
        .replace('\\', "/");
    let trimmed = cleaned.trim_end_matches('/');
    if cfg!(windows) {
        trimmed.to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

fn strip_prefix_case_aware(full_norm_display: &str, old_prefix: &str) -> Option<String> {
    let full_key = normalize_path_key(full_norm_display);
    let old_key = normalize_path_key(old_prefix);
    if old_key.is_empty() {
        return None;
    }
    let clean_display = full_norm_display
        .trim()
        .trim_start_matches(r"\\?\")
        .replace('\\', "/");
    if full_key == old_key {
        return Some(String::new());
    }
    if full_key.starts_with(&format!("{old_key}/")) {
        let rest_chars = full_key.len() - old_key.len();
        let display_bytes: Vec<char> = clean_display.chars().collect();
        let old_chars = old_key.chars().count();
        if display_bytes.len() > old_chars && rest_chars > 0 {
            let suffix: String = display_bytes[old_chars..].iter().collect();
            return Some(suffix.trim_start_matches('/').to_string());
        }
    }
    None
}

fn merge_entry_metadata(
    tx: &rusqlite::Transaction<'_>,
    from_id: i64,
    to_id: i64,
) -> Result<(), CoreError> {
    let (from_title, from_filename, from_note): (String, String, String) = tx.query_row(
        "SELECT title, filename, note FROM entries WHERE id = ?1",
        params![from_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let (to_title, to_filename, to_note): (String, String, String) = tx.query_row(
        "SELECT title, filename, note FROM entries WHERE id = ?1",
        params![to_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    if to_note.trim().is_empty() && !from_note.trim().is_empty() {
        tx.execute(
            "UPDATE entries SET note = ?1 WHERE id = ?2",
            params![from_note, to_id],
        )?;
    }
    let to_stem = Path::new(&to_filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&to_filename);
    let from_stem = Path::new(&from_filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&from_filename);
    if (to_title == to_stem || to_title == to_filename)
        && from_title != from_stem
        && from_title != from_filename
    {
        tx.execute(
            "UPDATE entries SET title = ?1 WHERE id = ?2",
            params![from_title, to_id],
        )?;
    }

    tx.execute(
        "INSERT OR IGNORE INTO entry_folders (entry_id, folder_id)
         SELECT ?1, folder_id FROM entry_folders WHERE entry_id = ?2",
        params![to_id, from_id],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO entry_tags (entry_id, tag_id, added_at)
         SELECT ?1, tag_id, added_at FROM entry_tags WHERE entry_id = ?2",
        params![to_id, from_id],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO entry_fields (entry_id, field_def_id, value_json, updated_at)
         SELECT ?1, field_def_id, value_json, updated_at FROM entry_fields WHERE entry_id = ?2",
        params![to_id, from_id],
    )?;
    tx.execute(
        "INSERT INTO entry_links (entry_id, url, label)
         SELECT ?1, l.url, l.label FROM entry_links l
         WHERE l.entry_id = ?2
           AND NOT EXISTS (SELECT 1 FROM entry_links existing WHERE existing.entry_id = ?1 AND existing.url = l.url)",
        params![to_id, from_id],
    )?;
    tx.execute(
        "UPDATE entry_comments SET entry_id = ?1 WHERE entry_id = ?2",
        params![to_id, from_id],
    )?;

    let to_pal_count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM entry_palettes WHERE entry_id = ?1",
            params![to_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if to_pal_count == 0 {
        tx.execute(
            "INSERT OR IGNORE INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
             SELECT ?1, rank, hex, r, g, b, l, a, b_ok FROM entry_palettes WHERE entry_id = ?2",
            params![to_id, from_id],
        )?;
    }

    let from_sid = from_id.to_string();
    let to_sid = to_id.to_string();
    tx.execute(
        "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
         SELECT subject_kind, ?1, predicate, object_kind, object_id, metadata_json, created_at
         FROM relations WHERE subject_kind = 'entry' AND subject_id = ?2 AND NOT (object_kind = 'entry' AND object_id = ?1)",
        params![to_sid, from_sid],
    )?;
    tx.execute(
        "DELETE FROM relations WHERE subject_kind = 'entry' AND subject_id = ?1",
        params![from_sid],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO relations (subject_kind, subject_id, predicate, object_kind, object_id, metadata_json, created_at)
         SELECT subject_kind, subject_id, predicate, object_kind, ?1, metadata_json, created_at
         FROM relations WHERE object_kind = 'entry' AND object_id = ?2 AND NOT (subject_kind = 'entry' AND subject_id = ?1)",
        params![to_sid, from_sid],
    )?;
    tx.execute(
        "DELETE FROM relations WHERE object_kind = 'entry' AND object_id = ?1",
        params![from_sid],
    )?;
    Ok(())
}

fn relink_entry_to_target(
    tx: &rusqlite::Transaction<'_>,
    entry_id: i64,
    new_root_id: i64,
    new_rel_path: &str,
    full_path: &Path,
) -> Result<RelinkOutcome, CoreError> {
    let clean_rel = new_rel_path.trim().replace('\\', "/");
    if !full_path.exists() || !full_path.is_file() {
        return Err(CoreError::NotFound(format!(
            "target file does not exist on disk: {}",
            full_path.display()
        )));
    }
    let existing_owner: Option<i64> = tx
        .query_row(
            "SELECT id FROM entries WHERE root_id = ?1 AND rel_path = ?2",
            params![new_root_id, clean_rel],
            |r| r.get(0),
        )
        .ok();

    if let Some(other_id) = existing_owner {
        if other_id != entry_id {
            merge_entry_metadata(tx, entry_id, other_id)?;
            tx.execute(
                "DELETE FROM entries_fts WHERE entry_id = ?1",
                params![entry_id],
            )?;
            tx.execute("DELETE FROM entries WHERE id = ?1", params![entry_id])?;
            let last_known = strip_windows_verbatim(full_path);
            tx.execute(
                "UPDATE entries SET link_status = 'ok', original_missing_since = NULL, last_known_abs_path = ?1 WHERE id = ?2",
                params![last_known, other_id],
            )?;
            refresh_entry_fts(tx, other_id)?;
            return Ok(RelinkOutcome {
                surviving_id: other_id,
                merged: true,
                clean_rel,
            });
        }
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
    let (quick_hash, size_bytes) = compute_quick_hash_blake3(full_path)?;
    let full_hash = compute_full_hash_blake3(full_path)?;
    let meta = fs::metadata(full_path).ok();
    let mtime_ms = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let modified_iso = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .map(system_time_to_iso_string)
        .unwrap_or_else(now_iso);

    let last_known = strip_windows_verbatim(full_path);
    let affected = tx.execute(
        "UPDATE entries
         SET root_id = ?1, rel_path = ?2, filename = ?3, ext = ?4,
             size_bytes = ?5, quick_hash_blake3 = ?6, full_hash_blake3 = ?7,
             link_status = 'ok', original_missing_since = NULL,
             last_known_abs_path = ?8, file_mtime_ms = ?9, modified_at = ?10
         WHERE id = ?11",
        params![
            new_root_id,
            clean_rel,
            filename,
            ext,
            size_bytes as i64,
            quick_hash,
            full_hash,
            last_known,
            mtime_ms,
            modified_iso,
            entry_id
        ],
    )?;
    if affected == 0 {
        return Err(CoreError::NotFound(format!("entry {entry_id} not found")));
    }
    refresh_entry_fts(tx, entry_id)?;
    Ok(RelinkOutcome {
        surviving_id: entry_id,
        merged: false,
        clean_rel,
    })
}

fn find_or_attach_root_for_dir(
    tx: &rusqlite::Transaction<'_>,
    dir: &Path,
) -> Result<(i64, PathBuf), CoreError> {
    let canonical_dir = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let dir_key = normalize_path_key(&strip_windows_verbatim(&canonical_dir));

    let mut stmt = tx.prepare("SELECT id, abs_path FROM roots ORDER BY id")?;
    let roots: Vec<(i64, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    for (rid, abs_root) in roots {
        let root_key = normalize_path_key(&abs_root);
        if dir_key == root_key || dir_key.starts_with(&format!("{root_key}/")) {
            return Ok((rid, PathBuf::from(abs_root)));
        }
    }

    let label = canonical_dir
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Relinked Root".to_string());
    let canonical_str = canonical_dir.to_string_lossy().to_string();
    let now = now_iso();
    tx.execute(
        "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, created_at)
         VALUES (?1, ?2, 1, 0, ?3)",
        params![label, canonical_str, now],
    )?;
    let root_id = tx.last_insert_rowid();
    Ok((root_id, canonical_dir))
}

fn compute_rel_path_within_root(root_path: &Path, full_path: &Path) -> Option<String> {
    let root_clean = strip_windows_verbatim(root_path);
    let full_clean = strip_windows_verbatim(full_path);
    strip_prefix_case_aware(&full_clean, &root_clean).filter(|s| !s.is_empty())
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

    let tx = vault.writer.transaction()?;
    let outcome = relink_entry_to_target(&tx, entry_id, new_root_id, &clean_rel, &full_path)?;
    tx.commit()?;

    let mut removed = Vec::new();
    if outcome.merged {
        removed.push(entry_id);
    }
    Ok((
        json!({
            "relinked_entry_id": outcome.surviving_id,
            "original_entry_id": entry_id,
            "merged": outcome.merged,
            "root_id": new_root_id,
            "rel_path": outcome.clean_rel
        }),
        StateDelta {
            updated_entry_ids: vec![outcome.surviving_id],
            removed_entry_ids: removed,
            facets_dirty: true,
            folders_dirty: outcome.merged,
        },
    ))
}

pub fn relink_auto_batch(
    vault: &mut VaultDb,
    entry_ids: &[i64],
    min_confidence: Option<&str>,
) -> Result<(Value, StateDelta), CoreError> {
    let allow_name_size = matches!(min_confidence, Some("name_size"));
    let filter_set: HashSet<i64> = entry_ids.iter().copied().collect();

    let missing_rows: Vec<(i64, String, i64, Option<String>)> = {
        let mut stmt = vault.reader.prepare(
            "SELECT id, filename, size_bytes, quick_hash_blake3
             FROM entries
             WHERE link_status != 'ok' AND deletion_date IS NULL
             ORDER BY id",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|(id, _, _, _)| filter_set.is_empty() || filter_set.contains(id))
            .collect();
        rows
    };

    let root_paths: HashMap<i64, PathBuf> = {
        let mut stmt = vault.reader.prepare("SELECT id, abs_path FROM roots")?;
        let map = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, PathBuf::from(r.get::<_, String>(1)?))))?
            .collect::<Result<HashMap<_, _>, _>>()?;
        map
    };

    let mut relinked_ids: Vec<i64> = Vec::new();
    let mut merged_ids: Vec<i64> = Vec::new();
    let mut details: Vec<Value> = Vec::new();
    let mut relinked_count = 0usize;
    let mut merged_count = 0usize;
    let mut ambiguous_count = 0usize;
    let mut skipped_count = 0usize;

    let tx = vault.writer.transaction()?;
    for (eid, filename, size_bytes, qh) in missing_rows {
        let mut candidates: Vec<(i64, i64, String, &'static str)> = Vec::new();
        if let Some(ref hash) = qh {
            if !hash.is_empty() {
                let mut stmt = tx.prepare(
                    "SELECT id, root_id, rel_path FROM entries
                     WHERE link_status = 'ok' AND deletion_date IS NULL
                       AND root_id IS NOT NULL AND rel_path IS NOT NULL
                       AND quick_hash_blake3 = ?1 AND size_bytes = ?2",
                )?;
                let rows = stmt.query_map(params![hash, size_bytes], |r| {
                    Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?))
                })?;
                for row in rows.flatten() {
                    candidates.push((row.0, row.1, row.2, "exact_blake3"));
                }
            }
        }
        if candidates.is_empty() && allow_name_size {
            let mut stmt = tx.prepare(
                "SELECT id, root_id, rel_path FROM entries
                 WHERE link_status = 'ok' AND deletion_date IS NULL
                   AND root_id IS NOT NULL AND rel_path IS NOT NULL
                   AND lower(filename) = lower(?1) AND size_bytes = ?2",
            )?;
            let rows = stmt.query_map(params![filename, size_bytes], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?))
            })?;
            for row in rows.flatten() {
                candidates.push((row.0, row.1, row.2, "name_size"));
            }
        }

        if candidates.len() > 1 {
            ambiguous_count += 1;
            continue;
        }
        let Some((_cand_id, new_root_id, new_rel_path, conf)) = candidates.into_iter().next() else {
            skipped_count += 1;
            continue;
        };
        let Some(root_path) = root_paths.get(&new_root_id) else {
            skipped_count += 1;
            continue;
        };
        let full_path = root_path.join(&new_rel_path);
        match relink_entry_to_target(&tx, eid, new_root_id, &new_rel_path, &full_path) {
            Ok(outcome) => {
                relinked_count += 1;
                relinked_ids.push(outcome.surviving_id);
                if outcome.merged {
                    merged_count += 1;
                    merged_ids.push(eid);
                }
                details.push(json!({
                    "original_entry_id": eid,
                    "surviving_entry_id": outcome.surviving_id,
                    "merged": outcome.merged,
                    "confidence": conf,
                    "rel_path": outcome.clean_rel
                }));
            }
            Err(_) => {
                skipped_count += 1;
            }
        }
    }
    tx.commit()?;

    Ok((
        json!({
            "relinked_count": relinked_count,
            "merged_count": merged_count,
            "ambiguous_count": ambiguous_count,
            "skipped_count": skipped_count,
            "relinked_ids": relinked_ids,
            "details": details
        }),
        StateDelta {
            updated_entry_ids: relinked_ids,
            removed_entry_ids: merged_ids,
            facets_dirty: relinked_count > 0,
            folders_dirty: merged_count > 0,
        },
    ))
}

pub fn relink_manual_file(
    vault: &mut VaultDb,
    entry_id: i64,
    abs_path: &str,
) -> Result<(Value, StateDelta), CoreError> {
    let target = PathBuf::from(abs_path.trim());
    if !target.exists() || !target.is_file() {
        return Err(CoreError::NotFound(format!(
            "selected file does not exist on disk: {abs_path}"
        )));
    }
    let canonical = fs::canonicalize(&target).unwrap_or(target);
    let parent = canonical
        .parent()
        .ok_or_else(|| CoreError::Validation("target file has no parent directory".into()))?;

    let tx = vault.writer.transaction()?;
    let (root_id, root_path) = find_or_attach_root_for_dir(&tx, parent)?;
    let rel_path = compute_rel_path_within_root(&root_path, &canonical).ok_or_else(|| {
        CoreError::Validation("could not compute relative path within root".into())
    })?;
    let outcome = relink_entry_to_target(&tx, entry_id, root_id, &rel_path, &canonical)?;
    tx.commit()?;

    let mut removed = Vec::new();
    if outcome.merged {
        removed.push(entry_id);
    }
    Ok((
        json!({
            "relinked_entry_id": outcome.surviving_id,
            "original_entry_id": entry_id,
            "merged": outcome.merged,
            "root_id": root_id,
            "rel_path": outcome.clean_rel
        }),
        StateDelta {
            updated_entry_ids: vec![outcome.surviving_id],
            removed_entry_ids: removed,
            facets_dirty: true,
            folders_dirty: outcome.merged,
        },
    ))
}

pub fn relink_remap_prefix(
    vault: &mut VaultDb,
    old_prefix: &str,
    new_prefix: &str,
    entry_ids: &[i64],
    dry_run: bool,
) -> Result<(Value, StateDelta), CoreError> {
    let old_clean = old_prefix.trim();
    let new_clean = new_prefix.trim();
    if old_clean.is_empty() || new_clean.is_empty() {
        return Err(CoreError::Validation(
            "old_prefix and new_prefix cannot be empty".into(),
        ));
    }
    let new_root_dir = PathBuf::from(new_clean);
    if !new_root_dir.exists() || !new_root_dir.is_dir() {
        return Err(CoreError::NotFound(format!(
            "new folder prefix does not exist: {new_clean}"
        )));
    }
    let new_base = fs::canonicalize(&new_root_dir).unwrap_or(new_root_dir);
    let filter_set: HashSet<i64> = entry_ids.iter().copied().collect();

    type RemapRow = (i64, Option<String>, Option<String>, Option<String>, String);
    let rows: Vec<RemapRow> = {
        let mut stmt = vault.reader.prepare(
            "SELECT e.id, e.last_known_abs_path, r.abs_path, e.rel_path, e.filename
             FROM entries e
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.link_status != 'ok' AND e.deletion_date IS NULL
             ORDER BY e.id",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|(id, _, _, _, _)| filter_set.is_empty() || filter_set.contains(id))
            .collect();
        rows
    };

    let mut matches: Vec<(i64, String, PathBuf, bool)> = Vec::new();
    for (eid, last_known, root_abs, rel_path, filename) in rows {
        let full_candidate = last_known.clone().or_else(|| match (root_abs, rel_path) {
            (Some(ra), Some(rp)) => Some(format!("{}/{}", ra.trim_end_matches(['/', '\\']), rp)),
            _ => None,
        });
        let Some(old_full) = full_candidate else {
            continue;
        };
        let Some(suffix) = strip_prefix_case_aware(&old_full, old_clean) else {
            continue;
        };
        if suffix.is_empty() {
            continue;
        }
        let target_path = new_base.join(suffix.replace('/', std::path::MAIN_SEPARATOR_STR));
        let exists = target_path.is_file();
        matches.push((eid, filename, target_path, exists));
    }

    let matched_count = matches.len();
    let found_on_disk_count = matches.iter().filter(|m| m.3).count();
    let missing_on_disk_count = matched_count - found_on_disk_count;

    if dry_run {
        let sample: Vec<Value> = matches
            .iter()
            .take(12)
            .map(|(eid, name, target, exists)| {
                json!({
                    "entry_id": eid,
                    "filename": name,
                    "target_path": strip_windows_verbatim(target),
                    "exists": exists
                })
            })
            .collect();
        return Ok((
            json!({
                "dry_run": true,
                "matched_count": matched_count,
                "found_on_disk_count": found_on_disk_count,
                "missing_on_disk_count": missing_on_disk_count,
                "sample": sample
            }),
            StateDelta::default(),
        ));
    }

    let tx = vault.writer.transaction()?;
    let (new_root_id, new_root_path) = if found_on_disk_count > 0 {
        find_or_attach_root_for_dir(&tx, &new_base)?
    } else {
        (0, new_base.clone())
    };

    let mut relinked_count = 0usize;
    let mut merged_count = 0usize;
    let mut not_found_count = 0usize;
    let mut failed_count = 0usize;
    let mut updated_ids = Vec::new();
    let mut removed_ids = Vec::new();

    for (eid, _name, target_path, exists) in matches {
        if !exists {
            not_found_count += 1;
            continue;
        }
        let canonical_target = fs::canonicalize(&target_path).unwrap_or(target_path);
        let Some(rel_path) = compute_rel_path_within_root(&new_root_path, &canonical_target) else {
            failed_count += 1;
            continue;
        };
        match relink_entry_to_target(&tx, eid, new_root_id, &rel_path, &canonical_target) {
            Ok(outcome) => {
                relinked_count += 1;
                updated_ids.push(outcome.surviving_id);
                if outcome.merged {
                    merged_count += 1;
                    removed_ids.push(eid);
                }
            }
            Err(_) => {
                failed_count += 1;
            }
        }
    }
    tx.commit()?;

    Ok((
        json!({
            "dry_run": false,
            "matched_count": matched_count,
            "relinked_count": relinked_count,
            "merged_count": merged_count,
            "not_found_count": not_found_count,
            "failed_count": failed_count,
            "new_root_id": if new_root_id > 0 { Value::from(new_root_id) } else { Value::Null }
        }),
        StateDelta {
            updated_entry_ids: updated_ids,
            removed_entry_ids: removed_ids,
            facets_dirty: relinked_count > 0,
            folders_dirty: merged_count > 0,
        },
    ))
}

pub fn relink_purge_missing(
    vault: &mut VaultDb,
    entry_ids: &[i64],
    mode: Option<&str>,
) -> Result<(Value, StateDelta), CoreError> {
    let act_mode = mode.unwrap_or("trash").trim().to_ascii_lowercase();
    if act_mode != "trash" && act_mode != "purge" {
        return Err(CoreError::Validation(format!(
            "invalid mode '{act_mode}' (expected 'trash' or 'purge')"
        )));
    }
    let filter_set: HashSet<i64> = entry_ids.iter().copied().collect();
    let targets: Vec<(i64, String)> = {
        let mut stmt = vault.reader.prepare(
            "SELECT id, COALESCE(quick_hash_blake3, CAST(id AS TEXT))
             FROM entries
             WHERE link_status != 'ok' AND deletion_date IS NULL",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|(id, _)| filter_set.is_empty() || filter_set.contains(id))
            .collect();
        rows
    };

    let now = now_iso();
    let tx = vault.writer.transaction()?;
    let mut removed_ids = Vec::with_capacity(targets.len());
    for (eid, _tkey) in &targets {
        if act_mode == "trash" {
            tx.execute(
                "UPDATE entries SET deletion_date = ?1, deletion_policy = 'forever' WHERE id = ?2",
                params![now, eid],
            )?;
            let title: String = tx
                .query_row("SELECT title FROM entries WHERE id = ?1", params![eid], |r| {
                    r.get(0)
                })
                .unwrap_or_default();
            let mut p_stmt =
                tx.prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
            let colors: Vec<String> = p_stmt
                .query_map(params![eid], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            if !colors.is_empty() {
                let colors_json = serde_json::to_string(&colors)?;
                tx.execute(
                    "INSERT INTO salvage_palettes (title, date_of_death, cause_of_death, colors_json, source_entry_id)
                     VALUES (?1, ?2, 'Missing file moved to Trash', ?3, ?4)
                     ON CONFLICT(source_entry_id) DO UPDATE SET
                       title = excluded.title,
                       date_of_death = excluded.date_of_death,
                       colors_json = excluded.colors_json",
                    params![title, now, colors_json, eid],
                )?;
            }
        } else {
            tx.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![eid])?;
            tx.execute("DELETE FROM entries WHERE id = ?1", params![eid])?;
        }
        removed_ids.push(*eid);
    }
    tx.commit()?;

    Ok((
        json!({
            "mode": act_mode,
            "affected_count": removed_ids.len(),
            "entry_ids": removed_ids
        }),
        StateDelta {
            removed_entry_ids: removed_ids,
            facets_dirty: true,
            folders_dirty: true,
            ..Default::default()
        },
    ))
}

/// Atomically renames a physical file on disk AND updates SQLite + FTS5, with Undo support.
/// - For virtual entries (`root_id IS NULL`), updates the DB title cleanly.
/// - If an external file was already renamed/moved outside vVault and a shadow hardlink exists,
///   keeps serving peacefully from the shadow and updates the DB title cleanly without failing.
/// - Preserves the existing file extension if `new_filename` omits one.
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

    let (root_id, rel_path, old_filename, old_title, old_ext, shadow_rel_path): (
        Option<i64>,
        Option<String>,
        String,
        String,
        String,
        Option<String>,
    ) = vault
        .reader
        .query_row(
            "SELECT root_id, rel_path, filename, title, ext, shadow_rel_path FROM entries WHERE id = ?1",
            params![entry_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;

    let now = now_iso();
    let (Some(rid), Some(old_rel)) = (root_id, rel_path) else {
        // Virtual entry: rename title cleanly without touching disk.
        let next_title = trimmed.to_string();
        let next_filename = if old_ext.is_empty() || trimmed.ends_with(&format!(".{old_ext}")) {
            next_title.clone()
        } else {
            format!("{next_title}.{old_ext}")
        };
        vault.writer.execute(
            "UPDATE entries SET title = ?1, filename = ?2, modified_at = ?3 WHERE id = ?4",
            params![next_title, next_filename, now, entry_id],
        )?;
        let undo = UndoRecord {
            label: format!("Rename '{old_title}' -> '{next_title}'"),
            undo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                entry_id,
                title: Some(old_title),
                note: None,
            }),
            redo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                entry_id,
                title: Some(next_title.clone()),
                note: None,
            }),
        };
        return Ok((
            json!({
                "entry_id": entry_id,
                "old_filename": old_filename,
                "new_filename": next_filename,
                "title": next_title,
                "virtual": true,
            }),
            StateDelta {
                updated_entry_ids: vec![entry_id],
                facets_dirty: true,
                ..Default::default()
            },
            vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
            Some(undo),
        ));
    };

    let target_filename = if !old_ext.is_empty() && Path::new(trimmed).extension().is_none() {
        format!("{trimmed}.{old_ext}")
    } else {
        trimmed.to_string()
    };

    let root_abs: String = vault.reader.query_row(
        "SELECT abs_path FROM roots WHERE id = ?1",
        params![rid],
        |r| r.get(0),
    )?;
    let old_abs = Path::new(&root_abs).join(&old_rel);

    if !old_abs.exists() {
        // If externally renamed/deleted and shadow exists, keep serving peacefully from shadow.
        let has_shadow = shadow_rel_path
            .as_deref()
            .is_some_and(|sr| vault.vault_dir.join(sr).is_file());
        if has_shadow {
            let next_title = Path::new(&target_filename)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&target_filename)
                .to_string();
            vault.writer.execute(
                "UPDATE entries SET title = ?1, modified_at = ?2 WHERE id = ?3",
                params![next_title, now, entry_id],
            )?;
            let undo = UndoRecord {
                label: format!("Rename '{old_title}' -> '{next_title}'"),
                undo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                    entry_id,
                    title: Some(old_title),
                    note: None,
                }),
                redo_msg: VaultMessage::Entry(EntryAction::UpdateMeta {
                    entry_id,
                    title: Some(next_title.clone()),
                    note: None,
                }),
            };
            return Ok((
                json!({
                    "entry_id": entry_id,
                    "old_filename": old_filename,
                    "new_filename": old_filename,
                    "title": next_title,
                    "shadow_only": true,
                }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    ..Default::default()
                },
                vec![VaultMessage::Internal(InternalAction::RefreshFts { entry_id })],
                Some(undo),
            ));
        }
        return Err(CoreError::NotFound(format!(
            "source file missing on disk: {}",
            old_abs.display()
        )));
    }

    let new_abs = old_abs
        .parent()
        .map(|p| p.join(&target_filename))
        .unwrap_or_else(|| PathBuf::from(&target_filename));
    if new_abs != old_abs && new_abs.exists() {
        return Err(CoreError::Validation(format!(
            "target file already exists on disk: {}",
            new_abs.display()
        )));
    }

    if new_abs != old_abs {
        fs::rename(&old_abs, &new_abs)?;
    }

    let new_rel = new_abs
        .strip_prefix(&root_abs)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| target_filename.clone());
    let new_ext = new_abs
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let new_stem = new_abs
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&target_filename);
    let next_title = new_stem.to_string();

    let last_known = strip_windows_verbatim(&new_abs);
    vault.writer.execute(
        "UPDATE entries SET rel_path = ?1, filename = ?2, ext = ?3, title = ?4, last_known_abs_path = ?5, modified_at = ?6 WHERE id = ?7",
        params![new_rel, target_filename, new_ext, next_title, last_known, now, entry_id],
    )?;

    let undo = UndoRecord {
        label: format!("Rename '{old_filename}' -> '{target_filename}'"),
        undo_msg: VaultMessage::Entry(EntryAction::RenameOnDisk {
            entry_id,
            new_filename: old_filename.clone(),
        }),
        redo_msg: VaultMessage::Entry(EntryAction::RenameOnDisk {
            entry_id,
            new_filename: target_filename.clone(),
        }),
    };

    Ok((
        json!({
            "entry_id": entry_id,
            "old_filename": old_filename,
            "new_filename": target_filename,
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

pub fn is_gallery_vault(conn: &rusqlite::Connection) -> bool {
    conn.query_row(
        "SELECT value FROM vault_meta WHERE key = 'vault_kind'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .is_some_and(|v| v.eq_ignore_ascii_case("gallery"))
}

fn entry_has_user_modifications(conn: &rusqlite::Connection, entry_id: i64) -> bool {
    let checks = [
        "SELECT EXISTS(SELECT 1 FROM entries WHERE id = ?1 AND TRIM(COALESCE(note, '')) != '')",
        "SELECT EXISTS(SELECT 1 FROM entry_tags WHERE entry_id = ?1)",
        "SELECT EXISTS(SELECT 1 FROM entry_links WHERE entry_id = ?1)",
        "SELECT EXISTS(SELECT 1 FROM entry_fields WHERE entry_id = ?1)",
        "SELECT EXISTS(SELECT 1 FROM relations WHERE (subject_kind = 'entry' AND subject_id = CAST(?1 AS TEXT)) OR (object_kind = 'entry' AND object_id = CAST(?1 AS TEXT)))",
        "SELECT EXISTS(SELECT 1 FROM entry_comments WHERE entry_id = ?1)",
        "SELECT EXISTS(SELECT 1 FROM entry_folders WHERE entry_id = ?1)",
    ];
    checks.iter().any(|sql| {
        conn.query_row(sql, params![entry_id], |r| r.get::<_, i64>(0))
            .unwrap_or(0)
            != 0
    })
}

fn load_vault_ignore_globs(conn: &rusqlite::Connection) -> Vec<String> {
    conn.query_row(
        "SELECT value_json FROM settings WHERE key = 'vault_ignore_rules'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
    .unwrap_or_default()
}

fn load_gallery_whitelist(conn: &rusqlite::Connection) -> HashSet<i64> {
    conn.query_row(
        "SELECT value_json FROM settings WHERE key = 'gallery_hygiene_whitelist'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|raw| serde_json::from_str::<Vec<i64>>(&raw).ok())
    .unwrap_or_default()
    .into_iter()
    .collect()
}

/// Strictly for managed Gallery Vault (`vault_meta.vault_kind = 'gallery'`):
/// finds active entries matching `is_smart_auto_ignored`.
/// - Unmodified entries are automatically pruned so Gallery self-heals to new standards.
/// - User-modified entries are left 100% intact and returned as conflicts for one-click resolution.
pub const GALLERY_STANDARDS_VERSION: &str = "2";

pub fn reconcile_gallery_standards(vault: &mut VaultDb) -> Result<(usize, Vec<Value>), CoreError> {
    reconcile_gallery_standards_for_root(vault, None)
}

/// Reconciles Gallery hygiene rules for one root (or all roots when `root_id` is None).
/// Watcher and per-root scans pass a root id so a 10-root library does not pay for a
/// full-library reconcile after every root.
pub fn reconcile_gallery_standards_for_root(
    vault: &mut VaultDb,
    root_id: Option<i64>,
) -> Result<(usize, Vec<Value>), CoreError> {
    if !is_gallery_vault(&vault.reader) {
        return Ok((0, vec![]));
    }
    let whitelist = load_gallery_whitelist(&vault.reader);
    let extra_globs = load_vault_ignore_globs(&vault.reader);
    let mut root_stmt = if root_id.is_some() {
        vault
            .reader
            .prepare("SELECT id, abs_path FROM roots WHERE id = ?1")?
    } else {
        vault.reader.prepare("SELECT id, abs_path FROM roots")?
    };
    let roots: Vec<(i64, PathBuf)> = if root_id.is_some() {
        root_stmt
            .query_map(params![root_id], |r| {
                Ok((r.get(0)?, PathBuf::from(r.get::<_, String>(1)?)))
            })?
            .collect::<Result<Vec<_>, _>>()?
    } else {
        root_stmt
            .query_map([], |r| {
                Ok((r.get(0)?, PathBuf::from(r.get::<_, String>(1)?)))
            })?
            .collect::<Result<Vec<_>, _>>()?
    };
    drop(root_stmt);

    let mut root_eagle: std::collections::HashMap<i64, Vec<PathBuf>> =
        std::collections::HashMap::new();
    for (rid, rp) in &roots {
        root_eagle.insert(*rid, detect_eagle_libraries_in_root(rp));
    }
    let root_map: std::collections::HashMap<i64, PathBuf> = roots.into_iter().collect();

    let mut ent_stmt = vault.reader.prepare(
        "SELECT id, root_id, rel_path, filename, title, COALESCE(link_status, 'ok')
         FROM entries
         WHERE deletion_date IS NULL AND root_id IS NOT NULL AND rel_path IS NOT NULL
           AND root_id = COALESCE(?1, root_id)",
    )?;
    let rows: Vec<(i64, i64, String, String, String, String)> = ent_stmt
        .query_map(params![root_id], |r| {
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
    drop(ent_stmt);

    let mut pruned_ids: Vec<i64> = Vec::new();
    let mut conflicts: Vec<Value> = Vec::new();

    for (eid, rid, rel_path, filename, title, link_status) in rows {
        if whitelist.contains(&eid) {
            continue;
        }
        let Some(root_path) = root_map.get(&rid) else {
            continue;
        };
        let abs = root_path.join(&rel_path);
        let eagle_libs = root_eagle.get(&rid).map(Vec::as_slice).unwrap_or(&[]);
        // Prune unmodified missing entries in Gallery Vaults when their root folder is mounted.
        let is_missing_and_root_mounted = link_status == "missing" && root_path.is_dir();
        if is_smart_auto_ignored(&abs, root_path, eagle_libs, &extra_globs)
            || is_missing_and_root_mounted
        {
            if entry_has_user_modifications(&vault.reader, eid) {
                if !is_missing_and_root_mounted {
                    conflicts.push(json!({
                        "entry_id": eid,
                        "title": title,
                        "filename": filename,
                        "rel_path": rel_path,
                        "reason": "Matches auto-ignore rule but has user edits/tags/folders",
                    }));
                }
            } else {
                pruned_ids.push(eid);
            }
        }
    }

    if !pruned_ids.is_empty() {
        let tx = vault.writer.transaction()?;
        for eid in &pruned_ids {
            let _ = tx.execute("DELETE FROM entries_fts WHERE rowid = ?1 OR entry_id = ?1", params![eid]);
            let _ = tx.execute("DELETE FROM entries_trigram WHERE rowid = ?1 OR entry_id = ?1", params![eid]);
            let _ = tx.execute("DELETE FROM entries WHERE id = ?1", params![eid]);
        }
        tx.commit()?;
    }

    if root_id.is_none() {
        let _ = vault.writer.execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('gallery_standards_version', ?1)",
            params![GALLERY_STANDARDS_VERSION],
        );
    }

    Ok((pruned_ids.len(), conflicts))
}

pub fn list_gallery_hygiene_conflicts(vault: &VaultDb) -> Result<Vec<Value>, CoreError> {
    if !is_gallery_vault(&vault.reader) {
        return Ok(vec![]);
    }
    let whitelist = load_gallery_whitelist(&vault.reader);
    let extra_globs = load_vault_ignore_globs(&vault.reader);
    let mut root_stmt = vault.reader.prepare("SELECT id, abs_path FROM roots")?;
    let roots: Vec<(i64, PathBuf)> = root_stmt
        .query_map([], |r| Ok((r.get(0)?, PathBuf::from(r.get::<_, String>(1)?))))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(root_stmt);
    let mut root_eagle: std::collections::HashMap<i64, Vec<PathBuf>> =
        std::collections::HashMap::new();
    for (rid, rp) in &roots {
        root_eagle.insert(*rid, detect_eagle_libraries_in_root(rp));
    }
    let root_map: std::collections::HashMap<i64, PathBuf> = roots.into_iter().collect();

    let mut ent_stmt = vault.reader.prepare(
        "SELECT id, root_id, rel_path, filename, title
         FROM entries
         WHERE deletion_date IS NULL AND root_id IS NOT NULL AND rel_path IS NOT NULL",
    )?;
    let mut conflicts: Vec<Value> = Vec::new();
    for row in ent_stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
        ))
    })? {
        let (eid, rid, rel_path, filename, title) = row?;
        if whitelist.contains(&eid) {
            continue;
        }
        let Some(root_path) = root_map.get(&rid) else {
            continue;
        };
        let abs = root_path.join(&rel_path);
        let eagle_libs = root_eagle.get(&rid).map(Vec::as_slice).unwrap_or(&[]);
        if is_smart_auto_ignored(&abs, root_path, eagle_libs, &extra_globs)
            && entry_has_user_modifications(&vault.reader, eid)
        {
            conflicts.push(json!({
                "entry_id": eid,
                "title": title,
                "filename": filename,
                "rel_path": rel_path,
                "reason": "Matches auto-ignore rule but has user edits/tags/folders",
            }));
        }
    }
    Ok(conflicts)
}

pub fn resolve_gallery_conflict(
    vault: &mut VaultDb,
    entry_id: i64,
    resolution: &str,
) -> Result<(Value, StateDelta), CoreError> {
    match resolution.trim().to_ascii_lowercase().as_str() {
        "whitelist" | "keep" => {
            let mut list: Vec<i64> = load_gallery_whitelist(&vault.reader).into_iter().collect();
            if !list.contains(&entry_id) {
                list.push(entry_id);
                list.sort_unstable();
            }
            let raw = serde_json::to_string(&list)?;
            vault.writer.execute(
                "INSERT INTO settings (key, value_json) VALUES ('gallery_hygiene_whitelist', ?1)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                params![raw],
            )?;
            Ok((
                json!({ "entry_id": entry_id, "resolution": "whitelist" }),
                StateDelta::default(),
            ))
        }
        "remove" | "delete" => {
            let tx = vault.writer.transaction()?;
            let _ = tx.execute("DELETE FROM entries_fts WHERE rowid = ?1 OR entry_id = ?1", params![entry_id]);
            let _ = tx.execute("DELETE FROM entries_trigram WHERE rowid = ?1 OR entry_id = ?1", params![entry_id]);
            let _ = tx.execute("DELETE FROM entries WHERE id = ?1", params![entry_id]);
            tx.commit()?;
            Ok((
                json!({ "entry_id": entry_id, "resolution": "remove" }),
                StateDelta {
                    removed_entry_ids: vec![entry_id],
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
            ))
        }
        other => Err(CoreError::Validation(format!(
            "unsupported gallery conflict resolution '{other}' (use 'whitelist' or 'remove')"
        ))),
    }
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

#[cfg(test)]
mod ignore_rule_tests {
    use super::*;

    #[test]
    fn evaluate_ignore_rules_supports_ext_allow_size_and_globs() {
        let dir = std::env::temp_dir().join(format!("vvault_rules_{}", uuid::Uuid::new_v4()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("node_modules")).unwrap();
        let small = dir.join("tiny.png");
        let empty_txt = dir.join("empty.txt");
        let nm_file = dir.join("node_modules").join("index.js");
        let log_file = dir.join("debug.log");
        fs::write(&small, b"x").unwrap();
        fs::write(&empty_txt, b"").unwrap();
        fs::write(&nm_file, b"console.log(1);").unwrap();
        fs::write(&log_file, b"hello").unwrap();

        let rules = vec![
            "node_modules/**".to_string(),
            "ext:log,bak".to_string(),
            "min_size:4".to_string(),
        ];
        assert!(evaluate_ignore_rules(&nm_file, &dir, &[], &rules).is_some());
        assert!(evaluate_ignore_rules(&log_file, &dir, &[], &rules).is_some());
        assert!(evaluate_ignore_rules(&small, &dir, &[], &rules).is_some());
        assert!(evaluate_ignore_rules(&empty_txt, &dir, &[], &rules).is_some());

        let allow_rules = vec!["ext:log".to_string(), "!ext:log".to_string()];
        // Explicit ext: match still triggers before allowlist fallback unless removed,
        // while !ext: overrides defaults like 0-byte .txt:
        assert!(evaluate_ignore_rules(&log_file, &dir, &[], &allow_rules).is_some());
        assert!(evaluate_ignore_rules(&empty_txt, &dir, &[], &["!ext:txt".to_string()]).is_none());

        let _ = fs::remove_dir_all(&dir);
    }
}
