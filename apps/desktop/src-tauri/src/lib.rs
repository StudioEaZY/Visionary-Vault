use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{http::Response, Emitter, State};
use vvault_core::{
    ai_secret_status, delete_ai_secret, mime_type_for_ext, op_catalog, parse_dot_op,
    parse_http_range, query_vault_dir, read_file_range, resolve_asset_file_for_dir,
    resolve_thumb_file_for_dir, scan_roots_with_progress, set_ai_secret, Dispatcher, EntryQuery,
    OpSpec, ParsedOp, ScanProgressEvent, VaultDb, VaultQuery,
};

const MAX_OPEN_RANGE_CHUNK: u64 = 2 * 1024 * 1024;

static THUMB_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();
static ASSET_POOL: OnceLock<rayon::ThreadPool> = OnceLock::new();

fn crash_logs_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|h| PathBuf::from(h).join(".vvault"))
        })
        .unwrap_or_else(|| PathBuf::from("."));
    if base
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|n| n == ".vvault")
    {
        base.join("logs")
    } else {
        base.join("vVault").join("logs")
    }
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

fn format_panic_payload(payload: &(dyn std::any::Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "non-string panic payload".to_string()
    }
}

fn thumb_pool() -> &'static rayon::ThreadPool {
    THUMB_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(4)
            .thread_name(|i| format!("vvault-thumb-{i}"))
            .build()
            .expect("thumb pool")
    })
}

fn asset_pool() -> &'static rayon::ThreadPool {
    ASSET_POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(8)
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

struct AppEngineState {
    dispatcher: Arc<Mutex<Dispatcher>>,
    active_vault_dir: Arc<RwLock<Option<PathBuf>>>,
    processed_messages: Arc<AtomicU64>,
    scan_status: Arc<Mutex<ScanJobStatus>>,
}

#[tauri::command]
async fn vvault_dispatch(
    state: State<'_, AppEngineState>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let dispatcher = Arc::clone(&state.dispatcher);
    let active_vault_dir = Arc::clone(&state.active_vault_dir);
    let processed_messages = Arc::clone(&state.processed_messages);

    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = dispatcher
            .lock()
            .map_err(|_| "dispatcher mutex poisoned".to_string())?;
        let parsed = parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())?;
        match parsed {
            ParsedOp::Message(msg) => {
                let outcome = guard.dispatch(msg).map_err(|e| e.to_string())?;
                if let Ok(mut vd) = active_vault_dir.write() {
                    *vd = guard.vault_dir().map(PathBuf::from);
                }
                processed_messages.store(guard.processed_messages(), Ordering::Relaxed);
                serde_json::to_value(outcome).map_err(|e| e.to_string())
            }
            ParsedOp::Query(_) => Err(format!("op '{op}' is a read query; call vvault_query")),
        }
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
async fn vvault_query(
    state: State<'_, AppEngineState>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone();
    let seq = state.processed_messages.load(Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        match parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())? {
            ParsedOp::Query(q) => query_vault_dir(vdir.as_deref(), seq, q).map_err(|e| e.to_string()),
            ParsedOp::Message(_) => {
                Err(format!("op '{op}' is a mutation message; call vvault_dispatch"))
            }
        }
    })
    .await
    .map_err(|e| format!("task join error: {e}"))?
}

#[tauri::command]
fn vvault_ops() -> Vec<OpSpec> {
    op_catalog()
}

