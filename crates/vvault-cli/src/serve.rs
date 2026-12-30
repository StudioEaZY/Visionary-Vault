use std::fs::File;
use std::io::{Cursor, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use anyhow::Result;
use serde::Serialize;
use serde_json::{json, Value};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};
use vvault_core::{
    cloud_hydration::{hydrate_path_with_timeout, DEFAULT_HYDRATION_TIMEOUT_SECS},
    fs_engine::is_cloud_placeholder,
    mime_type_for_ext, op_catalog, parse_dot_op, parse_http_range, query_vault_dir,
    read_file_range, resolve_asset_file_for_dir, resolve_thumb_file_for_dir,
    scan_roots_with_progress, Dispatcher, ParsedOp, ScanProgressEvent, VaultDb,
};

const MAX_OPEN_RANGE_CHUNK: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Default)]
struct ServeScanStatus {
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

struct ServeContext {
    dispatcher: Arc<Mutex<Dispatcher>>,
    active_vault_dir: Arc<RwLock<Option<PathBuf>>>,
    processed_messages: Arc<AtomicU64>,
    scan_status: Arc<Mutex<ServeScanStatus>>,
    web_dir: Option<PathBuf>,
}

impl ServeContext {
    fn new(dispatcher: Dispatcher, web_dir: Option<PathBuf>) -> Self {
        let initial_dir = dispatcher.vault_dir().map(PathBuf::from);
        let initial_seq = dispatcher.processed_messages();
        let canonical_web = web_dir.and_then(|p| std::fs::canonicalize(p).ok());
        Self {
            dispatcher: Arc::new(Mutex::new(dispatcher)),
            active_vault_dir: Arc::new(RwLock::new(initial_dir)),
            processed_messages: Arc::new(AtomicU64::new(initial_seq)),
            scan_status: Arc::new(Mutex::new(ServeScanStatus::default())),
            web_dir: canonical_web,
        }
    }

