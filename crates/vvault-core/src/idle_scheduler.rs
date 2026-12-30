use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::params;

use crate::db::{hex_to_rgb_oklab, now_iso, VaultDb};
use crate::media::{generate_entry_thumbnail_and_palette, store_visual_hash_for_thumb};
use crate::storage::join_normalized_path;
use crate::CoreError;

static HEAVY_QUEUE_DIRTY: AtomicBool = AtomicBool::new(true);
static ENRICHMENT_DIRTY: AtomicBool = AtomicBool::new(true);
static IDLE_WAKE: OnceLock<(Mutex<u64>, Condvar)> = OnceLock::new();
static FAILED_PALETTE_IDS: OnceLock<Mutex<HashSet<i64>>> = OnceLock::new();
static FAILED_OCR_IDS: OnceLock<Mutex<HashSet<i64>>> = OnceLock::new();

fn idle_wake() -> &'static (Mutex<u64>, Condvar) {
    IDLE_WAKE.get_or_init(|| (Mutex::new(0), Condvar::new()))
}

fn failed_palette_ids() -> &'static Mutex<HashSet<i64>> {
    FAILED_PALETTE_IDS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn failed_ocr_ids() -> &'static Mutex<HashSet<i64>> {
    FAILED_OCR_IDS.get_or_init(|| Mutex::new(HashSet::new()))
}

pub fn notify_idle_scheduler() {
    let (lock, cvar) = idle_wake();
    if let Ok(mut seq) = lock.lock() {
        *seq = seq.wrapping_add(1);
        cvar.notify_all();
    }
}

pub fn mark_heavy_queue_dirty() {
    HEAVY_QUEUE_DIRTY.store(true, Ordering::Relaxed);
    ENRICHMENT_DIRTY.store(true, Ordering::Relaxed);
    notify_idle_scheduler();
}

pub fn mark_enrichment_dirty() {
    ENRICHMENT_DIRTY.store(true, Ordering::Relaxed);
    notify_idle_scheduler();
}

pub fn reset_idle_retry_caches() {
    if let Ok(mut s) = failed_palette_ids().lock() {
        s.clear();
    }
    if let Ok(mut s) = failed_ocr_ids().lock() {
        s.clear();
    }
    mark_heavy_queue_dirty();
}

/// Returns available physical OS memory in megabytes.
pub fn available_ram_mb() -> u64 {
    #[cfg(windows)]
    {
        use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        unsafe {
            if GlobalMemoryStatusEx(&mut status).is_ok() {
                return status.ullAvailPhys / (1024 * 1024);
            }
        }
        2048
    }
    #[cfg(not(windows))]
    {
        // Conservative fallback when running headless tests on non-Windows hosts.
        2048
    }
}

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Queues a giant raster (>24 MP uncached or >160 MP) for deferred idle background downscaling.
pub fn enqueue_heavy_thumb(
    conn: &rusqlite::Connection,
    entry_id: i64,
    pixel_count: u64,
) -> Result<(), CoreError> {
    let now = now_iso();
    conn.execute(
        "INSERT INTO heavy_thumb_queue (entry_id, pixel_count, status, attempts, last_error, updated_at)
         VALUES (?1, ?2, 'pending', 0, NULL, ?3)
         ON CONFLICT(entry_id) DO UPDATE SET
           pixel_count = excluded.pixel_count,
           status = CASE WHEN heavy_thumb_queue.status = 'done' THEN 'done' ELSE 'pending' END,
           updated_at = excluded.updated_at",
        params![entry_id, pixel_count as i64, now],
    )?;
    mark_heavy_queue_dirty();
    Ok(())
}

/// Dedicated idle scheduler that processes giant raster thumbnails strictly 1 at a time
/// when the app is idle, no scan is running, and OS free RAM clears the configured threshold.
pub struct IdleHeavyScheduler {
    last_activity_unix: Arc<AtomicU64>,
    scan_active: Arc<AtomicBool>,
    stop_flag: Arc<AtomicBool>,
}

