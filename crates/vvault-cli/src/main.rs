use std::io::{self, BufRead, Write};
use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use serde_json::{json, Value};

mod embed_worker;
mod serve;
use vvault_core::{
    op_catalog, parse_dot_op, Dispatcher, FieldQuery, FolderQuery, ParsedOp, TagQuery, VaultQuery,
    VaultQueryOp,
};

#[derive(Parser)]
#[command(name = "vvault", about = "Visionary Vault headless CLI & MCP server")]
struct Cli {
    /// Path to an existing or target Visionary Vault directory (or set VVAULT_DIR)
    #[arg(long, global = true)]
    vault: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// List registered operations (edge projection of nested VaultMessage/VaultQuery enums)
    Ops {
        #[arg(long)]
        json: bool,
    },
    /// Execute any command headlessly (e.g. `vvault --vault ./myvault call search.window '{"text":"hero"}'`)
    Call {
        op: String,
        #[arg(default_value = "{}")]
        params: String,
    },
    /// Run stdio JSON-RPC 2.0 MCP server
    Mcp,
    /// Web HTTP/WS daemon (Phase 3)
    Serve {
        #[arg(long, default_value_t = 3400)]
        port: u16,
        /// Optional path to built SPA directory (auto-detects `<exe_dir>/web` if present)
        #[arg(long)]
        web_dir: Option<PathBuf>,
    },
    /// Ephemeral ONNX embedding / OCR worker (exits automatically when idle)
    EmbedWorker {
        #[arg(long)]
        model_dir: PathBuf,
        #[arg(long, default_value = "vision")]
        mode: String,
        #[arg(long, default_value_t = 30)]
        idle_timeout_secs: u64,
        #[arg(long, default_value_t = 2)]
        threads: usize,
    },
    /// Generate one bounded thumbnail in an isolated subprocess and exit
    ThumbOne {
        #[arg(long)]
        input: PathBuf,
        #[arg(long)]
        output: PathBuf,
        #[arg(long, default_value_t = 320)]
        max_dim: u32,
    },
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let mut dispatcher = Dispatcher::new();
    let vault_path = cli
        .vault
        .or_else(|| std::env::var_os("VVAULT_DIR").map(PathBuf::from));
    if let Some(ref vault_dir) = vault_path {
        if vault_dir.join("vault.sqlite").exists() {
            dispatcher.open_vault(vault_dir)?;
        }
    }

    match cli.command {
        Commands::Ops { json: as_json } => {
            let ops = op_catalog();
            if as_json {
                println!("{}", serde_json::to_string_pretty(&ops)?);
            } else {
                for spec in ops {
                    println!("{:<32} [{:?}] {}", spec.op, spec.kind, spec.description);
                }
            }
        }
        Commands::Call { op, params } => {
            let parsed_params: Value = serde_json::from_str(&params)?;
            let out = execute_op(&mut dispatcher, &op, parsed_params)?;
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
        Commands::Mcp => {
            run_mcp_stdio(&mut dispatcher)?;
        }
        Commands::Serve { port, web_dir } => {
            let resolved_web_dir = web_dir.or_else(|| {
                std::env::current_exe()
                    .ok()
                    .and_then(|exe| exe.parent().map(|d| d.join("web")))
                    .filter(|d| d.join("index.html").is_file())
            });
            serve::run_http_server(dispatcher, port, resolved_web_dir)?;
        }
        Commands::EmbedWorker {
            model_dir,
            mode,
            idle_timeout_secs,
            threads,
        } => {
            embed_worker::run_embed_worker(&model_dir, &mode, idle_timeout_secs, threads)?;
        }
        Commands::ThumbOne {
            input,
            output,
            max_dim,
        } => {
            embed_worker::run_thumb_one(&input, &output, max_dim)?;
        }
    }

    Ok(())
}

fn execute_op(dispatcher: &mut Dispatcher, op: &str, params: Value) -> Result<Value> {
    match parse_dot_op(op, params)? {
        ParsedOp::Message(msg) => Ok(serde_json::to_value(dispatcher.dispatch(msg)?)?),
        ParsedOp::Query(q) => Ok(dispatcher.query(q)?),
    }
}

fn run_mcp_stdio(dispatcher: &mut Dispatcher) -> Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();