#[tauri::command]
async fn vvault_reveal_in_os(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<(), String> {
    let vdir = state
        .active_vault_dir
        .read()
        .map_err(|_| "vault dir lock poisoned".to_string())?
        .clone()
        .ok_or_else(|| "no vault is currently open".to_string())?;

    let path = tauri::async_runtime::spawn_blocking(move || {
        resolve_asset_file_for_dir(&vdir, entry_id)
            .map_err(|e| e.to_string())?
            .map(|(p, _)| p)
            .ok_or_else(|| format!("entry {entry_id} has no physical file on disk"))
    })
    .await
    .map_err(|e| format!("task join error: {e}"))??;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", &path.to_string_lossy()])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = path.parent().unwrap_or(&path);
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn vvault_open_in_os(
    state: State<'_, AppEngineState>,
    entry_id: i64,
) -> Result<(), String> {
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
        OpenTarget::File(p) => p.to_string_lossy().to_string(),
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
fn vvault_scan_status(state: State<'_, AppEngineState>) -> ScanJobStatus {
    state
        .scan_status
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn vvault_log_crash(source: String, message: String, stack: Option<String>) -> Result<(), String> {
    let thread = std::thread::current().name().map(str::to_string);
    write_crash_report(
        &source,
        &message,
        None,
        thread.as_deref(),
        stack.as_deref().unwrap_or(""),
    );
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
        let outcome = (|| -> Result<Value, String> {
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
        })();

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

/// Parses both `vault://thumb/<id>` (host="thumb", path="/<id>")
/// and Windows WebView2 `http://vault.localhost/thumb/<id>` (host="vault.localhost", path="/thumb/<id>").
fn parse_vault_uri(uri: &tauri::http::Uri) -> Option<(&'static str, i64)> {
    let host = uri.host().unwrap_or("");
    let raw_path = uri.path().trim_matches('/');
    if host == "thumb" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("thumb", id));
    }
    if host == "asset" {
        let id = raw_path.split('/').next()?.parse::<i64>().ok()?;
        return Some(("asset", id));
    }
    let mut parts = raw_path.split('/');
    match (parts.next(), parts.next()) {
        (Some("thumb"), Some(id_str)) => id_str.parse::<i64>().ok().map(|id| ("thumb", id)),
        (Some("asset"), Some(id_str)) => id_str.parse::<i64>().ok().map(|id| ("asset", id)),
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
    let protocol_vault_dir = Arc::clone(&active_vault_dir);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppEngineState {
            dispatcher: shared_dispatcher,
            active_vault_dir,
            processed_messages: Arc::new(AtomicU64::new(0)),
            scan_status: Arc::new(Mutex::new(ScanJobStatus::default())),
        })
        .register_asynchronous_uri_scheme_protocol("vault", move |_ctx, request, responder| {
            let method = request.method().clone();
            if method == tauri::http::Method::OPTIONS {
                responder.respond(build_empty_response(204));
                return;
            }

            let vdir_lock = Arc::clone(&protocol_vault_dir);
            let uri = request.uri().clone();
            let range_hdr = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let Some((kind, entry_id)) = parse_vault_uri(&uri) else {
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
                        let thumb_res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                            resolve_thumb_file_for_dir(&vdir, entry_id)
                        }));
                        let thumb_path = match thumb_res {
                            Ok(Ok(p)) => p,
                            Ok(Err(_)) => None,
                            Err(payload) => {
                                let msg = format_panic_payload(payload.as_ref());
                                write_crash_report(
                                    "thumb_protocol_panic",
                                    &format!("entry_id={entry_id}: {msg}"),
                                    None,
                                    std::thread::current().name(),
                                    "",
                                );
                                None
                            }
                        };
                        let Some(path) = thumb_path else {
                            let resp = cors_response_builder(204)
                                .header("Cache-Control", "no-store")
                                .body(Vec::new())
                                .unwrap_or_else(|_| build_empty_response(204));
                            responder.respond(resp);
                            return;
                        };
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
                    }
                    "asset" => {
                        let asset_info = resolve_asset_file_for_dir(&vdir, entry_id)
                            .ok()
                            .flatten();
                        let Some((path, ext)) = asset_info else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        let Ok(meta) = std::fs::metadata(&path) else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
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
                thumb_pool().spawn(task);
            } else {
                asset_pool().spawn(task);
            }
        })
        .invoke_handler(tauri::generate_handler![
            vvault_dispatch,
            vvault_query,
            vvault_ops,
            vvault_reveal_in_os,
            vvault_open_in_os,
            vvault_scan_async,
            vvault_scan_status,
            vvault_log_crash,
            vvault_get_last_crash,
            vvault_clear_last_crash,
            vvault_open_crash_log,
            vvault_ai_secret_set,
            vvault_ai_secret_delete,
            vvault_ai_secret_status,
            vvault_export_entries
        ])
        .run(tauri::generate_context!())
        .expect("error while running Visionary Vault Tauri application");
}
