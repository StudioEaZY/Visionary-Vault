use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{http::Response, State};
use vvault_core::{op_catalog, parse_dot_op, Dispatcher, OpSpec, ParsedOp};

struct AppEngineState {
    dispatcher: Mutex<Dispatcher>,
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppEngineState {
            dispatcher: Mutex::new(Dispatcher::new()),
        })
        .register_asynchronous_uri_scheme_protocol("vault", |_ctx, request, responder| {
            let uri = request.uri().to_string();
            let body = json!({
                "ok": true,
                "protocol": "vault://",
                "uri": uri,
                "phase": 0
            })
            .to_string()
            .into_bytes();

            let resp = Response::builder()
                .status(200)
                .header("Content-Type", "application/json")
                .body(body)
                .unwrap_or_else(|_| Response::new(Vec::new()));
            responder.respond(resp);
        })
        .invoke_handler(tauri::generate_handler![
            vvault_dispatch,
            vvault_query,
            vvault_ops
        ])
        .run(tauri::generate_context!())
        .expect("error while running Visionary Vault Tauri application");
}