impl IdleHeavyScheduler {
    pub fn start(
        vault_dir: PathBuf,
        idle_delay_secs: u64,
        min_free_ram_mb: u64,
        on_thumb_ready: Arc<dyn Fn(i64) + Send + Sync>,
    ) -> Self {
        let last_activity_unix = Arc::new(AtomicU64::new(unix_secs()));
        let scan_active = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let la = Arc::clone(&last_activity_unix);
        let sa = Arc::clone(&scan_active);
        let sf = Arc::clone(&stop_flag);

        let _ = std::thread::Builder::new()
            .name("vvault-idle-heavy-thumb".into())
            .spawn(move || {
                #[cfg(windows)]
                unsafe {
                    use windows::Win32::System::Threading::{
                        GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_LOWEST,
                    };
                    let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_LOWEST);
                }

                let mut cached_db: Option<(PathBuf, VaultDb)> = None;
                let mut last_seq = idle_wake().0.lock().map(|g| *g).unwrap_or(0);
                while !sf.load(Ordering::Relaxed) {
                    let has_work =
                        HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) || ENRICHMENT_DIRTY.load(Ordering::Relaxed);
                    if !has_work || sa.load(Ordering::Relaxed) {
                        // Drop cached SQLite handle when parked so idle RAM stays near zero.
                        cached_db = None;
                        let (lock, cvar) = idle_wake();
                        if let Ok(mut guard) = lock.lock() {
                            if *guard == last_seq && !sf.load(Ordering::Relaxed) {
                                guard = match cvar.wait(guard) {
                                    Ok(g) => g,
                                    Err(e) => e.into_inner(),
                                };
                            }
                            last_seq = *guard;
                        }
                        continue;
                    }
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    let min_idle = idle_delay_secs.max(2);
                    if idle_for < min_idle {
                        let wait_secs = (min_idle - idle_for).max(1);
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(wait_secs)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    if available_ram_mb() < min_free_ram_mb.max(256) {
                        cached_db = None;
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(15)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    if cached_db.as_ref().map(|(p, _)| p) != Some(&vault_dir) {
                        cached_db = VaultDb::open(&vault_dir).ok().map(|db| (vault_dir.clone(), db));
                    }
                    let result = if let Some((_, ref db)) = cached_db {
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            process_one_heavy_job_with_db(&vault_dir, db)
                        }))
                        .unwrap_or(None)
                    } else {
                        None
                    };
                    match result {
                        Some(done_id) => {
                            on_thumb_ready(done_id);
                            std::thread::sleep(Duration::from_millis(25));
                        }
                        None => {
                            if !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed)
                                && !ENRICHMENT_DIRTY.load(Ordering::Relaxed)
                            {
                                cached_db = None;
                            }
                        }
                    }
                }
            });

        Self {
            last_activity_unix,
            scan_active,
            stop_flag,
        }
    }

    pub fn start_dynamic(
        active_vault_dir: Arc<std::sync::RwLock<Option<PathBuf>>>,
        is_scan_active: Arc<dyn Fn() -> bool + Send + Sync>,
        idle_delay_secs: u64,
        min_free_ram_mb: u64,
        on_thumb_ready: Arc<dyn Fn(i64) + Send + Sync>,
    ) -> Self {
        let last_activity_unix = Arc::new(AtomicU64::new(unix_secs()));
        let scan_active = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let la = Arc::clone(&last_activity_unix);
        let sa = Arc::clone(&scan_active);
        let sf = Arc::clone(&stop_flag);

        let _ = std::thread::Builder::new()
            .name("vvault-idle-heavy-thumb".into())
            .spawn(move || {
                #[cfg(windows)]
                unsafe {
                    use windows::Win32::System::Threading::{
                        GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_LOWEST,
                    };
                    let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_LOWEST);
                }

                let mut cached_db: Option<(PathBuf, VaultDb)> = None;
                let mut last_seq = idle_wake().0.lock().map(|g| *g).unwrap_or(0);
                while !sf.load(Ordering::Relaxed) {
                    let has_work =
                        HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) || ENRICHMENT_DIRTY.load(Ordering::Relaxed);
                    if !has_work || sa.load(Ordering::Relaxed) || is_scan_active() {
                        cached_db = None;
                        let (lock, cvar) = idle_wake();
                        if let Ok(mut guard) = lock.lock() {
                            if *guard == last_seq && !sf.load(Ordering::Relaxed) {
                                guard = match cvar.wait(guard) {
                                    Ok(g) => g,
                                    Err(e) => e.into_inner(),
                                };
                            }
                            last_seq = *guard;
                        }
                        continue;
                    }
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    let min_idle = idle_delay_secs.max(2);
                    if idle_for < min_idle {
                        let wait_secs = (min_idle - idle_for).max(1);
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(wait_secs)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    if available_ram_mb() < min_free_ram_mb.max(256) {
                        cached_db = None;
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(15)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    let Some(vault_dir) = active_vault_dir.read().ok().and_then(|g| g.clone())
                    else {
                        cached_db = None;
                        let (lock, cvar) = idle_wake();
                        if let Ok(mut guard) = lock.lock() {
                            if *guard == last_seq && !sf.load(Ordering::Relaxed) {
                                guard = match cvar.wait(guard) {
                                    Ok(g) => g,
                                    Err(e) => e.into_inner(),
                                };
                            }
                            last_seq = *guard;
                        }
                        continue;
                    };
                    if cached_db.as_ref().map(|(p, _)| p) != Some(&vault_dir) {
                        cached_db = VaultDb::open(&vault_dir).ok().map(|db| (vault_dir.clone(), db));
                    }
                    let result = if let Some((_, ref db)) = cached_db {
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            process_one_heavy_job_with_db(&vault_dir, db)
                        }))
                        .unwrap_or(None)
                    } else {
                        None
                    };
                    match result {
                        Some(done_id) => {
                            on_thumb_ready(done_id);
                            std::thread::sleep(Duration::from_millis(25));
                        }
                        None => {
                            if !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed)
                                && !ENRICHMENT_DIRTY.load(Ordering::Relaxed)
                            {
                                cached_db = None;
                            }
                        }
                    }
                }
            });

        Self {
            last_activity_unix,
            scan_active,
            stop_flag,
        }
    }

    pub fn mark_activity(&self) {
        self.last_activity_unix.store(unix_secs(), Ordering::Relaxed);
    }

    pub fn wake_now(&self) {
        self.last_activity_unix.store(0, Ordering::Relaxed);
        mark_heavy_queue_dirty();
    }

    pub fn set_scan_active(&self, active: bool) {
        self.scan_active.store(active, Ordering::Relaxed);
    }

    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        notify_idle_scheduler();
    }
}

