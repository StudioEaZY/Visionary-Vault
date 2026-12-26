use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use image::{ImageBuffer, Rgba};
use serde_json::{json, Value};
use vvault_core::{
    parse_dot_op, query_vault_dir, resolve_asset_file_for_dir, scan_roots_with_progress,
    CoreError, Dispatcher, ParsedOp, RootAction, VaultDb, VaultMessage,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let p = std::env::temp_dir().join(format!("{prefix}_{nanos}_{}", std::process::id()));
        fs::create_dir_all(&p).unwrap();
        Self(p)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn call_op(dispatcher: &mut Dispatcher, op: &str, params: Value) -> Value {
    match parse_dot_op(op, params).expect("parse_dot_op should succeed") {
        ParsedOp::Message(m) => dispatcher.dispatch(m).expect("dispatch should succeed").payload,
        ParsedOp::Query(q) => dispatcher.query(q).expect("query should succeed"),
    }
}

fn write_tiny_png(path: &Path, r: u8, g: u8, b: u8) {
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_pixel(4, 4, Rgba([r, g, b, 255]));
    img.save(path).unwrap();
}

#[test]
fn concurrent_wal_reads_during_chunked_scan_and_eagle_junk_filter() {
    let vault_tmp = TempDir::new("vvault_p5_wal_vault");
    let root_tmp = TempDir::new("vvault_p5_wal_root");

    // Seed 600 small files across folders (> 500-row chunk size)
    for idx in 0..600usize {
        let sub = root_tmp.0.join(format!("batch_{}", idx / 100));
        fs::create_dir_all(&sub).unwrap();
        let p = sub.join(format!("asset_{idx:04}.txt"));
        fs::write(&p, format!("Asset payload #{idx}")).unwrap();
    }

    // Seed OS junk & nested Eagle .library clutter that MUST be ignored by directory scanner
    fs::write(root_tmp.0.join(".DS_Store"), b"macjunk").unwrap();
    fs::write(root_tmp.0.join("Thumbs.db"), b"winjunk").unwrap();
    let sample_lib = root_tmp.0.join("Sample.library");
    let sample_info = sample_lib.join("images").join("ABC123.info");
    fs::create_dir_all(&sample_info).unwrap();
    fs::write(
        sample_lib.join("metadata.json"),
        json!({ "folders": [], "tagsGroups": [], "modificationTime": 1700000000000i64 })
            .to_string(),
    )
    .unwrap();
    fs::write(
        sample_info.join("metadata.json"),
        json!({ "id": "ABC123", "name": "IgnoredInner", "ext": "png" }).to_string(),
    )
    .unwrap();
    write_tiny_png(&sample_info.join("foo_thumbnail.png"), 20, 40, 200);
    write_tiny_png(&sample_info.join("photo.png"), 200, 40, 20);

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "WAL Concurrency Vault" }),
    );
    d.dispatch(VaultMessage::Root(RootAction::Add {
        label: "ChunkRoot".into(),
        abs_path: root_tmp.0.to_string_lossy().to_string(),
        watch_enabled: false,
        shadow_enabled: false,
        mirror_folders: false,
    }))
    .unwrap();
    drop(d);

    let scanning = Arc::new(AtomicBool::new(true));
    let scanning_bg = Arc::clone(&scanning);
    let vdir_bg = vault_tmp.0.clone();

    let writer_handle = std::thread::spawn(move || {
        let mut scan_db = VaultDb::open(&vdir_bg).expect("background writer opens VaultDb");
        let mut events = 0usize;
        let (res, _) = scan_roots_with_progress(
            &mut scan_db,
            None,
            Some(&mut |_ev| {
                events += 1;
            }),
        )
        .expect("chunked background scan succeeds");
        scanning_bg.store(false, Ordering::SeqCst);
        (res, events)
    });

    // Concurrently execute WAL read queries without locking the scanner writer
    let mut read_ops = 0usize;
    while scanning.load(Ordering::SeqCst) || read_ops < 5 {
        let stats = query_vault_dir(
            Some(&vault_tmp.0),
            0,
            parse_dot_op("vault.stats", json!({}))
                .unwrap()
                .into_query()
                .unwrap(),
        )
        .expect("concurrent vault.stats read must never fail");
        assert_eq!(stats["vault_open"], json!(true));

        let win = query_vault_dir(
            Some(&vault_tmp.0),
            0,
            parse_dot_op(
                "search.window",
                json!({ "offset": 0, "limit": 25, "query_seq": read_ops + 1 }),
            )
            .unwrap()
            .into_query()
            .unwrap(),
        )
        .expect("concurrent search.window read must never fail");
        assert!(win["window"].is_array());
        read_ops += 1;
        if !scanning.load(Ordering::SeqCst) {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }

    let (scan_payload, _events) = writer_handle.join().expect("scanner thread joined cleanly");
    assert_eq!(scan_payload["inserted"], json!(601));
    assert!(scan_payload["ignored_junk"].as_u64().unwrap() >= 4);
    let detected = scan_payload["eagle_libraries_detected"]
        .as_array()
        .expect("eagle_libraries_detected array");
    assert!(detected
        .iter()
        .any(|v| v.as_str().unwrap_or("").contains("Sample.library")));

    // Confirm zero Eagle metadata or OS junk entries leaked into gallery
    let final_stats = query_vault_dir(
        Some(&vault_tmp.0),
        0,
        parse_dot_op("vault.stats", json!({}))
            .unwrap()
            .into_query()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(final_stats["total_entries"], json!(601));
}

trait IntoQueryExt {
    fn into_query(self) -> Option<vvault_core::VaultQuery>;
}
impl IntoQueryExt for ParsedOp {
    fn into_query(self) -> Option<vvault_core::VaultQuery> {
        match self {
            ParsedOp::Query(q) => Some(q),
            ParsedOp::Message(_) => None,
        }
    }
}

#[test]
fn shadow_guard_hardlink_reconcile_restore_keep_and_purge() {
    let vault_tmp = TempDir::new("vvault_p5_shadow_vault");
    let root_tmp = TempDir::new("vvault_p5_shadow_root");

    let mut original_paths = Vec::new();
    for idx in 0..9usize {
        let p = root_tmp.0.join(format!("shot_{idx:02}.png"));
        write_tiny_png(&p, (20 * idx) as u8, 120, 220);
        original_paths.push(p);
    }
    let sample_bytes_0 = fs::read(&original_paths[0]).unwrap();

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Shadow Vault" }),
    );
    let add_res = d
        .dispatch(VaultMessage::Root(RootAction::Add {
            label: "ShadowRoot".into(),
            abs_path: root_tmp.0.to_string_lossy().to_string(),
            watch_enabled: false,
            shadow_enabled: true,
            mirror_folders: false,
        }))
        .unwrap();
    let root_id = add_res.payload["root_id"].as_i64().unwrap();
    let roots = call_op(&mut d, "root.list", json!({}));
    assert_eq!(roots[0]["shadow_enabled"], json!(true));
    assert_eq!(roots[0]["same_volume_shadow"], json!(true));

    let scan = call_op(&mut d, "root.scan", json!({ "root_id": root_id }));
    assert_eq!(scan["inserted"], json!(9));

    // Verify 9 shadow hardlink files exist under <vault_dir>/shadow/YYYY-MM/
    let shadow_files: Vec<_> = fs::read_dir(vault_tmp.0.join("shadow"))
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
        .into_iter()
        .flat_map(|bucket| {
            let p = bucket.path();
            if p.is_dir() {
                fs::read_dir(&p)
                    .unwrap()
                    .collect::<Result<Vec<_>, _>>()
                    .unwrap()
            } else {
                vec![bucket]
            }
        })
        .collect();
    assert_eq!(shadow_files.len(), 9);

    // Delete all 9 originals on disk externally!
    for p in &original_paths {
        fs::remove_file(p).unwrap();
    }

    let reconcile = call_op(&mut d, "shadow.reconcile", json!({}));
    assert_eq!(reconcile["newly_missing"], json!(9));
    assert_eq!(reconcile["pending_count"], json!(9));

    let queue = call_op(&mut d, "shadow.reconcile_queue", json!({}));
    let items = queue.as_array().unwrap();
    assert_eq!(items.len(), 9);

    let all_ids: Vec<i64> = items
        .iter()
        .map(|it| it["entry_id"].as_i64().unwrap())
        .collect();
    let first_orig_path = PathBuf::from(items[0]["original_path"].as_str().unwrap());

    // Media resolver must still serve the file via shadow fallback while original is gone!
    let (resolved, ext) = resolve_asset_file_for_dir(&vault_tmp.0, all_ids[0])
        .unwrap()
        .expect("shadow fallback resolves vanished original");
    assert!(resolved.starts_with(vault_tmp.0.join("shadow")));
    assert_eq!(ext, "png");

    // 1. Restore first 3 back onto disk
    let restore_ids = all_ids[0..3].to_vec();
    let res_restore = call_op(
        &mut d,
        "shadow.resolve_batch",
        json!({ "entry_ids": restore_ids, "resolution": "restore" }),
    );
    assert_eq!(res_restore["resolved"], json!(3));
    assert!(first_orig_path.is_file());
    if first_orig_path == original_paths[0] {
        assert_eq!(fs::read(&first_orig_path).unwrap(), sample_bytes_0);
    }

    // 2. Keep next 3 managed in vault
    let keep_ids = all_ids[3..6].to_vec();
    let res_keep = call_op(
        &mut d,
        "shadow.resolve_batch",
        json!({ "entry_ids": keep_ids, "resolution": "keep_managed" }),
    );
    assert_eq!(res_keep["resolved"], json!(3));
    let (kept_path, _) = resolve_asset_file_for_dir(&vault_tmp.0, keep_ids[0])
        .unwrap()
        .expect("kept entry remains served from shadow");
    assert!(kept_path.is_file());

    // 3. Trash final 3, then Purge and verify shadow files unlinked!
    let trash_ids = all_ids[6..9].to_vec();
    let queue_before_trash = call_op(&mut d, "shadow.reconcile_queue", json!({}));
    let trashed_shadow_paths: Vec<PathBuf> = queue_before_trash
        .as_array()
        .unwrap()
        .iter()
        .filter(|it| trash_ids.contains(&it["entry_id"].as_i64().unwrap()))
        .map(|it| vault_tmp.0.join("shadow").join(it["shadow_rel_path"].as_str().unwrap()))
        .collect();
    assert_eq!(trashed_shadow_paths.len(), 3);

    call_op(
        &mut d,
        "shadow.resolve_batch",
        json!({ "entry_ids": trash_ids, "resolution": "trash", "policy": "14d" }),
    );
    let queue_after = call_op(&mut d, "shadow.reconcile_queue", json!({}));
    assert_eq!(queue_after.as_array().unwrap().len(), 0);

    call_op(
        &mut d,
        "trash.purge",
        json!({ "entry_ids": trash_ids, "folder_ids": [] }),
    );
    for sp in trashed_shadow_paths {
        assert!(
            !sp.exists(),
            "purging entry must unlink its shadow file at {}",
            sp.display()
        );
    }
}

