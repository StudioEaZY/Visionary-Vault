use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use vvault_core::{parse_dot_op, Dispatcher, ParsedOp};

static APP_DATA_LOCK: Mutex<()> = Mutex::new(());

struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("{prefix}_{nanos}_{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: Value) -> Value {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(message) => {
            dispatcher.dispatch(message).expect("dispatch should succeed").payload
        }
        ParsedOp::Query(query) => dispatcher.query(query).expect("query should succeed"),
    }
}

fn read_http_request(stream: &mut TcpStream) -> (String, String, String, String) {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut header_end = None;
    while header_end.is_none() {
        let read = stream.read(&mut chunk).unwrap();
        assert!(read > 0, "client closed before sending headers");
        buffer.extend_from_slice(&chunk[..read]);
        header_end = buffer.windows(4).position(|window| window == b"\r\n\r\n");
    }
    let header_end = header_end.unwrap();
    let headers = String::from_utf8_lossy(&buffer[..header_end]).to_string();
    let mut lines = headers.lines();
    let request_line = lines.next().unwrap_or("").to_string();
    let mut authorization = String::new();
    let mut content_length = 0usize;
    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("authorization") {
                authorization = value.trim().to_string();
            }
            if name.eq_ignore_ascii_case("content-length") {
                content_length = value.trim().parse().unwrap_or(0);
            }
        }
    }
    let body_start = header_end + 4;
    while buffer.len() < body_start + content_length {
        let read = stream.read(&mut chunk).unwrap();
        assert!(read > 0, "client closed before sending the body");
        buffer.extend_from_slice(&chunk[..read]);
    }
    let body = String::from_utf8_lossy(&buffer[body_start..body_start + content_length]).to_string();
    (request_line, authorization, headers, body)
}

#[test]
fn openai_compatible_provider_routes_and_keeps_keys_out_of_status() {
    let _app_data_guard = APP_DATA_LOCK.lock().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let observed = Arc::new(Mutex::new(Vec::new()));
    let observed_for_server = Arc::clone(&observed);
    let server = thread::spawn(move || {
        for _ in 0..2 {
            let (mut stream, _) = listener.accept().unwrap();
            let (request_line, authorization, _, body) = read_http_request(&mut stream);
            observed_for_server.lock().unwrap().push(json!({
                "request": request_line,
                "authorization": authorization,
                "body": body,
            }));
            let response = if request_line.starts_with("GET /v1/models") {
                json!({ "data": [{ "id": "mock-model" }] }).to_string()
            } else if request_line.starts_with("POST /v1/chat/completions") {
                json!({
                    "choices": [{
                        "message": {
                            "role": "assistant",
                            "content": "{\"description\":\"Provider-backed description\"}"
                        }
                    }]
                })
                .to_string()
            } else {
                json!({ "error": "unexpected request" }).to_string()
            };
            let status = if response.contains("unexpected request") {
                "400 Bad Request"
            } else {
                "200 OK"
            };
            let message = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
                response.len()
            );
            stream.write_all(message.as_bytes()).unwrap();
        }
    });

    let env_name = format!("VVAULT_TEST_AI_KEY_{}", std::process::id());
    std::env::set_var(&env_name, "test-key");
    let vault_tmp = TempDir::new("vvault_ai_provider");
    std::env::set_var("VVAULT_APP_DATA_DIR", vault_tmp.0.join("appdata"));
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "AI Provider Vault" }),
    );
    let entry = call_op(
        &mut dispatcher,
        "entry.create_virtual",
        json!({ "title": "Campaign Brief", "file_type": "md", "note": "A mock note for AI." }),
    );
    let entry_id = entry["entry_id"].as_i64().unwrap();
    call_op(
        &mut dispatcher,
        "settings.set",
        json!({
            "key": "ai.config",
            "value": {
                "providers": [{
                    "id": "mock",
                    "label": "Mock Provider",
                    "protocol": "openai_compatible",
                    "base_url": format!("http://{}", address),
                    "api_key_ref": format!("env:{env_name}"),
                    "headers": {},
                    "models": [{ "id": "mock-model", "capabilities": ["chat", "vision"] }],
                    "enabled": true,
                    "chat_path": "v1/chat/completions",
                    "models_path": "v1/models"
                }],
                "routing": {
                    "chat": { "provider_id": "mock", "model": "mock-model" },
                    "vision": { "provider_id": "mock", "model": "mock-model" }
                },
                "personalization": false
            }
        }),
    );

    let test = call_op(&mut dispatcher, "ai.test_provider", json!({ "provider_id": "mock" }));
    assert_eq!(test["ok"], json!(true));
    assert_eq!(test["models"][0], json!("mock-model"));

    let status = call_op(&mut dispatcher, "ai.status", json!({}));
    assert_eq!(status["configured"], json!(true));
    assert_eq!(status["providers"][0]["key_present"], json!(true));
    assert_eq!(status["providers"][0]["api_key_ref"], json!(format!("env:{env_name}")));
    assert!(!status.to_string().contains("test-key"));

    let description = call_op(
        &mut dispatcher,
        "ai.describe_entry",
        json!({ "entry_id": entry_id }),
    );
    assert_eq!(description["description"], json!("Provider-backed description"));
    assert_eq!(description["engine"], json!("openai-compatible"));
    assert_eq!(description["provider_id"], json!("mock"));
    assert_eq!(description["model"], json!("mock-model"));

    server.join().unwrap();
    let observed = observed.lock().unwrap();
    assert_eq!(observed.len(), 2);
    assert_eq!(observed[0]["request"], json!("GET /v1/models HTTP/1.1"));
    assert_eq!(observed[0]["authorization"], json!("Bearer test-key"));
    assert_eq!(observed[1]["request"], json!("POST /v1/chat/completions HTTP/1.1"));
    assert_eq!(observed[1]["authorization"], json!("Bearer test-key"));
    let sent: Value = serde_json::from_str(observed[1]["body"].as_str().unwrap()).unwrap();
    assert_eq!(sent["model"], json!("mock-model"));
    assert!(sent["messages"][1]["content"].as_str().unwrap().contains("Campaign Brief"));

    std::env::remove_var(env_name);
}