    for line in stdin.lock().lines() {
        let line = line?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": format!("parse error: {e}") }
                });
                writeln!(out, "{err_resp}")?;
                out.flush()?;
                continue;
            }
        };

        if let Some(resp) = handle_mcp_request(dispatcher, &req) {
            writeln!(out, "{resp}")?;
            out.flush()?;
        }
    }
    Ok(())
}

fn mcp_text(val: Value) -> Value {
    json!({ "content": [{ "type": "text", "text": val.to_string() }] })
}

fn handle_mcp_request(dispatcher: &mut Dispatcher, req: &Value) -> Option<Value> {
    let id = req.get("id")?.clone();
    let method = req.get("method").and_then(Value::as_str).unwrap_or("");

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {
                "tools": {},
                "resources": {}
            },
            "serverInfo": {
                "name": "vvault-mcp",
                "version": env!("CARGO_PKG_VERSION")
            }
        })),
        "tools/list" => Ok(json!({
            "tools": [
                {
                    "name": "vvault_ops",
                    "description": "List all Visionary Vault operations and parameter schemas",
                    "inputSchema": { "type": "object", "properties": {} }
                },
                {
                    "name": "vvault_call",
                    "description": "Invoke any Visionary Vault message or query via dot-notation projection",
                    "inputSchema": {
                        "type": "object",
                        "required": ["op"],
                        "properties": {
                            "op": { "type": "string" },
                            "params": { "type": "object" }
                        }
                    }
                },
                {
                    "name": "vvault_search",
                    "description": "Search Visionary Vault across filenames, titles, notes, inherited tags, and custom fields",
                    "inputSchema": {
                        "type": "object",
                        "properties": {
                            "text": { "type": "string" },
                            "folder_id": { "type": "string" },
                            "include_subfolders": { "type": "boolean" },
                            "tags": { "type": "array", "items": { "type": "string" } },
                            "file_types": { "type": "array", "items": { "type": "string" } },
                            "offset": { "type": "integer" },
                            "limit": { "type": "integer" }
                        }
                    }
                },
                {
                    "name": "vvault_entry_get",
                    "description": "Fetch full metadata, inherited tags, folders, custom fields, relations, palette, links, and comments for an entry",
                    "inputSchema": {
                        "type": "object",
                        "required": ["entry_id"],
                        "properties": { "entry_id": { "type": "integer" } }
                    }
                },
                {
                    "name": "vvault_tag_assign",
                    "description": "Assign one or more tag IDs to one or more entry IDs",
                    "inputSchema": {
                        "type": "object",
                        "required": ["entry_ids", "tag_ids"],
                        "properties": {
                            "entry_ids": { "type": "array", "items": { "type": "integer" } },
                            "tag_ids": { "type": "array", "items": { "type": "integer" } }
                        }
                    }
                },
                {
                    "name": "vvault_relation_add",
                    "description": "Create a typed relation. Prefer the 3 canonical predicates: 'sequence_next' (ordered chain), 'derived_from' (export derived from source), or 'references' (creative pairing). Optional metadata_json stores labels/roles.",
                    "inputSchema": {
                        "type": "object",
                        "required": ["subject_kind", "subject_id", "predicate", "object_kind", "object_id"],
                        "properties": {
                            "subject_kind": { "type": "string" },
                            "subject_id": { "type": "string" },
                            "predicate": { "type": "string" },
                            "object_kind": { "type": "string" },
                            "object_id": { "type": "string" },
                            "metadata_json": { "type": "object" }
                        }
                    }
                },
                {
                    "name": "vvault_relation_chain",
                    "description": "Atomically chain two or more entry IDs into an ordered sequence_next chain",
                    "inputSchema": {
                        "type": "object",
                        "required": ["entry_ids"],
                        "properties": {
                            "entry_ids": { "type": "array", "items": { "type": "integer" } },
                            "label": { "type": "string" },
                            "replace_existing": { "type": "boolean" }
                        }
                    }
                }
            ]
        })),
        "tools/call" => {
            let params = req.get("params").cloned().unwrap_or(json!({}));
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match tool_name {
                "vvault_ops" => dispatcher
                    .query(VaultQuery::Vault(VaultQueryOp::OpsCatalog))
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                "vvault_call" => {
                    let op = args.get("op").and_then(Value::as_str).unwrap_or("");
                    let op_params = args.get("params").cloned().unwrap_or(json!({}));
                    execute_op(dispatcher, op, op_params)
                        .map(mcp_text)
                        .map_err(|e| e.to_string())
                }
                "vvault_search" => execute_op(dispatcher, "search.window", args)
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                "vvault_entry_get" => execute_op(dispatcher, "entry.get_detail", args)
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                "vvault_tag_assign" => execute_op(dispatcher, "tag.assign", args)
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                "vvault_relation_add" => execute_op(dispatcher, "relation.add", args)
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                "vvault_relation_chain" => execute_op(dispatcher, "relation.chain_sequence", args)
                    .map(mcp_text)
                    .map_err(|e| e.to_string()),
                other => Err(format!("unknown MCP tool: {other}")),
            }
        }
        "resources/list" => Ok(json!({
            "resources": [
                { "uri": "vvault://stats", "name": "Vault Stats", "mimeType": "application/json" },
                { "uri": "vvault://tags", "name": "Vault Tags", "mimeType": "application/json" },
                { "uri": "vvault://folders", "name": "Vault Folders Tree", "mimeType": "application/json" },
                { "uri": "vvault://fields", "name": "Custom Field Definitions", "mimeType": "application/json" }
            ]
        })),
        "resources/read" => {
            let uri = req
                .get("params")
                .and_then(|p| p.get("uri"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let query_res = match uri {
                "vvault://stats" => dispatcher.query(VaultQuery::Vault(VaultQueryOp::Stats)),
                "vvault://tags" => dispatcher.query(VaultQuery::Tag(TagQuery::ListAll)),
                "vvault://folders" => dispatcher.query(VaultQuery::Folder(FolderQuery::TreeWithCounts)),
                "vvault://fields" => dispatcher.query(VaultQuery::Field(FieldQuery::ListDefs)),
                _ => return Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32602, "message": format!("unknown resource: {uri}") }
                })),
            };
            match query_res {
                Ok(data) => Ok(json!({
                    "contents": [{ "uri": uri, "mimeType": "application/json", "text": data.to_string() }]
                })),
                Err(e) => Err(e.to_string()),
            }
        }
        other => Err(format!("method not found: {other}")),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
        Err(msg) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": msg } }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_initialize_and_vvault_call_ping_work() {
        let mut dispatcher = Dispatcher::new();
        let init = handle_mcp_request(
            &mut dispatcher,
            &json!({"jsonrpc": "2.0", "id": 1, "method": "initialize"}),
        )
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], json!("vvault-mcp"));

        let list = handle_mcp_request(
            &mut dispatcher,
            &json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
        )
        .unwrap();
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 7);

        let call = handle_mcp_request(
            &mut dispatcher,
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "vvault_call",
                    "arguments": { "op": "vault.ping", "params": { "echo": "mcp-ok" } }
                }
            }),
        )
        .unwrap();
        let text = call["result"]["content"][0]["text"].as_str().unwrap();
        let parsed: Value = serde_json::from_str(text).unwrap();
        assert_eq!(parsed["payload"]["echo"], json!("mcp-ok"));
    }

    #[test]
    fn mcp_persistent_vault_search_and_resources_work() {
        let tmp = std::env::temp_dir().join(format!(
            "vvault_cli_mcp_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut d1 = Dispatcher::new();
        execute_op(
            &mut d1,
            "vault.create",
            json!({ "vault_dir": tmp.to_string_lossy(), "name": "MCP Test Vault" }),
        )
        .unwrap();
        let e = execute_op(
            &mut d1,
            "entry.create_virtual",
            json!({ "title": "Cyberpunk Concept", "file_type": "md", "note": "Neon rain alley" }),
        )
        .unwrap();
        let eid = e["payload"]["entry_id"].as_i64().unwrap();
        let t = execute_op(&mut d1, "tag.create", json!({ "name": "SciFi" })).unwrap();
        let tid = t["payload"]["tag_id"].as_i64().unwrap();
        drop(d1);

        // Re-open in a fresh dispatcher simulating a new MCP process
        let mut d2 = Dispatcher::new();
        d2.open_vault(&tmp).unwrap();
        let assign_resp = handle_mcp_request(
            &mut d2,
            &json!({
                "jsonrpc": "2.0", "id": 10, "method": "tools/call",
                "params": { "name": "vvault_tag_assign", "arguments": { "entry_ids": [eid], "tag_ids": [tid] } }
            }),
        )
        .unwrap();
        assert!(assign_resp.get("result").is_some());

        let search_resp = handle_mcp_request(
            &mut d2,
            &json!({
                "jsonrpc": "2.0", "id": 11, "method": "tools/call",
                "params": { "name": "vvault_search", "arguments": { "text": "Neon", "tags": ["SciFi"] } }
            }),
        )
        .unwrap();
        let search_txt = search_resp["result"]["content"][0]["text"].as_str().unwrap();
        let search_json: Value = serde_json::from_str(search_txt).unwrap();
        assert_eq!(search_json["total_count"], json!(1));
        assert_eq!(search_json["window"][0]["title"], json!("Cyberpunk Concept"));

        let tags_res = handle_mcp_request(
            &mut d2,
            &json!({ "jsonrpc": "2.0", "id": 12, "method": "resources/read", "params": { "uri": "vvault://tags" } }),
        )
        .unwrap();
        let tags_txt = tags_res["result"]["contents"][0]["text"].as_str().unwrap();
        assert!(tags_txt.contains("SciFi"));

        let e2 = execute_op(
            &mut d2,
            "entry.create_virtual",
            json!({ "title": "Cyberpunk Concept v2", "file_type": "md", "note": "Refined" }),
        )
        .unwrap();
        let eid2 = e2["payload"]["entry_id"].as_i64().unwrap();
        let chain_resp = handle_mcp_request(
            &mut d2,
            &json!({
                "jsonrpc": "2.0", "id": 13, "method": "tools/call",
                "params": {
                    "name": "vvault_relation_chain",
                    "arguments": { "entry_ids": [eid, eid2], "label": "Cyberpunk Flow" }
                }
            }),
        )
        .unwrap();
        assert!(chain_resp.get("result").is_some());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn embed_worker_pings_and_exits_cleanly_on_idle_timeout() {
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};

        let exe = std::env::current_exe().unwrap();
        let bin_dir = exe.parent().unwrap().parent().unwrap();
        let bin = if cfg!(windows) {
            bin_dir.join("vvault.exe")
        } else {
            bin_dir.join("vvault")
        };
        if !bin.is_file() {
            // In unit test runs where the binary isn't built alongside deps yet, skip gracefully.
            return;
        }
        let tmp = std::env::temp_dir().join(format!("vvault_worker_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let mut child = Command::new(&bin)
            .args([
                "embed-worker",
                "--model-dir",
                &tmp.to_string_lossy(),
                "--mode",
                "vision",
                "--idle-timeout-secs",
                "1",
                "--threads",
                "1",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let ready: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(ready["event"], json!("ready"));

        writeln!(stdin, r#"{{"id":7,"op":"ping"}}"#).unwrap();
        stdin.flush().unwrap();
        line.clear();
        reader.read_line(&mut line).unwrap();
        let pong: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(pong["ok"], json!(true));
        assert_eq!(pong["id"], json!(7));

        // Do not send anything else; worker must exit on idle timeout within ~1-2s.
        line.clear();
        reader.read_line(&mut line).unwrap();
        let idle_evt: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(idle_evt["event"], json!("idle_exit"));

        let status = child.wait().unwrap();
        assert!(status.success());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
