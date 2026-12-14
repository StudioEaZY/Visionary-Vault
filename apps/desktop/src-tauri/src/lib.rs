use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{http::Response, Emitter, State};
use vvault_core::{
    mime_type_for_ext, op_catalog, parse_dot_op, parse_http_range, query_vault_dir,
    read_file_range, resolve_asset_file_for_dir, resolve_thumb_file_for_dir,
    scan_roots_with_progress, Dispatcher, OpSpec, ParsedOp, ScanProgressEvent, VaultDb,
};

const MAX_OPEN_RANGE_CHUNK: u64 = 4 * 1024 * 1024;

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
        Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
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
fn vvault_scan_status(state: State<'_, AppEngineState>) -> ScanJobStatus {
    state
        .scan_status
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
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

fn build_empty_response(status: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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
            let vdir_lock = Arc::clone(&protocol_vault_dir);
            let uri = request.uri().clone();
            let range_hdr = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);

            std::thread::spawn(move || {
                let Some((kind, entry_id)) = parse_vault_uri(&uri) else {
                    responder.respond(build_empty_response(400));
                    return;
                };
                let Some(vdir) = vdir_lock.read().ok().and_then(|g| g.clone()) else {
                    responder.respond(build_empty_response(404));
                    return;
                };

                match kind {
                    "thumb" => {
                        let thumb_path = resolve_thumb_file_for_dir(&vdir, entry_id)
                            .ok()
                            .flatten();
                        let Some(path) = thumb_path else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        let Ok(bytes) = std::fs::read(&path) else {
                            responder.respond(build_empty_response(404));
                            return;
                        };
                        let resp = Response::builder()
                            .status(200)
                            .header("Content-Type", "image/webp")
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

                        if let Some(hdr) = range_hdr {
                            if let Some(br) = parse_http_range(&hdr, total, MAX_OPEN_RANGE_CHUNK) {
                                if let Ok(bytes) = read_file_range(&path, br) {
                                    let cr = format!("bytes {}-{}/{}", br.start, br.end, br.total);
                                    let resp = Response::builder()
                                        .status(206)
                                        .header("Content-Type", mime)
                                        .header("Accept-Ranges", "bytes")
                                        .header("Content-Range", cr)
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
                        let resp = Response::builder()
                            .status(200)
                            .header("Content-Type", mime)
                            .header("Accept-Ranges", "bytes")
                            .body(bytes)
                            .unwrap_or_else(|_| build_empty_response(500));
                        responder.respond(resp);
                    }
                    _ => responder.respond(build_empty_response(404)),
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            vvault_dispatch,
            vvault_query,
            vvault_ops,
            vvault_reveal_in_os,
            vvault_scan_async,
            vvault_scan_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running Visionary Vault Tauri application");
}