/// Processes at most one pending item from `heavy_thumb_queue`, then falls through to
/// idle palette / OCR enrichment when no heavy thumb jobs remain.
pub fn process_one_heavy_job(vault_dir: &std::path::Path) -> Option<i64> {
    let db = VaultDb::open(vault_dir).ok()?;
    process_one_heavy_job_with_db(vault_dir, &db)
}

fn process_one_heavy_job_with_db(vault_dir: &std::path::Path, db: &VaultDb) -> Option<i64> {
    if crate::pipeline_brain::is_brain_paused(&db.reader) {
        HEAVY_QUEUE_DIRTY.store(false, Ordering::Relaxed);
        ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
        return None;
    }
    if !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) {
        return process_one_idle_enrichment_with_db(vault_dir, db);
    }
    let job: Option<(i64, String, String, String, String)> = db
        .reader
        .query_row(
            "SELECT q.entry_id, r.abs_path, e.rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
             FROM heavy_thumb_queue q
             JOIN entries e ON e.id = q.entry_id
             JOIN roots r ON r.id = e.root_id
             WHERE q.status = 'pending' AND e.deletion_date IS NULL
             ORDER BY q.pixel_count ASC, q.updated_at ASC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok();
    let Some((entry_id, root_abs, rel_path, ext, thumb_key)) = job else {
        HEAVY_QUEUE_DIRTY.store(false, Ordering::Relaxed);
        return process_one_idle_enrichment_with_db(vault_dir, db);
    };
    let path = join_normalized_path(&root_abs, &rel_path);
    let now = now_iso();

    let res = generate_entry_thumbnail_and_palette(&path, &ext, vault_dir, &thumb_key, 320);
    match res {
        Ok(meta) if meta.thumb_written => {
            if !meta.palette.is_empty() {
                let _ = db.writer.execute(
                    "DELETE FROM entry_palettes WHERE entry_id = ?1",
                    params![entry_id],
                );
                for (rank, hex) in meta.palette.iter().enumerate() {
                    if let Ok((r, g, b, l, a, b_ok)) = hex_to_rgb_oklab(hex) {
                        let _ = db.writer.execute(
                            "INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                            params![entry_id, rank as i64, hex, r, g, b, l, a, b_ok],
                        );
                    }
                }
            }
            let _ = db.writer.execute(
                "UPDATE heavy_thumb_queue SET status = 'done', attempts = attempts + 1, last_error = NULL, updated_at = ?1 WHERE entry_id = ?2",
                params![now, entry_id],
            );
            let _ = store_visual_hash_for_thumb(&db.writer, vault_dir, entry_id, &thumb_key);
            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, entry_id) {
                let _ = crate::pipeline_brain::mark_stage(&db.writer, entry_id, crate::pipeline_brain::STAGE_THUMBNAIL, "ready", &sig, None);
                if !meta.palette.is_empty() {
                    let _ = crate::pipeline_brain::mark_stage(&db.writer, entry_id, crate::pipeline_brain::STAGE_OKLAB, "ready", &sig, None);
                }
                let _ = crate::pipeline_brain::mark_stage(&db.writer, entry_id, crate::pipeline_brain::STAGE_VISUAL_HASH, "ready", &sig, None);
            }
            Some(entry_id)
        }
        Ok(_) => {
            let _ = db.writer.execute(
                "UPDATE heavy_thumb_queue SET status = 'skipped', attempts = attempts + 1, last_error = 'no preview generated', updated_at = ?1 WHERE entry_id = ?2",
                params![now, entry_id],
            );
            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, entry_id) {
                let _ = crate::pipeline_brain::mark_stage(&db.writer, entry_id, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some("no preview generated"));
            }
            None
        }
        Err(err) => {
            let msg = err.to_string();
            let _ = db.writer.execute(
                "UPDATE heavy_thumb_queue SET status = 'failed', attempts = attempts + 1, last_error = ?1, updated_at = ?2 WHERE entry_id = ?3",
                params![msg, now, entry_id],
            );
            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, entry_id) {
                let _ = crate::pipeline_brain::mark_stage(&db.writer, entry_id, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some(&msg));
            }
            None
        }
    }
}

