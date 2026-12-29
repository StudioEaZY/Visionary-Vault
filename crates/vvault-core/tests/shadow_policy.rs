use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::json;
use vvault_core::{parse_dot_op, Dispatcher, ParsedOp};

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: serde_json::Value) -> serde_json::Value {
    match parse_dot_op(op, params).unwrap() {
        ParsedOp::Message(message) => dispatcher.dispatch(message).unwrap().payload,
        ParsedOp::Query(query) => dispatcher.query(query).unwrap(),
    }
}

#[test]
fn disabling_shadow_guard_removes_only_redundant_links_and_preserves_conflicts() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root_dir = std::env::temp_dir().join(format!("vvault_shadow_root_{nanos}_{}", std::process::id()));
    let vault_dir = std::env::temp_dir().join(format!("vvault_shadow_vault_{nanos}_{}", std::process::id()));
    fs::create_dir_all(&root_dir).unwrap();
    for name in ["redundant.txt", "diverged.txt", "missing.txt"] {
        fs::write(root_dir.join(name), format!("original-{name}")).unwrap();
    }
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Shadow Policy" }),
    );
    let root = call_op(
        &mut dispatcher,
        "root.add",
        json!({
            "label": "Assets",
            "abs_path": root_dir.to_string_lossy(),
            "shadow_enabled": true
        }),
    );
    let root_id = root["root_id"].as_i64().unwrap();
    call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));

    let window = call_op(
        &mut dispatcher,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 1 }),
    );
    let mut ids = std::collections::HashMap::new();
    for card in window["window"].as_array().unwrap() {
        let id = card["id"].as_i64().unwrap();
        let detail = call_op(&mut dispatcher, "entry.get_detail", json!({ "entry_id": id }));
        let filename = detail["filename"].as_str().unwrap_or("").to_string();
        assert!(
            detail["shadow_rel_path"].as_str().is_some(),
            "initial scan should create shadow for {filename}"
        );
        ids.insert(filename, (id, detail["shadow_rel_path"].as_str().unwrap().to_string()));
    }
    assert_eq!(ids.len(), 3);

    let (diverged_id, diverged_shadow_rel) = ids.get("diverged.txt").unwrap().clone();
    fs::remove_file(root_dir.join("diverged.txt")).unwrap();
    fs::write(root_dir.join("diverged.txt"), b"edited-outside-vault").unwrap();
    let (missing_id, _) = ids.get("missing.txt").unwrap().clone();
    fs::remove_file(root_dir.join("missing.txt")).unwrap();
    let (redundant_id, redundant_shadow_rel) = ids.get("redundant.txt").unwrap().clone();

    let disabled = call_op(
        &mut dispatcher,
        "shadow.enable_root",
        json!({ "root_id": root_id, "enabled": false }),
    );
    assert_eq!(disabled["shadow_enabled"], json!(false));
    assert_eq!(disabled["removed_shadow_links"], json!(1));
    assert_eq!(disabled["conflicts_preserved"], json!(2));

    assert!(!vault_dir.join("shadow").join(&redundant_shadow_rel).exists());
    assert!(vault_dir.join("shadow").join(&diverged_shadow_rel).exists());
    assert!(root_dir.join("redundant.txt").is_file());
    assert_eq!(fs::read(root_dir.join("diverged.txt")).unwrap(), b"edited-outside-vault");

    let redundant_detail = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": redundant_id }),
    );
    assert!(redundant_detail["shadow_rel_path"].is_null());
    let missing_detail = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": missing_id }),
    );
    assert!(missing_detail["shadow_rel_path"].as_str().is_some());

    let conn = rusqlite::Connection::open(vault_dir.join("vault.sqlite")).unwrap();
    let mut conflict_reasons = std::collections::HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT entry_id, reason FROM shadow_conflicts ORDER BY entry_id")
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .unwrap();
        for row in rows {
            let (eid, reason) = row.unwrap();
            conflict_reasons.insert(eid, reason);
        }
    }
    assert_eq!(conflict_reasons.get(&missing_id).map(String::as_str), Some("original_missing"));
    assert_eq!(conflict_reasons.get(&diverged_id).map(String::as_str), Some("content_diverged"));
    assert!(!conflict_reasons.contains_key(&redundant_id));

    let enabled = call_op(
        &mut dispatcher,
        "shadow.enable_root",
        json!({ "root_id": root_id, "enabled": true }),
    );
    assert_eq!(enabled["shadow_enabled"], json!(true));
    assert!(enabled["linked_entries"].as_u64().unwrap() >= 1);
    let reactivated_detail = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": redundant_id }),
    );
    assert!(reactivated_detail["shadow_rel_path"].as_str().is_some());
    let conflicts_after: i64 = conn
        .query_row("SELECT COUNT(*) FROM shadow_conflicts", [], |r| r.get(0))
        .unwrap();
    assert_eq!(conflicts_after, 2, "reactivation must keep conflicts for user resolution");

    drop(conn);
    drop(dispatcher);
    let _ = fs::remove_dir_all(&root_dir);
    let _ = fs::remove_dir_all(&vault_dir);
}
