mod canvas_win;

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{http::Response, Emitter, Manager, State};
use vvault_core::{
    ai_secret_status, clipboard_dir, delete_ai_secret, file_hardlink_count, is_cloud_placeholder,
    library_dir, mime_type_for_ext, op_catalog, parse_dot_op, parse_http_range,
    prepare_os_drag_preview_png, query_vault_dir, query_with_db, read_file_range,
    resolve_asset_file_for_db, resolve_asset_file_for_dir, resolve_thumb_cached_only_for_db,
    resolve_thumb_file_for_db,
    check_github_update, download_and_launch_installer, fetch_all_github_releases,
    render_design_preview_png, render_psd_composite_png_with_craft, render_psd_layer_png_with_craft,
    scan_roots_with_progress, set_ai_secret, strip_windows_verbatim, Dispatcher, EntryQuery,
    FieldQuery, FolderQuery, OpSpec, ParsedOp, RootQuery, ScanProgressEvent, SearchQuery,
    SearchWindowParams, TagQuery, VaultAction, VaultDb, VaultMessage, VaultQuery, VaultQueryOp,
    VaultWatcher,
};
use vvault_core::idle_scheduler::IdleHeavyScheduler;
use vvault_core::privacy::{
    self, PrivacyCategories, PrivacyCounters, PrivacyMode, PrivacyPaths,
};
use vvault_core::cloud_hydration::{
    detect_provider, hydrate_path_with_timeout, HydrateOutcome, DEFAULT_HYDRATION_TIMEOUT_SECS,
};

const MAX_OPEN_RANGE_CHUNK: u64 = 2 * 1024 * 1024;

static THUMB_SERVE_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
static THUMB_GEN_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
static THUMB_IN_FLIGHT: OnceLock<Mutex<std::collections::HashSet<i64>>> = OnceLock::new();
static ASSET_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
static ROOTS_REVISION: AtomicU64 = AtomicU64::new(0);
static WATCHER_WAKE: OnceLock<Arc<(Mutex<u64>, Condvar)>> = OnceLock::new();
static WATCHDOG_WAKE: OnceLock<Arc<(Mutex<bool>, Condvar)>> = OnceLock::new();

fn watcher_wake() -> Arc<(Mutex<u64>, Condvar)> {
    Arc::clone(WATCHER_WAKE.get_or_init(|| Arc::new((Mutex::new(0), Condvar::new()))))
}

fn notify_watcher_wake() {
    let w = watcher_wake();
    if let Ok(mut seq) = w.0.lock() {
        *seq = seq.wrapping_add(1);
        w.1.notify_all();
    };
}

fn watchdog_wake() -> Arc<(Mutex<bool>, Condvar)> {
    Arc::clone(WATCHDOG_WAKE.get_or_init(|| Arc::new((Mutex::new(false), Condvar::new()))))
}

fn notify_watchdog_active(active: bool) {
    let w = watchdog_wake();
    if let Ok(mut flag) = w.0.lock() {
        *flag = active;
        if active {
            w.1.notify_all();
        }
    };
}

fn default_io_threads() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 4))
        .unwrap_or(4)
}
const MAX_BUFFERED_ASSET_BYTES: u64 = 8 * 1024 * 1024;

fn crash_logs_dir() -> PathBuf {
    vvault_core::app_paths::logs_dir()
}

fn write_crash_report(
    source: &str,
    message: &str,
    location: Option<&str>,
    thread: Option<&str>,
    backtrace: &str,
) {
    let dir = crash_logs_dir();
    let _ = std::fs::create_dir_all(&dir);
    let timestamp = chrono::Utc::now().to_rfc3339();
    let loc_str = location.unwrap_or("unknown");
    let thread_str = thread.unwrap_or("unknown");

    let log_path = dir.join("crash.log");
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(
            f,
            "=== [{timestamp}] {source} (thread={thread_str}, location={loc_str}) ===\n{message}\n{backtrace}\n"
        );
    }

    let last_path = dir.join("last_crash.json");
    let payload = json!({
        "timestamp": timestamp,
        "source": source,
        "thread": thread_str,
        "location": loc_str,
        "message": message,
        "backtrace": backtrace,
        "log_path": log_path.to_string_lossy(),
    });
    if let Ok(s) = serde_json::to_string_pretty(&payload) {
        let _ = std::fs::write(last_path, s);
    }
}

fn session_heartbeat_file() -> PathBuf {
    crash_logs_dir().join("session_heartbeat.json")
}

static LAST_OP: OnceLock<Mutex<String>> = OnceLock::new();
static SESSION_STARTED_AT: OnceLock<String> = OnceLock::new();

fn last_op_slot() -> &'static Mutex<String> {
    LAST_OP.get_or_init(|| Mutex::new("startup".to_string()))
}

fn record_last_op(op: &str) {
    if let Ok(mut slot) = last_op_slot().try_lock() {
        slot.clear();
        slot.push_str(op);
    }
}

fn write_session_heartbeat(clean_exit: bool) {
    let dir = crash_logs_dir();
    let _ = std::fs::create_dir_all(&dir);
    let started = SESSION_STARTED_AT
        .get_or_init(|| chrono::Utc::now().to_rfc3339())
        .clone();
    let last_op = last_op_slot()
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "unknown".to_string());
    let payload = json!({
        "pid": std::process::id(),
        "started_at": started,
        "last_heartbeat": chrono::Utc::now().to_rfc3339(),
        "clean_exit": clean_exit,
        "last_op": last_op,
    });
    if let Ok(s) = serde_json::to_string_pretty(&payload) {
        let _ = std::fs::write(session_heartbeat_file(), s);
    }
}

fn check_previous_unclean_exit() {
    let hb_path = session_heartbeat_file();
    let Ok(raw) = std::fs::read_to_string(&hb_path) else {
        return;
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return;
    };
    let clean = val.get("clean_exit").and_then(Value::as_bool).unwrap_or(true);
    let prev_pid = val.get("pid").and_then(Value::as_u64).unwrap_or(0) as u32;
    if !clean && prev_pid != 0 && prev_pid != std::process::id() {
        let started_at = val.get("started_at").and_then(Value::as_str).unwrap_or("unknown");
        let last_hb = val.get("last_heartbeat").and_then(Value::as_str).unwrap_or("unknown");
        let last_op = val.get("last_op").and_then(Value::as_str).unwrap_or("unknown");
        write_crash_report(
            "unclean_exit",
            &format!(
                "Previous session (pid={prev_pid}) did not exit cleanly (likely force-closed via Task Manager or hard freeze). started_at={started_at}, last_heartbeat={last_hb}, last_op={last_op}"
            ),
            Some("session_heartbeat"),
            Some("main"),
            "",
        );
    }
}

fn start_session_heartbeat_monitor() {
    check_previous_unclean_exit();
    write_session_heartbeat(false);
    std::thread::Builder::new()
        .name("vvault-session-heartbeat".into())
        .spawn(|| loop {
            std::thread::sleep(Duration::from_secs(15));
            write_session_heartbeat(false);
        })
        .ok();
}

fn app_state_file() -> PathBuf {
    let logs = crash_logs_dir();
    logs.parent()
        .map(|p| p.join("state.json"))
        .unwrap_or_else(|| PathBuf::from("state.json"))
}

fn load_last_vault_dir() -> Option<PathBuf> {
    let raw = std::fs::read_to_string(app_state_file()).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    let p = val.get("last_vault_dir")?.as_str()?;
    let pb = PathBuf::from(p);
    if pb.join("vault.sqlite").is_file() {
        Some(pb)
    } else {
        None
    }
}

fn save_last_vault_dir(vdir: Option<&Path>) {
    let path = app_state_file();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let dir_str = vdir
        .filter(|p| !p.to_string_lossy().contains("ghost_eagle_preview"))
        .map(strip_windows_verbatim);
    let payload = json!({
        "last_vault_dir": dir_str,
        "updated_at": chrono::Utc::now().to_rfc3339(),
    });
    if let Ok(raw) = serde_json::to_string_pretty(&payload) {
        let _ = std::fs::write(path, raw);
    }
}

fn log_perf_event(category: &str, detail: &str, elapsed_ms: u128) {
    let dir = crash_logs_dir();
    let _ = std::fs::create_dir_all(&dir);
    let ts = chrono::Utc::now().to_rfc3339();
    let log_path = dir.join("perf.log");
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(f, "[{ts}] {category} ({elapsed_ms}ms): {detail}");
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn format_panic_payload(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "non-string panic payload".to_string()
    }
}

fn thumb_serve_pool() -> &'static rayon::ThreadPool {
    THUMB_SERVE_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(default_io_threads())
            .thread_name(|i| format!("vvault-thumb-srv-{i}"))
            .build()
            .expect("thumb serve pool")
    })
}

fn thumb_gen_pool() -> &'static rayon::ThreadPool {
    THUMB_GEN_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(2)
            .thread_name(|i| format!("vvault-thumb-gen-{i}"))
            .build()
            .expect("thumb gen pool")
    })
}

fn thumb_in_flight() -> &'static Mutex<std::collections::HashSet<i64>> {
    THUMB_IN_FLIGHT.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

fn asset_pool() -> &'static rayon::ThreadPool {
    ASSET_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(default_io_threads())
            .thread_name(|i| format!("vvault-asset-{i}"))
            .build()
            .expect("asset pool")
    })
}

#[derive(Debug, Clone, Serialize, Default)]
struct ScanJobStatus {
    running: bool,
    phase: String,
    root_id: Option<i64>,
    processed: usize,
    total: usize,
    inserted: usize,
    updated: usize,
    relinked: usize,
    missing: usize,
    ignored_junk: usize,
    eagle_libraries_detected: Vec<String>,
    error: Option<String>,
    finished_seq: u64,
}

struct ReadPool {
    vault_dir: Option<PathBuf>,
    conns: Vec<VaultDb>,
}

impl ReadPool {
    fn new() -> Self {
        Self {
            vault_dir: None,
            conns: Vec::new(),
        }
    }

    fn checkin(&mut self, vdir: &Path, db: VaultDb) {
        if self.vault_dir.as_deref() == Some(vdir) && self.conns.len() < 2 {
            let _ = db.reader.execute_batch("PRAGMA shrink_memory;");
            self.conns.push(db);
        }
    }

    fn clear(&mut self, new_vdir: Option<PathBuf>) {
        self.conns.clear();
        self.vault_dir = new_vdir;
    }
}

