use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use rusqlite::params;
use serde_json::json;
use vvault_core::{
    refresh_entry_fts, Dispatcher, EntryAction, EntryQuery, FieldAction, FolderAction, FolderQuery,
    HistoryAction, PaletteAction, RelationAction, RelationQuery, RootAction, SalvageQuery,
    SearchQuery, TagAction, TrashAction, TrashQuery, VaultAction, VaultMessage, VaultQuery,
    VaultQueryOp,
};

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "{prefix}_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn zero_sidecars_and_multi_root_attachment() {
    let vault_dir = TempDirGuard::new("vvault_db");
    let root_a = TempDirGuard::new("vvault_root_a");
    let root_b = TempDirGuard::new("vvault_root_b");

    fs::write(root_a.0.join("concept.png"), b"png-bytes").unwrap();
    fs::write(root_b.0.join("shot.psd"), b"psd-bytes").unwrap();

    let mut d = Dispatcher::new();
    d.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dir.0.to_string_lossy().to_string(),
        name: "MultiRoot Vault".into(),
    }))
    .unwrap();

    d.dispatch(VaultMessage::Root(RootAction::Add {
        label: "Drive A".into(),
        abs_path: root_a.0.to_string_lossy().to_string(),
        watch_enabled: true,
        shadow_enabled: false,
        mirror_folders: false,
    }))
    .unwrap();

    d.dispatch(VaultMessage::Root(RootAction::Add {
        label: "Drive B".into(),
        abs_path: root_b.0.to_string_lossy().to_string(),
        watch_enabled: true,
        shadow_enabled: false,
        mirror_folders: false,
    }))
    .unwrap();

    // Assert zero sidecars or hidden metadata directories created inside monitored roots
    let a_files: Vec<_> = fs::read_dir(&root_a.0)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    let b_files: Vec<_> = fs::read_dir(&root_b.0)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .collect();
    assert_eq!(a_files, vec!["concept.png"]);
    assert_eq!(b_files, vec!["shot.psd"]);
    assert!(vault_dir.0.join("vault.sqlite").exists());
}

