use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use vvault_core::{parse_dot_op, Dispatcher, ParsedOp};

struct TempDir(PathBuf);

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

fn call_op_err(dispatcher: &mut Dispatcher, op: &str, params: Value) -> bool {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(message) => dispatcher.dispatch(message).is_err(),
        ParsedOp::Query(query) => dispatcher.query(query).is_err(),
    }
}

#[test]
fn mass_deletion_review_can_restore_or_trash_with_confirmation() {
    let tmp = TempDir::new("vvault_mass_deletion");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let root_dir = tmp.0.join("assets");
    fs::create_dir_all(&vault_dir).unwrap();
    fs::create_dir_all(&root_dir).unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    for idx in 0..6 {
        fs::write(root_dir.join(format!("asset-{idx}.txt")), format!("content-{idx}")).unwrap();
    }

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Mass Delete" }),
    );
    call_op(
        &mut dispatcher,
        "settings.set",
        json!({ "key": "mass_deletion_threshold", "value": 3 }),
    );
    let root = call_op(
        &mut dispatcher,
        "root.add",
        json!({
            "label": "Assets",
            "abs_path": root_dir.to_string_lossy(),
            "shadow_enabled": false,
            "mirror_folders": false
        }),
    );
    let root_id = root["root_id"].as_i64().unwrap();
    call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    assert!(call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}))
        .as_array()
        .unwrap()
        .is_empty());

    for idx in 0..3 {
        fs::remove_file(root_dir.join(format!("asset-{idx}.txt"))).unwrap();
    }
    let scan = call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    assert_eq!(scan["deletion_reviews_created"], json!(1));
    let reviews = call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}));
    let review = reviews
        .as_array()
        .unwrap()
        .first()
        .expect("one pending review")
        .clone();
    let review_id = review["id"].as_i64().unwrap();
    let restored_ids: Vec<i64> = review["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["entry_id"].as_i64().unwrap())
        .collect();
    assert_eq!(restored_ids.len(), 3);

    let restored = call_op(
        &mut dispatcher,
        "entry.resolve_deletion_review",
        json!({ "review_id": review_id, "resolution": "restore" }),
    );
    assert_eq!(restored["resolution"], json!("restored"));
    assert_eq!(restored["entries_kept"], json!(3));
    assert!(call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}))
        .as_array()
        .unwrap()
        .is_empty());
    {
        let conn = Connection::open(vault_dir.join("vault.sqlite")).unwrap();
        for entry_id in &restored_ids {
            let deleted: Option<String> = conn
                .query_row(
                    "SELECT deletion_date FROM entries WHERE id = ?1",
                    params![entry_id],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(deleted.is_none(), "restore must keep the entry active");
        }
    }

    for idx in 3..6 {
        fs::remove_file(root_dir.join(format!("asset-{idx}.txt"))).unwrap();
    }
    let scan = call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    assert_eq!(scan["deletion_reviews_created"], json!(1));
    let reviews = call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}));
    let review = reviews.as_array().unwrap().first().unwrap().clone();
    let review_id = review["id"].as_i64().unwrap();
    let removed_ids: Vec<i64> = review["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["entry_id"].as_i64().unwrap())
        .collect();

    assert!(
        call_op_err(
            &mut dispatcher,
            "entry.resolve_deletion_review",
            json!({ "review_id": review_id, "resolution": "remove" })
        ),
        "removing a batch must require explicit confirmation"
    );
    assert!(
        !call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}))
            .as_array()
            .unwrap()
            .is_empty()
    );

    let removed = call_op(
        &mut dispatcher,
        "entry.resolve_deletion_review",
        json!({
            "review_id": review_id,
            "resolution": "remove",
            "confirm": "REMOVE"
        }),
    );
    assert_eq!(removed["resolution"], json!("removed"));
    assert_eq!(removed["moved_to_trash"], json!(3));
    assert!(call_op(&mut dispatcher, "entry.pending_deletion_reviews", json!({}))
        .as_array()
        .unwrap()
        .is_empty());
    let conn = Connection::open(vault_dir.join("vault.sqlite")).unwrap();
    for entry_id in &removed_ids {
        let deleted: Option<String> = conn
            .query_row(
                "SELECT deletion_date FROM entries WHERE id = ?1",
                params![entry_id],
                |row| row.get(0),
            )
            .unwrap();
        assert!(deleted.is_some(), "confirmed removal should soft-delete the entry");
    }
    let total_entries: i64 = conn
        .query_row("SELECT COUNT(*) FROM entries", [], |row| row.get(0))
        .unwrap();
    assert_eq!(total_entries, 6, "soft deletion must keep recoverable rows");
}