    fn current_vault_dir(&self) -> Option<PathBuf> {
        self.active_vault_dir.read().ok().and_then(|g| g.clone())
    }
}

pub fn run_http_server(
    dispatcher: Dispatcher,
    port: u16,
    web_dir: Option<PathBuf>,
) -> Result<()> {
    let addr = format!("127.0.0.1:{port}");
    let shared = Arc::new(ServeContext::new(dispatcher, web_dir));
    let server = Server::http(&addr).map_err(|e| anyhow::anyhow!("failed to bind {addr}: {e}"))?;

    let vault_open = shared.current_vault_dir().is_some();
    let web_enabled = shared.web_dir.is_some();
    let startup = json!({
        "status": "listening",
        "url": format!("http://{addr}"),
        "vault_open": vault_open,
        "web_enabled": web_enabled,
    });
    println!("{startup}");
    let _ = std::io::stdout().flush();

    for req in server.incoming_requests() {
        let engine = Arc::clone(&shared);
        std::thread::spawn(move || {
            handle_http_request(engine, req);
        });
    }
    Ok(())
}

fn cors_headers() -> Vec<Header> {
    vec![
        Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap(),
        Header::from_bytes(
            &b"Access-Control-Allow-Methods"[..],
            &b"GET, POST, OPTIONS"[..],
        )
        .unwrap(),
        Header::from_bytes(
            &b"Access-Control-Allow-Headers"[..],
            &b"Content-Type, Range"[..],
        )
        .unwrap(),
        Header::from_bytes(
            &b"Access-Control-Expose-Headers"[..],
            &b"Content-Range, Accept-Ranges, Content-Length"[..],
        )
        .unwrap(),
    ]
}

fn respond_json(req: Request, status: u16, body: &Value) {
    let bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let mut resp = Response::from_data(bytes).with_status_code(StatusCode(status));
    resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap());
    for h in cors_headers() {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn respond_empty(req: Request, status: u16) {
    let mut resp = Response::empty(StatusCode(status));
    for h in cors_headers() {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn read_json_body(req: &mut Request) -> Result<Value, String> {
    let mut raw = String::new();
    req.as_reader()
        .read_to_string(&mut raw)
        .map_err(|e| format!("failed to read request body: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str(&raw).map_err(|e| format!("invalid JSON body: {e}"))
}

fn handle_http_request(ctx: Arc<ServeContext>, mut req: Request) {
    if req.method() == &Method::Options {
        respond_empty(req, 204);
        return;
    }

    let raw_url = req.url().to_string();
    let path = raw_url.split('?').next().unwrap_or(&raw_url);

    match (req.method(), path) {
        (&Method::Get, "/api/health") => {
            respond_json(req, 200, &json!({ "ok": true, "mode": "vvault-serve" }));
        }
        (&Method::Get, "/api/ops") => {
            respond_json(req, 200, &json!(op_catalog()));
        }
        (&Method::Get, "/api/scan/status") => {
            let status = ctx
                .scan_status
                .lock()
                .map(|g| json!(*g))
                .unwrap_or_else(|_| json!({ "running": false }));
            respond_json(req, 200, &status);
        }
        (&Method::Post, "/api/scan/start") => {
            let body = read_json_body(&mut req).unwrap_or_else(|_| json!({}));
            let root_id = body.get("root_id").and_then(Value::as_i64);
            let Some(vdir) = ctx.current_vault_dir() else {
                respond_json(req, 400, &json!({ "error": "no vault is currently open" }));
                return;
            };
            {
                let Ok(mut st) = ctx.scan_status.lock() else {
                    respond_json(req, 500, &json!({ "error": "scan status lock poisoned" }));
                    return;
                };
                if st.running {
                    respond_json(req, 200, &json!({ "started": false, "already_running": true }));
                    return;
                }
                *st = ServeScanStatus {
                    running: true,
                    phase: "starting".into(),
                    root_id,
                    finished_seq: st.finished_seq,
                    ..Default::default()
                };
            }
            let scan_ctx = Arc::clone(&ctx.scan_status);
            std::thread::spawn(move || {
                let res = (|| -> std::result::Result<Value, String> {
                    let mut bg_db = VaultDb::open(&vdir).map_err(|e| e.to_string())?;
                    let mut cb = |ev: ScanProgressEvent| {
                        if let Ok(mut st) = scan_ctx.lock() {
                            st.phase = ev.phase;
                            st.root_id = ev.root_id;
                            st.processed = ev.processed;
                            st.total = ev.total;
                            st.inserted = ev.inserted;
                            st.updated = ev.updated;
                            st.relinked = ev.relinked;
                            st.missing = ev.missing;
                            st.ignored_junk = ev.ignored_junk;
                            st.eagle_libraries_detected = ev.eagle_libraries_detected;
                        }
                    };
                    let (payload, _) = scan_roots_with_progress(&mut bg_db, root_id, Some(&mut cb))
                        .map_err(|e| e.to_string())?;
                    Ok(payload)
                })();
                if let Ok(mut st) = scan_ctx.lock() {
                    st.running = false;
                    st.finished_seq = st.finished_seq.saturating_add(1);
                    match res {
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
                        Err(e) => {
                            st.phase = "error".into();
                            st.error = Some(e);
                        }
                    }
                }
            });
            respond_json(req, 200, &json!({ "started": true, "root_id": root_id }));
        }
        (&Method::Post, "/api/dispatch") => {
            let body = match read_json_body(&mut req) {
                Ok(v) => v,
                Err(msg) => {
                    respond_json(req, 400, &json!({ "error": msg }));
                    return;
                }
            };
            let op = body.get("op").and_then(Value::as_str).unwrap_or("").to_string();
            let params = body.get("params").cloned().unwrap_or(Value::Null);
            let parsed = match parse_dot_op(&op, params) {
                Ok(ParsedOp::Message(m)) => m,
                Ok(ParsedOp::Query(_)) => {
                    respond_json(
                        req,
                        400,
                        &json!({ "error": format!("op '{op}' is a query; call /api/query") }),
                    );
                    return;
                }
                Err(e) => {
                    respond_json(req, 400, &json!({ "error": e.to_string() }));
                    return;
                }
            };
            let res = match ctx.dispatcher.lock() {
                Ok(mut guard) => {
                    let out = guard.dispatch(parsed).map(|o| json!(o));
                    if let Ok(mut vd) = ctx.active_vault_dir.write() {
                        *vd = guard.vault_dir().map(PathBuf::from);
                    }
                    ctx.processed_messages
                        .store(guard.processed_messages(), Ordering::Relaxed);
                    out
                }
                Err(_) => {
                    respond_json(req, 500, &json!({ "error": "dispatcher mutex poisoned" }));
                    return;
                }
            };
            match res {
                Ok(v) => respond_json(req, 200, &v),
                Err(e) => respond_json(req, 400, &json!({ "error": e.to_string() })),
            }
        }
        (&Method::Post, "/api/query") => {
            let body = match read_json_body(&mut req) {
                Ok(v) => v,
                Err(msg) => {
                    respond_json(req, 400, &json!({ "error": msg }));
                    return;
                }
            };
            let op = body.get("op").and_then(Value::as_str).unwrap_or("").to_string();
            let params = body.get("params").cloned().unwrap_or(Value::Null);
            let parsed = match parse_dot_op(&op, params) {
                Ok(ParsedOp::Query(q)) => q,
                Ok(ParsedOp::Message(_)) => {
                    respond_json(
                        req,
                        400,
                        &json!({ "error": format!("op '{op}' is a mutation; call /api/dispatch") }),
                    );
                    return;
                }
                Err(e) => {
                    respond_json(req, 400, &json!({ "error": e.to_string() }));
                    return;
                }
            };
            let vdir = ctx.current_vault_dir();
            let seq = ctx.processed_messages.load(Ordering::Relaxed);
            match query_vault_dir(vdir.as_deref(), seq, parsed) {
                Ok(v) => respond_json(req, 200, &v),
                Err(e) => respond_json(req, 400, &json!({ "error": e.to_string() })),
            }
        }
        (&Method::Get, p) if p.starts_with("/api/media/thumb/") => {
            let id_str = p.trim_start_matches("/api/media/thumb/").trim_matches('/');
            let Ok(entry_id) = id_str.parse::<i64>() else {
                respond_empty(req, 400);
                return;
            };
            let Some(vdir) = ctx.current_vault_dir() else {
                respond_empty(req, 404);
                return;
            };
            let Ok(Some(path)) = resolve_thumb_file_for_dir(&vdir, entry_id) else {
                let mut resp = Response::empty(StatusCode(204));
                resp.add_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).unwrap());
                for h in cors_headers() {
                    resp.add_header(h);
                }
                let _ = req.respond(resp);
                return;
            };
            let Ok(file) = File::open(&path) else {
                let mut resp = Response::empty(StatusCode(204));
                resp.add_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).unwrap());
                for h in cors_headers() {
                    resp.add_header(h);
                }
                let _ = req.respond(resp);
                return;
            };
            let mut resp = Response::from_file(file).with_status_code(StatusCode(200));
            resp.add_header(Header::from_bytes(&b"Content-Type"[..], &b"image/webp"[..]).unwrap());
            resp.add_header(
                Header::from_bytes(
                    &b"Cache-Control"[..],
                    &b"public, max-age=31536000, immutable"[..],
                )
                .unwrap(),
            );
            for h in cors_headers() {
                resp.add_header(h);
            }
            let _ = req.respond(resp);
        }
        (&Method::Get, p) if p.starts_with("/api/media/asset/") => {
            let id_str = p.trim_start_matches("/api/media/asset/").trim_matches('/');
            let Ok(entry_id) = id_str.parse::<i64>() else {
                respond_empty(req, 400);
                return;
            };
            let Some(vdir) = ctx.current_vault_dir() else {
                respond_empty(req, 404);
                return;
            };
            let Ok(Some((path, ext))) = resolve_asset_file_for_dir(&vdir, entry_id) else {
                respond_empty(req, 404);
                return;
            };
            let Ok(mut meta) = std::fs::metadata(&path) else {
                respond_empty(req, 404);
                return;
            };
            if is_cloud_placeholder(&meta) {
                match hydrate_path_with_timeout(
                    &path,
                    Duration::from_secs(DEFAULT_HYDRATION_TIMEOUT_SECS),
                ) {
                    Ok(outcome) if outcome.is_available() => match std::fs::metadata(&path) {
                        Ok(updated) => meta = updated,
                        Err(_) => {
                            respond_empty(req, 404);
                            return;
                        }
                    },
                    Ok(_) => {
                        let mut resp = Response::empty(StatusCode(204));
                        for h in cors_headers() {
                            resp.add_header(h);
                        }
                        let _ = req.respond(resp);
                        return;
                    }
                    Err(_) => {
                        respond_empty(req, 404);
                        return;
                    }
                }
            }
            let total = meta.len();
            let mime = mime_type_for_ext(&ext);
            let range_header = req
                .headers()
                .iter()
                .find(|h| h.field.equiv("Range"))
                .map(|h| h.value.as_str().to_string());

            if let Some(hdr) = range_header {
                if let Some(br) = parse_http_range(&hdr, total, MAX_OPEN_RANGE_CHUNK) {
                    if let Ok(bytes) = read_file_range(&path, br) {
                        let len = bytes.len();
                        let cr = format!("bytes {}-{}/{}", br.start, br.end, br.total);
                        let mut resp = Response::new(
                            StatusCode(206),
                            vec![
                                Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap(),
                                Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]).unwrap(),
                                Header::from_bytes(&b"Content-Range"[..], cr.as_bytes()).unwrap(),
                            ],
                            Cursor::new(bytes),
                            Some(len),
                            None,
                        );
                        for h in cors_headers() {
                            resp.add_header(h);
                        }
                        let _ = req.respond(resp);
                        return;
                    }
                }
                respond_empty(req, 416);
                return;
            }

            let Ok(file) = File::open(&path) else {
                respond_empty(req, 404);
                return;
            };
            let mut resp = Response::from_file(file).with_status_code(StatusCode(200));
            resp.add_header(Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap());
            resp.add_header(Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]).unwrap());
            for h in cors_headers() {
                resp.add_header(h);
            }
            let _ = req.respond(resp);
        }
        (&Method::Get, req_path) if !req_path.starts_with("/api/") => {
            if let Some(ref web_root) = ctx.web_dir {
                serve_static_web(req, web_root, req_path);
                return;
            }
            respond_json(req, 404, &json!({ "error": "not found" }));
        }
        _ => respond_json(req, 404, &json!({ "error": "not found" })),
    }
}

