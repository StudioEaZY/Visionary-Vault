use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rusqlite::params;

use crate::db::{hex_to_rgb_oklab, now_iso, VaultDb};
use crate::media::{generate_entry_thumbnail_and_palette, store_visual_hash_for_thumb};
use crate::storage::join_normalized_path;
use crate::CoreError;

static HEAVY_QUEUE_DIRTY: AtomicBool = AtomicBool::new(true);
static ENRICHMENT_DIRTY: AtomicBool = AtomicBool::new(true);
static CLOUD_VISION_BACKOFF_UNTIL: AtomicU64 = AtomicU64::new(0);
static CLOUD_VISION_NEXT_ALLOWED: AtomicU64 = AtomicU64::new(0);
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
    CLOUD_VISION_BACKOFF_UNTIL.store(0, Ordering::Relaxed);
    CLOUD_VISION_NEXT_ALLOWED.store(0, Ordering::Relaxed);
    mark_heavy_queue_dirty();
}

fn extract_panic_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown background worker panic".to_string()
    }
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

/// Returns available OS commit memory (physical standby + pagefile) in megabytes.
pub fn available_commit_mb() -> u64 {
    #[cfg(windows)]
    {
        use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut status = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        unsafe {
            if GlobalMemoryStatusEx(&mut status).is_ok() {
                return status.ullAvailPageFile / (1024 * 1024);
            }
        }
        4096
    }
    #[cfg(not(windows))]
    {
        4096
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
    force_immediate: Arc<AtomicBool>,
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
        let force_immediate = Arc::new(AtomicBool::new(false));
        let scan_active = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let la = Arc::clone(&last_activity_unix);
        let fi = Arc::clone(&force_immediate);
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
                    let heavy_dirty = HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed);
                    let enrich_dirty = ENRICHMENT_DIRTY.load(Ordering::Relaxed);
                    let has_work = heavy_dirty || enrich_dirty;
                    if !has_work || sa.load(Ordering::Relaxed) {
                        if !has_work {
                            fi.store(false, Ordering::Relaxed);
                        }
                        // Drop cached SQLite handle when parked so idle RAM stays near zero.
                        cached_db = None;
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.state = if sa.load(Ordering::Relaxed) {
                                    "waiting_scan"
                                } else {
                                    "parked"
                                }
                                .to_string();
                                s.heavy_dirty = heavy_dirty;
                                s.enrichment_dirty = enrich_dirty;
                                s.current_entry_id = None;
                                s.current_label = None;
                            },
                            false,
                        );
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
                    let immediate = fi.load(Ordering::Relaxed);
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    let light_idle = if immediate { 0 } else { 2 };
                    if idle_for < light_idle {
                        let wait_secs = (light_idle - idle_for).max(1);
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.state = "waiting_idle".to_string();
                                s.idle_for_secs = idle_for;
                                s.idle_gate_secs = light_idle;
                            },
                            false,
                        );
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(wait_secs)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    let avail_ram = available_ram_mb();
                    let avail_commit = available_commit_mb();
                    let heavy_idle = if immediate { 1 } else { idle_delay_secs.max(4) };
                    let _heavy_ram_mb = min_free_ram_mb;
                    // Never stall lightweight stages on Windows standby RAM (`waiting_ram` hell);
                    // Windows trims standby memory automatically. Gate only giant >24 MP decodes
                    // when both physical AND commit headroom are exhausted.
                    let allow_heavy =
                        idle_for >= heavy_idle && (avail_ram >= 256 || avail_commit >= 512);
                    if cached_db.as_ref().map(|(p, _)| p) != Some(&vault_dir) {
                        match VaultDb::open(&vault_dir) {
                            Ok(db) => {
                                cached_db = Some((vault_dir.clone(), db));
                            }
                            Err(err) => {
                                let msg = format!("VaultDb::open failed: {err}");
                                crate::brain_telemetry::record_event("idle", "error", "db.open_failed", &msg);
                                crate::brain_telemetry::update_idle(
                                    |s| {
                                        s.state = "error".to_string();
                                        s.last_error = Some(msg);
                                    },
                                    true,
                                );
                                std::thread::sleep(Duration::from_secs(2));
                                continue;
                            }
                        }
                    }
                    let result = if let Some((_, ref db)) = cached_db {
                        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            process_one_heavy_job_with_db(&vault_dir, db, allow_heavy, avail_ram)
                        })) {
                            Ok(v) => v,
                            Err(payload) => {
                                let msg = extract_panic_message(payload);
                                crate::brain_telemetry::record_event("idle", "error", "panic", &msg);
                                crate::brain_telemetry::update_idle(
                                    |s| {
                                        s.state = "error".to_string();
                                        s.last_error = Some(msg);
                                    },
                                    true,
                                );
                                std::thread::sleep(Duration::from_secs(1));
                                None
                            }
                        }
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
                                fi.store(false, Ordering::Relaxed);
                                cached_db = None;
                            }
                        }
                    }
                }
            });

        Self {
            last_activity_unix,
            force_immediate,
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
        let force_immediate = Arc::new(AtomicBool::new(false));
        let scan_active = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let la = Arc::clone(&last_activity_unix);
        let fi = Arc::clone(&force_immediate);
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
                    let heavy_dirty = HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed);
                    let enrich_dirty = ENRICHMENT_DIRTY.load(Ordering::Relaxed);
                    let has_work = heavy_dirty || enrich_dirty;
                    let scanning = sa.load(Ordering::Relaxed) || is_scan_active();
                    if !has_work || scanning {
                        if !has_work {
                            fi.store(false, Ordering::Relaxed);
                        }
                        cached_db = None;
                        let vault_str = active_vault_dir
                            .read()
                            .ok()
                            .and_then(|g| g.clone())
                            .map(|p| p.to_string_lossy().to_string());
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.state = if scanning { "waiting_scan" } else { "parked" }.to_string();
                                s.vault_dir = vault_str;
                                s.heavy_dirty = heavy_dirty;
                                s.enrichment_dirty = enrich_dirty;
                                s.current_entry_id = None;
                                s.current_label = None;
                            },
                            false,
                        );
                        let (lock, cvar) = idle_wake();
                        if let Ok(mut guard) = lock.lock() {
                            if *guard == last_seq && !sf.load(Ordering::Relaxed) {
                                if scanning {
                                    // Re-check quickly when a folder scan is running.
                                    guard = match cvar.wait_timeout(guard, Duration::from_secs(2)) {
                                        Ok((g, _)) => g,
                                        Err(e) => e.into_inner().0,
                                    };
                                } else {
                                    guard = match cvar.wait(guard) {
                                        Ok(g) => g,
                                        Err(e) => e.into_inner(),
                                    };
                                }
                            }
                            last_seq = *guard;
                        }
                        continue;
                    }
                    let immediate = fi.load(Ordering::Relaxed);
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    let light_idle = if immediate { 0 } else { 2 };
                    if idle_for < light_idle {
                        let wait_secs = (light_idle - idle_for).max(1);
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.state = "waiting_idle".to_string();
                                s.idle_for_secs = idle_for;
                                s.idle_gate_secs = light_idle;
                            },
                            false,
                        );
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(wait_secs)) {
                                last_seq = *g;
                            }
                        }
                        continue;
                    }
                    let avail_ram = available_ram_mb();
                    let light_ram_mb = 256u64;
                    if avail_ram < light_ram_mb {
                        cached_db = None;
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.state = "waiting_ram".to_string();
                                s.avail_ram_mb = avail_ram;
                                s.ram_gate_mb = light_ram_mb;
                            },
                            true,
                        );
                        let (lock, cvar) = idle_wake();
                        if let Ok(guard) = lock.lock() {
                            if let Ok((g, _)) = cvar.wait_timeout(guard, Duration::from_secs(10)) {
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
                    let heavy_idle = if immediate { 1 } else { idle_delay_secs.max(4) };
                    let heavy_ram_mb = min_free_ram_mb.max(512);
                    let allow_heavy = idle_for >= heavy_idle && avail_ram >= heavy_ram_mb;
                    if cached_db.as_ref().map(|(p, _)| p) != Some(&vault_dir) {
                        match VaultDb::open(&vault_dir) {
                            Ok(db) => {
                                cached_db = Some((vault_dir.clone(), db));
                            }
                            Err(err) => {
                                let msg = format!("VaultDb::open failed: {err}");
                                crate::brain_telemetry::record_event("idle", "error", "db.open_failed", &msg);
                                crate::brain_telemetry::update_idle(
                                    |s| {
                                        s.state = "error".to_string();
                                        s.vault_dir = Some(vault_dir.to_string_lossy().to_string());
                                        s.last_error = Some(msg);
                                    },
                                    true,
                                );
                                std::thread::sleep(Duration::from_secs(2));
                                continue;
                            }
                        }
                    }
                    let result = if let Some((_, ref db)) = cached_db {
                        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            process_one_heavy_job_with_db(&vault_dir, db, allow_heavy, avail_ram)
                        })) {
                            Ok(v) => v,
                            Err(payload) => {
                                let msg = extract_panic_message(payload);
                                crate::brain_telemetry::record_event("idle", "error", "panic", &msg);
                                crate::brain_telemetry::update_idle(
                                    |s| {
                                        s.state = "error".to_string();
                                        s.last_error = Some(msg);
                                    },
                                    true,
                                );
                                std::thread::sleep(Duration::from_secs(1));
                                None
                            }
                        }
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
                                fi.store(false, Ordering::Relaxed);
                                cached_db = None;
                            }
                        }
                    }
                }
            });

        Self {
            last_activity_unix,
            force_immediate,
            scan_active,
            stop_flag,
        }
    }

    pub fn mark_activity(&self) {
        self.force_immediate.store(false, Ordering::Relaxed);
        self.last_activity_unix.store(unix_secs(), Ordering::Relaxed);
    }

    pub fn wake_now(&self) {
        self.force_immediate.store(true, Ordering::Relaxed);
        self.last_activity_unix.store(0, Ordering::Relaxed);
        reset_idle_retry_caches();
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
    process_one_heavy_job_with_db(vault_dir, &db, true, available_ram_mb())
}