#[test]
fn inline_provider_probe_lists_models_before_saving() {
    let _app_data_guard = APP_DATA_LOCK.lock().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (request_line, authorization, _, _) = read_http_request(&mut stream);
        assert_eq!(request_line, "GET /v1/models HTTP/1.1");
        assert_eq!(authorization, "Bearer inline-test-key");
        let response = json!({ "data": [{ "id": "deepseek-flash" }, { "id": "deepseek-v4-pro" }] })
            .to_string();
        let message = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
            response.len()
        );
        stream.write_all(message.as_bytes()).unwrap();
    });

    let env_name = format!("VVAULT_TEST_AI_INLINE_KEY_{}", std::process::id());
    std::env::set_var(&env_name, "inline-test-key");
    let vault_tmp = TempDir::new("vvault_ai_inline_probe");
    std::env::set_var("VVAULT_APP_DATA_DIR", vault_tmp.0.join("appdata"));
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "AI Probe Vault" }),
    );
    let result = call_op(
        &mut dispatcher,
        "ai.test_provider",
        json!({
            "provider_id": "deepseek-probe",
            "base_url": format!("http://{}", address),
            "api_key_ref": format!("env:{env_name}"),
            "models_path": "v1/models"
        }),
    );
    assert_eq!(result["ok"], json!(true));
    assert_eq!(result["models"][0], json!("deepseek-flash"));
    assert_eq!(result["models"][1], json!("deepseek-v4-pro"));
    server.join().unwrap();
    std::env::remove_var(env_name);
}

#[test]
fn ai_emmet_from_prompt_returns_validated_expression() {
    let _app_data_guard = APP_DATA_LOCK.lock().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let (request_line, _, _, body) = read_http_request(&mut stream);
        assert_eq!(request_line, "POST /v1/chat/completions HTTP/1.1");
        assert!(body.contains("six scene folders"));
        let content = json!({ "emmet": "Scenes>Scene$$*6>(Refs+Renders+Comps)" }).to_string();
        let response = json!({
            "choices": [{
                "message": {
                    "role": "assistant",
                    "content": content
                }
            }]
        })
        .to_string();
        let message = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
            response.len()
        );
        stream.write_all(message.as_bytes()).unwrap();
    });

    let env_name = format!("VVAULT_TEST_AI_EMMET_KEY_{}", std::process::id());
    std::env::set_var(&env_name, "emmet-test-key");
    let vault_tmp = TempDir::new("vvault_ai_emmet");
    std::env::set_var("VVAULT_APP_DATA_DIR", vault_tmp.0.join("appdata"));
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "AI Emmet Vault" }),
    );
    call_op(
        &mut dispatcher,
        "settings.set",
        json!({
            "key": "ai.config",
            "value": {
                "providers": [{
                    "id": "mock-emmet",
                    "label": "Mock Emmet Provider",
                    "protocol": "openai_compatible",
                    "base_url": format!("http://{}", address),
                    "api_key_ref": format!("env:{env_name}"),
                    "headers": {},
                    "models": [{ "id": "mock-model", "capabilities": ["chat"] }],
                    "enabled": true,
                    "chat_path": "v1/chat/completions",
                    "models_path": "v1/models"
                }],
                "routing": {
                    "chat": { "provider_id": "mock-emmet", "model": "mock-model" },
                    "vision": { "provider_id": "mock-emmet", "model": "mock-model" }
                },
                "personalization": false
            }
        }),
    );
    let result = call_op(
        &mut dispatcher,
        "ai.emmet_from_prompt",
        json!({ "prompt": "six scene folders with refs, renders, and comps" }),
    );
    assert_eq!(
        result["emmet"],
        json!("Scenes>Scene$$*6>(Refs+Renders+Comps)")
    );
    assert_eq!(result["analysis"]["total_count"], json!(25));
    server.join().unwrap();
    std::env::remove_var(env_name);
}