fn static_mime_type(path: &std::path::Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

fn serve_static_web(req: Request, web_root: &std::path::Path, req_path: &str) {
    let trimmed = req_path.trim_start_matches('/');
    if trimmed
        .split(['/', '\\'])
        .any(|seg| seg == ".." || seg.contains('\0'))
    {
        respond_empty(req, 403);
        return;
    }

    let rel = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };
    let candidate = web_root.join(rel);
    let target = match std::fs::canonicalize(&candidate) {
        Ok(canon) if canon.starts_with(web_root) && canon.is_file() => canon,
        Ok(_) => {
            respond_empty(req, 403);
            return;
        }
        Err(_) => {
            if trimmed.starts_with("assets/") || candidate.extension().is_some() {
                respond_empty(req, 404);
                return;
            }
            let index = web_root.join("index.html");
            match std::fs::canonicalize(&index) {
                Ok(canon) if canon.starts_with(web_root) && canon.is_file() => canon,
                _ => {
                    respond_empty(req, 404);
                    return;
                }
            }
        }
    };

    let Ok(file) = File::open(&target) else {
        respond_empty(req, 404);
        return;
    };
    let mime = static_mime_type(&target);
    let is_html = target
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html"));
    let cache = if is_html {
        "no-cache"
    } else if trimmed.starts_with("assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=3600"
    };

    let mut resp = Response::from_file(file).with_status_code(StatusCode(200));
    resp.add_header(Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap());
    resp.add_header(Header::from_bytes(&b"Cache-Control"[..], cache.as_bytes()).unwrap());
    for h in cors_headers() {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpStream;

    fn send_raw_http(addr: std::net::SocketAddr, raw_req: &str) -> (u16, String, Vec<u8>) {
        let mut stream = TcpStream::connect(addr).unwrap();
        stream.write_all(raw_req.as_bytes()).unwrap();
        stream.shutdown(std::net::Shutdown::Write).unwrap();
        let mut raw_resp = Vec::new();
        stream.read_to_end(&mut raw_resp).unwrap();
        let split = raw_resp
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .unwrap();
        let head = String::from_utf8_lossy(&raw_resp[..split]).to_string();
        let status: u16 = head
            .lines()
            .next()
            .unwrap()
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        let body = raw_resp[split + 4..].to_vec();
        (status, head, body)
    }

    #[test]
    fn http_server_serves_dispatch_query_thumb_and_206_range() {
        let tmp = std::env::temp_dir().join(format!(
            "vvault_serve_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let root_dir = tmp.join("root_assets");
        let vault_dir = tmp.join("vault_db");
        std::fs::create_dir_all(&root_dir).unwrap();

        // Write a real 4x4 PNG image using the `image` semantics via valid PNG bytes or tiny 1x1 PNG
        let tiny_png: [u8; 67] = [
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00,
            0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78,
            0x9C, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
            0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        std::fs::write(root_dir.join("pixel.png"), tiny_png).unwrap();

        let server = Server::http("127.0.0.1:0").unwrap();
        #[allow(unreachable_patterns)]
        let addr = match server.server_addr() {
            tiny_http::ListenAddr::IP(sa) => sa,
            _ => panic!("expected IP socket addr"),
        };
        let shared = Arc::new(ServeContext::new(Dispatcher::new(), None));
        let shared_srv = Arc::clone(&shared);

        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_http_request(Arc::clone(&shared_srv), req);
            }
        });

        let post = |path: &str, payload: Value| -> (u16, Value) {
            let body = payload.to_string();
            let raw = format!(
                "POST {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let (st, _, b) = send_raw_http(addr, &raw);
            (st, serde_json::from_slice(&b).unwrap())
        };

        let (st1, _) = post(
            "/api/dispatch",
            json!({"op": "vault.create", "params": {"vault_dir": vault_dir.to_string_lossy(), "name": "Serve Vault"}}),
        );
        assert_eq!(st1, 200);
        let (st2, _) = post(
            "/api/dispatch",
            json!({"op": "root.add", "params": {"label": "Main", "abs_path": root_dir.to_string_lossy()}}),
        );
        assert_eq!(st2, 200);
        let (st3, _) = post("/api/dispatch", json!({"op": "root.scan", "params": {}}));
        assert_eq!(st3, 200);

        let (st4, win) = post(
            "/api/query",
            json!({"op": "search.window", "params": {"offset": 0, "limit": 20, "query_seq": 1}}),
        );
        assert_eq!(st4, 200);
        let eid = win["window"][0]["id"].as_i64().unwrap();

        // Thumbnail check -> returns WebP (RIFF....WEBP)
        let (st_thumb, thumb_head, thumb_bytes) = send_raw_http(
            addr,
            &format!("GET /api/media/thumb/{eid} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_thumb, 200);
        assert!(thumb_head.to_ascii_lowercase().contains("image/webp"));
        assert_eq!(&thumb_bytes[..4], b"RIFF");
        assert_eq!(&thumb_bytes[8..12], b"WEBP");

        // HTTP 206 Partial Content byte-range check on source PNG
        let (st_rng, rng_head, rng_bytes) = send_raw_http(
            addr,
            &format!("GET /api/media/asset/{eid} HTTP/1.1\r\nHost: {addr}\r\nRange: bytes=0-15\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_rng, 206);
        assert!(rng_head.contains("bytes 0-15/67"));
        assert_eq!(rng_bytes.len(), 16);
        assert_eq!(&rng_bytes[..8], &tiny_png[..8]);

        drop(shared);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn http_server_serves_static_web_and_rejects_traversal() {
        let tmp = std::env::temp_dir().join(format!(
            "vvault_serve_web_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let web_dir = tmp.join("web");
        std::fs::create_dir_all(web_dir.join("assets")).unwrap();
        std::fs::write(web_dir.join("index.html"), "<!doctype html><html><body>vVault</body></html>")
            .unwrap();
        std::fs::write(web_dir.join("assets").join("app.js"), "console.log('vvault');").unwrap();

        let server = Server::http("127.0.0.1:0").unwrap();
        #[allow(unreachable_patterns)]
        let addr = match server.server_addr() {
            tiny_http::ListenAddr::IP(sa) => sa,
            _ => panic!("expected IP socket addr"),
        };
        let shared = Arc::new(ServeContext::new(Dispatcher::new(), Some(web_dir)));
        let shared_srv = Arc::clone(&shared);
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_http_request(Arc::clone(&shared_srv), req);
            }
        });

        let (st_idx, h_idx, b_idx) = send_raw_http(
            addr,
            &format!("GET / HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_idx, 200);
        assert!(h_idx.to_ascii_lowercase().contains("text/html"));
        assert!(String::from_utf8_lossy(&b_idx).contains("vVault"));

        let (st_js, h_js, b_js) = send_raw_http(
            addr,
            &format!("GET /assets/app.js HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_js, 200);
        assert!(h_js.to_ascii_lowercase().contains("application/javascript"));
        assert_eq!(String::from_utf8_lossy(&b_js), "console.log('vvault');");

        let (st_spa, _, b_spa) = send_raw_http(
            addr,
            &format!("GET /workspace/popout HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_spa, 200);
        assert!(String::from_utf8_lossy(&b_spa).contains("vVault"));

        let (st_trav, _, _) = send_raw_http(
            addr,
            &format!("GET /../secret.txt HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"),
        );
        assert_eq!(st_trav, 403);

        drop(shared);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
