use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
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

#[test]
fn cloud_folder_backup_writes_checksummed_bundle_lists_it_and_previews_restore() {
    let tmp = TempDir::new("vvault_cloud_backup");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let cloud_folder = tmp.0.join("OneDrive - Studio").join("Backups");
    let media_dir = tmp.0.join("OneDrive - Studio").join("Media");
    fs::create_dir_all(&cloud_folder).unwrap();
    fs::create_dir_all(&media_dir).unwrap();
    fs::write(media_dir.join("frame.txt"), b"one cloud frame").unwrap();

    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", tmp.0.join("goodbye"));

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Cloud Backup Vault" }),
    );
    let added = call_op(
        &mut dispatcher,
        "root.add",
        json!({
            "label": "Cloud media",
            "abs_path": media_dir.to_string_lossy(),
            "watch_enabled": false,
            "shadow_enabled": false,
            "mirror_folders": false,
        }),
    );
    assert_eq!(added["cloud_provider"], json!("onedrive"));
    assert_eq!(added["cloud_provider_label"], json!("OneDrive"));
    let root_id = added["root_id"].as_i64().unwrap();
    call_op(&mut dispatcher, "root.scan", json!({ "root_id": root_id }));
    let roots = call_op(&mut dispatcher, "root.list", json!({}));
    assert_eq!(roots[0]["cloud_provider"], json!("onedrive"));
    assert_eq!(roots[0]["cloud_provider_label"], json!("OneDrive"));

    let created = call_op(
        &mut dispatcher,
        "snapshot.cloud_backup",
        json!({ "folder": cloud_folder.to_string_lossy() }),
    );
    assert_eq!(created["provider"], json!("onedrive"));
    assert_eq!(created["provider_label"], json!("OneDrive"));
    assert_eq!(created["transfer"]["written"], json!(true));
    assert_eq!(created["transfer"]["upload_confirmed"], json!(false));
    let bundle_dir = PathBuf::from(created["bundle_dir"].as_str().unwrap());
    let manifest_path = PathBuf::from(created["manifest_path"].as_str().unwrap());
    let restore_path = PathBuf::from(created["restore_path"].as_str().unwrap());
    assert!(bundle_dir.join("vault.jsonl").is_file());
    assert!(bundle_dir.join("vault.ttl").is_file());
    assert!(manifest_path.is_file());

    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(&manifest_path).unwrap()).unwrap();
    for file in manifest["files"].as_array().unwrap() {
        let path = bundle_dir.join(file["path"].as_str().unwrap());
        let bytes = fs::read(&path).unwrap();
        let mut hasher = Sha256::new();
        hasher.update(bytes);
        assert_eq!(
            file["sha256"].as_str().unwrap(),
            format!("{:x}", hasher.finalize())
        );
        assert!(file["size_bytes"].as_u64().unwrap() > 0);
    }
    let jsonl = fs::read_to_string(&restore_path).unwrap();
    assert!(jsonl.contains("frame.txt"));

    let listed = call_op(
        &mut dispatcher,
        "snapshot.cloud_bundles",
        json!({ "folder": cloud_folder.to_string_lossy() }),
    );
    assert_eq!(listed["count"], json!(1));
    assert_eq!(listed["bundles"][0]["restore_path"], json!(restore_path.to_string_lossy()));
    assert_eq!(
        listed["bundles"][0]["transfer"]["upload_confirmed"],
        json!(false)
    );

    let preview = call_op(
        &mut dispatcher,
        "snapshot.import",
        json!({
            "format": "jsonl",
            "in_path": restore_path.to_string_lossy(),
            "mode": "merge",
            "dry_run": true,
        }),
    );
    assert_eq!(preview["dry_run"], json!(true));
    assert!(preview["records"].as_u64().unwrap() > 0);
}