#[test]
fn real_assets_library_readonly_inspect_and_inplace_port() {
    let lib_path = Path::new(r"C:\Users\eazy4\Documents\Eagle\Assets.library");
    if !lib_path.is_dir() {
        return;
    }

    let root_entries_before: Vec<String> = fs::read_dir(lib_path)
        .unwrap()
        .filter_map(|e| e.ok().map(|x| x.file_name().to_string_lossy().to_string()))
        .collect();
    let meta_mtime_before = fs::metadata(lib_path.join("metadata.json"))
        .unwrap()
        .modified()
        .unwrap();

    let vault_tmp = TempDir::new("vvault_p5_real_eagle");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Real Eagle Check" }),
    );

    let inspect = call_op(
        &mut d,
        "eagle.inspect",
        json!({ "library_path": lib_path.to_string_lossy() }),
    );
    assert_eq!(inspect["total_assets"], json!(1517));
    assert_eq!(inspect["deleted_assets"], json!(5));
    assert!(inspect["folder_count"].as_u64().unwrap() > 0);
    assert!(!inspect["diagnostics"].as_array().unwrap().is_empty());

    let port = call_op(
        &mut d,
        "eagle.port",
        json!({
            "library_path": lib_path.to_string_lossy(),
            "port_mode": "in_place_readonly",
            "excluded_folder_ids": [],
            "include_trashed": true
        }),
    );
    assert!(port["ported_count"].as_u64().unwrap() > 1000);
    assert!(port["folders_created"].as_u64().unwrap() > 0);
    assert!(port["tags_created"].as_u64().unwrap() > 0);
    assert!(port["links_imported"].as_u64().unwrap() > 0);
    let log_path = PathBuf::from(port["log_path"].as_str().unwrap());
    assert!(log_path.is_file(), "port audit log should exist");

    // Verify in-place ported entries actually populate rel_path and resolve original media on disk
    let win = call_op(
        &mut d,
        "search.window",
        json!({ "offset": 0, "limit": 5, "query_seq": 1 }),
    );
    let first_eid = win["window"][0]["id"].as_i64().unwrap();
    let detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": first_eid }));
    assert!(
        detail["rel_path"].as_str().is_some_and(|s| !s.is_empty()),
        "in-place Eagle port must populate rel_path for lazy thumb/media resolution: {detail:#}"
    );
    let (resolved_asset, _) = resolve_asset_file_for_dir(&vault_tmp.0, first_eid)
        .unwrap()
        .expect("in-place ported entry resolves original file on disk");
    assert!(resolved_asset.is_file());

    // Verify Assets.library was NEVER written to!
    let root_entries_after: Vec<String> = fs::read_dir(lib_path)
        .unwrap()
        .filter_map(|e| e.ok().map(|x| x.file_name().to_string_lossy().to_string()))
        .collect();
    let meta_mtime_after = fs::metadata(lib_path.join("metadata.json"))
        .unwrap()
        .modified()
        .unwrap();
    assert_eq!(root_entries_before, root_entries_after);
    assert_eq!(meta_mtime_before, meta_mtime_after);
}

#[test]
fn synthetic_eagle_hardlink_port_and_gated_cleanup() {
    let lib_tmp = TempDir::new("vvault_p5_synth_eagle_lib");
    let vault_tmp = TempDir::new("vvault_p5_synth_eagle_vault");

    let images_dir = lib_tmp.0.join("images");
    fs::create_dir_all(&images_dir).unwrap();

    // Master metadata.json with "" array quirks and tagsGroups
    fs::write(
        lib_tmp.0.join("metadata.json"),
        json!({
            "applicationVersion": "4.0.0",
            "modificationTime": 1753973616348i64,
            "folders": [{
                "id": "FOL1",
                "name": "Illustrations",
                "description": "Hero illustrations",
                "children": "",
                "tags": "",
                "iconColor": "blue",
                "modificationTime": 1753973616348i64
            }],
            "quickAccess": [{ "type": "folder", "id": "FOL1" }],
            "smartFolders": [],
            "tagsGroups": [{
                "id": "TG1",
                "name": "Styles",
                "color": "#3b82f6",
                "tags": ["Vector", "Hero"]
            }]
        })
        .to_string(),
    )
    .unwrap();
    fs::write(
        lib_tmp.0.join("tags.json"),
        json!({ "historyTags": ["Vector", "Hero", "Archived"], "starredTags": ["Hero"] })
            .to_string(),
    )
    .unwrap();

    // Active item 1 with _thumbnail.png and unknown schema key "futureField"
    let info1 = images_dir.join("EAGLE_ITEM_1.info");
    fs::create_dir_all(&info1).unwrap();
    write_tiny_png(&info1.join("concept_art.png"), 250, 90, 40);
    write_tiny_png(&info1.join("concept_art_thumbnail.png"), 250, 90, 40);
    fs::write(
        info1.join("metadata.json"),
        json!({
            "id": "EAGLE_ITEM_1",
            "name": "Concept Art",
            "size": fs::metadata(info1.join("concept_art.png")).unwrap().len(),
            "btime": 1753973614036i64,
            "mtime": 1753973616027i64,
            "ext": "png",
            "tags": ["Vector"],
            "folders": ["FOL1"],
            "isDeleted": false,
            "url": "https://studioeazy.dev/art/1",
            "annotation": "Hand-checked concept",
            "width": 4,
            "height": 4,
            "palettes": [{"color": [250, 90, 40], "ratio": 100, "$$hashKey": "object:1"}],
            "futureField": 42
        })
        .to_string(),
    )
    .unwrap();

    // Active item 2
    let info2 = images_dir.join("EAGLE_ITEM_2.info");
    fs::create_dir_all(&info2).unwrap();
    write_tiny_png(&info2.join("hero_badge.png"), 40, 180, 240);
    fs::write(
        info2.join("metadata.json"),
        json!({
            "id": "EAGLE_ITEM_2",
            "name": "Hero Badge",
            "size": fs::metadata(info2.join("hero_badge.png")).unwrap().len(),
            "btime": 1753973614036i64,
            "mtime": 1753973616027i64,
            "ext": "png",
            "tags": ["Hero"],
            "folders": ["FOL1"],
            "isDeleted": false,
            "url": "",
            "annotation": "",
            "width": 4,
            "height": 4,
            "palettes": [{"color": [40, 180, 240], "ratio": 100}]
        })
        .to_string(),
    )
    .unwrap();

    // Trashed item 3
    let info3 = images_dir.join("EAGLE_ITEM_3.info");
    fs::create_dir_all(&info3).unwrap();
    write_tiny_png(&info3.join("old_draft.png"), 100, 100, 100);
    fs::write(
        info3.join("metadata.json"),
        json!({
            "id": "EAGLE_ITEM_3",
            "name": "Old Draft",
            "size": fs::metadata(info3.join("old_draft.png")).unwrap().len(),
            "btime": 1753973614036i64,
            "mtime": 1753973616027i64,
            "ext": "png",
            "tags": [],
            "folders": [],
            "isDeleted": true,
            "deletedTime": 1753973616027i64,
            "url": "",
            "annotation": "",
            "width": 4,
            "height": 4,
            "palettes": []
        })
        .to_string(),
    )
    .unwrap();

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Synth Eagle Vault" }),
    );

    let inspect = call_op(
        &mut d,
        "eagle.inspect",
        json!({ "library_path": lib_tmp.0.to_string_lossy() }),
    );
    assert_eq!(inspect["total_assets"], json!(3));
    assert_eq!(inspect["deleted_assets"], json!(1));
    let diags = inspect["diagnostics"].as_array().unwrap();
    assert!(diags.iter().any(|x| x["severity"] == json!("new_schema")));
    assert!(diags.iter().any(|x| x["severity"] == json!("quirk_handled")));

    let port = call_op(
        &mut d,
        "eagle.port",
        json!({
            "library_path": lib_tmp.0.to_string_lossy(),
            "port_mode": "hardlink_shadow",
            "excluded_folder_ids": [],
            "include_trashed": false
        }),
    );
    assert_eq!(port["ported_count"], json!(2));
    assert_eq!(port["shadow_links_created"], json!(2));

    let audit = call_op(
        &mut d,
        "eagle.cleanup_audit",
        json!({ "library_path": lib_tmp.0.to_string_lossy() }),
    );
    assert_eq!(
        audit["safe_to_delete_count"],
        json!(2),
        "unexpected cleanup_audit response: {audit:#}"
    );
    assert_eq!(audit["blocked_count"], json!(0));

    // Wrong confirm token must be rejected
    let wrong_msg = parse_dot_op(
        "eagle.cleanup_execute",
        json!({ "library_path": lib_tmp.0.to_string_lossy(), "confirm_token": "WRONG_TOKEN" }),
    )
    .unwrap();
    if let ParsedOp::Message(m) = wrong_msg {
        let err = d.dispatch(m).unwrap_err();
        assert!(matches!(err, CoreError::Validation(_)));
    }

    // Valid token removes verified active .info dirs while keeping shadow files readable
    let cleanup = call_op(
        &mut d,
        "eagle.cleanup_execute",
        json!({
            "library_path": lib_tmp.0.to_string_lossy(),
            "confirm_token": "DELETE_VERIFIED_EAGLE_ORIGINALS"
        }),
    );
    assert_eq!(cleanup["removed_info_dirs"], json!(2));
    assert!(!info1.exists());
    assert!(!info2.exists());

    let win = call_op(
        &mut d,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 1 }),
    );
    assert_eq!(win["total_count"], json!(2));
    for item in win["window"].as_array().unwrap() {
        let eid = item["id"].as_i64().unwrap();
        let (resolved, _) = resolve_asset_file_for_dir(&vault_tmp.0, eid)
            .unwrap()
            .expect("shadow file remains readable after cleanup");
        assert!(resolved.is_file());
    }
}

