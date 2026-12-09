use std::io::{self, BufRead, Write};

use anyhow::Result;
use clap::{Parser, Subcommand};
use serde_json::{json, Value};
use vvault_core::{op_catalog, parse_dot_op, Dispatcher, ParsedOp, VaultQuery, VaultQueryOp};

#[derive(Parser)]
#[command(name = "vvault", about = "Visionary Vault headless CLI & MCP server")]
struct Cli {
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
    /// Execute any command headlessly (e.g. `vvault call vault.ping '{"echo":"hi"}'`)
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
    },
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let mut dispatcher = Dispatcher::new();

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
        Commands::Serve { port } => {
            println!(
                "{}",
                json!({
                    "status": "stub",
                    "port": port,
                    "note": "Web HTTP/WS transport daemon is scheduled for Phase 3"
                })
            );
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
                    .map(|v| {
                        json!({
                            "content": [{ "type": "text", "text": v.to_string() }]
                        })
                    })
                    .map_err(|e| e.to_string()),
                "vvault_call" => {
                    let op = args.get("op").and_then(Value::as_str).unwrap_or("");
                    let op_params = args.get("params").cloned().unwrap_or(json!({}));
                    execute_op(dispatcher, op, op_params)
                        .map(|v| {
                            json!({
                                "content": [{ "type": "text", "text": v.to_string() }]
                            })
                        })
                        .map_err(|e| e.to_string())
                }
                other => Err(format!("unknown MCP tool: {other}")),
            }
        }
        "resources/list" => Ok(json!({
            "resources": [
                { "uri": "vvault://stats", "name": "Vault Stats", "mimeType": "application/json" }
            ]
        })),
        "resources/read" => {
            let uri = req
                .get("params")
                .and_then(|p| p.get("uri"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if uri == "vvault://stats" {
                let stats = dispatcher
                    .query(VaultQuery::Vault(VaultQueryOp::Stats))
                    .unwrap_or(json!({}));
                Ok(json!({
                    "contents": [{ "uri": uri, "mimeType": "application/json", "text": stats.to_string() }]
                }))
            } else {
                Err(format!("unknown resource: {uri}"))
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
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 2);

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
}