fn process_one_heavy_job_with_db(
    vault_dir: &std::path::Path,
    db: &VaultDb,
    allow_heavy: bool,
    avail_ram_mb: u64,
) -> Option<i64> {
    let vault_str = vault_dir.to_string_lossy().to_string();
    if crate::pipeline_brain::is_brain_paused(&db.reader) {
        HEAVY_QUEUE_DIRTY.store(false, Ordering::Relaxed);
        ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
        crate::brain_telemetry::update_idle(
            |s| {
                s.state = "paused_by_vault".to_string();
                s.vault_dir = Some(vault_str);
                s.heavy_dirty = false;
                s.enrichment_dirty = false;
                s.current_entry_id = None;
                s.current_label = None;
            },
            true,
        );
        return None;
    }
    if !allow_heavy || !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) {
        return process_one_idle_enrichment_with_db(vault_dir, db, avail_ram_mb);
    }
    let job: Option<(i64, String, String, String, String, String)> = db
        .reader
        .query_row(
            "SELECT q.entry_id, r.abs_path, e.rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    COALESCE(NULLIF(e.title, ''), e.filename)
             FROM heavy_thumb_queue q
             JOIN entries e ON e.id = q.entry_id
             JOIN roots r ON r.id = e.root_id
             WHERE q.status = 'pending' AND e.deletion_date IS NULL
             ORDER BY q.pixel_count ASC, q.updated_at ASC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();
    let Some((entry_id, root_abs, rel_path, ext, thumb_key, label)) = job else {
        HEAVY_QUEUE_DIRTY.store(false, Ordering::Relaxed);
        return process_one_idle_enrichment_with_db(vault_dir, db, avail_ram_mb);
    };
    let path = join_normalized_path(&root_abs, &rel_path);
    let now = now_iso();
    let t0 = Instant::now();
    crate::brain_telemetry::update_idle(
        |s| {
            s.state = "running".to_string();
            s.vault_dir = Some(vault_str.clone());
            s.stage = Some("heavy_thumb".to_string());
            s.tool = Some(format!("heavy-{ext}"));
            s.current_entry_id = Some(entry_id);
            s.current_label = Some(label.clone());
            s.avail_ram_mb = avail_ram_mb;
            s.heavy_dirty = true;
            s.enrichment_dirty = ENRICHMENT_DIRTY.load(Ordering::Relaxed);
        },
        false,
    );

    let res = generate_entry_thumbnail_and_palette(&path, &ext, vault_dir, &thumb_key, 320);
    let elapsed_ms = t0.elapsed().as_millis() as u64;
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
            crate::handlers::semantic::nudge_vision_indexer(vault_dir);
            crate::brain_telemetry::update_idle(
                |s| {
                    s.processed_session += 1;
                    s.last_item_ms = elapsed_ms;
                },
                false,
            );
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
            crate::brain_telemetry::update_idle(
                |s| {
                    s.failed_session += 1;
                    s.last_item_ms = elapsed_ms;
                },
                false,
            );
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
            crate::brain_telemetry::record_event("idle", "warn", "heavy_thumb.failed", format!("#{entry_id}: {msg}"));
            crate::brain_telemetry::update_idle(
                |s| {
                    s.failed_session += 1;
                    s.last_item_ms = elapsed_ms;
                    s.last_error = Some(msg);
                },
                false,
            );
            None
        }
    }
}