#[test]
fn full_relational_lifecycle_fields_tags_trash_salvage_and_undo() {
    let vault_dir = TempDirGuard::new("vvault_lifecycle");
    let mut d = Dispatcher::new();

    d.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dir.0.to_string_lossy().to_string(),
        name: "Lifecycle Vault".into(),
    }))
    .unwrap();

    // Folders + move cycle guard
    let f_root = d
        .dispatch(VaultMessage::Folder(FolderAction::Create {
            name: "Projects".into(),
            parent_id: None,
        }))
        .unwrap()
        .payload["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    let f_child = d
        .dispatch(VaultMessage::Folder(FolderAction::Create {
            name: "Characters".into(),
            parent_id: Some(f_root.clone()),
        }))
        .unwrap()
        .payload["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    assert!(d
        .dispatch(VaultMessage::Folder(FolderAction::Move {
            folder_id: f_root.clone(),
            new_parent_id: Some(f_child.clone()),
        }))
        .is_err());

    // Create virtual entry
    let entry_id = d
        .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
            title: "Hero-Sheet.psd".into(),
            file_type: "psd".into(),
            note: Some("Primary character turnaround".into()),
            folder_ids: vec![f_child.clone()],
        }))
        .unwrap()
        .payload["entry_id"]
        .as_i64()
        .unwrap();

    // Tags + parent inheritance + alias + merge
    let t_creature = d
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "Creature".into(),
            group_id: None,
            color: Some("#f59e0b".into()),
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();

    let t_dragon = d
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "Dragon".into(),
            group_id: None,
            color: None,
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();

    d.dispatch(VaultMessage::Tag(TagAction::LinkParent {
        child_tag_id: t_dragon,
        parent_tag_id: t_creature,
    }))
    .unwrap();
    // Cycle guard check
    assert!(d
        .dispatch(VaultMessage::Tag(TagAction::LinkParent {
            child_tag_id: t_creature,
            parent_tag_id: t_dragon,
        }))
        .is_err());

    d.dispatch(VaultMessage::Tag(TagAction::Assign {
        entry_ids: vec![entry_id],
        tag_ids: vec![t_dragon],
    }))
    .unwrap();

    // Searching by inherited parent tag "Creature" AND punctuated filename "Hero-Sheet.psd" must match!
    let search_res = d
        .query(search_win(json!({
            "text": "Hero-Sheet.psd",
            "folder_id": f_root.clone(),
            "include_subfolders": true,
            "tags": ["Creature"],
            "file_types": ["psd"],
            "offset": 0,
            "limit": 50,
            "query_seq": 1
        })))
        .unwrap();
    assert_eq!(search_res["total_count"], json!(1));

    // Custom dropdown field + searchable value
    let field_id = d
        .dispatch(VaultMessage::Field(FieldAction::Define {
            key: "review_status".into(),
            label: "Review Status".into(),
            field_type: "dropdown".into(),
            options: vec!["Draft".into(), "Approved".into()],
            searchable: true,
            scope: None,
            entry_ids: vec![],
        }))
        .unwrap()
        .payload["field_id"]
        .as_i64()
        .unwrap();

    assert!(d
        .dispatch(VaultMessage::Field(FieldAction::SetValue {
            entry_id,
            field_id,
            value: json!("InvalidOption"),
        }))
        .is_err());

    d.dispatch(VaultMessage::Field(FieldAction::SetValue {
        entry_id,
        field_id,
        value: json!("Approved"),
    }))
    .unwrap();

    let field_search = d
        .query(search_win(json!({
            "text": "Approved",
            "offset": 0,
            "limit": 10,
            "query_seq": 2
        })))
        .unwrap();
    assert_eq!(field_search["total_count"], json!(1));

    // RDF relation + graph neighborhood
    d.dispatch(VaultMessage::Relation(RelationAction::Add {
        subject_kind: "entry".into(),
        subject_id: entry_id.to_string(),
        predicate: "depicts".into(),
        object_kind: "tag".into(),
        object_id: t_dragon.to_string(),
        metadata_json: None,
    }))
    .unwrap();
    let graph = d
        .query(VaultQuery::Relation(RelationQuery::GraphNeighborhood {
            center_kind: "entry".into(),
            center_id: entry_id.to_string(),
            depth: 2,
            layers: vec!["explicit".into()],
        }))
        .unwrap();
    assert_eq!(graph["edges"].as_array().unwrap().len(), 1);

    // Palette + Trash -> Salvage Yard capture -> Restore rescues orphaned child folder + clears Salvage
    d.dispatch(VaultMessage::Palette(PaletteAction::Set {
        entry_id,
        colors: vec!["#f8d352".into(), "#121317".into()],
    }))
    .unwrap();

    let impact = d
        .query(VaultQuery::Folder(FolderQuery::DeleteImpactPreview {
            folder_id: f_root.clone(),
        }))
        .unwrap();
    assert_eq!(impact["will_trash_count"], json!(1));

    d.dispatch(VaultMessage::Trash(TrashAction::SoftDeleteFolder {
        folder_id: f_root.clone(),
        policy: "14d".into(),
    }))
    .unwrap();

    let trash = d.query(VaultQuery::Trash(TrashQuery::ListByPolicy)).unwrap();
    assert_eq!(trash["entries"].as_array().unwrap().len(), 1);

    let salvage = d
        .query(VaultQuery::Salvage(SalvageQuery::ListWindow {
            offset: 0,
            limit: 50,
        }))
        .unwrap();
    assert_eq!(salvage["total_count"], json!(1));

    // Restore child folder ONLY while f_root remains in trash -> f_child must be rescued to root (parent_id: null)
    d.dispatch(VaultMessage::Trash(TrashAction::Restore {
        entry_ids: vec![],
        folder_ids: vec![f_child.clone()],
        restore_contents: Some(true),
    }))
    .unwrap();

    let tree = d
        .query(VaultQuery::Folder(FolderQuery::TreeWithCounts))
        .unwrap();
    assert_eq!(tree.as_array().unwrap()[0]["id"], json!(f_child));
    assert_eq!(tree.as_array().unwrap()[0]["parent_id"], json!(null));

    let salvage_after = d
        .query(VaultQuery::Salvage(SalvageQuery::ListWindow {
            offset: 0,
            limit: 50,
        }))
        .unwrap();
    assert_eq!(salvage_after["total_count"], json!(0));

    // Undo / Redo metadata edit
    d.dispatch(VaultMessage::Entry(EntryAction::UpdateMeta {
        entry_id,
        title: Some("Renamed Title".into()),
        note: None,
    }))
    .unwrap();
    d.dispatch(VaultMessage::History(HistoryAction::Undo))
        .unwrap();
    let detail_undone = d
        .query(VaultQuery::Entry(EntryQuery::GetDetail { entry_id }))
        .unwrap();
    assert_eq!(detail_undone["title"], json!("Hero-Sheet.psd"));

    d.dispatch(VaultMessage::History(HistoryAction::Redo))
        .unwrap();
    let detail_redone = d
        .query(VaultQuery::Entry(EntryQuery::GetDetail { entry_id }))
        .unwrap();
    assert_eq!(detail_redone["title"], json!("Renamed Title"));

    // Backup creates valid SQLite backup file
    let bkp = d
        .dispatch(VaultMessage::Vault(VaultAction::Backup { dest_dir: None }))
        .unwrap();
    let bkp_path = PathBuf::from(bkp.payload["backup_path"].as_str().unwrap());
    assert!(bkp_path.exists());
}