#[test]
fn legacy_pre_phase5_db_migrates_cleanly() {
    let vault_tmp = TempDir::new("vvault_p6_legacy_db");
    let db_path = vault_tmp.0.join("vault.sqlite");
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE vault_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO vault_meta (key, value) VALUES ('vault_name', 'Legacy Studio');
             CREATE TABLE roots (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 label TEXT NOT NULL,
                 abs_path TEXT NOT NULL UNIQUE,
                 watch_enabled INTEGER NOT NULL DEFAULT 1,
                 status TEXT NOT NULL DEFAULT 'ok',
                 created_at TEXT NOT NULL
             );
             CREATE TABLE entries (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 root_id INTEGER REFERENCES roots(id) ON DELETE SET NULL,
                 rel_path TEXT,
                 filename TEXT NOT NULL,
                 ext TEXT NOT NULL,
                 title TEXT NOT NULL,
                 note TEXT NOT NULL DEFAULT '',
                 size_bytes INTEGER NOT NULL DEFAULT 0,
                 width INTEGER NOT NULL DEFAULT 0,
                 height INTEGER NOT NULL DEFAULT 0,
                 duration_ms INTEGER,
                 file_mtime_ms INTEGER NOT NULL DEFAULT 0,
                 quick_hash_blake3 TEXT,
                 full_hash_blake3 TEXT,
                 is_animated INTEGER NOT NULL DEFAULT 0,
                 link_status TEXT NOT NULL DEFAULT 'ok',
                 created_at TEXT NOT NULL,
                 modified_at TEXT NOT NULL,
                 indexed_at TEXT NOT NULL,
                 deletion_date TEXT,
                 deletion_policy TEXT,
                 UNIQUE(root_id, rel_path)
             );",
        )
        .unwrap();
    }

    let mut d = Dispatcher::new();
    let open_res = call_op(
        &mut d,
        "vault.open",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy() }),
    );
    assert_eq!(open_res["opened"], json!(true));
    assert_eq!(open_res["name"], json!("Legacy Studio"));

    let stats = call_op(&mut d, "vault.stats", json!({}));
    assert_eq!(stats["vault_open"], json!(true));
}

#[test]
fn vault_discover_multi_folder_search_and_common_colors() {
    let vault_tmp = TempDir::new("vvault_p6_multi_folder");
    let mut d = Dispatcher::new();

    // vault.discover must work before any vault is opened
    let disc = call_op(&mut d, "vault.discover", json!({}));
    assert_eq!(disc["presets"].as_array().unwrap().len(), 3);
    assert!(disc["ghost_vault_dir"].as_str().unwrap().contains("ghost_eagle_preview"));
    assert_eq!(disc["gallery_vault"]["label"], json!("Gallery Vault"));
    assert!(disc["gallery_vault"]["roots"].is_array());

    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Phase 6 Multi" }),
    );
    let f1 = call_op(&mut d, "folder.create", json!({ "name": "Alpha", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    let f2 = call_op(&mut d, "folder.create", json!({ "name": "Beta", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    let f3 = call_op(&mut d, "folder.create", json!({ "name": "Gamma", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    let e1 = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "A1", "file_type": "colour", "note": "#FF0055", "folder_ids": [f1] }),
    )["entry_id"]
        .as_i64()
        .unwrap();
    let e2 = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "B1", "file_type": "colour", "note": "#00FFAA", "folder_ids": [f2] }),
    )["entry_id"]
        .as_i64()
        .unwrap();
    let _e3 = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "C1", "file_type": "md", "note": "third", "folder_ids": [f3] }),
    );
    call_op(&mut d, "palette.set", json!({ "entry_id": e1, "colors": ["#ff0055", "#112233"] }));
    call_op(&mut d, "palette.set", json!({ "entry_id": e2, "colors": ["#ff0055", "#00ffaa"] }));

    let multi = call_op(
        &mut d,
        "search.window",
        json!({ "folder_ids": [f1, f2], "offset": 0, "limit": 20, "query_seq": 1 }),
    );
    assert_eq!(multi["total_count"], json!(2));

    let facets = call_op(&mut d, "search.facets", json!({}));
    let common = facets["common_colors"].as_array().unwrap();
    assert_eq!(common[0], json!("#ff0055"));
}

#[test]
fn vault_delete_and_clipboard_screenshot_ingest_work() {
    let vault_tmp = TempDir::new("vvault_p7_clip_del");
    let non_vault = TempDir::new("vvault_p7_non_vault");
    let mut d = Dispatcher::new();

    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "DeleteClip Vault" }),
    );
    let fid = call_op(&mut d, "folder.create", json!({ "name": "Inbox", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    // Generate valid tiny PNG bytes in temp path and encode base64
    let sample_png = non_vault.0.join("clip.png");
    write_tiny_png(&sample_png, 255, 64, 32);
    let png_bytes = fs::read(&sample_png).unwrap();
    let b64 = encode_base64_test(&png_bytes);

    let clip_res = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "image_base64": b64,
            "image_ext": "png",
            "selected_entry_ids": [],
            "folder_id": fid
        }),
    );
    assert_eq!(clip_res["mode"], json!("created_image"));
    let eid = clip_res["entry_id"].as_i64().unwrap();
    let detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": eid }));
    assert_eq!(detail["ext"], json!("png"));
    assert_eq!(detail["folders"][0]["id"], json!(fid));

    // Must refuse deleting a directory without vault.sqlite
    let bad_del = parse_dot_op(
        "vault.delete",
        json!({ "vault_dir": non_vault.0.to_string_lossy() }),
    )
    .unwrap();
    if let ParsedOp::Message(m) = bad_del {
        assert!(d.dispatch(m).is_err());
    }
    assert!(sample_png.is_file());

    // Delete the created vault cleanly
    let ok_del = call_op(
        &mut d,
        "vault.delete",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy() }),
    );
    assert_eq!(ok_del["deleted"], json!(true));
    assert!(!vault_tmp.0.exists());
    // External non-vault folder remains completely untouched
    assert!(sample_png.is_file());
}

