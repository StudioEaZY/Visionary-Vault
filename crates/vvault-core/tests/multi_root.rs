use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use vvault_core::fs_engine::{reconcile_gallery_standards, reconcile_gallery_standards_for_root};
use vvault_core::{parse_dot_op, Dispatcher, ParsedOp, VaultDb};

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

fn entry_count(db: &VaultDb, root_id: i64) -> i64 {
    db.reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE root_id = ?1 AND deletion_date IS NULL",
            rusqlite::params![root_id],
            |row| row.get(0),
        )
        .unwrap()
}

#[test]
fn ten_root_scan_completes_and_gallery_reconcile_is_scoped_to_the_scanned_root() {
    let tmp = TempDir::new("vvault_multi_root");
    let appdata = tmp.0.join("appdata");
    let vault_dir = tmp.0.join("vault");
    let roots_root = tmp.0.join("roots");
    fs::create_dir_all(&roots_root).unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", &appdata);
    std::env::set_var("VVAULT_GOODBYE_DIR", tmp.0.join("goodbye"));

    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Ten Root Vault" }),
    );
    let mut root_ids = Vec::new();
    let mut root_dirs = Vec::new();
    for index in 0..10 {
        let root_dir = roots_root.join(format!("root-{index:02}"));
        fs::create_dir_all(&root_dir).unwrap();
        fs::write(root_dir.join("keep.txt"), format!("root {index}")).unwrap();
        let added = call_op(
            &mut dispatcher,
            "root.add",
            json!({
                "label": format!("Root {index}"),
                "abs_path": root_dir.to_string_lossy(),
                "watch_enabled": false,
                "shadow_enabled": false,
                "mirror_folders": false,
            }),
        );
        root_ids.push(added["root_id"].as_i64().unwrap());
        root_dirs.push(root_dir);
    }
    let scan = call_op(&mut dispatcher, "root.scan", json!({}));
    assert_eq!(scan["inserted"], json!(10), "ten roots must all index");

    let mut db = VaultDb::open(&vault_dir).unwrap();
    db.writer
        .execute(
            "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_kind', 'gallery')",
            [],
        )
        .unwrap();
    for index in 0..2 {
        let root_dir = &root_dirs[index];
        fs::rename(root_dir.join("keep.txt"), root_dir.join(".DS_Store")).unwrap();
        db.writer
            .execute(
                "UPDATE entries SET rel_path = '.DS_Store', filename = '.DS_Store', title = '.DS_Store', ext = '' WHERE root_id = ?1",
                rusqlite::params![root_ids[index]],
            )
            .unwrap();
    }
    assert_eq!(entry_count(&db, root_ids[0]), 1);
    assert_eq!(entry_count(&db, root_ids[1]), 1);

    let (pruned_first, conflicts_first) =
        reconcile_gallery_standards_for_root(&mut db, Some(root_ids[0])).unwrap();
    assert_eq!(pruned_first, 1);
    assert!(conflicts_first.is_empty());
    assert_eq!(
        entry_count(&db, root_ids[0]),
        0,
        "the scanned root should be reconciled"
    );
    assert_eq!(
        entry_count(&db, root_ids[1]),
        1,
        "a different root must not be reconciled by a per-root scan"
    );

    let (pruned_all, _) = reconcile_gallery_standards(&mut db).unwrap();
    assert_eq!(pruned_all, 1, "the remaining root is handled by a full reconcile");
    assert_eq!(entry_count(&db, root_ids[1]), 0);
    for root_id in &root_ids[2..] {
        assert_eq!(entry_count(&db, *root_id), 1);
    }
}
