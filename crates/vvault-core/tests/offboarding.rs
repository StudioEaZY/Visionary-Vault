use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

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
fn permanent_leave_exports_verifies_and_then_removes_vault_and_app_data() {
    let tmp = TempDir::new("vvault_offboarding");
    let appdata = tmp.0.join("appdata");
    let goodbye_root = tmp.0.join("goodbye");
    let vault_dir = tmp.0.join("vault");
    fs::create_dir_all(&vault_dir).unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", &goodbye_root);

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Goodbye Test Vault" }),
    );
    let entry = call_op(
        &mut dispatcher,
        "entry.create_virtual",
        json!({ "title": "Farewell Note", "file_type": "md", "note": "Keep me safe." }),
    );
    let entry_id = entry["entry_id"].as_i64().unwrap();
    call_op(
        &mut dispatcher,
        "entry.add_annotation",
        json!({
            "entry_id": entry_id,
            "kind": "pin",
            "text": "Important",
            "geometry": { "x": 0.5, "y": 0.5 },
            "style": { "color": "#ffb347" }
        }),
    );

    assert!(
        call_op_err(
            &mut dispatcher,
            "vault.leave",
            json!({ "confirm": "not enough" })
        ),
        "a wrong confirmation phrase must be rejected"
    );
    assert!(vault_dir.join("vault.sqlite").is_file());
    assert!(fs::read_dir(&goodbye_root)
        .map(|mut entries| entries.next().is_none())
        .unwrap_or(true));

    let result = call_op(
        &mut dispatcher,
        "vault.leave",
        json!({ "confirm": "LEAVE", "purge_app_data": true }),
    );
    assert_eq!(result["left"], json!(true));
    assert_eq!(result["verified"], json!(true));
    assert_eq!(result["removed_vault_dir"], json!(true));
    assert_eq!(result["purged_app_data"], json!(true));
    assert!(result["purge_errors"].as_array().unwrap().is_empty());
    assert!(!vault_dir.exists(), "the vault directory should be removed");
    assert!(
        !appdata.exists(),
        "the isolated app-data directory should be removed"
    );

    let goodbye_dir = fs::read_dir(&goodbye_root)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .find(|path| path.is_dir())
        .expect("a goodbye bundle folder should exist");
    let manifest_path = goodbye_dir.join("manifest.json");
    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(&manifest_path).unwrap()).unwrap();
    assert_eq!(manifest["verified"], json!(true));
    assert_eq!(manifest["counts"]["entries"], json!(1));
    assert_eq!(manifest["counts"]["annotations"], json!(1));
    let files = manifest["files"].as_array().unwrap();
    let paths: Vec<&str> = files
        .iter()
        .filter_map(|file| file["path"].as_str())
        .collect();
    assert!(paths.contains(&"vault.jsonl"));
    assert!(paths.contains(&"vault.ttl"));
    assert!(paths.contains(&"README.txt"));
    assert!(paths.iter().any(|path| path.ends_with(".sqlite")));
    assert!(paths.iter().all(|path| *path != "manifest.json"));
    for file in files {
        let path = goodbye_dir.join(file["path"].as_str().unwrap());
        assert!(path.is_file(), "manifest file is missing: {path:?}");
        assert_eq!(
            fs::metadata(&path).unwrap().len(),
            file["size_bytes"].as_u64().unwrap()
        );
        assert!(file["sha256"].as_str().unwrap().len() == 64);
    }
    assert!(goodbye_dir.join("vault_data").is_dir());
    assert!(goodbye_dir.join("README.txt").is_file());

    // The bundle is independent from the original vault.
    let conn = rusqlite::Connection::open_with_flags(
        goodbye_dir
            .join(
                paths
                    .iter()
                    .find(|path| path.ends_with(".sqlite"))
                    .unwrap(),
            ),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let check: String = conn
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .unwrap();
    assert_eq!(check, "ok");
}