#[test]
fn import_paths_stages_async_scans_and_reuses_attached_roots() {
    let vault_tmp = TempDir::new("vvault_p7_import_vault");
    let drop_tmp = TempDir::new("vvault_p7_import_drop");
    let mut d = Dispatcher::new();

    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Import Vault" }),
    );
    let fid = call_op(&mut d, "folder.create", json!({ "name": "Inbox", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    // A dropped external file is copied into the Library root and staged for the
    // async scanner; import_paths itself must not index it synchronously.
    let dropped_png = drop_tmp.0.join("dropped-shot.png");
    write_tiny_png(&dropped_png, 30, 144, 255);
    let imported = call_op(
        &mut d,
        "vault.import_paths",
        json!({ "paths": [dropped_png.to_string_lossy()] }),
    );
    assert_eq!(imported["imported_files"], json!(1));
    assert_eq!(imported["attached_roots"].as_array().unwrap().len(), 1);
    assert_eq!(imported["roots_to_scan"].as_array().unwrap().len(), 1);
    let library_root_id = imported["roots_to_scan"][0].as_i64().unwrap();
    assert!(dropped_png.is_file(), "external source must remain untouched");
    let month = vvault_core::current_month_bucket();
    assert!(vault_tmp
        .0
        .join("library")
        .join("files")
        .join(&month)
        .join("dropped-shot.png")
        .is_file());
    let staged_paths = imported["vault_paths"].clone();
    let before_scan = call_op(&mut d, "vault.resolve_paths", json!({ "paths": staged_paths }));
    assert!(before_scan["entry_ids"].as_array().unwrap().is_empty());

    call_op(&mut d, "root.scan", json!({ "root_id": library_root_id }));
    let resolved = call_op(
        &mut d,
        "vault.resolve_paths",
        json!({ "paths": imported["vault_paths"] }),
    );
    assert_eq!(resolved["entry_ids"].as_array().unwrap().len(), 1);
    let entry_id = resolved["entry_ids"][0].as_i64().unwrap();
    call_op(
        &mut d,
        "folder.assign_entries",
        json!({ "folder_id": fid, "entry_ids": [entry_id] }),
    );
    let detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    assert_eq!(detail["folders"][0]["id"], json!(fid));

    // A dropped folder is attached as a new root and staged for scanning.
    let album = drop_tmp.0.join("album");
    fs::create_dir_all(&album).unwrap();
    write_tiny_png(&album.join("one.png"), 240, 100, 30);
    write_tiny_png(&album.join("two.png"), 10, 200, 90);
    let attached = call_op(
        &mut d,
        "vault.import_paths",
        json!({ "paths": [album.to_string_lossy()] }),
    );
    assert_eq!(attached["imported_files"], json!(0));
    assert_eq!(attached["attached_roots"].as_array().unwrap().len(), 1);
    assert_eq!(attached["roots_to_scan"].as_array().unwrap().len(), 1);
    let album_root_id = attached["roots_to_scan"][0].as_i64().unwrap();
    let before_album_scan =
        call_op(&mut d, "vault.resolve_paths", json!({ "paths": attached["vault_paths"] }));
    assert!(before_album_scan["entry_ids"].as_array().unwrap().is_empty());

    call_op(&mut d, "root.scan", json!({ "root_id": album_root_id }));
    let resolved_album = call_op(
        &mut d,
        "vault.resolve_paths",
        json!({ "paths": attached["vault_paths"] }),
    );
    assert_eq!(resolved_album["entry_ids"].as_array().unwrap().len(), 2);
    call_op(
        &mut d,
        "folder.assign_entries",
        json!({ "folder_id": fid, "entry_ids": resolved_album["entry_ids"] }),
    );

    // Re-dropping the indexed folder must not add roots, copy files, or rescan.
    let again = call_op(
        &mut d,
        "vault.import_paths",
        json!({ "paths": [album.to_string_lossy()] }),
    );
    assert_eq!(again["imported_files"], json!(0));
    assert_eq!(again["attached_roots"].as_array().unwrap().len(), 0);
    assert_eq!(again["roots_to_scan"].as_array().unwrap().len(), 0);

    // A subfolder inside an already-indexed root must resolve to its existing
    // entries instead of producing "nothing new".
    let album_set = album.join("set");
    fs::create_dir_all(&album_set).unwrap();
    write_tiny_png(&album_set.join("three.png"), 90, 30, 200);
    write_tiny_png(&album_set.join("four.png"), 20, 180, 220);
    call_op(&mut d, "root.scan", json!({ "root_id": album_root_id }));
    let subfolder = call_op(
        &mut d,
        "vault.import_paths",
        json!({ "paths": [album_set.to_string_lossy()] }),
    );
    assert_eq!(subfolder["imported_files"], json!(0));
    assert_eq!(subfolder["attached_roots"].as_array().unwrap().len(), 0);
    assert_eq!(subfolder["roots_to_scan"].as_array().unwrap().len(), 0);
    let resolved_subfolder = call_op(
        &mut d,
        "vault.resolve_paths",
        json!({ "paths": subfolder["vault_paths"] }),
    );
    assert_eq!(resolved_subfolder["entry_ids"].as_array().unwrap().len(), 2);
    call_op(
        &mut d,
        "folder.assign_entries",
        json!({ "folder_id": fid, "entry_ids": resolved_subfolder["entry_ids"] }),
    );

    // A file that already lives in an attached root must be referenced, not copied
    // into the vault-owned Library root.
    let indexed_file = album.join("one.png");
    let reused = call_op(
        &mut d,
        "vault.import_paths",
        json!({ "paths": [indexed_file.to_string_lossy()] }),
    );
    assert_eq!(reused["imported_files"], json!(0));
    assert_eq!(reused["attached_roots"].as_array().unwrap().len(), 0);
    assert_eq!(reused["roots_to_scan"].as_array().unwrap().len(), 0);
    assert!(!vault_tmp.0.join("library").join("one.png").exists());
    let reused_resolved = call_op(
        &mut d,
        "vault.resolve_paths",
        json!({ "paths": reused["vault_paths"] }),
    );
    assert_eq!(reused_resolved["entry_ids"].as_array().unwrap().len(), 1);

    // The Uncategorized and Untagged Library View drop semantics.
    let unassigned = call_op(
        &mut d,
        "folder.unassign_all_entries",
        json!({ "entry_ids": [entry_id] }),
    );
    assert!(unassigned["folder_links_removed"].as_u64().unwrap() >= 1);
    let detail_after_unassign =
        call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    assert!(detail_after_unassign["folders"].as_array().unwrap().is_empty());

    let tag_id = call_op(
        &mut d,
        "tag.create",
        json!({ "name": "Drop Tag", "group_id": null, "color": null }),
    )["tag_id"]
        .as_i64()
        .unwrap();
    call_op(
        &mut d,
        "tag.assign",
        json!({ "entry_ids": [entry_id], "tag_ids": [tag_id] }),
    );
    let cleared = call_op(
        &mut d,
        "tag.clear_entries",
        json!({ "entry_ids": [entry_id] }),
    );
    assert!(cleared["tag_links_removed"].as_u64().unwrap() >= 1);
    let detail_after_clear = call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    assert!(detail_after_clear["tags"].as_array().unwrap().is_empty());
}

#[test]
fn provision_gallery_keeps_the_active_vault_untouched() {
    let active_tmp = TempDir::new("vvault_p7_active_vault");
    let gallery_tmp = TempDir::new("vvault_p7_gallery_vault");
    let pictures_tmp = TempDir::new("vvault_p7_gallery_pictures");
    let sharex_tmp = TempDir::new("vvault_p7_gallery_sharex");
    let mut d = Dispatcher::new();

    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": active_tmp.0.to_string_lossy(), "name": "Active Vault" }),
    );
    let provisioned = call_op(
        &mut d,
        "vault.provision_gallery",
        json!({
            "vault_dir": gallery_tmp.0.to_string_lossy(),
            "name": "Gallery Vault",
            "roots": [
                { "label": "Pictures", "path": pictures_tmp.0.to_string_lossy() },
                { "label": "ShareX", "path": sharex_tmp.0.to_string_lossy() }
            ]
        }),
    );
    assert_eq!(provisioned["created"], json!(true));
    assert_eq!(provisioned["attached_roots"], json!(2));

    let info = call_op(&mut d, "vault.info", json!({}));
    assert_eq!(info["vault_name"], json!("Active Vault"));
    assert_eq!(info["vault_dir"], json!(active_tmp.0.to_string_lossy()));

    // Provisioning the same gallery again is detached and idempotent.
    let again = call_op(
        &mut d,
        "vault.provision_gallery",
        json!({
            "vault_dir": gallery_tmp.0.to_string_lossy(),
            "name": "Gallery Vault",
            "roots": [
                { "label": "Pictures", "path": pictures_tmp.0.to_string_lossy() },
                { "label": "ShareX", "path": sharex_tmp.0.to_string_lossy() }
            ]
        }),
    );
    assert_eq!(again["created"], json!(false));
    assert_eq!(again["attached_roots"], json!(0));
    assert_eq!(again["existing_roots"], json!(2));
    let still_active = call_op(&mut d, "vault.info", json!({}));
    assert_eq!(still_active["vault_name"], json!("Active Vault"));

    call_op(
        &mut d,
        "vault.open",
        json!({ "vault_dir": gallery_tmp.0.to_string_lossy() }),
    );
    let gallery_info = call_op(&mut d, "vault.info", json!({}));
    assert_eq!(gallery_info["vault_name"], json!("Gallery Vault"));
    let roots = call_op(&mut d, "root.list", json!({}));
    assert_eq!(roots.as_array().unwrap().len(), 2);
}

#[test]
fn entry_and_folder_clipboard_operations_preserve_metadata_and_files() {
    let vault_tmp = TempDir::new("vvault_phase1_clipboard");
    let sample_tmp = TempDir::new("vvault_phase1_clipboard_src");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Clipboard Vault" }),
    );
    let folder_a = call_op(&mut d, "folder.create", json!({ "name": "Alpha", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    let folder_b = call_op(
        &mut d,
        "folder.create",
        json!({ "name": "Beta", "parent_id": folder_a }),
    )["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    call_op(
        &mut d,
        "folder.customize",
        json!({ "folder_id": folder_a, "icon": "camera", "color": "#ff5500" }),
    );

    let png_path = sample_tmp.0.join("clipboard.png");
    write_tiny_png(&png_path, 255, 64, 32);
    let b64 = encode_base64_test(&fs::read(&png_path).unwrap());
    let ingest = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "image_base64": b64,
            "image_ext": "png",
            "selected_entry_ids": [],
            "folder_id": folder_a
        }),
    );
    let entry_id = ingest["entry_id"].as_i64().unwrap();
    let tag_id = call_op(&mut d, "tag.create", json!({ "name": "clipboard-tag" }))["tag_id"]
        .as_i64()
        .unwrap();
    call_op(
        &mut d,
        "tag.assign",
        json!({ "entry_ids": [entry_id], "tag_ids": [tag_id] }),
    );
    call_op(
        &mut d,
        "entry.set_links",
        json!({ "entry_id": entry_id, "links": ["https://example.com/clip"] }),
    );

    let duplicated = call_op(&mut d, "entry.duplicate", json!({ "entry_ids": [entry_id] }));
    let new_id = duplicated["new_entry_ids"][0].as_i64().unwrap();
    assert_eq!(duplicated["count"], json!(1));
    let original = call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    let copy = call_op(&mut d, "entry.get_detail", json!({ "entry_id": new_id }));
    assert_ne!(original["rel_path"], copy["rel_path"]);
    assert_eq!(copy["tags"][0]["name"], json!("clipboard-tag"));
    assert_eq!(copy["links"][0], json!("https://example.com/clip"));
    assert_eq!(copy["folders"][0]["id"], json!(folder_a));
    let copy_path = Path::new(copy["root_abs_path"].as_str().unwrap())
        .join(copy["rel_path"].as_str().unwrap());
    assert!(copy_path.is_file());
    let copy_again = call_op(&mut d, "entry.duplicate", json!({ "entry_ids": [entry_id] }));
    assert_ne!(copy_again["new_entry_ids"][0], json!(new_id));

    let assignments = call_op(
        &mut d,
        "folder.batch_assignments",
        json!({ "entry_ids": [entry_id, new_id] }),
    );
    assert_eq!(assignments["assignments"][0]["folder_ids"], json!([folder_a]));
    call_op(
        &mut d,
        "folder.apply_assignments",
        json!({
            "entry_ids": [entry_id],
            "add_folder_ids": [folder_b],
            "remove_folder_ids": [folder_a]
        }),
    );
    let moved = call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    let moved_ids: Vec<String> = moved["folders"]
        .as_array()
        .unwrap()
        .iter()
        .map(|folder| folder["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(moved_ids, vec![folder_b.clone()]);

    let folder_c = call_op(&mut d, "folder.create", json!({ "name": "Gamma", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    call_op(
        &mut d,
        "folder.move_entries",
        json!({
            "entry_ids": [entry_id],
            "from_folder_id": folder_b,
            "to_folder_id": folder_c
        }),
    );
    let after_move = call_op(&mut d, "entry.get_detail", json!({ "entry_id": entry_id }));
    assert_eq!(after_move["folders"][0]["id"], json!(folder_c));

    let dup_folders = call_op(&mut d, "folder.duplicate", json!({ "folder_ids": [folder_a] }));
    let copied_root = dup_folders["folder_ids"][0].as_str().unwrap().to_string();
    assert_eq!(dup_folders["created_count"], json!(2));
    let tree = call_op(&mut d, "folder.tree_with_counts", json!({}));
    let copied_node = tree
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == json!(copied_root))
        .unwrap();
    assert_eq!(copied_node["icon"], json!("camera"));
    assert_eq!(copied_node["color"], json!("#ff5500"));
    assert_eq!(copied_node["children"][0]["name"], json!("Beta"));

    let mut root_ids: Vec<String> = tree
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["id"].as_str().unwrap().to_string())
        .collect();
    root_ids.reverse();
    call_op(
        &mut d,
        "folder.reorder",
        json!({ "parent_id": null, "ordered_ids": root_ids }),
    );
    let reordered = call_op(&mut d, "folder.tree_with_counts", json!({}));
    let reordered_ids: Vec<String> = reordered
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["id"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(reordered_ids, root_ids);
}

#[test]
fn smart_paste_appends_notes_and_creates_contact_and_text_entries() {
    let vault_tmp = TempDir::new("vvault_phase1_smartpaste");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Smart Paste Vault" }),
    );
    let target = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "Existing Note", "file_type": "md", "note": "Old note" }),
    )["entry_id"]
        .as_i64()
        .unwrap();
    let appended = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({
            "text": "Appended clipboard text",
            "html": null,
            "selected_entry_ids": [target]
        }),
    );
    assert_eq!(appended["mode"], json!("appended_text"));
    let target_detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": target }));
    let note = target_detail["note"].as_str().unwrap();
    assert!(note.contains("Old note"));
    assert!(note.contains("Appended clipboard text"));

    let email = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({ "text": "artist@example.com", "html": null, "selected_entry_ids": [] }),
    );
    assert_eq!(email["mode"], json!("created_email"));
    assert_eq!(email["ext"], json!("eml"));

    let contact = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({ "text": "+1 (555) 010-0199", "html": null, "selected_entry_ids": [] }),
    );
    assert_eq!(contact["mode"], json!("created_contact"));
    assert_eq!(contact["ext"], json!("vcf"));
    let contact_detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": contact["entry_id"] }));
    assert!(contact_detail["note"].as_str().unwrap().contains("BEGIN:VCARD"));

    let plain = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({ "text": "A plain clipboard thought", "html": null, "selected_entry_ids": [] }),
    );
    assert_eq!(plain["mode"], json!("created_note"));
    assert_eq!(plain["ext"], json!("txt"));

    let markdown = call_op(
        &mut d,
        "clipboard.ingest_smart",
        json!({ "text": "# A heading\n\n- item", "html": null, "selected_entry_ids": [] }),
    );
    assert_eq!(markdown["mode"], json!("created_note"));
    assert_eq!(markdown["ext"], json!("md"));
}