struct AppEngineState {
    dispatcher: Arc<Mutex<Dispatcher>>,
    active_vault_dir: Arc<RwLock<Option<PathBuf>>>,
    read_pool: Arc<Mutex<ReadPool>>,
    dispatcher_lock_since: Arc<AtomicU64>,
    processed_messages: Arc<AtomicU64>,
    scan_status: Arc<Mutex<ScanJobStatus>>,
    idle_scheduler: Arc<IdleHeavyScheduler>,
}

#[derive(Clone, Default)]
struct PrivacyRuntime {
    counters: Arc<Mutex<PrivacyCounters>>,
    send_gate: Arc<Mutex<()>>,
}

fn privacy_now() -> chrono::DateTime<chrono::Utc> {
    chrono::Utc::now()
}

fn parse_privacy_mode(value: &str) -> Result<PrivacyMode, String> {
    match value.trim().to_ascii_lowercase().as_str() {
        "off" => Ok(PrivacyMode::Off),
        "manual" => Ok(PrivacyMode::Manual),
        "remind" => Ok(PrivacyMode::Remind),
        "automatic" => Ok(PrivacyMode::Automatic),
        other => Err(format!("unknown privacy mode: {other}")),
    }
}

fn record_privacy_operation(
    counters: &Arc<Mutex<PrivacyCounters>>,
    op: &str,
    elapsed_ms: u128,
    success: bool,
) {
    if let Ok(mut guard) = counters.lock() {
        privacy::record_operation(
            &PrivacyPaths::channel_default(),
            &mut guard,
            op,
            elapsed_ms,
            success,
        );
    }
}

