use std::process::Command;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::{http::Response, Emitter, State};
use vvault_core::{
    mime_type_for_ext, op_catalog, parse_dot_op, parse_http_range, read_file_range, Dispatcher,
    OpSpec, ParsedOp, RootAction, VaultMessage,
};

const MAX_OPEN_RANGE_CHUNK: u64 = 4 * 1024 * 1024;

struct AppEngineState {
    dispatcher: Arc<Mutex<Dispatcher>>,
}

#[tauri::command]
fn vvault_dispatch(
    state: State<'_, AppEngineState>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let mut guard = state
        .dispatcher
        .lock()
        .map_err(|_| "dispatcher mutex poisoned".to_string())?;
    match parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())? {
        ParsedOp::Message(msg) => {
            let outcome = guard.dispatch(msg).map_err(|e| e.to_string())?;
            serde_json::to_value(outcome).map_err(|e| e.to_string())
        }
        ParsedOp::Query(_) => Err(format!("op '{op}' is a read query; call vvault_query")),
    }
}

#[tauri::command]
fn vvault_query(
    state: State<'_, AppEngineState>,
    op: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let guard = state
        .dispatcher
        .lock()
        .map_err(|_| "dispatcher mutex poisoned".to_string())?;
    match parse_dot_op(&op, params.unwrap_or(Value::Null)).map_err(|e| e.to_string())? {
        ParsedOp::Query(q) => guard.query(q).map_err(|e| e.to_string()),
        ParsedOp::Message(_) => Err(format!("op '{op}' is a mutation message; call vvault_dispatch")),
    }
}

#[tauri::command]
fn vvault_ops() -> Vec<OpSpec> {
    op_catalog()
}

#[tauri::command]
fn vvault_reveal_in_os(state: State<'_, AppEngineState>, entry_id: i64) -> Result<(), String> {
    let guard = state
        .dispatcher
        .lock()
        .map_err(|_| "dispatcher mutex poisoned".to_string())?;
    let (path, _) = guard
        .resolve_asset_file(entry_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("entry {entry_id} has no physical file on disk"))?;
    drop(guard);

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
fn vvault_scan_async(
    app: tauri::AppHandle,
    state: State<'_, AppEngineState>,
    root_id: Option<i64>,
) -> Result<(), String> {
    let engine = Arc::clone(&state.dispatcher);
    std::thread::spawn(move || {
        let _ = app.emit(
            "vvault://scan-progress",
            json!({ "phase": "started", "root_id": root_id }),
        );
        let outcome = {
            match engine.lock() {
                Ok(mut guard) => guard
                    .dispatch(VaultMessage::Root(RootAction::Scan { root_id }))
                    .map_err(|e| e.to_string()),
                Err(_) => Err("dispatcher mutex poisoned".to_string()),
            }
        };
        match outcome {
            Ok(out) => {
                let _ = app.emit(
                    "vvault://scan-progress",
                    json!({
                        "phase": "completed",
                        "root_id": root_id,
                        "outcome": out,
                    }),
                );
            }
            Err(err) => {
                let _ = app.emit(
                    "vvault://scan-progress",
                    json!({
                        "phase": "error",
                        "root_id": root_id,
                        "error": err,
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
    let protocol_engine = Arc::clone(&shared_dispatcher);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppEngineState {
            dispatcher: shared_dispatcher,
        })
        .register_asynchronous_uri_scheme_protocol("vault", move |_ctx, request, responder| {
            let engine = Arc::clone(&protocol_engine);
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

                match kind {
                    "thumb" => {
                        let thumb_path = engine
                            .lock()
                            .ok()
                            .and_then(|d| d.resolve_thumb_file(entry_id).ok())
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
                        let asset_info = engine
                            .lock()
                            .ok()
                            .and_then(|d| d.resolve_asset_file(entry_id).ok())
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
            vvault_scan_async
        ])
        .run(tauri::generate_context!())
        .expect("error while running Visionary Vault Tauri application");
}