#[test]
fn search_cards_include_primary_folder_and_date_metadata_and_seeded_random_is_stable() {
    let vault_tmp = TempDir::new("vvault_phase2_gallery_metadata");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Gallery Metadata Vault" }),
    );
    let folder_id = call_op(&mut d, "folder.create", json!({ "name": "Primary", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    let mut ids = Vec::new();
    for title in ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"] {
        let created = call_op(
            &mut d,
            "entry.create_virtual",
            json!({ "title": title, "file_type": "md", "note": title }),
        );
        let id = created["entry_id"].as_i64().unwrap();
        ids.push(id);
        if title == "Alpha" {
            call_op(
                &mut d,
                "folder.assign_entries",
                json!({ "folder_id": folder_id, "entry_ids": [id] }),
            );
        }
    }
    let window = call_op(
        &mut d,
        "search.window",
        json!({
            "sort_field": "title",
            "sort_order": "asc",
            "offset": 0,
            "limit": 20,
            "query_seq": 1
        }),
    );
    assert_eq!(window["total_count"], json!(6));
    let cards = window["window"].as_array().unwrap();
    let alpha = cards
        .iter()
        .find(|card| card["title"] == json!("Alpha"))
        .unwrap();
    assert_eq!(alpha["primary_folder_id"], json!(folder_id));
    assert!(alpha["created_at"].as_str().unwrap().len() >= 10);
    assert!(alpha["modified_at"].as_str().unwrap().len() >= 10);

    let random_page_0 = call_op(
        &mut d,
        "search.window",
        json!({
            "sort_field": "random",
            "sort_seed": 42,
            "offset": 0,
            "limit": 3,
            "query_seq": 7
        }),
    );
    let repeat_page_0 = call_op(
        &mut d,
        "search.window",
        json!({
            "sort_field": "random",
            "sort_seed": 42,
            "offset": 0,
            "limit": 3,
            "query_seq": 5
        }),
    );
    let page_1 = call_op(
        &mut d,
        "search.window",
        json!({
            "sort_field": "random",
            "sort_seed": 42,
            "offset": 3,
            "limit": 3,
            "query_seq": 7
        }),
    );
    assert_eq!(random_page_0["window"], repeat_page_0["window"]);
    let first_ids: Vec<i64> = random_page_0["window"]
        .as_array()
        .unwrap()
        .iter()
        .map(|card| card["id"].as_i64().unwrap())
        .collect();
    let second_ids: Vec<i64> = page_1["window"]
        .as_array()
        .unwrap()
        .iter()
        .map(|card| card["id"].as_i64().unwrap())
        .collect();
    assert!(first_ids.iter().all(|id| !second_ids.contains(id)));
    let mut seen = first_ids;
    seen.extend(second_ids);
    seen.sort_unstable();
    let mut expected = ids;
    expected.sort_unstable();
    assert_eq!(seen, expected);
}

#[test]
fn trash_list_exposes_links_and_folders_and_supports_folder_only_restore() {
    let vault_tmp = TempDir::new("vvault_phase3_trash_restore");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_tmp.0.to_string_lossy(), "name": "Trash Restore Vault" }),
    );
    let folder_id = call_op(&mut d, "folder.create", json!({ "name": "Archived", "parent_id": null }))
        ["folder_id"]
        .as_str()
        .unwrap()
        .to_string();
    let entry_id = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "Trashed brief", "file_type": "md", "note": "content" }),
    )["entry_id"]
        .as_i64()
        .unwrap();
    call_op(
        &mut d,
        "folder.assign_entries",
        json!({ "folder_id": folder_id, "entry_ids": [entry_id] }),
    );
    call_op(
        &mut d,
        "entry.set_links",
        json!({ "entry_id": entry_id, "links": ["https://example.com/brief"] }),
    );
    call_op(
        &mut d,
        "trash.soft_delete_entries",
        json!({ "entry_ids": [entry_id], "policy": "14d" }),
    );
    call_op(
        &mut d,
        "trash.soft_delete_folder",
        json!({ "folder_id": folder_id, "policy": "14d" }),
    );
    let listed = call_op(&mut d, "trash.list_by_policy", json!({}));
    let entry = listed["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == json!(entry_id))
        .unwrap();
    assert_eq!(entry["folder_ids"], json!([folder_id]));
    assert_eq!(entry["links"], json!(["https://example.com/brief"]));
    assert!(entry["thumb_key"].as_str().is_some());

    call_op(
        &mut d,
        "trash.restore",
        json!({ "folder_ids": [folder_id], "restore_contents": false }),
    );
    let listed_after_folder_only = call_op(&mut d, "trash.list_by_policy", json!({}));
    assert!(listed_after_folder_only["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == json!(entry_id)));
    assert!(listed_after_folder_only["folders"]
        .as_array()
        .unwrap()
        .iter()
        .all(|row| row["id"] != json!(folder_id)));

    call_op(
        &mut d,
        "trash.restore",
        json!({ "folder_ids": [folder_id], "restore_contents": true }),
    );
    let listed_after_contents = call_op(&mut d, "trash.list_by_policy", json!({}));
    assert!(listed_after_contents["entries"]
        .as_array()
        .unwrap()
        .iter()
        .all(|row| row["id"] != json!(entry_id)));
}

fn encode_base64_test(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut i = 0;
    while i < data.len() {
        let b0 = data[i];
        let b1 = if i + 1 < data.len() { data[i + 1] } else { 0 };
        let b2 = if i + 2 < data.len() { data[i + 2] } else { 0 };
        let n = (u32::from(b0) << 16) | (u32::from(b1) << 8) | u32::from(b2);
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(if i + 1 < data.len() { TABLE[((n >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if i + 2 < data.len() { TABLE[(n & 0x3F) as usize] as char } else { '=' });
        i += 3;
    }
    out
}

#[test]
fn os_dates_and_drag_preview_png_work() {
    let tmp = TempDir::new("vvault_m1_dates_drag");
    let vault_dir = tmp.0.join("vault");
    let root_dir = tmp.0.join("root");
    std::fs::create_dir_all(&root_dir).unwrap();
    let sample_file = root_dir.join("note.txt");
    std::fs::write(&sample_file, "hello dates").unwrap();

    // Sleep briefly so indexed_at is strictly later than OS modified_at
    std::thread::sleep(std::time::Duration::from_millis(60));

    let mut d = Dispatcher::new();
    let _ = call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "M1 Test" }),
    );
    let _ = call_op(
        &mut d,
        "root.add",
        json!({ "label": "Main", "abs_path": root_dir.to_string_lossy() }),
    );
    let _ = call_op(&mut d, "root.scan", json!({}));

    let win = call_op(&mut d, "search.window", json!({ "offset": 0, "limit": 10, "query_seq": 1 }));
    let eid = win["window"][0]["id"].as_i64().unwrap();
    let detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": eid }));

    let modified_at = detail["modified_at"].as_str().unwrap();
    let indexed_at = detail["indexed_at"].as_str().unwrap();
    assert_ne!(
        modified_at, indexed_at,
        "modified_at should reflect OS timestamp, not scan indexed_at"
    );

    let out_png = tmp.0.join("drag_preview.png");
    let written = vvault_core::prepare_os_drag_preview_png(None, &out_png).unwrap();
    assert!(written.is_file());
    let png_bytes = std::fs::read(&written).unwrap();
    assert_eq!(&png_bytes[..8], &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

    assert_eq!(vvault_core::mime_type_for_ext("ogv"), "video/ogg");
}

#[test]
fn relink_workbench_batch_manual_prefix_remap_and_purge() {
    let tmp = TempDir::new("vvault_m2_relink_wb");
    let vault_dir = tmp.0.join("vault");
    let root_a = tmp.0.join("root_a");
    let root_b = tmp.0.join("root_b");
    let moved_dir = tmp.0.join("moved_folder");
    fs::create_dir_all(root_a.join("sub")).unwrap();
    fs::create_dir_all(&root_b).unwrap();
    fs::create_dir_all(moved_dir.join("sub")).unwrap();

    let f1_old = root_a.join("sub").join("alpha.txt");
    let f2_old = root_a.join("beta.txt");
    let f3_old = root_a.join("gamma.txt");
    let f4_old = root_a.join("delta.txt");
    fs::write(&f1_old, "alpha-unique-content-12345").unwrap();
    fs::write(&f2_old, "beta-unique-content-67890").unwrap();
    fs::write(&f3_old, "gamma-unique-content-abcde").unwrap();
    fs::write(&f4_old, "delta-unique-content-zzzzz").unwrap();

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "M2 Test" }),
    );
    call_op(
        &mut d,
        "root.add",
        json!({ "label": "RootA", "abs_path": root_a.to_string_lossy() }),
    );
    call_op(
        &mut d,
        "root.add",
        json!({ "label": "RootB", "abs_path": root_b.to_string_lossy() }),
    );
    call_op(&mut d, "root.scan", json!({}));

    // Add a tag & note to alpha so we verify metadata survives UNIQUE merge
    let win = call_op(&mut d, "search.window", json!({ "offset": 0, "limit": 20, "query_seq": 1 }));
    let find_id = |name: &str| -> i64 {
        win["window"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["title"].as_str().unwrap_or("").starts_with(name))
            .unwrap()["id"]
            .as_i64()
            .unwrap()
    };
    let id_alpha = find_id("alpha");
    let id_beta = find_id("beta");
    let id_gamma = find_id("gamma");
    let id_delta = find_id("delta");

    call_op(
        &mut d,
        "entry.update_meta",
        json!({ "entry_id": id_alpha, "note": "kept-after-merge" }),
    );

    // First copy alpha into root_b and scan so it exists as an independent ok row (forces UNIQUE merge test)
    let f1_new = root_b.join("alpha_moved.txt");
    fs::copy(&f1_old, &f1_new).unwrap();
    call_op(&mut d, "root.scan", json!({}));

    // Now delete original alpha (leaving duplicate ok row in root_b), move beta/gamma outside roots, delete delta
    fs::remove_file(&f1_old).unwrap();
    let f2_new = moved_dir.join("beta.txt");
    fs::rename(&f2_old, &f2_new).unwrap();
    let f3_new = tmp.0.join("manual_pick.txt");
    fs::rename(&f3_old, &f3_new).unwrap();
    fs::remove_file(&f4_old).unwrap();

    call_op(&mut d, "root.scan", json!({}));
    let q = call_op(&mut d, "root.relink_queue", json!({}));
    let q_arr = q.as_array().unwrap();
    assert!(q_arr.len() >= 4, "expected 4 missing items in queue, got {}", q_arr.len());

    // Enriched candidate confidence for alpha
    let alpha_item = q_arr
        .iter()
        .find(|i| i["entry_id"].as_i64() == Some(id_alpha))
        .unwrap();
    assert_eq!(alpha_item["candidates"][0]["confidence"], "exact_blake3");

    // 1. Auto-relink batch (merges alpha into RootB's scanned copy safely)
    let auto = call_op(&mut d, "root.relink_auto_batch", json!({}));
    assert_eq!(auto["relinked_count"].as_u64(), Some(1));
    assert_eq!(auto["merged_count"].as_u64(), Some(1));
    let surviving_alpha = auto["relinked_ids"][0].as_i64().unwrap();
    let alpha_detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": surviving_alpha }));
    assert_eq!(alpha_detail["note"].as_str(), Some("kept-after-merge"));

    // 2. Prefix remap dry-run + apply for beta
    let dry = call_op(
        &mut d,
        "root.relink_remap_prefix",
        json!({
            "old_prefix": root_a.to_string_lossy(),
            "new_prefix": moved_dir.to_string_lossy(),
            "dry_run": true
        }),
    );
    assert_eq!(dry["dry_run"], true);
    assert_eq!(dry["found_on_disk_count"].as_u64(), Some(1));
    let applied = call_op(
        &mut d,
        "root.relink_remap_prefix",
        json!({
            "old_prefix": root_a.to_string_lossy(),
            "new_prefix": moved_dir.to_string_lossy(),
            "dry_run": false
        }),
    );
    assert_eq!(applied["relinked_count"].as_u64(), Some(1));
    let beta_detail = call_op(&mut d, "entry.get_detail", json!({ "entry_id": id_beta }));
    assert_eq!(beta_detail["link_status"].as_str(), Some("ok"));

    // 3. Manual file locate for gamma
    let manual = call_op(
        &mut d,
        "root.relink_manual_file",
        json!({ "entry_id": id_gamma, "abs_path": f3_new.to_string_lossy() }),
    );
    assert_eq!(manual["relinked_entry_id"].as_i64(), Some(id_gamma));

    // 4. Purge missing metadata for delta (trash then check queue empty)
    let purged = call_op(
        &mut d,
        "root.relink_purge_missing",
        json!({ "entry_ids": [id_delta], "mode": "trash" }),
    );
    assert_eq!(purged["affected_count"].as_u64(), Some(1));
    let q_after = call_op(&mut d, "root.relink_queue", json!({}));
    assert_eq!(q_after.as_array().unwrap().len(), 0);
}

#[test]
fn m3_mirror_folders_smart_folders_multilayer_graph_and_semantic_queue() {
    let tmp = TempDir::new("vvault_m3_intel");
    let vault_dir = tmp.0.join("vault");
    let root_dir = tmp.0.join("root");
    fs::create_dir_all(root_dir.join("UI").join("Onboarding")).unwrap();
    fs::create_dir_all(root_dir.join("UI").join("Checkout")).unwrap();
    fs::write(root_dir.join("UI").join("Onboarding").join("step1.txt"), "onboard-1").unwrap();
    fs::write(root_dir.join("UI").join("Checkout").join("pay.txt"), "checkout-pay").unwrap();

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "M3 Test" }),
    );
    let added = call_op(
        &mut d,
        "root.add",
        json!({ "label": "DesignRefs", "abs_path": root_dir.to_string_lossy() }),
    );
    assert_eq!(added["mirror_folders"], true);
    call_op(&mut d, "root.scan", json!({}));

    // 1. Source-derived mirrored folders created automatically
    let tree = call_op(&mut d, "folder.tree_with_counts", json!({}));
    let tree_str = serde_json::to_string(&tree).unwrap();
    assert!(tree_str.contains("DesignRefs"), "expected root mirrored folder DesignRefs");
    assert!(tree_str.contains("Onboarding"), "expected mirrored subfolder Onboarding");
    assert!(tree_str.contains("Checkout"), "expected mirrored subfolder Checkout");

    // 2. Smart folder CRUD
    let created_sf = call_op(
        &mut d,
        "smart_folder.create",
        json!({
            "name": "Blue PNGs",
            "filter_json": { "fileTypes": ["png"], "colorHex": "#3b82f6" }
        }),
    );
    let sf_id = created_sf["id"].as_str().unwrap().to_string();
    let list_sf = call_op(&mut d, "smart_folder.list", json!({}));
    assert_eq!(list_sf.as_array().unwrap().len(), 1);
    call_op(
        &mut d,
        "smart_folder.update",
        json!({ "id": sf_id, "name": "Azure PNGs" }),
    );
    call_op(&mut d, "smart_folder.delete", json!({ "id": sf_id }));
    let list_sf2 = call_op(&mut d, "smart_folder.list", json!({}));
    assert_eq!(list_sf2.as_array().unwrap().len(), 0);

    // 3. Multi-layer relations graph (implicit folders/tags/domains work with 0 explicit relations)
    let win = call_op(&mut d, "search.window", json!({ "offset": 0, "limit": 10, "query_seq": 1 }));
    let e1 = win["window"][0]["id"].as_i64().unwrap();
    call_op(
        &mut d,
        "entry.set_links",
        json!({ "entry_id": e1, "links": ["https://mobbin.com/screens/1"] }),
    );
    let t = call_op(&mut d, "tag.create", json!({ "name": "iOS" }));
    let tid = t["tag_id"].as_i64().unwrap();
    call_op(&mut d, "tag.assign", json!({ "entry_ids": [e1], "tag_ids": [tid] }));

    let graph = call_op(&mut d, "relation.graph_overview", json!({}));
    let edges = graph["edges"].as_array().unwrap();
    assert!(edges.iter().any(|e| e["layer"] == "folders"), "expected implicit folder edges");
    assert!(edges.iter().any(|e| e["layer"] == "tags"), "expected implicit tag edges");
    assert!(edges.iter().any(|e| e["layer"] == "domains"), "expected implicit domain edges");

    // 4. Semantic search batch queue (read-only next_batch + ack_batch)
    let enq = call_op(&mut d, "semantic.enqueue_dirty", json!({ "model_id": "clip-local-cpu" }));
    assert_eq!(enq["enqueued_count"].as_u64(), Some(2));
    let st = call_op(&mut d, "semantic.queue_status", json!({}));
    assert_eq!(st["pending"].as_u64(), Some(2));
    let batch = call_op(&mut d, "semantic.next_batch", json!({ "batch_size": 32 }));
    assert_eq!(batch["batch_size"].as_u64(), Some(2));
    let batch_items = batch["items"].as_array().unwrap();
    let ack_items: Vec<Value> = batch_items
        .iter()
        .map(|it| json!({ "entry_id": it["entry_id"], "status": "done" }))
        .collect();
    let ack = call_op(
        &mut d,
        "semantic.ack_batch",
        json!({ "items": ack_items, "model_id": "clip-local-cpu" }),
    );
    assert_eq!(ack["acked_count"].as_u64(), Some(2));
    let st2 = call_op(&mut d, "semantic.queue_status", json!({}));
    assert_eq!(st2["done"].as_u64(), Some(2));
    assert_eq!(st2["pending"].as_u64(), Some(0));
}

