use std::fs;
use std::path::PathBuf;
use std::process::Command;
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

#[cfg(windows)]
fn set_offline_attribute(path: &std::path::Path, offline: bool) {
    let flag = if offline { "+O" } else { "-O" };
    let status = Command::new("attrib")
        .arg(flag)
        .arg(path)
        .status()
        .expect("attrib should run");
    assert!(status.success(), "attrib {flag} should succeed");
}

#[cfg(windows)]
#[test]
fn explicit_hydration_marks_cloud_file_available_and_scan_refreshes_after_provider_download() {
    let tmp = TempDir::new("vvault_cloud_hydrate");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let root_dir = tmp.0.join("OneDrive - Studio").join("media");
    fs::create_dir_all(&root_dir).unwrap();
    let sample = root_dir.join("notes.txt");
    fs::write(&sample, b"cloud placeholder content").unwrap();

    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", tmp.0.join("goodbye"));

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Cloud Vault" }),
    );
    let root = call_op(
        &mut dispatcher,
        "root.add",
        json!({
            "label": "Cloud media",
            "abs_path": root_dir.to_string_lossy(),
            "watch_enabled": false,
            "shadow_enabled": false,
            "mirror_folders": false,
        }),
    );
    let root_id = root["root_id"].as_i64().unwrap();

    set_offline_attribute(&sample, true);
    let first_scan = call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    assert_eq!(first_scan["inserted"], json!(1));
    let window = call_op(
        &mut dispatcher,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 1 }),
    );
    let entry_id = window["window"][0]["id"].as_i64().unwrap();
    let before = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": entry_id }),
    );
    assert_eq!(before["link_status"], json!("cloud_offline"));
    assert_eq!(before["cloud_provider"], json!("OneDrive"));

    let hydrated = call_op(
        &mut dispatcher,
        "entry.hydrate_cloud",
        json!({ "entry_id": entry_id }),
    );
    assert_eq!(hydrated["hydrated"], json!(true));
    assert_eq!(hydrated["already_local"], json!(false));
    assert_eq!(hydrated["provider"], json!("onedrive"));
    let after = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": entry_id }),
    );
    assert_eq!(after["link_status"], json!("ok"));
    assert_eq!(
        fs::read(&sample).unwrap(),
        b"cloud placeholder content",
        "hydration must not alter the original bytes"
    );

    set_offline_attribute(&sample, false);
    let second_scan = call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    assert_eq!(second_scan["updated"], json!(1));
    let rescanned = call_op(
        &mut dispatcher,
        "entry.get_detail",
        json!({ "entry_id": entry_id }),
    );
    assert_eq!(rescanned["link_status"], json!("ok"));
    assert!(
        rescanned["cloud_provider"].is_null(),
        "a locally available file no longer reports a cloud provider"
    );
}