#[test]
fn scale_10k_windowed_search_and_facets_stay_instant() {
    let vault_dir = TempDirGuard::new("vvault_10k");
    let mut d = Dispatcher::new();
    d.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dir.0.to_string_lossy().to_string(),
        name: "Scale 10K Vault".into(),
    }))
    .unwrap();

    let t_parent = d
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "VisualArt".into(),
            group_id: None,
            color: None,
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();
    let t_child = d
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "Keyframes".into(),
            group_id: None,
            color: None,
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();
    d.dispatch(VaultMessage::Tag(TagAction::LinkParent {
        child_tag_id: t_child,
        parent_tag_id: t_parent,
    }))
    .unwrap();

    // Seed 10,000 entries inside one WAL transaction to benchmark real 10k query latency
    let seed_start = Instant::now();
    {
        let db = d.db().unwrap();
        let conn = &db.writer;
        conn.execute_batch("BEGIN IMMEDIATE;") .unwrap();
        {
            let mut ins_entry = conn
                .prepare(
                    "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, width, height, created_at, modified_at, indexed_at)
                     VALUES (NULL, NULL, ?1, ?2, ?3, ?4, ?5, 1920, 1080, '2026-12-09T00:00:00Z', ?6, '2026-12-09T00:00:00Z')",
                )
                .unwrap();
            let mut ins_tag = conn
                .prepare("INSERT INTO entry_tags (entry_id, tag_id, added_at) VALUES (?1, ?2, '2026-12-09T00:00:00Z')")
                .unwrap();
            let mut ins_pal = conn
                .prepare("INSERT INTO entry_palettes (entry_id, rank, hex, r, g, b, l, a, b_ok) VALUES (?1, 0, '#f8d352', 248, 211, 82, 0.85, 0.0, 0.14)")
                .unwrap();

            for i in 0..10_000i64 {
                let ext = if i % 4 == 0 { "psd" } else { "png" };
                let title = if i % 10 == 0 {
                    format!("Nebula Hero Frame {i:05}")
                } else {
                    format!("Asset Item {i:05}")
                };
                let filename = format!("item_{i:05}.{ext}");
                let mod_ts = format!("2026-12-09T00:{:02}:{:02}Z", (i / 60) % 60, i % 60);
                ins_entry
                    .execute(params![filename, ext, title, "10k benchmark item", 1024 + i, mod_ts])
                    .unwrap();
                let eid = conn.last_insert_rowid();
                if i % 10 == 0 {
                    ins_tag.execute(params![eid, t_child]).unwrap();
                }
                if i % 5 == 0 {
                    ins_pal.execute(params![eid]).unwrap();
                }
                refresh_entry_fts(conn, eid).unwrap();
            }
        }
        conn.execute_batch("COMMIT;").unwrap();
    }
    let seed_ms = seed_start.elapsed().as_millis();

    let stats = d.query(VaultQuery::Vault(VaultQueryOp::Stats)).unwrap();
    assert_eq!(stats["total_entries"], json!(10_000));

    let q_start = Instant::now();
    let res = d
        .query(search_win(json!({
            "text": "Nebula",
            "tags": ["VisualArt"],
            "offset": 200,
            "limit": 100,
            "query_seq": 77
        })))
        .unwrap();
    let search_ms = q_start.elapsed().as_millis();

    assert_eq!(res["total_count"], json!(1_000));
    assert_eq!(res["query_seq"], json!(77));
    assert_eq!(res["window"].as_array().unwrap().len(), 100);

    let f_start = Instant::now();
    let facets = d.query(VaultQuery::Search(SearchQuery::Facets)).unwrap();
    let facets_ms = f_start.elapsed().as_millis();
    assert_eq!(facets["total_active"], json!(10_000));

    eprintln!(
        "10K Benchmark -> seed: {seed_ms}ms | FTS+inherited-tag window(100): {search_ms}ms | facets: {facets_ms}ms"
    );
    assert!(
        search_ms < 500,
        "10k search window took {search_ms}ms (expected < 500ms even in debug build)"
    );
    assert!(
        facets_ms < 500,
        "10k facets took {facets_ms}ms (expected < 500ms even in debug build)"
    );
}

fn search_win(params: serde_json::Value) -> VaultQuery {
    let q: SearchQuery =
        serde_json::from_value(json!({ "op": "window", "params": params })).unwrap();
    VaultQuery::Search(q)
}