#[tauri::command]
fn vvault_privacy_status(state: State<'_, PrivacyRuntime>) -> Result<Value, String> {
    let counters = state
        .counters
        .lock()
        .map_err(|_| "privacy counters lock poisoned".to_string())?;
    privacy::status(&PrivacyPaths::channel_default(), &counters, privacy_now())
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_privacy_set(
    state: State<'_, PrivacyRuntime>,
    mode: String,
    categories: PrivacyCategories,
) -> Result<Value, String> {
    let mode = parse_privacy_mode(&mode)?;
    let _send_guard = state
        .send_gate
        .lock()
        .map_err(|_| "privacy send lock poisoned".to_string())?;
    let mut counters = state
        .counters
        .lock()
        .map_err(|_| "privacy counters lock poisoned".to_string())?;
    privacy::set_config(
        &PrivacyPaths::channel_default(),
        &mut counters,
        mode,
        categories,
        privacy_now(),
    )
    .map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_privacy_capture(state: State<'_, PrivacyRuntime>) -> Result<Value, String> {
    let _send_guard = state
        .send_gate
        .lock()
        .map_err(|_| "privacy send lock poisoned".to_string())?;
    let mut counters = state
        .counters
        .lock()
        .map_err(|_| "privacy counters lock poisoned".to_string())?;
    privacy::capture(&PrivacyPaths::channel_default(), &mut counters, privacy_now())
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_privacy_queue() -> Result<Value, String> {
    privacy::queue(&PrivacyPaths::channel_default()).map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_privacy_clear_queue(state: State<'_, PrivacyRuntime>) -> Result<Value, String> {
    let _send_guard = state
        .send_gate
        .lock()
        .map_err(|_| "privacy send lock poisoned".to_string())?;
    privacy::clear_queue(&PrivacyPaths::channel_default()).map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_privacy_dismiss_reminder(state: State<'_, PrivacyRuntime>) -> Result<Value, String> {
    let counters = state
        .counters
        .lock()
        .map_err(|_| "privacy counters lock poisoned".to_string())?;
    privacy::dismiss_reminder(
        &PrivacyPaths::channel_default(),
        &counters,
        privacy_now(),
    )
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn vvault_privacy_send(
    state: State<'_, PrivacyRuntime>,
    ids: Option<Vec<String>>,
) -> Result<Value, String> {
    let send_gate = Arc::clone(&state.send_gate);
    tauri::async_runtime::spawn_blocking(move || {
        let _send_guard = send_gate
            .lock()
            .map_err(|_| "privacy send lock poisoned".to_string())?;
        privacy::send_pending(&PrivacyPaths::channel_default(), ids.as_deref())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| format!("task join error: {err}"))?
}

fn with_pooled_reader<T, F>(
    pool: &Arc<Mutex<ReadPool>>,
    vdir: &Path,
    f: F,
) -> Result<T, String>
where
    F: FnOnce(&VaultDb) -> Result<T, String>,
{
    let maybe_db = {
        let mut g = pool.lock().map_err(|_| "read pool mutex poisoned".to_string())?;
        if g.vault_dir.as_deref() != Some(vdir) {
            g.conns.clear();
            g.vault_dir = Some(vdir.to_path_buf());
        }
        g.conns.pop()
    };
    let db = match maybe_db {
        Some(existing) => existing,
        // Open new reader connections outside Mutex<ReadPool> so other reads never stall.
        None => VaultDb::open_readonly_fast(vdir).map_err(|e| e.to_string())?,
    };
    let result = f(&db);
    if let Ok(mut g) = pool.lock() {
        g.checkin(vdir, db);
    }
    result
}

#[tauri::command]
async fn vvault_dispatch(
    state: State<'_, AppEngineState>,
    privacy: State<'_, PrivacyRuntime>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let clean_op = op.strip_prefix("vvault.").unwrap_or(&op);
    record_last_op(clean_op);
    let enable_auto_cloud = clean_op == "settings.set"
        && params
            .as_ref()
            .and_then(|p| p.get("key").and_then(Value::as_str))
            == Some("cloud_vision_mode")
        && params
            .as_ref()
            .and_then(|p| p.get("value").and_then(Value::as_str))
            == Some("automatic");
    if matches!(
        clean_op,
        "semantic.global_reindex" | "semantic.index_start" | "semantic.retry_failed"
    ) || enable_auto_cloud
    {
        state.idle_scheduler.wake_now();
    } else if !matches!(clean_op, "vault.open" | "vault.create") {
        state.idle_scheduler.mark_activity();
    }
    let idle_sched = Arc::clone(&state.idle_scheduler);
    let dispatcher = Arc::clone(&state.dispatcher);
    let active_vault_dir = Arc::clone(&state.active_vault_dir);
    let read_pool = Arc::clone(&state.read_pool);
    let lock_since = Arc::clone(&state.dispatcher_lock_since);
    let processed_messages = Arc::clone(&state.processed_messages);
    let privacy_counters = Arc::clone(&privacy.counters);

    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        // Long-running IO ops (`semantic.download_model`, `shadow.reconcile`) execute on a
        // standalone WAL VaultDb handle so `Mutex<Dispatcher>` never blocks UI mutations.
        let clean_op = op.strip_prefix("vvault.").unwrap_or(&op);
        if matches!(
            clean_op,
            "semantic.download_model" | "semantic.ffmpeg_install" | "shadow.reconcile"
        ) {
            let vdir = active_vault_dir
                .read()
                .map_err(|_| "vault dir lock poisoned".to_string())?
                .clone()
                .ok_or_else(|| "no vault is currently open".to_string())?;
            let parsed = parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())?;
            let res = match parsed {
                ParsedOp::Message(msg) => {
                    let mut bg_disp = Dispatcher::new();
                    bg_disp
                        .dispatch(VaultMessage::Vault(VaultAction::Open {
                            vault_dir: vdir.to_string_lossy().to_string(),
                        }))
                        .map_err(|e| e.to_string())?;
                    let outcome = bg_disp.dispatch(msg).map_err(|e| e.to_string())?;
                    serde_json::to_value(outcome).map_err(|e| e.to_string())
                }
                ParsedOp::Query(_) => Err(format!("op '{op}' is a read query; call vvault_query")),
            };
            let elapsed = t0.elapsed().as_millis();
            if elapsed > 250 {
                log_perf_event("slow_dispatch_bg", &op, elapsed);
            }
            record_privacy_operation(&privacy_counters, &op, elapsed, res.is_ok());
            return res;
        }

        let mut guard = dispatcher
            .lock()
            .map_err(|_| "dispatcher mutex poisoned".to_string())?;
        lock_since.store(now_epoch_ms(), Ordering::Relaxed);
        notify_watchdog_active(true);
        let parsed = parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string());
        let res = match parsed {
            Ok(ParsedOp::Message(msg)) => {
                let prev_dir = guard.vault_dir().map(PathBuf::from);
                match guard.dispatch(msg) {
                    Ok(outcome) => {
                        let next_dir = guard.vault_dir().map(PathBuf::from);
                        if prev_dir != next_dir {
                            if let Ok(mut vd) = active_vault_dir.write() {
                                *vd = next_dir.clone();
                            }
                            if let Ok(mut rp) = read_pool.lock() {
                                rp.clear(next_dir.clone());
                            }
                            notify_watcher_wake();
                            idle_sched.wake_now();
                            if matches!(op.as_str(), "vault.open" | "vault.create" | "vvault.vault.open" | "vvault.vault.create") {
                                save_last_vault_dir(next_dir.as_deref());
                            }
                        }
                        if matches!(
                            op.as_str(),
                            "root.add" | "root.remove" | "vvault.root.add" | "vvault.root.remove"
                        ) {
                            ROOTS_REVISION.fetch_add(1, Ordering::Relaxed);
                            notify_watcher_wake();
                            vvault_core::idle_scheduler::mark_heavy_queue_dirty();
                        }
                        if enable_auto_cloud {
                            idle_sched.wake_now();
                        }
                        processed_messages.store(guard.processed_messages(), Ordering::Relaxed);
                        serde_json::to_value(outcome).map_err(|e| e.to_string())
                    }
                    Err(e) => Err(e.to_string()),
                }
            }
            Ok(ParsedOp::Query(_)) => Err(format!("op '{op}' is a read query; call vvault_query")),
            Err(e) => Err(e),
        };
        lock_since.store(0, Ordering::Relaxed);
        notify_watchdog_active(false);
        let elapsed = t0.elapsed().as_millis();
        if elapsed > 250 {
            log_perf_event("slow_dispatch", &op, elapsed);
        }
        record_privacy_operation(&privacy_counters, &op, elapsed, res.is_ok());
        res
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn copy_files_to_os_clipboard(paths: Vec<String>) -> Result<usize, String> {
    if paths.is_empty() {
        return Ok(0);
    }
    let existing: Vec<String> = paths
        .into_iter()
        .map(|p| strip_windows_verbatim(Path::new(&p)).replace('/', "\\"))
        .filter(|p| Path::new(p).exists())
        .collect();
    if existing.is_empty() {
        return Ok(0);
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            use std::ffi::OsStr;
            use std::os::windows::ffi::OsStrExt;
            use std::ptr;

            const CF_HDROP: u32 = 15;
            const GMEM_MOVEABLE: u32 = 0x0002;
            const GMEM_ZEROINIT: u32 = 0x0040;

            #[repr(C)]
            struct DropFiles {
                p_files: u32,
                pt_x: i32,
                pt_y: i32,
                f_nc: i32,
                f_wide: i32,
            }

            #[link(name = "user32")]
            extern "system" {
                fn OpenClipboard(hwnd: *mut std::ffi::c_void) -> i32;
                fn EmptyClipboard() -> i32;
                fn SetClipboardData(u_format: u32, h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
                fn CloseClipboard() -> i32;
            }
            #[link(name = "kernel32")]
            extern "system" {
                fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> *mut std::ffi::c_void;
                fn GlobalLock(h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
                fn GlobalUnlock(h_mem: *mut std::ffi::c_void) -> i32;
                fn GlobalFree(h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
            }

            let mut wide_chars: Vec<u16> = Vec::new();
            for p in &existing {
                wide_chars.extend(OsStr::new(p).encode_wide());
                wide_chars.push(0);
            }
            wide_chars.push(0);

            let header_size = std::mem::size_of::<DropFiles>();
            let total_bytes = header_size + wide_chars.len() * std::mem::size_of::<u16>();

            unsafe {
                let h_mem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes);
                if h_mem.is_null() {
                    return Err("GlobalAlloc failed for CF_HDROP".to_string());
                }
                let ptr = GlobalLock(h_mem) as *mut u8;
                if ptr.is_null() {
                    GlobalFree(h_mem);
                    return Err("GlobalLock failed for CF_HDROP".to_string());
                }
                let df = DropFiles {
                    p_files: header_size as u32,
                    pt_x: 0,
                    pt_y: 0,
                    f_nc: 0,
                    f_wide: 1,
                };
                ptr::write(ptr as *mut DropFiles, df);
                ptr::copy_nonoverlapping(
                    wide_chars.as_ptr() as *const u8,
                    ptr.add(header_size),
                    wide_chars.len() * std::mem::size_of::<u16>(),
                );
                GlobalUnlock(h_mem);

                if OpenClipboard(ptr::null_mut()) == 0 {
                    GlobalFree(h_mem);
                    return Err("OpenClipboard failed".to_string());
                }
                EmptyClipboard();
                let res = SetClipboardData(CF_HDROP, h_mem);
                CloseClipboard();
                if res.is_null() {
                    GlobalFree(h_mem);
                    return Err("SetClipboardData(CF_HDROP) failed".to_string());
                }
            }
            Ok(existing.len())
        })
        .await
        .map_err(|e| format!("task join error: {e}"))?
    }
    #[cfg(not(windows))]
    {
        Ok(0)
    }
}

#[tauri::command]
async fn vvault_query(
    state: State<'_, AppEngineState>,
    privacy: State<'_, PrivacyRuntime>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let clean_op = op.strip_prefix("vvault.").unwrap_or(&op);
    if clean_op != "vault.stats" && clean_op != "semantic.download_progress" {
        record_last_op(clean_op);
    }
    if !matches!(
        clean_op,
        "semantic.model_status"
            | "semantic.download_progress"
            | "semantic.queue_status"
            | "semantic.failed_items"
            | "semantic.stage_failed_items"
            | "vault.stats"
            | "vault.settings"
    ) {
        state.idle_scheduler.mark_activity();
    }
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone();
    let pool = Arc::clone(&state.read_pool);
    let seq = state.processed_messages.load(Ordering::Relaxed);
    let privacy_counters = Arc::clone(&privacy.counters);

    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let res = match parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())? {
            ParsedOp::Query(q) => {
                if let Some(dir) = vdir.as_deref() {
                    with_pooled_reader(&pool, dir, |db| {
                        query_with_db(Some(db), seq, q).map_err(|e| e.to_string())
                    })
                } else {
                    query_with_db(None, seq, q).map_err(|e| e.to_string())
                }
            }
            ParsedOp::Message(_) => {
                Err(format!("op '{op}' is a mutation message; call vvault_dispatch"))
            }
        };
        let elapsed = t0.elapsed().as_millis();
        if elapsed > 250 {
            log_perf_event("slow_query", &op, elapsed);
        }
        record_privacy_operation(&privacy_counters, &op, elapsed, res.is_ok());
        res
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_bootstrap(state: State<'_, AppEngineState>) -> Result<Value, String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone();
    let pool = Arc::clone(&state.read_pool);
    let seq = state.processed_messages.load(Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        let Some(dir) = vdir.as_deref() else {
            let stats = query_with_db(None, seq, VaultQuery::Vault(VaultQueryOp::Stats))
                .map_err(|e| e.to_string())?;
            let info = query_with_db(None, seq, VaultQuery::Vault(VaultQueryOp::Info))
                .map_err(|e| e.to_string())?;
            return Ok(json!({
                "stats": stats,
                "vault_info": info,
            }));
        };
        with_pooled_reader(&pool, dir, |db| {
            let stats = query_with_db(Some(db), seq, VaultQuery::Vault(VaultQueryOp::Stats))
                .map_err(|e| e.to_string())?;
            let info = query_with_db(Some(db), seq, VaultQuery::Vault(VaultQueryOp::Info))
                .map_err(|e| e.to_string())?;
            let roots = query_with_db(Some(db), seq, VaultQuery::Root(RootQuery::List))
                .unwrap_or_else(|_| json!([]));
            let folders =
                query_with_db(Some(db), seq, VaultQuery::Folder(FolderQuery::TreeWithCounts))
                    .unwrap_or_else(|_| json!([]));
            let tags = query_with_db(Some(db), seq, VaultQuery::Tag(TagQuery::ListAll))
                .unwrap_or_else(|_| json!([]));
            let tag_groups = query_with_db(Some(db), seq, VaultQuery::Tag(TagQuery::ListGroups))
                .unwrap_or_else(|_| json!([]));
            let field_defs = query_with_db(Some(db), seq, VaultQuery::Field(FieldQuery::ListDefs))
                .unwrap_or_else(|_| json!([]));
            let facets = query_with_db(Some(db), seq, VaultQuery::Search(SearchQuery::Facets))
                .unwrap_or(Value::Null);
            let first_window = query_with_db(
                Some(db),
                seq,
                VaultQuery::Search(SearchQuery::Window(Box::new(SearchWindowParams {
                    offset: 0,
                    limit: 100,
                    query_seq: 1,
                    sort_field: Some("modified_at".into()),
                    sort_order: Some("desc".into()),
                    ..Default::default()
                }))),
            )
            .unwrap_or_else(|_| json!({ "total_count": 0, "offset": 0, "limit": 100, "window": [] }));
            Ok(json!({
                "stats": stats,
                "vault_info": info,
                "roots": roots,
                "folders": folders,
                "tags": tags,
                "tag_groups": tag_groups,
                "field_defs": field_defs,
                "facets": facets,
                "first_window": first_window,
            }))
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_check_update(
    app: tauri::AppHandle,
    include_prerelease: Option<bool>,
) -> Result<Value, String> {
    // Normal builds always track stable releases; only Visionary Vault Dev may opt into prereleases.
    let pre = cfg!(feature = "nightly") && include_prerelease.unwrap_or(true);
    let ver = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        check_github_update(&ver, pre).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_list_releases(
    app: tauri::AppHandle,
    include_prerelease: Option<bool>,
) -> Result<Value, String> {
    let pre = cfg!(feature = "nightly") && include_prerelease.unwrap_or(true);
    let ver = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        fetch_all_github_releases(&ver, pre).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_download_install_update(
    download_url: String,
    expected_sha256: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        download_and_launch_installer(&download_url, expected_sha256.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_open_canvas_window(
    app: tauri::AppHandle,
    board_id: Option<String>,
    entry_ids: Option<Vec<i64>>,
) -> Result<Value, String> {
    if let Some(existing) = app.get_webview_window("canvas-mini") {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        if let Some(bid) = board_id.clone() {
            let _ = existing.emit("vvault://canvas-load-board", json!({ "board_id": bid }));
        }
        if let Some(ids) = entry_ids {
            if !ids.is_empty() {
                let _ = existing.emit(
                    "vvault://canvas-add-entries",
                    json!({ "board_id": board_id, "entry_ids": ids }),
                );
            }
        }
        return Ok(json!({ "label": "canvas-mini", "reused": true }));
    }

    let mut url = "index.html?mode=canvas".to_string();
    if let Some(ref bid) = board_id {
        url.push_str("&boardId=");
        url.push_str(&bid.replace(['&', '='], ""));
    }
    if let Some(ref ids) = entry_ids {
        if !ids.is_empty() {
            let csv = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
            url.push_str("&entryIds=");
            url.push_str(&csv);
        }
    }

    let win = tauri::WebviewWindowBuilder::new(
        &app,
        "canvas-mini",
        tauri::WebviewUrl::App(url.into()),
    )
    .title("Visionary Vault Canvas")
    .inner_size(860.0, 580.0)
    .min_inner_size(320.0, 220.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(false)
    .build()
    .map_err(|e| format!("failed to open mini canvas window: {e}"))?;
    let _ = win.set_focus();
    Ok(json!({ "label": "canvas-mini", "reused": false }))
}

#[tauri::command]
fn vvault_canvas_set_opacity(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
    label: String,
    opacity: f32,
) -> Result<(), String> {
    let clamped = opacity.clamp(0.15, 1.0);
    cstate.update(&label, |e| e.opacity = clamped);
    if let Some(win) = app.get_webview_window(&label) {
        canvas_win::apply_window_opacity(&win, clamped)?;
    }
    Ok(())
}

#[tauri::command]
fn vvault_canvas_set_always_on_top(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
    label: String,
    enabled: bool,
) -> Result<(), String> {
    cstate.update(&label, |e| {
        e.always_on_top = enabled;
        if enabled {
            e.pin_target_hwnd = None;
        }
    });
    if let Some(win) = app.get_webview_window(&label) {
        win.set_always_on_top(enabled).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn vvault_canvas_list_windows(app: tauri::AppHandle) -> Vec<canvas_win::OpenOsWindowInfo> {
    canvas_win::list_open_os_windows(&app)
}

#[tauri::command]
fn vvault_canvas_set_pin_target(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
    label: String,
    target_hwnd: Option<isize>,
) -> Result<(), String> {
    cstate.update(&label, |e| {
        e.pin_target_hwnd = target_hwnd;
        if target_hwnd.is_some() {
            e.always_on_top = false;
        }
    });
    if target_hwnd.is_none() {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.set_always_on_top(false);
        }
    }
    Ok(())
}

#[tauri::command]
fn vvault_canvas_set_click_through(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
    label: String,
    enabled: bool,
) -> Result<(), String> {
    cstate.update(&label, |e| e.click_through = enabled);
    if let Some(win) = app.get_webview_window(&label) {
        win.set_ignore_cursor_events(enabled)
            .map_err(|e| e.to_string())?;
    }
    let _ = app.emit(
        "vvault://canvas-click-through-changed",
        json!({ "label": label, "enabled": enabled, "reason": "user" }),
    );
    Ok(())
}

#[tauri::command]
fn vvault_canvas_restore_all_input(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
) -> Vec<String> {
    cstate.clear_all_click_through(&app, "main_banner")
}

#[tauri::command]
fn vvault_canvas_set_overlay_only(
    app: tauri::AppHandle,
    cstate: State<'_, canvas_win::CanvasWinState>,
    label: String,
    enabled: bool,
) -> Result<(), String> {
    let mut prev_rect: Option<(i32, i32, i32, i32)> = None;
    cstate.update(&label, |e| {
        e.overlay_only = enabled;
        prev_rect = e.pre_overlay_rect;
    });
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_shadow(!enabled);
        let next_saved = canvas_win::apply_overlay_virtual_bounds(&win, enabled, prev_rect);
        cstate.update(&label, |e| {
            e.pre_overlay_rect = next_saved;
        });
    }
    Ok(())
}

#[tauri::command]
fn vvault_canvas_set_window_pos(
    app: tauri::AppHandle,
    label: String,
    x: i32,
    y: i32,
) -> Result<(), String> {
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("window {label} not found"))?;
    canvas_win::apply_window_pos(&win, x, y)
}

#[tauri::command]
fn vvault_canvas_get_window_pos(
    app: tauri::AppHandle,
    label: String,
) -> Result<(i32, i32), String> {
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("window {label} not found"))?;
    canvas_win::read_window_pos(&win)
}

#[tauri::command]
fn vvault_canvas_send_entries(
    app: tauri::AppHandle,
    board_id: Option<String>,
    entry_ids: Vec<i64>,
) -> Result<(), String> {
    let _ = app.emit(
        "vvault://canvas-add-entries",
        json!({ "board_id": board_id, "entry_ids": entry_ids }),
    );
    Ok(())
}

#[tauri::command]
fn vvault_ops() -> Vec<OpSpec> {
    op_catalog()
}

fn reveal_os_path(path_str: &str) -> Result<(), String> {
    let clean = strip_windows_verbatim(Path::new(path_str));
    let target = Path::new(&clean);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if target.is_dir() {
            Command::new("explorer.exe")
                .raw_arg(format!("\"{clean}\""))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            Command::new("explorer.exe")
                .raw_arg(format!("/select,\"{clean}\""))
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if target.is_dir() {
            Command::new("open").arg(&clean).spawn().map_err(|e| e.to_string())?;
        } else {
            Command::new("open")
                .args(["-R", &clean])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = if target.is_dir() {
            target
        } else {
            target.parent().unwrap_or(target)
        };
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn vvault_reveal_in_os(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<(), String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;

    let path = tauri::async_runtime::spawn_blocking(move || {
        resolve_asset_file_for_dir(&vdir, entry_id)
            .map_err(|e| e.to_string())?
            .map(|(p, _)| strip_windows_verbatim(&p))
            .ok_or_else(|| format!("entry {entry_id} has no physical file on disk"))
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    reveal_os_path(&path)
}

#[tauri::command]
async fn vvault_reveal_targets(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<Value, String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;
    let pool = Arc::clone(&state.read_pool);

    fn norm_key(p: &Path) -> String {
        let canon = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        strip_windows_verbatim(&canon)
            .replace('/', "\\")
            .to_ascii_lowercase()
    }

    tauri::async_runtime::spawn_blocking(move || {
        with_pooled_reader(&pool, &vdir, |db| {
            type RevealRow = (Option<String>, Option<String>, Option<String>, Option<String>, Option<String>);
            let row: Option<RevealRow> = db
                .reader
                .query_row(
                    "SELECT r.abs_path, r.label, e.rel_path, e.shadow_rel_path, e.last_known_abs_path
                     FROM entries e
                     LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.id = ?1",
                    [entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .ok();
            let Some((root_abs, root_label, rel_path, shadow_rel, last_known)) = row else {
                return Err(format!("entry {entry_id} not found"));
            };

            let lib_prefix = norm_key(&library_dir(&vdir));
            let clip_prefix = norm_key(&clipboard_dir(&vdir));

            let mut seen_keys = std::collections::HashSet::<String>::new();
            let mut locations: Vec<Value> = Vec::new();
            let mut original_exists = false;
            let mut shadow_exists = false;
            let mut orig_clean_path: Option<String> = None;
            let mut orig_is_managed = false;

            if let (Some(abs), Some(rel)) = (root_abs, rel_path) {
                let p = Path::new(&abs).join(rel);
                let clean = strip_windows_verbatim(&p);
                let key = norm_key(&p);
                let exists = p.is_file();
                let is_clip = key.starts_with(&clip_prefix);
                let is_lib = key.starts_with(&lib_prefix);
                orig_is_managed = is_clip || is_lib;
                let (kind, label) = if is_clip {
                    ("clipboard", "Vault Clipboard".to_string())
                } else if is_lib {
                    ("library", "Vault Library".to_string())
                } else {
                    (
                        "original",
                        root_label
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or_else(|| "Original File".to_string()),
                    )
                };
                if !orig_is_managed {
                    orig_clean_path = Some(clean.clone());
                    if exists {
                        original_exists = true;
                    }
                }
                let hlinks = if exists { file_hardlink_count(&p) } else { 0 };
                if seen_keys.insert(key) {
                    locations.push(json!({
                        "kind": kind,
                        "label": label,
                        "path": clean,
                        "exists": exists,
                        "hardlink_count": hlinks,
                    }));
                }
            }

            if let Some(srel) = shadow_rel {
                let p = vdir.join("shadow").join(srel);
                let clean = strip_windows_verbatim(&p);
                let key = norm_key(&p);
                let exists = p.is_file();
                if exists {
                    shadow_exists = true;
                }
                let hlinks = if exists { file_hardlink_count(&p) } else { 0 };
                if seen_keys.insert(key) {
                    locations.push(json!({
                        "kind": "shadow",
                        "label": "Vault Shadow",
                        "path": clean,
                        "exists": exists,
                        "hardlink_count": hlinks,
                    }));
                }
            }

            let existing_count = locations
                .iter()
                .filter(|l| l["exists"].as_bool() == Some(true))
                .count();
            let hardlink_count = locations
                .iter()
                .filter(|l| l["exists"].as_bool() == Some(true))
                .filter_map(|l| l["hardlink_count"].as_u64())
                .max()
                .unwrap_or(0) as u32;

            let last_known_clean = last_known
                .as_deref()
                .map(|p| strip_windows_verbatim(Path::new(p)))
                .or(orig_clean_path);
            let can_restore_to_original =
                !original_exists && !orig_is_managed && shadow_exists && last_known_clean.is_some();

            Ok(json!({
                "locations": locations,
                "existing_count": existing_count,
                "hardlink_count": hardlink_count,
                "last_known_path": last_known_clean,
                "can_restore_to_original": can_restore_to_original,
            }))
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
fn vvault_reveal_path(path: String) -> Result<(), String> {
    reveal_os_path(&path)
}

#[tauri::command]
async fn vvault_restore_to_last_path(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<Value, String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;
    let pool = Arc::clone(&state.read_pool);

    let target_str = tauri::async_runtime::spawn_blocking(move || {
        with_pooled_reader(&pool, &vdir, |db| {
            type RestoreRow = (Option<String>, Option<String>, Option<String>, Option<String>);
            let row: Option<RestoreRow> = db
                .reader
                .query_row(
                    "SELECT r.abs_path, e.rel_path, e.shadow_rel_path, e.last_known_abs_path
                     FROM entries e
                     LEFT JOIN roots r ON r.id = e.root_id
                     WHERE e.id = ?1",
                    [entry_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .ok();
            let Some((root_abs, rel_path, shadow_rel, last_known)) = row else {
                return Err(format!("entry {entry_id} not found"));
            };
            let Some(srel) = shadow_rel else {
                return Err("no shadow/managed copy available to restore".into());
            };
            let src = vdir.join("shadow").join(srel);
            if !src.is_file() {
                return Err("shadow/managed file missing on disk".into());
            }
            let dest_str = last_known
                .or_else(|| root_abs.zip(rel_path).map(|(a, r)| strip_windows_verbatim(&Path::new(&a).join(r))))
                .ok_or_else(|| "no last known external path recorded for this entry".to_string())?;
            let dest = PathBuf::from(strip_windows_verbatim(Path::new(&dest_str)));
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            if !dest.exists() && std::fs::hard_link(&src, &dest).is_err() {
                std::fs::copy(&src, &dest).map_err(|e| e.to_string())?;
            }
            Ok(strip_windows_verbatim(&dest))
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    Ok(json!({ "restored": true, "path": target_str }))
}

#[tauri::command]
async fn vvault_start_os_drag(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppEngineState>,
    entry_ids: Vec<i64>,
) -> Result<(), String> {
    if entry_ids.is_empty() {
        return Ok(());
    }
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;
    let first_id = entry_ids[0];
    let pool = Arc::clone(&state.read_pool);

    let (paths, preview_png): (Vec<PathBuf>, PathBuf) = tauri::async_runtime::spawn_blocking(move || {
        with_pooled_reader(&pool, &vdir, |db| {
            let mut out = Vec::new();
            for eid in entry_ids {
                if let Ok(Some((p, _))) = resolve_asset_file_for_db(db, eid) {
                    out.push(PathBuf::from(strip_windows_verbatim(&p)));
                }
            }
            let thumb_opt = resolve_thumb_file_for_db(db, first_id).ok().flatten();
            let tmp_png = std::env::temp_dir().join("vvault_drag_preview.png");
            let png_path = prepare_os_drag_preview_png(thumb_opt.as_deref(), &tmp_png)
                .unwrap_or(tmp_png);
            Ok((out, png_path))
        })
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    if paths.is_empty() {
        return Err("no physical files available to drag".into());
    }

    let drag_win = window.clone();
    let app_cb = app.clone();
    let app_err = app.clone();
    window
        .run_on_main_thread(move || {
            let preview_img = drag::Image::File(preview_png);
            let options = drag::Options {
                skip_animatation_on_cancel_or_failure: false,
                mode: drag::DragMode::Copy,
            };
            #[cfg(target_os = "linux")]
            let res = drag_win
                .gtk_window()
                .map_err(|e| e.to_string())
                .and_then(|gtk_win| {
                    let app_ok = app_cb.clone();
                    drag::start_drag(
                        &gtk_win,
                        drag::DragItem::Files(paths),
                        preview_img,
                        move |drag_res, _cursor| {
                            let _ = app_ok.emit(
                                "vvault://os-drag-end",
                                json!({ "result": format!("{drag_res:?}") }),
                            );
                        },
                        options,
                    )
                    .map_err(|e| e.to_string())
                });
            #[cfg(not(target_os = "linux"))]
            let res = drag::start_drag(
                &drag_win,
                drag::DragItem::Files(paths),
                preview_img,
                move |drag_res, _cursor| {
                    let _ = app_cb.emit(
                        "vvault://os-drag-end",
                        json!({ "result": format!("{drag_res:?}") }),
                    );
                },
                options,
            );
            if res.is_err() {
                let _ = app_err.emit("vvault://os-drag-end", json!({ "result": "error" }));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn vvault_binary_query(
    state: State<'_, AppEngineState>,
    kind: String,
    params: Option<Value>,
) -> Result<tauri::ipc::Response, String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;
    let pool = Arc::clone(&state.read_pool);

    let bytes: Vec<u8> = tauri::async_runtime::spawn_blocking(move || match kind.as_str() {
        "entry_ids_le64" => {
            let limit = params
                .as_ref()
                .and_then(|v| v.get("limit"))
                .and_then(Value::as_i64)
                .unwrap_or(50_000)
                .clamp(1, 200_000);
            with_pooled_reader(&pool, &vdir, |db| {
                let mut stmt = db
                    .reader
                    .prepare("SELECT id FROM entries WHERE deletion_date IS NULL ORDER BY id LIMIT ?1")
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([limit], |r| r.get::<_, i64>(0))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for id in rows.flatten() {
                    out.extend_from_slice(&id.to_le_bytes());
                }
                Ok(out)
            })
        }
        other => Err(format!("unknown binary query kind '{other}'")),
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn vvault_open_in_os(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<(), String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;

    enum OpenTarget {
        File(PathBuf),
        Url(String),
    }

    let target = tauri::async_runtime::spawn_blocking(move || -> Result<OpenTarget, String> {
        if let Some((path, ext)) =
            resolve_asset_file_for_dir(&vdir, entry_id).map_err(|e| e.to_string())?
        {
            if ext.eq_ignore_ascii_case("url") {
                if let Ok(raw) = std::fs::read_to_string(&path) {
                    if let Some(u) = raw
                        .lines()
                        .find_map(|l| l.trim().strip_prefix("URL="))
                        .map(str::trim)
                        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                    {
                        return Ok(OpenTarget::Url(u.to_string()));
                    }
                }
            }
            return Ok(OpenTarget::File(path));
        }

        let detail = query_vault_dir(Some(&vdir), 0, VaultQuery::Entry(EntryQuery::GetDetail { entry_id }))
            .map_err(|e| e.to_string())?;
        if let Some(url) = detail
            .get("links")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(Value::as_str)
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        {
            return Ok(OpenTarget::Url(url.to_string()));
        }
        Err(format!("entry {entry_id} has no physical file or URL to open"))
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    let arg = match target {
        OpenTarget::File(p) => strip_windows_verbatim(&p),
        OpenTarget::Url(u) => u,
    };

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &arg])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&arg).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(&arg).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn vvault_write_text_file(path: String, content: String) -> Result<(), String> {
    let target = PathBuf::from(path.trim());
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&target, content.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
fn vvault_open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("ms-windows-store://"))
    {
        return Err("Only http://, https://, and ms-windows-store:// URLs are allowed".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(trimmed).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn vvault_scan_status(state: State<'_, AppEngineState>) -> ScanJobStatus {
    state
        .scan_status
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn vvault_log_crash(
    state: State<'_, PrivacyRuntime>,
    source: String,
    message: String,
    stack: Option<String>,
) -> Result<(), String> {
    let thread = std::thread::current().name().map(str::to_string);
    write_crash_report(
        &source,
        &message,
        None,
        thread.as_deref(),
        stack.as_deref().unwrap_or(""),
    );
    if let Ok(mut counters) = state.counters.lock() {
        privacy::record_crash(&PrivacyPaths::channel_default(), &mut counters);
    }
    Ok(())
}

#[tauri::command]
fn vvault_get_last_crash() -> Option<Value> {
    let path = crash_logs_dir().join("last_crash.json");
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&raw).ok()
}

#[tauri::command]
fn vvault_clear_last_crash() -> Result<(), String> {
    let path = crash_logs_dir().join("last_crash.json");
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn vvault_open_crash_log() -> Result<String, String> {
    let dir = crash_logs_dir();
    let _ = std::fs::create_dir_all(&dir);
    let log_path = dir.join("crash.log");
    let target = if log_path.is_file() {
        log_path.clone()
    } else {
        dir.clone()
    };
    #[cfg(target_os = "windows")]
    {
        if log_path.is_file() {
            Command::new("explorer")
                .arg(format!("/select,{}", log_path.display()))
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            Command::new("explorer")
                .arg(&dir)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&target).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(&target).spawn().map_err(|e| e.to_string())?;
    }
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn vvault_ai_secret_set(provider_id: String, secret: String) -> Result<(), String> {
    set_ai_secret(&provider_id, &secret).map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_ai_secret_delete(provider_id: String) -> Result<(), String> {
    delete_ai_secret(&provider_id).map_err(|err| err.to_string())
}

#[tauri::command]
fn vvault_ai_secret_status(provider_id: String) -> bool {
    ai_secret_status(&provider_id)
}

fn export_filename_safe(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            ch if ch.is_control() => '_',
            ch => ch,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        "asset".to_string()
    } else {
        trimmed.to_string()
    }
}

fn unique_export_path(dir: &Path, filename: &str) -> PathBuf {
    let direct = dir.join(filename);
    if !direct.exists() {
        return direct;
    }
    let (stem, extension) = match filename.rsplit_once('.') {
        Some((stem, ext)) if !ext.is_empty() => (stem.to_string(), format!(".{ext}")),
        _ => (filename.to_string(), String::new()),
    };
    for index in 2..100_000 {
        let candidate = dir.join(format!("{stem} ({index}){extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    dir.join(format!("{stem} (copy){extension}"))
}

#[tauri::command]
async fn vvault_export_entries(
    state: State<'_, AppEngineState>,
    entry_ids: Vec<i64>,
    destination: String,
    destination_is_file: bool,
) -> Result<Vec<String>, String> {
    if entry_ids.is_empty() {
        return Err("No entries selected for export".into());
    }
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if destination_is_file && entry_ids.len() != 1 {
            return Err("A single destination file can only be used for one entry".into());
        }
        let dest = PathBuf::from(&destination);
        if !destination_is_file {
            std::fs::create_dir_all(&dest).map_err(|err| err.to_string())?;
        }
        let mut written = Vec::new();
        for entry_id in entry_ids {
            let detail = query_vault_dir(
                Some(&vdir),
                0,
                VaultQuery::Entry(EntryQuery::GetDetail { entry_id }),
            )
            .map_err(|err| err.to_string())?;
            let title = detail.get("title").and_then(Value::as_str).unwrap_or("asset");
            let ext = detail
                .get("ext")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            let note = detail.get("note").and_then(Value::as_str).unwrap_or("");
            let links = detail
                .get("links")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(ToString::to_string)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let is_physical = detail.get("root_id").and_then(Value::as_i64).is_some();
            let source = resolve_asset_file_for_dir(&vdir, entry_id)
                .map_err(|err| err.to_string())?
                .map(|(path, _)| path);
            let base_name = if destination_is_file {
                dest.file_name()
                    .and_then(|name| name.to_str())
                    .map(export_filename_safe)
                    .unwrap_or_else(|| export_filename_safe(title))
            } else if let Some(path) = source.as_ref() {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .map(export_filename_safe)
                    .unwrap_or_else(|| export_filename_safe(title))
            } else if ext.is_empty() {
                export_filename_safe(title)
            } else {
                format!("{}.{}", export_filename_safe(title), ext)
            };
            let target = if destination_is_file {
                dest.clone()
            } else {
                unique_export_path(&dest, &base_name)
            };
            if let Some(source_path) = source {
                if !source_path.is_file() {
                    return Err(format!(
                        "the source file for entry {entry_id} is missing: {}",
                        source_path.display()
                    ));
                }
                std::fs::copy(&source_path, &target).map_err(|err| err.to_string())?;
            } else if is_physical {
                return Err(format!(
                    "entry {entry_id} has no resolvable physical source file"
                ));
            } else {
                let content = if !note.trim().is_empty() {
                    note.to_string()
                } else if let Some(link) = links.first() {
                    link.clone()
                } else {
                    String::new()
                };
                std::fs::write(&target, content).map_err(|err| err.to_string())?;
            }
            written.push(target.to_string_lossy().to_string());
        }
        Ok(written)
    })
    .await
    .map_err(|err| format!("export task join error: {err}"))?
}

#[tauri::command]
fn vvault_scan_async(
    app: tauri::AppHandle,
    state: State<'_, AppEngineState>,
    root_id: Option<i64>,
) -> Result<(), String> {
    state.idle_scheduler.mark_activity();
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;

    {
        let mut st = state
            .scan_status
            .lock()
            .map_err(|_| "scan status lock poisoned".to_string())?;
        if st.running {
            return Ok(());
        }
        *st = ScanJobStatus {
            running: true,
            phase: "starting".into(),
            root_id,
            finished_seq: st.finished_seq,
            ..Default::default()
        };
    }

    let scan_state = Arc::clone(&state.scan_status);
    std::thread::spawn(move || {
        let _ = app.emit(
            "vvault://scan-progress",
            json!({ "phase": "started", "running": true, "root_id": root_id }),
        );
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<Value, String> {
            let mut bg_db = VaultDb::open(&vdir).map_err(|e| e.to_string())?;
            let mut cb = |ev: ScanProgressEvent| {
                if let Ok(mut st) = scan_state.lock() {
                    st.phase = ev.phase.clone();
                    st.root_id = ev.root_id;
                    st.processed = ev.processed;
                    st.total = ev.total;
                    st.inserted = ev.inserted;
                    st.updated = ev.updated;
                    st.relinked = ev.relinked;
                    st.missing = ev.missing;
                    st.ignored_junk = ev.ignored_junk;
                    st.eagle_libraries_detected = ev.eagle_libraries_detected.clone();
                }
                let _ = app.emit("vvault://scan-progress", json!({ "running": true, "progress": ev }));
            };
            let (payload, _) =
                scan_roots_with_progress(&mut bg_db, root_id, Some(&mut cb)).map_err(|e| e.to_string())?;
            Ok(payload)
        }))
        .unwrap_or_else(|payload| {
            let msg = format_panic_payload(payload.as_ref());
            write_crash_report("scan_thread_panic", &msg, None, std::thread::current().name(), "");
            Err(format!("scan panicked: {msg}"))
        });

        let final_snapshot = if let Ok(mut st) = scan_state.lock() {
            st.running = false;
            st.finished_seq = st.finished_seq.saturating_add(1);
            match &outcome {
                Ok(p) => {
                    st.phase = "completed".into();
                    st.processed = p.get("scanned").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.total = st.processed;
                    st.inserted = p.get("inserted").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.updated = p.get("updated").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.relinked = p.get("relinked").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.missing = p.get("missing").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.ignored_junk = p.get("ignored_junk").and_then(Value::as_u64).unwrap_or(0) as usize;
                    st.eagle_libraries_detected = p
                        .get("eagle_libraries_detected")
                        .and_then(Value::as_array)
                        .map(|a| {
                            a.iter()
                                .filter_map(Value::as_str)
                                .map(str::to_string)
                                .collect()
                        })
                        .unwrap_or_default();
                    st.error = None;
                }
                Err(err) => {
                    st.phase = "error".into();
                    st.error = Some(err.clone());
                }
            }
            Some(st.clone())
        } else {
            None
        };

        match outcome {
            Ok(out) => {
                let _ = app.emit(
                    "vvault://scan-progress",
                    json!({
                        "phase": "completed",
                        "running": false,
                        "root_id": root_id,
                        "outcome": out,
                        "status": final_snapshot,
                    }),
                );
            }
            Err(err) => {
                let _ = app.emit(
                    "vvault://scan-progress",
                    json!({
                        "phase": "error",
                        "running": false,
                        "root_id": root_id,
                        "error": err,
                        "status": final_snapshot,
                    }),
                );
            }
        }
    });
    Ok(())
}

/// Parses `vault://thumb/<id>`, `vault://asset/<id>`, `vault://psd-composite/<id>`,
/// `vault://psd-layer/<id>/<layer_index>`, and Windows WebView2 `http://vault.localhost/...`.
fn parse_vault_uri(uri: &tauri::http::Uri) -> Option<(&'static str, i64, Option<usize>)> {
    let host = uri.host().unwrap_or("");
    let raw_path = uri.path().trim_matches('/');
    if host == "thumb" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("thumb", id, None));
    }
    if host == "asset" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("asset", id, None));
    }
    if host == "psd-composite" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("psd-composite", id, None));
    }
    if host == "design-preview" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("design-preview", id, None));
    }
    if host == "psd-layer" {
        let mut p = raw_path.split('/');
        let id = p.next()?.parse::<i64>().ok()?;
        let layer_idx = p.next()?.parse::<usize>().ok()?;
        return Some(("psd-layer", id, Some(layer_idx)));
    }
    let mut parts = raw_path.split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some("thumb"), Some(id_str), _) => id_str.parse::<i64>().ok().map(|id| ("thumb", id, None)),
        (Some("asset"), Some(id_str), _) => id_str.parse::<i64>().ok().map(|id| ("asset", id, None)),
        (Some("psd-composite"), Some(id_str), _) => {
            id_str.parse::<i64>().ok().map(|id| ("psd-composite", id, None))
        }
        (Some("design-preview"), Some(id_str), _) => {
            id_str.parse::<i64>().ok().map(|id| ("design-preview", id, None))
        }
        (Some("psd-layer"), Some(id_str), Some(idx_str)) => {
            match (id_str.parse::<i64>(), idx_str.parse::<usize>()) {
                (Ok(id), Ok(idx)) => Some(("psd-layer", id, Some(idx))),
                _ => None,
            }
        }
        _ => None,
    }
}

fn cors_response_builder(status: u16) -> tauri::http::response::Builder {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .header("Access-Control-Allow-Headers", "Range, Content-Type")
        .header(
            "Access-Control-Expose-Headers",
            "Content-Range, Content-Length, Accept-Ranges",
        )
}

fn build_empty_response(status: u16) -> Response<Vec<u8>> {
    cors_response_builder(status)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    vvault_core::app_paths::ensure_app_data_ready();
    // Clean up stale temporary Eagle ghost previews (>1h old) and leftover OCR temp PNGs.
    std::thread::spawn(|| {
        if let Some(app_root) = app_state_file().parent() {
            let ghost_dir = app_root.join("ghost_eagle_preview");
            if ghost_dir.is_dir() {
                let stale = std::fs::metadata(&ghost_dir)
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_none_or(|age| age > Duration::from_secs(3600));
                if stale {
                    let _ = std::fs::remove_dir_all(&ghost_dir);
                }
            }
        }
        if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
            for e in entries.flatten() {
                let name = e.file_name();
                let s = name.to_string_lossy();
                if s.starts_with("vvault_ocr_") && s.ends_with(".png") {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
    });

    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let msg = format_panic_payload(info.payload());
        let loc = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()));
        let thread = std::thread::current().name().map(str::to_string);
        let bt = std::backtrace::Backtrace::force_capture().to_string();
        write_crash_report("rust_panic", &msg, loc.as_deref(), thread.as_deref(), &bt);
        prev_hook(info);
    }));

    let shared_dispatcher = Arc::new(Mutex::new(Dispatcher::new()));
    let active_vault_dir = Arc::new(RwLock::new(None));
    let read_pool = Arc::new(Mutex::new(ReadPool::new()));
    let dispatcher_lock_since = Arc::new(AtomicU64::new(0));
    let protocol_vault_dir = Arc::clone(&active_vault_dir);
    let protocol_read_pool = Arc::clone(&read_pool);

    // Pre-open the last used vault in parallel with WebView2 startup for near-instant first paint.
    if let Some(last_dir) = load_last_vault_dir() {
        let disp = Arc::clone(&shared_dispatcher);
        let avd = Arc::clone(&active_vault_dir);
        let rp = Arc::clone(&read_pool);
        let opened_dir = disp.lock().ok().and_then(|mut guard| {
            guard
                .dispatch(VaultMessage::Vault(VaultAction::Open {
                    vault_dir: last_dir.to_string_lossy().to_string(),
                }))
                .ok()?;
            guard.vault_dir().map(PathBuf::from)
        });
        if let Some(dir) = opened_dir {
            if let Ok(mut vd) = avd.write() {
                *vd = Some(dir.clone());
            }
            if let Ok(mut pool) = rp.lock() {
                pool.clear(Some(dir));
            }
        }
    }

    // Event-driven watchdog: parks indefinitely when idle (0 wakeups/sec),
    // only polling every 2s while Mutex<Dispatcher> is actively held.
    {
        let watch_since = Arc::clone(&dispatcher_lock_since);
        let wd_wake = watchdog_wake();
        std::thread::spawn(move || {
            let mut last_logged = 0u64;
            loop {
                let since = watch_since.load(Ordering::Relaxed);
                if since == 0 {
                    if let Ok(guard) = wd_wake.0.lock() {
                        if !*guard && watch_since.load(Ordering::Relaxed) == 0 {
                            drop(wd_wake.1.wait(guard));
                        }
                    }
                    continue;
                }
                std::thread::sleep(Duration::from_secs(2));
                let cur = watch_since.load(Ordering::Relaxed);
                if cur > 0 && cur != last_logged {
                    let held = now_epoch_ms().saturating_sub(cur);
                    if held > 5000 {
                        log_perf_event(
                            "dispatcher_stall",
                            "Mutex<Dispatcher> held longer than 5s",
                            held as u128,
                        );
                        last_logged = cur;
                    }
                }
            }
        });
    }

    let scan_status_shared = Arc::new(Mutex::new(ScanJobStatus::default()));
    let idle_vdir = Arc::clone(&active_vault_dir);
    let idle_scan = Arc::clone(&scan_status_shared);
    let idle_handle_slot: Arc<Mutex<Option<tauri::AppHandle>>> = Arc::new(Mutex::new(None));
    let idle_handle_cb = Arc::clone(&idle_handle_slot);
    let proto_handle_slot = Arc::clone(&idle_handle_slot);
    let idle_scheduler = Arc::new(IdleHeavyScheduler::start_dynamic(
        idle_vdir,
        Arc::new(move || idle_scan.lock().map(|s| s.running).unwrap_or(false)),
        10,
        1200,
        Arc::new(move |entry_id| {
            if let Ok(g) = idle_handle_cb.lock() {
                if let Some(ref handle) = *g {
                    let _ = handle.emit("vvault://thumb-ready", json!({ "entry_id": entry_id }));
                }
            }
        }),
    ));
    let watcher_vdir = Arc::clone(&active_vault_dir);
    let watcher_scan = Arc::clone(&scan_status_shared);
    let privacy_runtime = PrivacyRuntime::default();
    {
        let paths = PrivacyPaths::channel_default();
        if let Ok(mut counters) = privacy_runtime.counters.lock() {
            privacy::record_launch(&paths, &mut counters);
        }
    }
    if privacy::collector_available() {
        let worker_runtime = privacy_runtime.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(3600));
            let paths = PrivacyPaths::channel_default();
            if let Ok(_send_guard) = worker_runtime.send_gate.lock() {
                if let Ok(mut counters) = worker_runtime.counters.lock() {
                    let _ = privacy::automatic_tick(&paths, &mut counters, privacy_now());
                }
            }
        });
    }
    let canvas_win_state = canvas_win::CanvasWinState::default();
    let canvas_win_event = canvas_win_state.clone();
    let canvas_win_setup = canvas_win_state.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(privacy_runtime)
        .manage(canvas_win_state)
        .on_window_event(move |window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                let label = window.label().to_string();
                if canvas_win_event.is_click_through(&label) {
                    canvas_win_event.update(&label, |e| e.click_through = false);
                    let _ = window.set_ignore_cursor_events(false);
                    let _ = window.app_handle().emit(
                        "vvault://canvas-click-through-changed",
                        json!({ "label": label, "enabled": false, "reason": "taskbar_focus" }),
                    );
                }
            }
        })
        .setup(move |app| {
            start_session_heartbeat_monitor();
            let app_handle = app.handle().clone();
            if let Ok(mut slot) = idle_handle_slot.lock() {
                *slot = Some(app_handle.clone());
            }
            canvas_win::start_background_helpers(app_handle.clone(), canvas_win_setup.clone());
            {
                use tauri::menu::{Menu, MenuItem};
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
                if let (Ok(restore_i), Ok(opacity_i), Ok(show_i), Ok(mini_i), Ok(quit_i)) = (
                    MenuItem::with_id(app, "tray_restore_input", "Disable Click-Through (Restore Mouse)", true, None::<&str>),
                    MenuItem::with_id(app, "tray_reset_opacity", "Reset Canvas Opacity (100%)", true, None::<&str>),
                    MenuItem::with_id(app, "tray_show_main", "Show Visionary Vault", true, None::<&str>),
                    MenuItem::with_id(app, "tray_open_mini", "Open Mini Canvas", true, None::<&str>),
                    MenuItem::with_id(app, "tray_quit", "Quit Visionary Vault", true, None::<&str>),
                ) {
                    if let Ok(menu) = Menu::with_items(
                        app,
                        &[&restore_i, &opacity_i, &show_i, &mini_i, &quit_i],
                    ) {
                        let tray_state = canvas_win_setup.clone();
                        let tray_state_click = canvas_win_setup.clone();
                        let mut builder = TrayIconBuilder::with_id("vvault-tray")
                            .menu(&menu)
                            .tooltip("Visionary Vault")
                            .on_menu_event(move |app_h, ev| match ev.id.as_ref() {
                                "tray_restore_input" => {
                                    tray_state.clear_all_click_through(app_h, "tray_menu");
                                }
                                "tray_reset_opacity" => {
                                    tray_state.reset_all_opacity(app_h);
                                }
                                "tray_show_main" => {
                                    tray_state.clear_all_click_through(app_h, "tray_show");
                                    if let Some(w) = app_h.get_webview_window("main") {
                                        let _ = w.show();
                                        let _ = w.unminimize();
                                        let _ = w.set_focus();
                                    }
                                }
                                "tray_open_mini" => {
                                    let ah = app_h.clone();
                                    tauri::async_runtime::spawn(async move {
                                        let _ = vvault_open_canvas_window(ah, None, None).await;
                                    });
                                }
                                "tray_quit" => {
                                    app_h.exit(0);
                                }
                                _ => {}
                            })
                            .on_tray_icon_event(move |tray, ev| {
                                if let TrayIconEvent::Click {
                                    button: MouseButton::Left,
                                    button_state: MouseButtonState::Up,
                                    ..
                                } = ev
                                {
                                    let ah = tray.app_handle();
                                    if tray_state_click.any_click_through() {
                                        tray_state_click.clear_all_click_through(ah, "tray_click");
                                    } else if let Some(w) = ah.get_webview_window("main") {
                                        let _ = w.show();
                                        let _ = w.unminimize();
                                        let _ = w.set_focus();
                                    }
                                }
                            });
                        if let Some(icon) = app.default_window_icon().cloned() {
                            builder = builder.icon(icon);
                        }
                        let _ = builder.build(app);
                    }
                }
            }
            let notify_handle = app_handle.clone();
            vvault_core::brain_telemetry::set_status_notifier(Arc::new(move || {
                let _ = notify_handle.emit(
                    "vvault://brain-status",
                    json!({ "ts": now_epoch_ms() }),
                );
            }));
            let w_wake = watcher_wake();
            std::thread::spawn(move || {
                let mut watched_dir: Option<PathBuf> = None;
                let mut watched_roots_rev: u64 = ROOTS_REVISION.load(Ordering::Relaxed);
                let mut watcher: Option<VaultWatcher> = None;
                let mut dirty_roots: std::collections::HashSet<i64> =
                    std::collections::HashSet::new();
                let mut last_event_at: Option<Instant> = None;
                let mut last_emit_at = Instant::now() - Duration::from_secs(2);
                let mut last_wake_seq = w_wake.0.lock().map(|g| *g).unwrap_or(0);

                loop {
                    let cur_dir = watcher_vdir.read().ok().and_then(|g| g.clone());
                    let cur_rev = ROOTS_REVISION.load(Ordering::Relaxed);
                    if cur_dir != watched_dir || cur_rev != watched_roots_rev {
                        watched_dir = cur_dir.clone();
                        watched_roots_rev = cur_rev;
                        dirty_roots.clear();
                        last_event_at = None;
                        watcher = None;
                        if let Some(ref dir) = cur_dir {
                            if let Ok(db) = VaultDb::open_readonly_fast(dir) {
                                let mut raw_roots: Vec<(i64, PathBuf)> = db
                                    .reader
                                    .prepare(
                                        "SELECT id, abs_path FROM roots WHERE watch_enabled = 1",
                                    )
                                    .ok()
                                    .and_then(|mut s| {
                                        s.query_map([], |r| {
                                            Ok((
                                                r.get::<_, i64>(0)?,
                                                PathBuf::from(r.get::<_, String>(1)?),
                                            ))
                                        })
                                        .ok()
                                        .map(|it| it.filter_map(Result::ok).collect())
                                    })
                                    .unwrap_or_default();
                                // Deduplicate nested directories so OS watcher handles scale cleanly.
                                raw_roots.sort_by_key(|(_, p)| p.as_os_str().len());
                                let mut dedup: Vec<(i64, PathBuf)> = Vec::new();
                                for (rid, p) in raw_roots {
                                    if p.is_dir()
                                        && !dedup.iter().any(|(_, parent)| p.starts_with(parent))
                                    {
                                        dedup.push((rid, p));
                                    }
                                }
                                if !dedup.is_empty() {
                                    watcher = VaultWatcher::start_with_wake(&dedup, Some(Arc::clone(&w_wake))).ok();
                                }
                            }
                        }
                    }

                    if let Some(ref w) = watcher {
                        for ev in w.drain_events() {
                            if ev.root_id > 0 {
                                dirty_roots.insert(ev.root_id);
                                last_event_at = Some(Instant::now());
                            }
                        }
                    }

                    let quiet = last_event_at
                        .map(|t| t.elapsed() >= Duration::from_millis(1000))
                        .unwrap_or(false);
                    if quiet && !dirty_roots.is_empty() {
                        let scan_busy = watcher_scan.lock().map(|g| g.running).unwrap_or(true);
                        if !scan_busy {
                            if let Some(ref dir) = watched_dir {
                                let batch: Vec<i64> = dirty_roots.drain().collect();
                                last_event_at = None;
                                if let Ok(mut bg_db) = VaultDb::open(dir) {
                                    let mut changed = false;
                                    for rid in batch {
                                        if let Ok((out, _)) =
                                            scan_roots_with_progress(&mut bg_db, Some(rid), None)
                                        {
                                            let ins = out
                                                .get("inserted")
                                                .and_then(Value::as_u64)
                                                .unwrap_or(0);
                                            let upd = out
                                                .get("updated")
                                                .and_then(Value::as_u64)
                                                .unwrap_or(0);
                                            let rel = out
                                                .get("relinked")
                                                .and_then(Value::as_u64)
                                                .unwrap_or(0);
                                            let mis = out
                                                .get("missing")
                                                .and_then(Value::as_u64)
                                                .unwrap_or(0);
                                            if ins + upd + rel + mis > 0 {
                                                changed = true;
                                            }
                                        }
                                    }
                                    if changed && last_emit_at.elapsed() >= Duration::from_millis(500) {
                                        last_emit_at = Instant::now();
                                        vvault_core::idle_scheduler::mark_enrichment_dirty();
                                        let _ = app_handle.emit(
                                            "vvault://fs-sync",
                                            json!({ "changed": true }),
                                        );
                                    }
                                }
                            }
                        }
                    }

                    // Block with 0 idle CPU wakeups until notify, vault switch, or root change fires.
                    if let Ok(mut guard) = w_wake.0.lock() {
                        if *guard == last_wake_seq {
                            guard = if dirty_roots.is_empty() {
                                match w_wake.1.wait(guard) {
                                    Ok(g) => g,
                                    Err(e) => e.into_inner(),
                                }
                            } else {
                                match w_wake.1.wait_timeout(guard, Duration::from_millis(350)) {
                                    Ok((g, _)) => g,
                                    Err(e) => e.into_inner().0,
                                }
                            };
                        }
                        last_wake_seq = *guard;
                    }
                }
            });
            Ok(())
        })
        .manage(AppEngineState {
            dispatcher: shared_dispatcher,
            active_vault_dir,
            read_pool,
            dispatcher_lock_since,
            processed_messages: Arc::new(AtomicU64::new(0)),
            scan_status: scan_status_shared,
            idle_scheduler,
        })
        .register_asynchronous_uri_scheme_protocol("vault", move |_ctx, request, responder| {
            let method = request.method().clone();
            if method == tauri::http::Method::OPTIONS {
                responder.respond(build_empty_response(204));
                return;
            }

            let vdir_lock = Arc::clone(&protocol_vault_dir);
            let pool_lock = Arc::clone(&protocol_read_pool);
            let gen_handle_slot = Arc::clone(&proto_handle_slot);
            let uri = request.uri().clone();
            let range_hdr = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let Some((kind, entry_id, layer_idx)) = parse_vault_uri(&uri) else {
                responder.respond(build_empty_response(400));
                return;
            };

            let task = move || {
                let Some(vdir) = vdir_lock.read().ok().and_then(|g| g.clone()) else {
                    responder.respond(build_empty_response(404));
                    return;
                };

                match kind {
                    "thumb" => {
                        // Fast cache-only lookup: never block THUMB_SERVE_POOL on Shell/image decode.
                        let cached_path = with_pooled_reader(&pool_lock, &vdir, |db| {
                            resolve_thumb_cached_only_for_db(db, entry_id).map_err(|e| e.to_string())
                        })
                        .ok()
                        .flatten();

                        if let Some(path) = cached_path {
                            let Ok(bytes) = std::fs::read(&path) else {
                                responder.respond(build_empty_response(404));
                                return;
                            };
                            let len_str = bytes.len().to_string();
                            let resp = cors_response_builder(200)
                                .header("Content-Type", "image/webp")
                                .header("Content-Length", len_str)
                                .header("Cache-Control", "public, max-age=31536000, immutable")
                                .body(bytes)
                                .unwrap_or_else(|_| build_empty_response(500));
                            responder.respond(resp);
                            return;
                        }

                        // Cache miss: return 204 immediately and queue deduped background generation.
                        let should_spawn = thumb_in_flight()
                            .lock()
                            .map(|mut set| set.insert(entry_id))
                            .unwrap_or(false);
                        if should_spawn {
                            let gen_vdir = vdir.clone();
                            let gen_pool = Arc::clone(&pool_lock);
                            let gen_hslot = Arc::clone(&gen_handle_slot);
                            thumb_gen_pool().spawn(move || {
                                let thumb_res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                                    with_pooled_reader(&gen_pool, &gen_vdir, |db| {
                                        resolve_thumb_file_for_db(db, entry_id).map_err(|e| e.to_string())
                                    })
                                }));
                                if let Ok(mut set) = thumb_in_flight().lock() {
                                    set.remove(&entry_id);
                                }
                                match thumb_res {
                                    Ok(Ok(Some(_))) => {
                                        if let Ok(g) = gen_hslot.lock() {
                                            if let Some(ref handle) = *g {
                                                let _ = handle.emit(
                                                    "vvault://thumb-ready",
                                                    json!({ "entry_id": entry_id }),
                                                );
                                            }
                                        }
                                    }
                                    Ok(Err(err)) => {
                                        log_perf_event("thumb_gen_error", &format!("entry_id={entry_id}: {err}"), 0);
                                    }
                                    Err(payload) => {
                                        let msg = format_panic_payload(payload.as_ref());
                                        write_crash_report(
                                            "thumb_gen_panic",
                                            &format!("entry_id={entry_id}: {msg}"),
                                            None,
                                            std::thread::current().name(),
                                            "",
                                        );
                                    }
                                    _ => {}
                                }
                            });
                        }
                        let resp = cors_response_builder(204)
                            .header("Cache-Control", "no-store")
                            .body(Vec::new())
                            .unwrap_or_else(|_| build_empty_response(204));
                        responder.respond(resp);
                    }
                    "design-preview" => {
                        let asset_info = with_pooled_reader(&pool_lock, &vdir, |db| {
                            resolve_asset_file_for_db(db, entry_id).map_err(|e| e.to_string())
                        })
                        .ok()
                        .flatten();
                        let Some((path, ext)) = asset_info else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        match render_design_preview_png(&path, &ext, 2048) {
                            Some(bytes) => {
                                let len_str = bytes.len().to_string();
                                let resp = cors_response_builder(200)
                                    .header("Content-Type", "image/png")
                                    .header("Content-Length", len_str)
                                    .header("Cache-Control", "private, max-age=300")
                                    .body(bytes)
                                    .unwrap_or_else(|_| build_empty_response(500));
                                responder.respond(resp);
                            }
                            None => responder.respond(build_empty_response(404)),
                        }
                    }
                    "psd-composite" => {
                        let asset_info = with_pooled_reader(&pool_lock, &vdir, |db| {
                            resolve_asset_file_for_db(db, entry_id).map_err(|e| e.to_string())
                        })
                        .ok()
                        .flatten();
                        let Some((path, _)) = asset_info else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        match render_psd_composite_png_with_craft(&path, 2048) {
                            Some(bytes) => {
                                let len_str = bytes.len().to_string();
                                let resp = cors_response_builder(200)
                                    .header("Content-Type", "image/png")
                                    .header("Content-Length", len_str)
                                    .header("Cache-Control", "private, max-age=300")
                                    .body(bytes)
                                    .unwrap_or_else(|_| build_empty_response(500));
                                responder.respond(resp);
                            }
                            None => responder.respond(build_empty_response(404)),
                        }
                    }
                    "psd-layer" => {
                        let Some(idx) = layer_idx else {
                            responder.respond(build_empty_response(400));
                            return;
                        };
                        let asset_info = with_pooled_reader(&pool_lock, &vdir, |db| {
                            resolve_asset_file_for_db(db, entry_id).map_err(|e| e.to_string())
                        })
                        .ok()
                        .flatten();
                        let Some((path, _)) = asset_info else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        match render_psd_layer_png_with_craft(&path, idx, 1600) {
                            Some(bytes) => {
                                let len_str = bytes.len().to_string();
                                let resp = cors_response_builder(200)
                                    .header("Content-Type", "image/png")
                                    .header("Content-Length", len_str)
                                    .header("Cache-Control", "private, max-age=300")
                                    .body(bytes)
                                    .unwrap_or_else(|_| build_empty_response(500));
                                responder.respond(resp);
                            }
                            None => responder.respond(build_empty_response(204)),
                        }
                    }
                    "asset" => {
                        let asset_info = with_pooled_reader(&pool_lock, &vdir, |db| {
                            resolve_asset_file_for_db(db, entry_id).map_err(|e| e.to_string())
                        })
                        .ok()
                        .flatten();
                        let Some((path, ext)) = asset_info else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        let Ok(mut meta) = std::fs::metadata(&path) else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        if is_cloud_placeholder(&meta) {
                            let provider = detect_provider(&path);
                            let timeout =
                                Duration::from_secs(DEFAULT_HYDRATION_TIMEOUT_SECS);
                            match hydrate_path_with_timeout(&path, timeout) {
                                Ok(outcome) if outcome.is_available() => {
                                    match std::fs::metadata(&path) {
                                        Ok(updated) => meta = updated,
                                        Err(_) => {
                                            responder.respond(build_empty_response(404));
                                            return;
                                        }
                                    }
                                }
                                Ok(outcome) => {
                                    let mut builder = cors_response_builder(204)
                                        .header("Cache-Control", "no-store")
                                        .header("X-VVault-Cloud-Offline", "1")
                                        .header("X-VVault-Cloud-Provider", provider.id());
                                    if outcome == HydrateOutcome::TimedOut {
                                        builder =
                                            builder.header("X-VVault-Cloud-Timed-Out", "1");
                                    }
                                    let resp = builder
                                        .body(Vec::new())
                                        .unwrap_or_else(|_| build_empty_response(204));
                                    responder.respond(resp);
                                    return;
                                }
                                Err(_) => {
                                    responder.respond(build_empty_response(404));
                                    return;
                                }
                            }
                        }
                        let total = meta.len();
                        let mime = mime_type_for_ext(&ext);

                        if method == tauri::http::Method::HEAD {
                            let resp = cors_response_builder(200)
                                .header("Content-Type", mime)
                                .header("Content-Length", total.to_string())
                                .header("Accept-Ranges", "bytes")
                                .header("Cache-Control", "private, max-age=300")
                                .body(Vec::new())
                                .unwrap_or_else(|_| build_empty_response(500));
                            responder.respond(resp);
                            return;
                        }

                        if let Some(hdr) = range_hdr {
                            if let Some(br) = parse_http_range(&hdr, total, MAX_OPEN_RANGE_CHUNK) {
                                if let Ok(bytes) = read_file_range(&path, br) {
                                    let cr = format!("bytes {}-{}/{}", br.start, br.end, br.total);
                                    let len_str = bytes.len().to_string();
                                    let resp = cors_response_builder(206)
                                        .header("Content-Type", mime)
                                        .header("Accept-Ranges", "bytes")
                                        .header("Content-Range", cr)
                                        .header("Content-Length", len_str)
                                        .header("Cache-Control", "private, max-age=300")
                                        .body(bytes)
                                        .unwrap_or_else(|_| build_empty_response(500));
                                    responder.respond(resp);
                                    return;
                                }
                            }
                            responder.respond(build_empty_response(416));
                            return;
                        }

                        // Guard ASSET_POOL RAM for large non-ranged media requests (>8 MB).
                        if total > MAX_BUFFERED_ASSET_BYTES
                            && (mime.starts_with("video/") || mime.starts_with("audio/"))
                        {
                            let br = vvault_core::ByteRange {
                                start: 0,
                                end: MAX_OPEN_RANGE_CHUNK.min(total.saturating_sub(1)),
                                total,
                            };
                            if let Ok(bytes) = read_file_range(&path, br) {
                                let cr = format!("bytes {}-{}/{}", br.start, br.end, br.total);
                                let len_str = bytes.len().to_string();
                                let resp = cors_response_builder(206)
                                    .header("Content-Type", mime)
                                    .header("Accept-Ranges", "bytes")
                                    .header("Content-Range", cr)
                                    .header("Content-Length", len_str)
                                    .header("Cache-Control", "private, max-age=300")
                                    .body(bytes)
                                    .unwrap_or_else(|_| build_empty_response(500));
                                responder.respond(resp);
                                return;
                            }
                        }

                        let Ok(bytes) = std::fs::read(&path) else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        let len_str = bytes.len().to_string();
                        let resp = cors_response_builder(200)
                            .header("Content-Type", mime)
                            .header("Accept-Ranges", "bytes")
                            .header("Content-Length", len_str)
                            .header("Cache-Control", "private, max-age=300")
                            .body(bytes)
                            .unwrap_or_else(|_| build_empty_response(500));
                        responder.respond(resp);
                    }
                    _ => responder.respond(build_empty_response(404)),
                }
            };

            if kind == "thumb" {
                thumb_serve_pool().spawn(task);
            } else {
                asset_pool().spawn(task);
            }
        })
        .invoke_handler(tauri::generate_handler![
            vvault_dispatch,
            vvault_query,
            vvault_bootstrap,
            vvault_ops,
            vvault_reveal_in_os,
            vvault_reveal_targets,
            vvault_reveal_path,
            vvault_restore_to_last_path,
            vvault_start_os_drag,
            vvault_binary_query,
            vvault_open_in_os,
            vvault_open_external_url,
            vvault_write_text_file,
            vvault_scan_async,
            vvault_scan_status,
            vvault_log_crash,
            vvault_get_last_crash,
            vvault_clear_last_crash,
            vvault_open_crash_log,
            vvault_privacy_status,
            vvault_privacy_set,
            vvault_privacy_capture,
            vvault_privacy_queue,
            vvault_privacy_send,
            vvault_privacy_clear_queue,
            vvault_privacy_dismiss_reminder,
            vvault_ai_secret_set,
            vvault_ai_secret_delete,
            vvault_ai_secret_status,
            vvault_export_entries,
            vvault_check_update,
            vvault_list_releases,
            vvault_download_install_update,
            vvault_open_canvas_window,
            vvault_canvas_set_opacity,
            vvault_canvas_set_always_on_top,
            vvault_canvas_list_windows,
            vvault_canvas_set_pin_target,
            vvault_canvas_set_click_through,
            vvault_canvas_restore_all_input,
            vvault_canvas_set_overlay_only,
            vvault_canvas_set_window_pos,
            vvault_canvas_get_window_pos,
            vvault_canvas_send_entries,
            copy_files_to_os_clipboard
        ])
        .build(tauri::generate_context!())
        .expect("error while building Visionary Vault Tauri application")
        .run(|_app, event| {
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                write_session_heartbeat(true);
            }
        });
}
