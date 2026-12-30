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

fn plain_path(path: &std::path::Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().trim_start_matches(r"\\?\"))
}

#[test]
fn copy_policy_stages_all_drops_and_track_policy_attaches_in_place() {
    let tmp = TempDir::new("vvault_drop_policy");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let drops = tmp.0.join("drops");
    let album = drops.join("album");
    fs::create_dir_all(album.join("nested")).unwrap();
    fs::write(album.join("one.txt"), b"one").unwrap();
    fs::write(album.join("nested").join("two.txt"), b"two").unwrap();
    let loose = drops.join("loose.txt");
    fs::write(&loose, b"loose").unwrap();
    fs::write(drops.join("album-copy-check.txt"), b"keep source").unwrap();

    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", tmp.0.join("goodbye"));

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Drop Policy Vault" }),
    );

    let copied = call_op(
        &mut dispatcher,
        "vault.import_paths",
        json!({
            "paths": [album.to_string_lossy(), loose.to_string_lossy()],
            "policy": "copy",
        }),
    );
    assert_eq!(copied["policy"], json!("copy"));
    assert_eq!(copied["imported_files"], json!(3));
    assert_eq!(copied["attached_roots"].as_array().unwrap().len(), 1);
    let library_prefix = plain_path(&fs::canonicalize(vault_dir.join("library").join("files")).unwrap());
    for path in copied["vault_paths"].as_array().unwrap() {
        assert!(
            plain_path(std::path::Path::new(path.as_str().unwrap())).starts_with(&library_prefix),
            "copy policy must stage into the managed library: {path}"
        );
    }
    assert!(album.join("one.txt").is_file());
    assert!(loose.is_file());
    let library_root_id = copied["roots_to_scan"][0].as_i64().unwrap();
    call_op(&mut dispatcher, "root.scan", json!({ "root_id": library_root_id }));
    let resolved = call_op(
        &mut dispatcher,
        "vault.resolve_paths",
        json!({ "paths": copied["vault_paths"] }),
    );
    assert_eq!(resolved["entry_ids"].as_array().unwrap().len(), 3);

    let outside = tmp.0.join("outside");
    fs::create_dir_all(&outside).unwrap();
    let tracked_file = outside.join("tracked.txt");
    fs::write(&tracked_file, b"tracked source").unwrap();
    let tracked = call_op(
        &mut dispatcher,
        "vault.import_paths",
        json!({
            "paths": [tracked_file.to_string_lossy()],
            "policy": "track",
        }),
    );
    assert_eq!(tracked["policy"], json!("track"));
    assert_eq!(tracked["imported_files"], json!(0));
    assert_eq!(tracked["attached_roots"].as_array().unwrap().len(), 1);
    assert_eq!(
        plain_path(std::path::Path::new(tracked["vault_paths"][0].as_str().unwrap())),
        plain_path(&fs::canonicalize(&tracked_file).unwrap())
    );
    assert!(tracked_file.is_file());
    let roots = call_op(&mut dispatcher, "root.list", json!({}));
    assert!(
        roots
            .as_array()
            .unwrap()
            .iter()
            .any(|root| root["abs_path"].as_str().is_some_and(|p| {
                plain_path(std::path::Path::new(p)) == plain_path(&fs::canonicalize(&outside).unwrap())
            })),
        "track policy must attach the dropped file's folder as a monitored root"
    );
}
