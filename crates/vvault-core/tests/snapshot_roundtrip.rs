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

fn scalar<T: rusqlite::types::FromSql>(conn: &Connection, sql: &str, args: impl rusqlite::Params) -> T {
    conn.query_row(sql, args, |row| row.get(0)).unwrap()
}

#[test]
fn snapshot_roundtrip_covers_curated_metadata_and_redacts_secrets() {
    let tmp = TempDir::new("vvault_snapshot_roundtrip");
    let vault_dir = tmp.0.join("vault");
    fs::create_dir_all(&vault_dir).unwrap();
    std::env::set_var("VVAULT_APP_DATA_DIR", tmp.0.join("appdata"));
    let mut dispatcher = Dispatcher::new();
    call_op(
        &mut dispatcher,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Snapshot Vault" }),
    );

    let db_path = vault_dir.join("vault.sqlite");
    let conn = Connection::open(&db_path).unwrap();
    conn.busy_timeout(std::time::Duration::from_secs(3)).unwrap();
    let stamp = "2026-01-01T00:00:00.000Z";
    let abs_root = tmp.0.join("assets").to_string_lossy().to_string();
    conn.execute(
        "INSERT INTO roots
            (label, abs_path, watch_enabled, shadow_enabled, mirror_folders, storage_policy,
             cloud_provider, ignore_globs, status, created_at)
         VALUES ('Assets', ?1, 1, 1, 0, 'copy', 'onedrive', '[\"*.tmp\"]', 'ok', ?2)",
        params![abs_root, stamp],
    )
    .unwrap();
    let root_id: i64 = scalar(&conn, "SELECT id FROM roots WHERE abs_path = ?1", params![abs_root]);
    conn.execute(
        "INSERT INTO folders (id, name, parent_id, icon, color, line_color, sort_order)
         VALUES ('folder-1', 'Shapes', NULL, 'folder', NULL, NULL, 0)",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO tags (name, slug, description) VALUES ('hero', 'hero', 'Hero art')",
        [],
    )
    .unwrap();
    let tag_id: i64 = scalar(&conn, "SELECT id FROM tags WHERE slug = 'hero'", []);
    conn.execute(
        "INSERT INTO field_defs (key, label, field_type, options_json, searchable, sort_order)
         VALUES ('mood', 'Mood', 'text', '[]', 1, 0)",
        [],
    )
    .unwrap();
    let field_id: i64 = scalar(&conn, "SELECT id FROM field_defs WHERE key = 'mood'", []);
    conn.execute(
        "INSERT INTO entries
            (root_id, rel_path, filename, ext, title, note, size_bytes, width, height,
             is_animated, link_status, created_at, modified_at, indexed_at)
         VALUES (?1, 'art/hero.png', 'hero.png', 'png', 'Hero', 'A hero note', 128, 64, 64,
                 0, 'ok', ?2, ?2, ?2)",
        params![root_id, stamp],
    )
    .unwrap();
    let entry_id: i64 = scalar(&conn, "SELECT id FROM entries WHERE title = 'Hero'", []);
    conn.execute(
        "INSERT INTO entry_tags (entry_id, tag_id, added_at) VALUES (?1, ?2, ?3)",
        params![entry_id, tag_id, stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_folders (entry_id, folder_id) VALUES (?1, 'folder-1')",
        params![entry_id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_fields (entry_id, field_def_id, value_json, updated_at)
         VALUES (?1, ?2, '\"bright\"', ?3)",
        params![entry_id, field_id, stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_field_visibility (entry_id, field_def_id, is_hidden)
         VALUES (?1, ?2, 1)",
        params![entry_id, field_id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_annotations
            (id, entry_id, kind, text, geometry_json, style_json, time_start_ms, time_end_ms,
             frame_index, frame_end, fps, page_index, created_at, updated_at)
         VALUES ('ann-1', ?1, 'rectangle', 'Focus here',
                 '{\"x\":0.1,\"y\":0.2,\"w\":0.3,\"h\":0.4}',
                 '{\"color\":\"#ffb347\",\"strokeWidth\":3,\"opacity\":0.8}',
                 100, 900, 2, 18, 24, NULL, ?2, ?2)",
        params![entry_id, stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_ai_knowledge
            (entry_id, summary, keywords_json, objects_json, style_mood, asset_type,
             visible_text, detail_tier, source, model_id, confidence, source_hash, updated_at)
         VALUES (?1, 'A bright hero', '[\"hero\",\"bright\"]', '[\"figure\"]', 'upbeat',
                 'illustration', 'HELLO', 'deep_1x1', 'cloud_sheet', 'vision-1', 0.9,
                 'hash-1', ?2)",
        params![entry_id, stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entry_external_metadata
            (entry_id, exif_json, xmp_json, source_hash, extracted_at, error)
         VALUES (?1, '{\"Make\":\"Camera\"}', '{\"Title\":\"Hero\"}', 'hash-2', ?2, NULL)",
        params![entry_id, stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO smart_folders
            (id, name, icon, color, filter_json, sort_order, created_at, updated_at)
         VALUES ('smart-1', 'Recent Hero', 'filter', '#ffb347', '{\"tags\":[\"hero\"]}',
                 1, ?1, ?1)",
        params![stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES ('semantic_ram_preset', '\"balanced_8gb\"')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO settings (key, value_json) VALUES ('test_api_token', '\"super-secret\"')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO settings (key, value_json)
         VALUES ('ai.config', '{\"providers\":[{\"id\":\"x\",\"api_key_ref\":\"env:SAFE\",\"api_key\":\"leaky\"}]}')",
        [],
    )
    .unwrap();
    drop(conn);

    let jsonl_path = tmp.0.join("snapshot.jsonl");
    let exported = call_op(
        &mut dispatcher,
        "snapshot.export",
        json!({ "format": "jsonl", "out_path": jsonl_path.to_string_lossy() }),
    );
    assert_eq!(exported["exported"], json!(true));
    let jsonl = fs::read_to_string(&jsonl_path).unwrap();
    assert!(jsonl.contains("\"kind\":\"smart_folder\""));
    assert!(jsonl.contains("\"annotations\""));
    assert!(jsonl.contains("\"ann-1\""));
    assert!(jsonl.contains("A bright hero"));
    assert!(jsonl.contains("entry_field_visibility") == false);
    assert!(jsonl.contains("super-secret") == false);
    assert!(jsonl.contains("leaky") == false);
    assert!(jsonl.contains("[redacted]"));
    assert!(jsonl.contains("env:SAFE"));
    let first_export = jsonl.clone();
    call_op(
        &mut dispatcher,
        "snapshot.export",
        json!({ "format": "jsonl", "out_path": jsonl_path.to_string_lossy() }),
    );
    assert_eq!(first_export, fs::read_to_string(&jsonl_path).unwrap());

    let conn = Connection::open(&db_path).unwrap();
    conn.busy_timeout(std::time::Duration::from_secs(3)).unwrap();
    conn.execute("DELETE FROM entry_annotations WHERE entry_id = ?1", params![entry_id])
        .unwrap();
    conn.execute("DELETE FROM entry_ai_knowledge WHERE entry_id = ?1", params![entry_id])
        .unwrap();
    conn.execute("DELETE FROM entry_external_metadata WHERE entry_id = ?1", params![entry_id])
        .unwrap();
    conn.execute("DELETE FROM entry_field_visibility WHERE entry_id = ?1", params![entry_id])
        .unwrap();
    conn.execute("DELETE FROM smart_folders WHERE id = 'smart-1'", [])
        .unwrap();
    conn.execute(
        "UPDATE roots SET storage_policy = 'reference', cloud_provider = NULL,
                shadow_enabled = 0, mirror_folders = 1, ignore_globs = '[]' WHERE id = ?1",
        params![root_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE settings SET value_json = '\"local-secret\"' WHERE key = 'test_api_token'",
        [],
    )
    .unwrap();
    drop(conn);

    let dry_run = call_op(
        &mut dispatcher,
        "snapshot.import",
        json!({
            "format": "jsonl",
            "in_path": jsonl_path.to_string_lossy(),
            "mode": "merge",
            "dry_run": true
        }),
    );
    assert_eq!(dry_run["dry_run"], json!(true));
    assert_eq!(dry_run["mode"], json!("merge"));
    assert!(dry_run["added"].as_u64().unwrap() > 0);
    let conn = Connection::open(&db_path).unwrap();
    let annotation_count: i64 = scalar(
        &conn,
        "SELECT COUNT(*) FROM entry_annotations WHERE entry_id = ?1",
        params![entry_id],
    );
    assert_eq!(annotation_count, 0, "dry run must not write");
    drop(conn);

    let merged = call_op(
        &mut dispatcher,
        "snapshot.import",
        json!({
            "format": "jsonl",
            "in_path": jsonl_path.to_string_lossy(),
            "mode": "merge"
        }),
    );
    assert_eq!(merged["imported"], json!(true));
    let conn = Connection::open(&db_path).unwrap();
    conn.busy_timeout(std::time::Duration::from_secs(3)).unwrap();
    assert_eq!(
        scalar::<i64>(
            &conn,
            "SELECT COUNT(*) FROM entry_annotations WHERE entry_id = ?1",
            params![entry_id],
        ),
        1
    );
    assert_eq!(
        scalar::<String>(
            &conn,
            "SELECT storage_policy FROM roots WHERE label = 'Assets'",
            [],
        ),
        "copy"
    );
    assert_eq!(
        scalar::<Option<String>>(
            &conn,
            "SELECT cloud_provider FROM roots WHERE label = 'Assets'",
            [],
        ),
        Some("onedrive".to_string())
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT shadow_enabled FROM roots WHERE label = 'Assets'", []),
        1
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT mirror_folders FROM roots WHERE label = 'Assets'", []),
        0
    );
    assert_eq!(
        scalar::<String>(&conn, "SELECT ignore_globs FROM roots WHERE label = 'Assets'", []),
        "[\"*.tmp\"]"
    );
    let annotation_geometry: Value = serde_json::from_str(&scalar::<String>(
        &conn,
        "SELECT geometry_json FROM entry_annotations WHERE entry_id = ?1 AND id = 'ann-1'",
        params![entry_id],
    ))
    .unwrap();
    assert_eq!(
        annotation_geometry,
        json!({"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4})
    );
    assert_eq!(
        scalar::<i64>(
            &conn,
            "SELECT time_end_ms FROM entry_annotations WHERE entry_id = ?1 AND id = 'ann-1'",
            params![entry_id],
        ),
        900
    );
    assert_eq!(
        scalar::<String>(&conn, "SELECT name FROM smart_folders WHERE id = 'smart-1'", []),
        "Recent Hero"
    );
    assert_eq!(
        scalar::<String>(
            &conn,
            "SELECT summary FROM entry_ai_knowledge WHERE entry_id = ?1",
            params![entry_id],
        ),
        "A bright hero"
    );
    assert_eq!(
        scalar::<String>(
            &conn,
            "SELECT exif_json FROM entry_external_metadata WHERE entry_id = ?1",
            params![entry_id],
        ),
        "{\"Make\":\"Camera\"}"
    );
    assert_eq!(
        scalar::<i64>(
            &conn,
            "SELECT COUNT(*) FROM entry_field_visibility WHERE entry_id = ?1",
            params![entry_id],
        ),
        1
    );
    assert_eq!(
        scalar::<String>(
            &conn,
            "SELECT value_json FROM settings WHERE key = 'test_api_token'",
            [],
        ),
        "\"local-secret\""
    );
    drop(conn);

    let ttl_path = tmp.0.join("snapshot.ttl");
    call_op(
        &mut dispatcher,
        "snapshot.export",
        json!({ "format": "turtle", "out_path": ttl_path.to_string_lossy() }),
    );
    let ttl = fs::read_to_string(&ttl_path).unwrap();
    assert!(ttl.contains("vv:record \""));
    let conn = Connection::open(&db_path).unwrap();
    conn.execute("DELETE FROM entry_annotations WHERE entry_id = ?1", params![entry_id])
        .unwrap();
    drop(conn);
    let ttl_import = call_op(
        &mut dispatcher,
        "snapshot.import",
        json!({
            "format": "turtle",
            "in_path": ttl_path.to_string_lossy(),
            "mode": "merge"
        }),
    );
    assert_eq!(ttl_import["imported"], json!(true));
    let conn = Connection::open(&db_path).unwrap();
    assert_eq!(
        scalar::<i64>(
            &conn,
            "SELECT COUNT(*) FROM entry_annotations WHERE entry_id = ?1",
            params![entry_id],
        ),
        1
    );
    conn.execute(
        "INSERT INTO tags (name, slug, description) VALUES ('extra', 'extra', 'Extra')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO smart_folders (id, name, icon, filter_json, sort_order, created_at, updated_at)
         VALUES ('smart-extra', 'Extra', 'filter', '{}', 2, ?1, ?1)",
        params![stamp],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO entries (title, filename, ext, link_status, created_at, modified_at, indexed_at)
         VALUES ('Extra entry', 'extra.txt', 'txt', 'ok', ?1, ?1, ?1)",
        params![stamp],
    )
    .unwrap();
    drop(conn);

    let replaced = call_op(
        &mut dispatcher,
        "snapshot.import",
        json!({
            "format": "jsonl",
            "in_path": jsonl_path.to_string_lossy(),
            "mode": "replace"
        }),
    );
    assert_eq!(replaced["mode"], json!("replace"));
    let conn = Connection::open(&db_path).unwrap();
    assert_eq!(
        scalar::<String>(&conn, "SELECT value_json FROM settings WHERE key = 'test_api_token'", []),
        "\"local-secret\"",
        "replace must not resurrect redacted secrets"
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT COUNT(*) FROM entries WHERE title = 'Extra entry'", []),
        0
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT COUNT(*) FROM tags WHERE slug = 'extra'", []),
        0
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT COUNT(*) FROM entries WHERE title = 'Hero'", []),
        1
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT COUNT(*) FROM entry_annotations", []),
        1
    );
    assert_eq!(
        scalar::<i64>(&conn, "SELECT COUNT(*) FROM smart_folders WHERE id = 'smart-extra'", []),
        0
    );
}