/// Idle backfill: extracts missing OKLab palettes from cached thumbnails and optionally runs
/// one OCR item when auto-OCR is enabled, keeping indexing automatic without UI stalls.
/// Tracks un-decodable IDs in session sets and clears `ENRICHMENT_DIRTY` once exhausted so
/// idle CPU drops to 0.0% with zero repeated SQLite opens.
fn process_one_idle_enrichment_with_db(vault_dir: &std::path::Path, db: &VaultDb) -> Option<i64> {
    if crate::pipeline_brain::is_brain_paused(&db.reader) {
        ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
        return None;
    }
    type IdleAssetRow = (i64, String, Option<String>, Option<String>, String);

    // 0. Backfill one pending thumbnail tracked by the centralized Asset Brain
    //    (covers misnamed images such as JPEG-as-PNG once content sniffing fixes them).
    let pending_thumb: Option<IdleAssetRow> = db
        .reader
        .query_row(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext)
             FROM asset_pipeline_state p
             JOIN entries e ON e.id = p.entry_id
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE p.stage = 'thumbnail' AND p.status = 'pending'
               AND e.deletion_date IS NULL
               AND COALESCE(e.link_status, 'ok') != 'missing'
             ORDER BY e.id DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok();
    if let Some((eid, thumb_key, root_abs, rel_path, ext)) = pending_thumb {
        let sig = crate::pipeline_brain::entry_source_sig(&db.reader, eid).unwrap_or_default();
        if let (Some(ra), Some(rp)) = (root_abs, rel_path) {
            let src = join_normalized_path(&ra, &rp);
            if src.is_file() {
                match generate_entry_thumbnail_and_palette(&src, &ext, vault_dir, &thumb_key, 320) {
                    Ok(meta) if meta.thumb_written => {
                        if meta.width > 0 && meta.height > 0 {
                            let _ = db.writer.execute(
                                "UPDATE entries SET width = ?1, height = ?2 WHERE id = ?3 AND (width = 0 OR height = 0)",
                                params![meta.width as i64, meta.height as i64, eid],
                            );
                        }
                        if !meta.palette.is_empty() {
                            crate::handlers::entries::save_entry_palette_rows(&db.writer, eid, &meta.palette);
                            let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OKLAB, "ready", &sig, None);
                        }
                        let _ = store_visual_hash_for_thumb(&db.writer, vault_dir, eid, &thumb_key);
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_VISUAL_HASH, "ready", &sig, None);
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "ready", &sig, None);
                        return Some(eid);
                    }
                    Ok(_) => {
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some("no preview generated"));
                        return Some(eid);
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some(&msg));
                        return Some(eid);
                    }
                }
            }
            let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some("source file not accessible"));
            return Some(eid);
        }
        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "skipped", &sig, None);
        return Some(eid);
    }

    // 1. Backfill one missing OKLab palette using cached thumbnail fallback first.
    let skip_pal: Vec<i64> = failed_palette_ids()
        .lock()
        .map(|s| s.iter().copied().collect())
        .unwrap_or_default();
    let missing_pal: Option<IdleAssetRow> = db
        .reader
        .prepare(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext)
             FROM entries e
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.deletion_date IS NULL
               AND lower(e.ext) IN ('png','jpg','jpeg','webp','gif','bmp','tif','tiff','psd','psb','afphoto','afdesign','af','ai','svg','pdf')
               AND NOT EXISTS (SELECT 1 FROM entry_palettes ep WHERE ep.entry_id = e.id)
             ORDER BY e.id DESC
             LIMIT 64",
        )
        .ok()
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                .ok()
                .and_then(|rows| {
                    rows.filter_map(Result::ok)
                        .find(|row| !skip_pal.contains(&row.0))
                })
        });
    if let Some((eid, thumb_key, root_abs, rel_path, ext)) = missing_pal {
        let sig = crate::pipeline_brain::entry_source_sig(&db.reader, eid).unwrap_or_default();
        let img_opt = crate::storage::resolve_existing_thumb(vault_dir, &thumb_key)
            .and_then(|p| crate::media::open_image_sniffed(&p).ok())
            .or_else(|| {
                let (ra, rp) = (root_abs?, rel_path?);
                if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff") {
                    let src = join_normalized_path(&ra, &rp);
                    crate::media::open_image_sniffed(&src).ok()
                } else {
                    None
                }
            });
        if let Some(img) = img_opt {
            let scaled = if img.width().max(img.height()) > 512 {
                img.resize(512, 512, image::imageops::FilterType::Triangle)
            } else {
                img
            };
            let palette = crate::media::extract_palette_from_rgba(&scaled.to_rgba8(), 7);
            if !palette.is_empty() {
                crate::handlers::entries::save_entry_palette_rows(&db.writer, eid, &palette);
                let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OKLAB, "ready", &sig, None);
                return Some(eid);
            }
        }
        // Mark failed in session cache AND Asset Brain so we never spin retrying the same asset.
        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OKLAB, "failed", &sig, Some("no readable image or palette"));
        if let Ok(mut s) = failed_palette_ids().lock() {
            s.insert(eid);
        }
        return Some(eid);
    }

    // 1b. Backfill one pending Visual PDQ hash from cached thumbnail (or raster source fallback).
    let pending_pdq: Option<IdleAssetRow> = db
        .reader
        .query_row(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext)
             FROM asset_pipeline_state p
             JOIN entries e ON e.id = p.entry_id
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE p.stage = 'visual_hash' AND p.status = 'pending'
               AND e.deletion_date IS NULL
               AND COALESCE(e.link_status, 'ok') != 'missing'
             ORDER BY e.id DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok();
    if let Some((eid, thumb_key, root_abs, rel_path, ext)) = pending_pdq {
        let sig = crate::pipeline_brain::entry_source_sig(&db.reader, eid).unwrap_or_default();
        let img_opt = crate::storage::resolve_existing_thumb(vault_dir, &thumb_key)
            .and_then(|p| crate::media::open_image_sniffed(&p).ok())
            .or_else(|| {
                let (ra, rp) = (root_abs?, rel_path?);
                if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff") {
                    let src = join_normalized_path(&ra, &rp);
                    crate::media::open_image_sniffed(&src).ok()
                } else {
                    None
                }
            });
        if let Some(img) = img_opt {
            match crate::media::store_visual_hash_for_image(&db.writer, eid, &img) {
                Ok(()) => {
                    let _ = crate::pipeline_brain::mark_stage(
                        &db.writer,
                        eid,
                        crate::pipeline_brain::STAGE_VISUAL_HASH,
                        "ready",
                        &sig,
                        None,
                    );
                }
                Err(err) => {
                    let msg = err.to_string();
                    let _ = crate::pipeline_brain::mark_stage(
                        &db.writer,
                        eid,
                        crate::pipeline_brain::STAGE_VISUAL_HASH,
                        "failed",
                        &sig,
                        Some(&msg),
                    );
                }
            }
        } else {
            let _ = crate::pipeline_brain::mark_stage(
                &db.writer,
                eid,
                crate::pipeline_brain::STAGE_VISUAL_HASH,
                "failed",
                &sig,
                Some("no readable image or thumbnail"),
            );
        }
        return Some(eid);
    }

    // 2. Auto-run OCR on one unindexed entry when enabled (default enabled on Windows).
    let auto_ocr: bool = db
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'ocr_auto_index'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|raw| serde_json::from_str::<bool>(&raw).ok())
        .unwrap_or(cfg!(windows));
    if auto_ocr {
        let skip_ocr: Vec<i64> = failed_ocr_ids()
            .lock()
            .map(|s| s.iter().copied().collect())
            .unwrap_or_default();
        let missing_ocr: Option<IdleAssetRow> = db
            .reader
            .prepare(
                "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        r.abs_path, e.rel_path, lower(e.ext)
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.deletion_date IS NULL
                   AND COALESCE(e.ocr_text, '') = ''
                   AND lower(e.ext) IN ('png','jpg','jpeg','webp','bmp','tif','tiff','psd','psb','afphoto','afdesign','af','ai','svg','pdf')
                 ORDER BY e.id DESC
                 LIMIT 64",
            )
            .ok()
            .and_then(|mut stmt| {
                stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                    .ok()
                    .and_then(|rows| {
                        rows.filter_map(Result::ok)
                            .find(|row| !skip_ocr.contains(&row.0))
                    })
            });
        if let Some((eid, thumb_key, root_abs, rel_path, ext)) = missing_ocr {
            let source_opt = if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff" | "psd" | "psb") {
                root_abs
                    .zip(rel_path)
                    .map(|(ra, rp)| join_normalized_path(&ra, &rp))
                    .filter(|p| p.is_file())
                    .or_else(|| crate::storage::resolve_existing_thumb(vault_dir, &thumb_key))
            } else {
                crate::storage::resolve_existing_thumb(vault_dir, &thumb_key)
            };
            if let Some(src) = source_opt {
                use vvault_brain::OcrEngine;
                let configured_engine: Option<String> = db
                    .reader
                    .query_row(
                        "SELECT value_json FROM settings WHERE key = 'ocr_engine'",
                        [],
                        |r| r.get::<_, String>(0),
                    )
                    .ok()
                    .and_then(|raw| serde_json::from_str::<String>(&raw).ok());
                let paddle = crate::ocr::PaddleOcrOnnxEngine {
                    model_dir: crate::handlers::semantic::pack_dir(
                        crate::handlers::semantic::PADDLE_OCR_PACK_ID,
                    ),
                };
                let paddle_ready = paddle.is_installed();
                let use_paddle = match configured_engine.as_deref() {
                    Some("paddleocr-onnx") => paddle_ready,
                    Some("winrt") => false,
                    _ => paddle_ready,
                };
                let text = if use_paddle {
                    paddle
                        .extract_text(&src, 1800)
                        .or_else(|_| crate::ocr::WinRtOcrEngine.extract_text(&src, 1800))
                        .unwrap_or_default()
                } else {
                    crate::ocr::WinRtOcrEngine
                        .extract_text(&src, 1800)
                        .unwrap_or_default()
                };
                let marker = if text.trim().is_empty() { " " } else { text.trim() };
                let _ = db.writer.execute(
                    "UPDATE entries SET ocr_text = ?1 WHERE id = ?2",
                    params![marker, eid],
                );
                if !text.trim().is_empty() {
                    let _ = crate::db::refresh_entry_fts(&db.writer, eid);
                }
                if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, eid) {
                    let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OCR, "ready", &sig, None);
                }
                return Some(eid);
            }
            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, eid) {
                let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OCR, "failed", &sig, Some("no readable image for OCR"));
            }
            if let Ok(mut s) = failed_ocr_ids().lock() {
                s.insert(eid);
            }
            return Some(eid);
        }
    }

    // No pending palette or OCR items remain; park scheduler until marked dirty again.
    ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
    None
}
