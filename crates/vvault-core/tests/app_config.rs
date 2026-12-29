use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::json;
use vvault_core::{app_config, app_paths, parse_dot_op, refresh_entry_fts, Dispatcher, ParsedOp, VaultDb};

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: serde_json::Value) -> serde_json::Value {
    match parse_dot_op(op, params).unwrap() {
        ParsedOp::Message(message) => dispatcher.dispatch(message).unwrap().payload,
        ParsedOp::Query(query) => dispatcher.query(query).unwrap(),
    }
}

#[test]
fn migrates_legacy_paths_and_global_ai_config_and_initializes_schema_v8() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("vvault_batch1_{nanos}_{}", std::process::id()));
    let app_root = root.join("appdata");
    let legacy = root.join("legacy_vvault");
    fs::create_dir_all(legacy.join("models/pack")).unwrap();
    fs::create_dir_all(legacy.join("logs")).unwrap();
    fs::write(legacy.join("models/pack/model.bin"), b"model").unwrap();
    fs::write(legacy.join("logs/crash.log"), b"log").unwrap();

    std::env::set_var("VVAULT_APP_DATA_DIR", &app_root);
    std::env::set_var("VVAULT_LEGACY_APP_DATA_DIR", &legacy);
    assert_eq!(app_paths::app_data_dir(), app_root);
    let report = app_paths::migrate_legacy_app_data();
    assert_eq!(report["moved"].as_array().unwrap().len(), 2);
    assert!(app_root.join("models/pack/model.bin").is_file());
    assert!(app_root.join("logs/crash.log").is_file());
    assert!(!legacy.join("models").exists());
    assert!(!legacy.join("logs").exists());

    let vault_a = root.join("vault-a");
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_a.to_string_lossy(), "name": "A" }),
    );
    call_op(
        &mut dispatcher,
        "settings.set",
        json!({
            "key": "ai.config",
            "value": {
                "providers": [{
                    "id": "legacy-provider",
                    "label": "Legacy",
                    "base_url": "http://127.0.0.1:9/v1"
                }],
                "routing": {},
                "personalization": false
            }
        }),
    );
    assert!(app_config::ai_config_path().is_file());
    let loaded = app_config::load_ai_config_value().unwrap().unwrap();
    assert_eq!(loaded["providers"][0]["id"], json!("legacy-provider"));

    let vault_b = root.join("vault-b");
    let db_b = VaultDb::create(&vault_b, "B").unwrap();
    let loaded_again = app_config::load_or_migrate_ai_config(&db_b).unwrap();
    assert_eq!(loaded_again["providers"][0]["id"], json!("legacy-provider"));

    let vault_c = root.join("vault-c");
    let db_c = VaultDb::create(&vault_c, "C").unwrap();
    let columns: Vec<String> = {
        let mut stmt = db_c
            .reader
            .prepare("PRAGMA table_info(entry_ai_knowledge)")
            .unwrap();
        stmt.query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    };
    for name in ["asset_type", "visible_text", "detail_tier"] {
        assert!(columns.iter().any(|column| column == name), "missing {name}");
    }
    let policy_columns: Vec<String> = {
        let mut stmt = db_c.reader.prepare("PRAGMA table_info(roots)").unwrap();
        stmt.query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    };
    assert!(policy_columns
        .iter()
        .any(|column| column == "storage_policy"));
    let schema_version: String = db_c
        .reader
        .query_row(
            "SELECT value FROM vault_meta WHERE key = 'schema_version'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(schema_version, "8");
    for table in [
        "entry_annotations",
        "entry_external_metadata",
        "shadow_conflicts",
        "deletion_reviews",
        "deletion_review_entries",
    ] {
        let exists: i64 = db_c
            .reader
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                rusqlite::params![table],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(exists, 1, "missing table {table}");
    }

    db_c.writer
        .execute(
            "INSERT INTO entries (filename, ext, title, created_at, modified_at, indexed_at)
             VALUES ('frame.png', 'png', 'Frame', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
    let eid = db_c.writer.last_insert_rowid();
    db_c.writer
        .execute(
            "INSERT INTO entry_ai_knowledge
             (entry_id, summary, keywords_json, objects_json, style_mood, asset_type, visible_text, detail_tier, source, model_id, confidence, updated_at)
             VALUES (?1, 'poster', '[]', '[]', 'bold', 'poster', 'Launch Night', 'detailed_2x2', 'cloud_sheet', 'vision', 0.9, '2026-01-01T00:00:00Z')",
            rusqlite::params![eid],
        )
        .unwrap();
    refresh_entry_fts(&db_c.writer, eid).unwrap();
    let fts_hits: i64 = db_c
        .writer
        .query_row(
            "SELECT COUNT(*) FROM entries_fts WHERE rowid = ?1 AND entries_fts MATCH 'poster OR Launch'",
            rusqlite::params![eid],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(fts_hits, 1);

    drop(dispatcher);
    drop(db_c);
    drop(db_b);
    let _ = fs::remove_dir_all(&root);
    std::env::remove_var("VVAULT_APP_DATA_DIR");
    std::env::remove_var("VVAULT_LEGACY_APP_DATA_DIR");
}