#[test]
fn m4_timeline_comments_roundtrip() {
    let tmp = TempDir::new("vvault_m4_timeline");
    let vault_dir = tmp.0.join("vault");
    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "M4 Test" }),
    );
    let created = call_op(
        &mut d,
        "entry.create_virtual",
        json!({ "title": "Anim Cut", "file_type": "mp4" }),
    );
    let eid = created["entry_id"].as_i64().unwrap();

    // Point-in-time frame annotation
    call_op(
        &mut d,
        "entry.add_comment",
        json!({
            "entry_id": eid,
            "text": "Ease-in pops on frame 42",
            "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.2,
            "time_start_ms": 1750,
            "frame_index": 42,
            "fps": 24.0
        }),
    );
    // Long range span annotation
    call_op(
        &mut d,
        "entry.add_comment",
        json!({
            "entry_id": eid,
            "text": "Color grade drifts across intro",
            "x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0,
            "time_start_ms": 2000,
            "time_end_ms": 8500
        }),
    );

    let comments = call_op(&mut d, "entry.get_comments", json!({ "entry_id": eid }));
    let arr = comments.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["time_start_ms"].as_i64(), Some(1750));
    assert_eq!(arr[0]["frame_index"].as_i64(), Some(42));
    assert_eq!(arr[0]["fps"].as_f64(), Some(24.0));
    assert_eq!(arr[1]["time_start_ms"].as_i64(), Some(2000));
    assert_eq!(arr[1]["time_end_ms"].as_i64(), Some(8500));
}