/// Idle backfill: extracts pending thumbnails, missing OKLab palettes, Visual PDQ hashes,
/// OCR text, and (when set to Automatic) budgeted contact-sheet Vision Handoff batches.
/// Tracks un-decodable IDs in session sets and clears `ENRICHMENT_DIRTY` once exhausted so
/// idle CPU drops to 0.0% with zero repeated SQLite opens.
fn process_one_idle_enrichment_with_db(
    vault_dir: &std::path::Path,
    db: &VaultDb,
    avail_ram_mb: u64,
) -> Option<i64> {
    let vault_str = vault_dir.to_string_lossy().to_string();
    if crate::pipeline_brain::is_brain_paused(&db.reader) {
        ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
        crate::brain_telemetry::update_idle(
            |s| {
                s.state = "paused_by_vault".to_string();
                s.vault_dir = Some(vault_str);
                s.enrichment_dirty = false;
            },
            true,
        );
        return None;
    }
    type IdleAssetRow = (i64, String, Option<String>, Option<String>, String, String);

    // 0. Backfill one pending thumbnail tracked by the centralized Asset Brain
    //    (covers misnamed images such as JPEG-as-PNG once content sniffing fixes them).
    let pending_thumb: Option<IdleAssetRow> = db
        .reader
        .query_row(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext), COALESCE(NULLIF(e.title, ''), e.filename)
             FROM asset_pipeline_state p
             JOIN entries e ON e.id = p.entry_id
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE p.stage = 'thumbnail' AND p.status = 'pending'
               AND e.deletion_date IS NULL
               AND COALESCE(e.link_status, 'ok') != 'missing'
             ORDER BY e.id DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();
    if let Some((eid, thumb_key, root_abs, rel_path, ext, label)) = pending_thumb {
        let t0 = Instant::now();
        crate::brain_telemetry::update_idle(
            |s| {
                s.state = "running".to_string();
                s.vault_dir = Some(vault_str.clone());
                s.stage = Some("thumbnail".to_string());
                s.tool = Some(format!("sniffed-{ext}"));
                s.current_entry_id = Some(eid);
                s.current_label = Some(label);
                s.avail_ram_mb = avail_ram_mb;
                s.enrichment_dirty = true;
            },
            false,
        );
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
                        crate::handlers::semantic::nudge_vision_indexer(vault_dir);
                        let ms = t0.elapsed().as_millis() as u64;
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.processed_session += 1;
                                s.last_item_ms = ms;
                            },
                            false,
                        );
                        return Some(eid);
                    }
                    Ok(_) => {
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some("no preview generated"));
                        let ms = t0.elapsed().as_millis() as u64;
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.failed_session += 1;
                                s.last_item_ms = ms;
                            },
                            false,
                        );
                        return Some(eid);
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some(&msg));
                        let ms = t0.elapsed().as_millis() as u64;
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.failed_session += 1;
                                s.last_item_ms = ms;
                                s.last_error = Some(msg);
                            },
                            false,
                        );
                        return Some(eid);
                    }
                }
            }
            let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_THUMBNAIL, "failed", &sig, Some("source file not accessible"));
            crate::brain_telemetry::update_idle(|s| s.failed_session += 1, false);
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
                    r.abs_path, e.rel_path, lower(e.ext), COALESCE(NULLIF(e.title, ''), e.filename)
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
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                .ok()
                .and_then(|rows| {
                    rows.filter_map(Result::ok)
                        .find(|row| !skip_pal.contains(&row.0))
                })
        });
    if let Some((eid, thumb_key, root_abs, rel_path, ext, label)) = missing_pal {
        let t0 = Instant::now();
        crate::brain_telemetry::update_idle(
            |s| {
                s.state = "running".to_string();
                s.vault_dir = Some(vault_str.clone());
                s.stage = Some("oklab".to_string());
                s.tool = Some("oklab-thumb".to_string());
                s.current_entry_id = Some(eid);
                s.current_label = Some(label);
                s.avail_ram_mb = avail_ram_mb;
                s.enrichment_dirty = true;
            },
            false,
        );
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
                let ms = t0.elapsed().as_millis() as u64;
                crate::brain_telemetry::update_idle(
                    |s| {
                        s.processed_session += 1;
                        s.last_item_ms = ms;
                    },
                    false,
                );
                return Some(eid);
            }
        }
        // Mark failed in session cache AND Asset Brain so we never spin retrying the same asset.
        let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OKLAB, "failed", &sig, Some("no readable image or palette"));
        if let Ok(mut s) = failed_palette_ids().lock() {
            s.insert(eid);
        }
        crate::brain_telemetry::update_idle(|s| s.failed_session += 1, false);
        return Some(eid);
    }

    // 1b. Backfill one pending Visual PDQ hash from cached thumbnail (or raster source fallback).
    let pending_pdq: Option<IdleAssetRow> = db
        .reader
        .query_row(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext), COALESCE(NULLIF(e.title, ''), e.filename)
             FROM asset_pipeline_state p
             JOIN entries e ON e.id = p.entry_id
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE p.stage = 'visual_hash' AND p.status = 'pending'
               AND e.deletion_date IS NULL
               AND COALESCE(e.link_status, 'ok') != 'missing'
             ORDER BY e.id DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )
        .ok();
    if let Some((eid, thumb_key, root_abs, rel_path, ext, label)) = pending_pdq {
        let t0 = Instant::now();
        crate::brain_telemetry::update_idle(
            |s| {
                s.state = "running".to_string();
                s.vault_dir = Some(vault_str.clone());
                s.stage = Some("visual_hash".to_string());
                s.tool = Some("pdq-hash".to_string());
                s.current_entry_id = Some(eid);
                s.current_label = Some(label);
                s.avail_ram_mb = avail_ram_mb;
                s.enrichment_dirty = true;
            },
            false,
        );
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
        let ms = t0.elapsed().as_millis() as u64;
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
                    crate::brain_telemetry::update_idle(
                        |s| {
                            s.processed_session += 1;
                            s.last_item_ms = ms;
                        },
                        false,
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
                    crate::brain_telemetry::update_idle(
                        |s| {
                            s.failed_session += 1;
                            s.last_item_ms = ms;
                        },
                        false,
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
            crate::brain_telemetry::update_idle(
                |s| {
                    s.failed_session += 1;
                    s.last_item_ms = ms;
                },
                false,
            );
        }
        return Some(eid);
    }

    // 2. Auto-run OCR on one pending entry tracked in `asset_pipeline_state` (default enabled on Windows).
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
                        r.abs_path, e.rel_path, lower(e.ext), COALESCE(NULLIF(e.title, ''), e.filename)
                 FROM asset_pipeline_state p
                 JOIN entries e ON e.id = p.entry_id
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE p.stage = 'ocr' AND p.status = 'pending'
                   AND e.deletion_date IS NULL
                   AND COALESCE(e.link_status, 'ok') != 'missing'
                 ORDER BY e.id DESC
                 LIMIT 64",
            )
            .ok()
            .and_then(|mut stmt| {
                stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                    .ok()
                    .and_then(|rows| {
                        rows.filter_map(Result::ok)
                            .find(|row| !skip_ocr.contains(&row.0))
                    })
            });
        if let Some((eid, thumb_key, root_abs, rel_path, ext, label)) = missing_ocr {
            let t0 = Instant::now();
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
            let tool_name = if use_paddle { "paddleocr-onnx" } else { "winrt-ocr" };
            crate::brain_telemetry::update_idle(
                |s| {
                    s.state = "running".to_string();
                    s.vault_dir = Some(vault_str.clone());
                    s.stage = Some("ocr".to_string());
                    s.tool = Some(tool_name.to_string());
                    s.current_entry_id = Some(eid);
                    s.current_label = Some(label);
                    s.avail_ram_mb = avail_ram_mb;
                    s.enrichment_dirty = true;
                },
                false,
            );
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
                let ms = t0.elapsed().as_millis() as u64;
                crate::brain_telemetry::update_idle(
                    |s| {
                        s.processed_session += 1;
                        s.last_item_ms = ms;
                    },
                    false,
                );
                return Some(eid);
            }
            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&db.reader, eid) {
                let _ = crate::pipeline_brain::mark_stage(&db.writer, eid, crate::pipeline_brain::STAGE_OCR, "failed", &sig, Some("no readable image for OCR"));
            }
            if let Ok(mut s) = failed_ocr_ids().lock() {
                s.insert(eid);
            }
            crate::brain_telemetry::update_idle(|s| s.failed_session += 1, false);
            return Some(eid);
        }
    }

    // 3. Automatic Batch Vision Handoff (only when user explicitly enabled Automatic mode).
    if crate::pipeline_brain::get_cloud_vision_mode(&db.reader) == "automatic"
        && !crate::pipeline_brain::is_brain_paused(&db.reader)
    {
        let has_pending_cloud: bool = db
            .reader
            .query_row(
                "SELECT EXISTS(
                    SELECT 1 FROM asset_pipeline_state p
                    JOIN entries e ON e.id = p.entry_id
                    WHERE p.stage = 'cloud_vision' AND p.status = 'pending'
                      AND e.deletion_date IS NULL
                      AND COALESCE(e.link_status, 'ok') != 'missing'
                )",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if has_pending_cloud {
            let now_s = unix_secs();
            let backoff_until = CLOUD_VISION_BACKOFF_UNTIL.load(Ordering::Relaxed);
            if now_s < backoff_until {
                crate::brain_telemetry::update_idle(
                    |s| {
                        s.state = "backoff".to_string();
                        s.stage = Some("cloud_vision".to_string());
                        s.tool = Some("cloud-vision".to_string());
                        s.current_entry_id = None;
                        s.current_label = Some(format!("retry in {}s", backoff_until.saturating_sub(now_s)));
                    },
                    false,
                );
                std::thread::sleep(Duration::from_secs(2));
                return None;
            }
            let next_allowed = CLOUD_VISION_NEXT_ALLOWED.load(Ordering::Relaxed);
            if now_s < next_allowed {
                let wait = (next_allowed - now_s).min(2);
                std::thread::sleep(Duration::from_secs(wait));
            }
            let tier: String = db
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'cloud_vision_tier'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|s| serde_json::from_str::<String>(&s).ok())
                .unwrap_or_else(|| "detailed_2x2".to_string());
            let max_images: u32 = db
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'cloud_vision_max_images'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|s| serde_json::from_str::<u32>(&s).ok().or_else(|| serde_json::from_str::<String>(&s).ok().and_then(|v| v.parse().ok())))
                .unwrap_or(1000)
                .clamp(1, 50_000);
            let max_tokens: u32 = db
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'cloud_vision_max_tokens'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|s| serde_json::from_str::<u32>(&s).ok().or_else(|| serde_json::from_str::<String>(&s).ok().and_then(|v| v.parse().ok())))
                .unwrap_or(5_000_000)
                .clamp(500, 50_000_000);
            let upgrade_lower: bool = db
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'cloud_vision_upgrade_lower'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|s| serde_json::from_str::<bool>(&s).ok())
                .unwrap_or(false);

            let t0 = Instant::now();
            crate::brain_telemetry::update_idle(
                |s| {
                    s.state = "running".to_string();
                    s.vault_dir = Some(vault_str.clone());
                    s.stage = Some("cloud_vision".to_string());
                    s.tool = Some(format!("cloud-vision-{tier}"));
                    s.current_entry_id = None;
                    s.current_label = Some("Sending 1 contact sheet".to_string());
                    s.avail_ram_mb = avail_ram_mb;
                    s.enrichment_dirty = true;
                },
                true,
            );

            match crate::ai::handle_ai_query(
                Some(db),
                crate::messages::AiQuery::CloudEnrichBatch {
                    entry_ids: vec![],
                    max_images: Some(max_images),
                    max_tokens: Some(max_tokens),
                    only_sparse: Some(false),
                    provider_id: None,
                    model: None,
                    detail_tier: Some(tier.clone()),
                    upgrade_lower_tier: Some(upgrade_lower),
                    max_sheets: Some(1),
                },
            ) {
                Ok(val) => {
                    let count = val.get("enriched_count").and_then(|v| v.as_u64()).unwrap_or(0);
                    let ms = t0.elapsed().as_millis() as u64;
                    if count > 0 {
                        CLOUD_VISION_NEXT_ALLOWED.store(unix_secs() + 2, Ordering::Relaxed);
                        let first_id = val
                            .get("enriched_entry_ids")
                            .and_then(|v| v.as_array())
                            .and_then(|a| a.first())
                            .and_then(|v| v.as_i64())
                            .unwrap_or(0);
                        crate::brain_telemetry::record_event(
                            "idle",
                            "info",
                            "cloud_vision.sheet_done",
                            format!("enriched {count} asset(s) ({tier}) in {ms}ms"),
                        );
                        crate::brain_telemetry::update_idle(
                            |s| {
                                s.processed_session += count;
                                s.last_item_ms = ms;
                                s.last_error = None;
                            },
                            true,
                        );
                        return Some(first_id);
                    }
                }
                Err(err) => {
                    let msg = err.to_string();
                    CLOUD_VISION_BACKOFF_UNTIL.store(unix_secs() + 60, Ordering::Relaxed);
                    crate::brain_telemetry::record_event("idle", "warn", "cloud_vision.backoff", &msg);
                    crate::brain_telemetry::update_idle(
                        |s| {
                            s.state = "backoff".to_string();
                            s.last_error = Some(msg);
                        },
                        true,
                    );
                    return None;
                }
            }
        }
    }

    // No pending enrichment items remain; park scheduler until marked dirty again.
    ENRICHMENT_DIRTY.store(false, Ordering::Relaxed);
    None
}
