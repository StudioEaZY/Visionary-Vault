use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::params;

use crate::db::{hex_to_rgb_oklab, now_iso, VaultDb};
use crate::media::{generate_entry_thumbnail_and_palette, store_visual_hash_for_thumb};
use crate::storage::join_normalized_path;
use crate::CoreError;

static HEAVY_QUEUE_DIRTY: AtomicBool = AtomicBool::new(true);

pub fn mark_heavy_queue_dirty() {
    HEAVY_QUEUE_DIRTY.store(true, Ordering::Relaxed);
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

                while !sf.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_secs(3));
                    if sf.load(Ordering::Relaxed) || sa.load(Ordering::Relaxed) {
                        continue;
                    }
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    if idle_for < idle_delay_secs.max(2) {
                        continue;
                    }
                    if available_ram_mb() < min_free_ram_mb.max(256) {
                        continue;
                    }
                    if let Some(done_id) = process_one_heavy_job(&vault_dir) {
                        on_thumb_ready(done_id);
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

                while !sf.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_secs(3));
                    if sf.load(Ordering::Relaxed) || sa.load(Ordering::Relaxed) || is_scan_active() {
                        continue;
                    }
                    let idle_for = unix_secs().saturating_sub(la.load(Ordering::Relaxed));
                    if idle_for < idle_delay_secs.max(2) {
                        continue;
                    }
                    if available_ram_mb() < min_free_ram_mb.max(256) {
                        continue;
                    }
                    let Some(vault_dir) = active_vault_dir.read().ok().and_then(|g| g.clone())
                    else {
                        continue;
                    };
                    if let Some(done_id) = process_one_heavy_job(&vault_dir) {
                        on_thumb_ready(done_id);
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

    pub fn set_scan_active(&self, active: bool) {
        self.scan_active.store(active, Ordering::Relaxed);
    }

    pub fn stop(&self) {
        self.stop_flag.store(true, Ordering::Relaxed);
    }
}

/// Processes at most one pending item from `heavy_thumb_queue`. Returns `Some(entry_id)` if a thumb finished.
pub fn process_one_heavy_job(vault_dir: &std::path::Path) -> Option<i64> {
    if !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) {
        return None;
    }
    let db = VaultDb::open(vault_dir).ok()?;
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
        return None;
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
            Some(entry_id)
        }
        Ok(_) => {
            let _ = db.writer.execute(
                "UPDATE heavy_thumb_queue SET status = 'skipped', attempts = attempts + 1, last_error = 'no preview generated', updated_at = ?1 WHERE entry_id = ?2",
                params![now, entry_id],
            );
            None
        }
        Err(err) => {
            let _ = db.writer.execute(
                "UPDATE heavy_thumb_queue SET status = 'failed', attempts = attempts + 1, last_error = ?1, updated_at = ?2 WHERE entry_id = ?3",
                params![err.to_string(), now, entry_id],
            );
            None
        }
    }
}