#[test]
fn phase_a_affinity_png_carve_fuzzy_group_by_and_reverse_image() {
    let tmp = TempDir::new("vvault_phase_a_brain");
    let vault_dir = tmp.0.join("vault");
    let root_dir = tmp.0.join("root");
    fs::create_dir_all(&root_dir).unwrap();

    // 1. Synthetic Affinity container with a tiny 16x16 decoy PNG at head and a real 96x96 PNG at tail (>3 MB offset)
    let mut small_png = Vec::new();
    ImageBuffer::from_pixel(16, 16, Rgba([10u8, 10, 10, 255]))
        .write_to(&mut std::io::Cursor::new(&mut small_png), image::ImageFormat::Png)
        .unwrap();
    let mut big_png = Vec::new();
    ImageBuffer::from_pixel(96, 96, Rgba([220u8, 120, 40, 255]))
        .write_to(&mut std::io::Cursor::new(&mut big_png), image::ImageFormat::Png)
        .unwrap();

    let mut af_bytes = Vec::with_capacity(3 * 1024 * 1024 + 64 * 1024);
    af_bytes.extend_from_slice(b"AFFINITY_MOCK_HEADER");
    af_bytes.extend_from_slice(&small_png);
    af_bytes.resize(3 * 1024 * 1024, 0u8);
    af_bytes.extend_from_slice(&big_png);
    let af_path = root_dir.join("mockup.afphoto");
    fs::write(&af_path, &af_bytes).unwrap();

    let carved = vvault_core::media::extract_embedded_png_thumbnail(&af_path)
        .expect("should carve tail PNG preview past 3 MB");
    assert_eq!(carved.width(), 96);
    assert_eq!(carved.height(), 96);

    // 2. Verify virtualized group_by headers + fuzzy typo rescue + reverse image search
    let img_a = root_dir.join("onboarding_screen.png");
    let img_b = root_dir.join("onboarding_rot90.png");
    let mut base_img = ImageBuffer::new(128, 128);
    for (x, y, px) in base_img.enumerate_pixels_mut() {
        *px = Rgba([
            if x < 64 && y < 64 { 240 } else { (x * 2) as u8 },
            if x > 80 { 45 } else { (y * 2) as u8 },
            ((x ^ y) * 2) as u8,
            255,
        ]);
    }
    let dyn_base = image::DynamicImage::ImageRgba8(base_img);
    dyn_base.save(&img_a).unwrap();
    dyn_base.rotate90().save(&img_b).unwrap();

    let mut d = Dispatcher::new();
    call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir.to_string_lossy(), "name": "Phase A" }),
    );
    call_op(
        &mut d,
        "root.add",
        json!({ "label": "Refs", "abs_path": root_dir.to_string_lossy(), "mirror_folders": false }),
    );
    call_op(&mut d, "root.scan", json!({}));

    // Group By headers
    let grouped = call_op(
        &mut d,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 1, "group_by": "fileType" }),
    );
    let headers = grouped["group_headers"].as_array().unwrap();
    assert!(headers.iter().any(|h| h["key"] == "PNG"));

    // Fuzzy typo rescue ("onbordng" -> finds "onboarding_screen.png")
    let fuzzy = call_op(
        &mut d,
        "search.window",
        json!({ "offset": 0, "limit": 10, "query_seq": 2, "text": "onbordng", "search_mode": "auto" }),
    );
    assert!(
        !fuzzy["window"].as_array().unwrap().is_empty(),
        "expected fuzzy rescue to find onboarding_screen.png"
    );

    // Reverse image search (rotated copy matches via dihedral PDQ)
    let win = call_op(&mut d, "search.window", json!({ "offset": 0, "limit": 10, "query_seq": 3 }));
    let id_a = win["window"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["title"].as_str().unwrap_or("").contains("onboarding_screen"))
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let rev = call_op(
        &mut d,
        "search.reverse_image",
        json!({ "entry_id": id_a, "mode": "duplicates", "limit": 10 }),
    );
    assert!(
        rev["pdq_matches"].as_u64().unwrap_or(0) >= 1,
        "expected rotated copy to match via PDQ dihedral hash"
    );
}

