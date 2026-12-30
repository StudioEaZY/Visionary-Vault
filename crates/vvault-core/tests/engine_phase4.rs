use serde_json::json;
use vvault_core::{op_catalog, parse_dot_op, CoreError, Dispatcher, ParsedOp};

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: serde_json::Value) -> serde_json::Value {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(m) => {
            let outcome = dispatcher.dispatch(m).expect("dispatch should succeed");
            outcome.payload
        }
        ParsedOp::Query(q) => dispatcher.query(q).expect("query should succeed"),
    }
}

#[test]
fn clipboard_smart_ingest_and_all_ai_ops_work() {
    let tmp = std::env::temp_dir().join(format!(
        "vvault_phase4_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::env::set_var("VVAULT_APP_DATA_DIR", tmp.join("appdata"));
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": tmp.to_string_lossy(), "name": "Phase 4 Vault" }),
    );

    // 1. Clipboard creates Markdown note from HTML
    let note_res = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "text": "Hero Concept Brief",
            "html": "<h1>Hero Concept Brief</h1><p>Visor glow specs</p>",
            "selected_entry_ids": []
        }),
    );
    assert_eq!(note_res["mode"], json!("created_note"));
    let eid = note_res["entry_id"].as_i64().unwrap();

    // 2. Clipboard attaches URL to selected entry
    let link_res = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "text": "https://studioeazy.dev/specs",
            "html": null,
            "selected_entry_ids": [eid]
        }),
    );
    assert_eq!(link_res["mode"], json!("attached_url"));
    let detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": eid }));
    assert_eq!(detail["links"][0], json!("https://studioeazy.dev/specs"));

    // 3. Clipboard detects multi-color snippet and creates `.colour` entry with OKLab palette
    let pal_res = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "text": "#FF007F\n#7928CA\n#00DFD8",
            "html": null,
            "selected_entry_ids": []
        }),
    );
    assert_eq!(pal_res["mode"], json!("created_palette"));
    let pal_id = pal_res["entry_id"].as_i64().unwrap();

    // 4. AI queries: route explicitly to the local heuristics provider
    call_op(
        &mut d,
        "settings.set",
        json!({
            "key": "ai.config",
            "value": {
                "providers": [],
                "routing": {
                    "chat": { "provider_id": "local", "model": "heuristics" },
                    "vision": { "provider_id": "local", "model": "heuristics" }
                },
                "personalization": true
            }
        }),
    );
    call_op(&mut d, "folder.create", json!({ "name": "Concept" }));
    let desc = call_op(&mut d, "ai.describe_entry", json!({ "entry_id": eid }));
    assert!(desc["description"].as_str().unwrap().contains("Hero Concept Brief"));

    let tags = call_op(&mut d, "ai.suggest_tags", json!({ "entry_id": eid }));
    assert!(!tags["suggested_tags"].as_array().unwrap().is_empty());

    let folders = call_op(&mut d, "ai.suggest_folders", json!({ "entry_id": eid }));
    assert_eq!(folders["suggested_folders"][0]["name"], json!("Concept"));

    call_op(
        &mut d,
        "trash.soft_delete_entries",
        json!({ "entry_ids": [pal_id], "policy": "14d" }),
    );
    let salvage = call_op(
        &mut d,
        "salvage.list_window",
        json!({ "offset": 0, "limit": 10 }),
    );
    let sid = salvage["window"][0]["id"].as_i64().unwrap();
    let lore = call_op(&mut d, "ai.salvage_lore", json!({ "salvage_id": sid }));
    assert!(lore["lore"].as_str().unwrap().contains("Salvage Yard"));

    let theme = call_op(
        &mut d,
        "ai.generate_theme",
        json!({ "prompt": "Cyberpunk Neon" }),
    );
    assert_eq!(theme["tokens"]["accentPrimary"], json!("#e879f9"));

    drop(d);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn zero_ops_in_catalog_return_not_implemented_yet() {
    let mut d = Dispatcher::new();
    let tmp = std::env::temp_dir().join(format!(
        "vvault_no_stubs_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": tmp.to_string_lossy(), "name": "No Stubs" }),
    );

    for spec in op_catalog() {
        if let Ok(parsed) = parse_dot_op(&spec.op, json!({})) {
            let res = match parsed {
                ParsedOp::Message(m) => d.dispatch(m).map(|_| ()),
                ParsedOp::Query(q) => d.query(q).map(|_| ()),
            };
            if let Err(CoreError::NotImplementedYet(msg)) = res {
                panic!("op '{}' is still stubbed: {msg}", spec.op);
            }
        }
    }

    drop(d);
    let _ = std::fs::remove_dir_all(&tmp);
}
