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

/// Processes at most one pending item from `heavy_thumb_queue`, then falls through to
/// idle palette / OCR enrichment when no heavy thumb jobs remain.
pub fn process_one_heavy_job(vault_dir: &std::path::Path) -> Option<i64> {
    if !HEAVY_QUEUE_DIRTY.load(Ordering::Relaxed) {
        return process_one_idle_enrichment(vault_dir);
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
        return process_one_idle_enrichment(vault_dir);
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

/// Idle backfill: extracts missing OKLab palettes from cached thumbnails and optionally runs
/// one OCR item when auto-OCR is enabled, keeping indexing automatic without UI stalls.
fn process_one_idle_enrichment(vault_dir: &std::path::Path) -> Option<i64> {
    type IdleAssetRow = (i64, String, Option<String>, Option<String>, String);
    let db = VaultDb::open(vault_dir).ok()?;

    // 1. Backfill one missing OKLab palette using cached thumbnail fallback first.
    let missing_pal: Option<IdleAssetRow> = db
        .reader
        .query_row(
            "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                    r.abs_path, e.rel_path, lower(e.ext)
             FROM entries e
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.deletion_date IS NULL
               AND lower(e.ext) IN ('png','jpg','jpeg','webp','gif','bmp','tif','tiff','psd','psb','afphoto','afdesign','af','ai','svg','pdf')
               AND NOT EXISTS (SELECT 1 FROM entry_palettes ep WHERE ep.entry_id = e.id)
             ORDER BY e.id DESC
             LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok();
    if let Some((eid, thumb_key, root_abs, rel_path, ext)) = missing_pal {
        let img_opt = crate::storage::resolve_existing_thumb(vault_dir, &thumb_key)
            .and_then(|p| image::open(p).ok())
            .or_else(|| {
                let (ra, rp) = (root_abs?, rel_path?);
                if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff") {
                    let src = join_normalized_path(&ra, &rp);
                    image::open(src).ok()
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
                return Some(eid);
            }
        }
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
        let missing_ocr: Option<IdleAssetRow> = db
            .reader
            .query_row(
                "SELECT e.id, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                        r.abs_path, e.rel_path, lower(e.ext)
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.deletion_date IS NULL
                   AND COALESCE(e.ocr_text, '') = ''
                   AND lower(e.ext) IN ('png','jpg','jpeg','webp','bmp','tif','tiff','psd','psb','afphoto','afdesign','af','ai','svg','pdf')
                 ORDER BY e.id DESC
                 LIMIT 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .ok();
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
                let text = crate::ocr::WinRtOcrEngine
                    .extract_text(&src, 1800)
                    .unwrap_or_default();
                let marker = if text.trim().is_empty() { " " } else { text.trim() };
                let _ = db.writer.execute(
                    "UPDATE entries SET ocr_text = ?1 WHERE id = ?2",
                    params![marker, eid],
                );
                if !text.trim().is_empty() {
                    let _ = crate::db::refresh_entry_fts(&db.writer, eid);
                }
                return Some(eid);
            }
        }
    }

    None
}