#[test]
fn phase_b_model_status_rabitq_store_and_semantic_reverse_fusion() {
    let tmp = TempDir::new("phase_b_semantic");
    let vault_dir = tmp.0.join("vault");
    let media_dir = tmp.0.join("media");
    std::fs::create_dir_all(&media_dir).unwrap();

    // Generate 3 visually distinct 64x64 images with different grayscale spatial patterns
    // so PDQ/dHash hashes do not collide accidentally between item_0 and item_2.
    let colors = [
        [235u8, 40, 40],
        [40, 220, 60],
        [40, 90, 240],
    ];
    for (idx, rgb) in colors.iter().enumerate() {
        let mut img = image::RgbaImage::new(64, 64);
        for (x, y, px) in img.enumerate_pixels_mut() {
            let bright = match idx {
                0 => (y / 6).is_multiple_of(2),
                1 => (x / 10).is_multiple_of(2),
                _ => (x as f32 * 0.25 + y as f32 * 0.15).sin() > 0.0,
            };
            let v = if bright {
                [rgb[0], rgb[1], rgb[2], 255]
            } else {
                [25, 25, 30, 255]
            };
            *px = image::Rgba(v);
        }
        img.save(media_dir.join(format!("item_{idx}.png"))).unwrap();
    }

    let mut d = Dispatcher::new();
    let _ = call_op(
        &mut d,
        "vault.create",
        json!({ "vault_dir": vault_dir, "name": "PhaseB" }),
    );
    let _ = call_op(
        &mut d,
        "root.add",
        json!({ "label": "Media", "abs_path": media_dir }),
    );
    let _ = call_op(&mut d, "root.scan", json!({}));

    let status = call_op(&mut d, "semantic.model_status", json!({}));
    assert!(status["packs"].as_array().unwrap().len() >= 2);
    assert_eq!(status["index_state"]["total_embeddings"], json!(0));

    let win = call_op(&mut d, "search.window", json!({ "offset": 0, "limit": 10, "query_seq": 1 }));
    let mut ids: Vec<(String, i64)> = win["window"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| (c["title"].as_str().unwrap().to_string(), c["id"].as_i64().unwrap()))
        .collect();
    ids.sort_by(|a, b| a.0.cmp(&b.0));
    let id_0 = ids[0].1;
    let id_1 = ids[1].1;
    let id_2 = ids[2].1;

    // Store synthetic 32-d embeddings where item_0 and item_1 are nearly identical,
    // while item_2 is orthogonal.
    let mut v0 = vec![0.0f32; 32];
    v0[0] = 1.0;
    let mut v1 = vec![0.0f32; 32];
    v1[0] = 0.99;
    v1[1] = 0.141;
    let mut v2 = vec![0.0f32; 32];
    v2[15] = 1.0;

    let stored = call_op(
        &mut d,
        "semantic.store_embeddings",
        json!({
            "model_id": "siglip2-base-p16-224-int8",
            "items": [
                { "entry_id": id_0, "vector": v0 },
                { "entry_id": id_1, "vector": v1 },
                { "entry_id": id_2, "vector": v2 }
            ]
        }),
    );
    assert_eq!(stored["stored_count"], json!(3));

    let status2 = call_op(&mut d, "semantic.model_status", json!({}));
    assert_eq!(status2["index_state"]["total_embeddings"], json!(3));

    // Add a relation linking id_0 -> id_2 to exercise graph boost cleanly too.
    let _ = call_op(
        &mut d,
        "relation.add",
        json!({
            "subject_kind": "entry",
            "subject_id": id_0.to_string(),
            "predicate": "related_to",
            "object_kind": "entry",
            "object_id": id_2.to_string()
        }),
    );

    let rev = call_op(
        &mut d,
        "search.reverse_image",
        json!({ "entry_id": id_0, "mode": "all", "limit": 10 }),
    );
    assert!(
        rev["semantic_matches"].as_u64().unwrap_or(0) >= 1,
        "expected RaBitQ semantic fusion matches in reverse_image"
    );
    assert_eq!(
        rev["window"][0]["id"].as_i64().unwrap(),
        id_1,
        "expected closest RaBitQ vector (item_1) to rank first"
    );
}
