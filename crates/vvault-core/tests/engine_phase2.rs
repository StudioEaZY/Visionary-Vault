use std::fs;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use image::{ImageFormat, Rgba, RgbaImage};
use serde_json::json;
use vvault_core::{
    Dispatcher, EntryAction, EntryQuery, FieldAction, FolderAction, FolderQuery, HistoryAction,
    RelationAction, RootAction, SearchQuery, SnapshotAction, SnapshotFormat, SnapshotQuery,
    TagAction, VaultAction, VaultMessage, VaultQuery, VaultWatcher,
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

fn write_solid_png(path: &Path, w: u32, h: u32, rgba: [u8; 4]) {
    let img = RgbaImage::from_pixel(w, h, Rgba(rgba));
    img.save_with_format(path, ImageFormat::Png).unwrap();
}

/// Inserts a valid `acTL` chunk immediately before `IDAT` so `is_apng_file` detects a real APNG.
fn write_valid_apng(path: &Path, w: u32, h: u32) {
    write_solid_png(path, w, h, [20, 200, 120, 255]);
    let png = fs::read(path).unwrap();
    let idat_pos = png.windows(4).position(|win| win == b"IDAT").unwrap() - 4;
    let mut actl = Vec::new();
    actl.extend_from_slice(&8u32.to_be_bytes());
    actl.extend_from_slice(b"acTL");
    actl.extend_from_slice(&2u32.to_be_bytes()); // num_frames
    actl.extend_from_slice(&0u32.to_be_bytes()); // num_plays
    actl.extend_from_slice(&0u32.to_be_bytes()); // placeholder CRC

    let mut out = Vec::with_capacity(png.len() + actl.len());
    out.extend_from_slice(&png[..idat_pos]);
    out.extend_from_slice(&actl);
    out.extend_from_slice(&png[idat_pos..]);
    fs::write(path, out).unwrap();
}

/// Builds a minimal valid uncompressed RGB PSD binary (`8BPS`, 3 channels, 8-bit depth)
/// that `psd::Psd::from_bytes` decodes cleanly.
fn write_valid_psd(path: &Path, w: u32, h: u32, rgb: [u8; 3]) {
    let mut buf = Vec::new();
    buf.extend_from_slice(b"8BPS");
    buf.extend_from_slice(&1u16.to_be_bytes()); // version 1
    buf.extend_from_slice(&[0u8; 6]); // reserved
    buf.extend_from_slice(&3u16.to_be_bytes()); // 3 channels (RGB)
    buf.extend_from_slice(&h.to_be_bytes());
    buf.extend_from_slice(&w.to_be_bytes());
    buf.extend_from_slice(&8u16.to_be_bytes()); // 8 bits/channel
    buf.extend_from_slice(&3u16.to_be_bytes()); // RGB mode

    // Color mode data, Image resources, Layer/mask info (all length 0)
    buf.extend_from_slice(&0u32.to_be_bytes());
    buf.extend_from_slice(&0u32.to_be_bytes());
    buf.extend_from_slice(&0u32.to_be_bytes());

    // Image data: compression 0 (raw), then planar R, G, B
    buf.extend_from_slice(&0u16.to_be_bytes());
    let pixels = (w * h) as usize;
    for &ch_val in &rgb {
        buf.extend(std::iter::repeat_n(ch_val, pixels));
    }
    fs::write(path, buf).unwrap();
}

#[test]
fn scan_psd_apng_colour_relink_and_rename_on_disk() {
    let vault_dir = TempDirGuard::new("vvault_p2_vault");
    let root_a = TempDirGuard::new("vvault_p2_root_a");
    let root_b = TempDirGuard::new("vvault_p2_root_b");

    write_solid_png(&root_a.0.join("hero_wide.png"), 200, 100, [240, 180, 30, 255]);
    write_valid_apng(&root_a.0.join("sparkle.png"), 32, 32);
    write_valid_psd(&root_b.0.join("cover_art.psd"), 64, 64, [30, 120, 230]);
    fs::write(root_b.0.join("brand.colour"), "#ff5500, rgb(0, 128, 255), gold").unwrap();
    fs::write(root_b.0.join("brief.md"), "# Design Spec\nGolden hour concept notes.").unwrap();

    let mut d = Dispatcher::new();
    d.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dir.0.to_string_lossy().to_string(),
        name: "Phase 2 Vault".into(),
    }))
    .unwrap();

    let r_a = d
        .dispatch(VaultMessage::Root(RootAction::Add {
            label: "RootA".into(),
            abs_path: root_a.0.to_string_lossy().to_string(),
            watch_enabled: false,
            shadow_enabled: false,
            mirror_folders: false,
        }))
        .unwrap()
        .payload["root_id"]
        .as_i64()
        .unwrap();

    let r_b = d
        .dispatch(VaultMessage::Root(RootAction::Add {
            label: "RootB".into(),
            abs_path: root_b.0.to_string_lossy().to_string(),
            watch_enabled: false,
            shadow_enabled: false,
            mirror_folders: false,
        }))
        .unwrap()
        .payload["root_id"]
        .as_i64()
        .unwrap();

    let scan = d
        .dispatch(VaultMessage::Root(RootAction::Scan { root_id: None }))
        .unwrap();
    assert_eq!(scan.payload["scanned"], json!(5));
    assert_eq!(scan.payload["inserted"], json!(5));

    // Zero sidecars written inside roots!
    assert_eq!(fs::read_dir(&root_a.0).unwrap().count(), 2);
    assert_eq!(fs::read_dir(&root_b.0).unwrap().count(), 3);

    // Verify WebP thumbnails exist in <vault_dir>/library/thumbs/<2-char>/<key>.webp for PNG + APNG + PSD
    let thumb_count: usize = fs::read_dir(vault_dir.0.join("library").join("thumbs"))
        .unwrap()
        .filter_map(Result::ok)
        .filter(|bucket| bucket.path().is_dir())
        .map(|bucket| {
            fs::read_dir(bucket.path())
                .unwrap()
                .filter_map(Result::ok)
                .filter(|f| f.path().extension().and_then(|e| e.to_str()) == Some("webp"))
                .count()
        })
        .sum();
    assert_eq!(thumb_count, 3);

    // Check APNG animated flag + PSD dimensions & palette
    let psd_res = d
        .query(search_win(json!({ "text": "ext:psd" })))
        .unwrap();
    assert_eq!(psd_res["total_count"], json!(1));
    let psd_card = &psd_res["window"][0];
    let psd_id = psd_card["id"].as_i64().unwrap();
    assert_eq!(psd_card["w"], json!(64));
    assert_eq!(psd_card["h"], json!(64));
    assert!(!psd_card["top_colors"].as_array().unwrap().is_empty());

    let apng_res = d
        .query(search_win(json!({ "text": "sparkle.png" })))
        .unwrap();
    assert_eq!(apng_res["window"][0]["is_animated"], json!(true));

    // Tag & annotate the PNG before moving it across roots externally
    let png_res = d
        .query(search_win(json!({ "text": "hero_wide" })))
        .unwrap();
    let png_id = png_res["window"][0]["id"].as_i64().unwrap();

    let tag_id = d
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "KeyArt".into(),
            group_id: None,
            color: None,
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();
    d.dispatch(VaultMessage::Tag(TagAction::Assign {
        entry_ids: vec![png_id],
        tag_ids: vec![tag_id],
    }))
    .unwrap();
    d.dispatch(VaultMessage::Entry(EntryAction::UpdateMeta {
        entry_id: png_id,
        title: None,
        note: Some("Preserved across external move".into()),
    }))
    .unwrap();

    // External move/rename across RootA -> RootB!
    fs::rename(
        root_a.0.join("hero_wide.png"),
        root_b.0.join("hero_moved_banner.png"),
    )
    .unwrap();

    let rescan = d
        .dispatch(VaultMessage::Root(RootAction::Scan { root_id: None }))
        .unwrap();
    assert_eq!(rescan.payload["relinked"], json!(1));

    let detail = d
        .query(VaultQuery::Entry(EntryQuery::GetDetail { entry_id: png_id }))
        .unwrap();
    assert_eq!(detail["root_id"], json!(r_b));
    assert_eq!(detail["rel_path"], json!("hero_moved_banner.png"));
    assert_eq!(detail["note"], json!("Preserved across external move"));
    assert_eq!(detail["tags"][0]["name"], json!("KeyArt"));

    // In-app RenameOnDisk + Undo
    d.dispatch(VaultMessage::Entry(EntryAction::RenameOnDisk {
        entry_id: psd_id,
        new_filename: "cover_final_v2.psd".into(),
    }))
    .unwrap();
    assert!(root_b.0.join("cover_final_v2.psd").exists());
    assert!(!root_b.0.join("cover_art.psd").exists());

    let renamed_search = d
        .query(search_win(json!({ "text": "cover_final_v2" })))
        .unwrap();
    assert_eq!(renamed_search["total_count"], json!(1));

    d.dispatch(VaultMessage::History(HistoryAction::Undo))
        .unwrap();
    assert!(root_b.0.join("cover_art.psd").exists());
    assert!(!root_b.0.join("cover_final_v2.psd").exists());
    let _ = r_a;
}

#[test]
fn hybrid_search_color_shape_regex_qualifiers_and_emmet() {
    let vault_dir = TempDirGuard::new("vvault_p2_search");
    let root = TempDirGuard::new("vvault_p2_search_root");

    write_solid_png(&root.0.join("sunset_landscape.png"), 200, 100, [245, 190, 40, 255]);
    write_solid_png(&root.0.join("ocean_square.png"), 100, 100, [20, 90, 220, 255]);
    write_valid_psd(&root.0.join("poster_portrait.psd"), 80, 160, [220, 40, 60]);

    let mut d = Dispatcher::new();
    d.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dir.0.to_string_lossy().to_string(),
        name: "Search Vault".into(),
    }))
    .unwrap();
    d.dispatch(VaultMessage::Root(RootAction::Add {
        label: "Media".into(),
        abs_path: root.0.to_string_lossy().to_string(),
        watch_enabled: false,
        shadow_enabled: false,
        mirror_folders: false,
    }))
    .unwrap();
    d.dispatch(VaultMessage::Root(RootAction::Scan { root_id: None }))
        .unwrap();

    // Color tolerance search near golden yellow (#f5be28)
    let color_hits = d
        .query(search_win(json!({ "color_hex": "#f0b820", "color_tolerance": 25.0 })))
        .unwrap();
    assert_eq!(color_hits["total_count"], json!(1));
    assert_eq!(color_hits["window"][0]["title"], json!("sunset_landscape"));

    // Shape filters
    let horiz = d
        .query(search_win(json!({ "shape": "horizontal" })))
        .unwrap();
    assert_eq!(horiz["total_count"], json!(1));

    let square = d
        .query(search_win(json!({ "shape": "square" })))
        .unwrap();
    assert_eq!(square["total_count"], json!(1));

    let vert = d
        .query(search_win(json!({ "shape": "vertical" })))
        .unwrap();
    assert_eq!(vert["total_count"], json!(1));

    // Regex + exclusion
    let regex_hits = d
        .query(search_win(json!({ "text": "/^sunset_.*\\.png$/i" })))
        .unwrap();
    assert_eq!(regex_hits["total_count"], json!(1));

    let excl_hits = d
        .query(search_win(json!({ "text": "-sunset ext:png" })))
        .unwrap();
    assert_eq!(excl_hits["total_count"], json!(1));
    assert_eq!(excl_hits["window"][0]["title"], json!("ocean_square"));

    // Emmet batch folder creation + idempotent re-preview
    let expr = "Projects>(WebApp+Mobile)>Assets>Icons$$*2";
    let prev1 = d
        .query(VaultQuery::Folder(FolderQuery::EmmetPreview {
            expr: expr.into(),
        }))
        .unwrap();
    assert_eq!(prev1["analysis"]["new_count"], json!(9)); // 1 Projects + 2 (WebApp,Mobile) + 2 Assets + 4 Icons01/02

    let applied = d
        .dispatch(VaultMessage::Folder(FolderAction::EmmetApply {
            expr: expr.into(),
            parent_id: None,
            assign_entry_ids: vec![],
        }))
        .unwrap();
    assert_eq!(applied.payload["created_count"], json!(9));

    let prev2 = d
        .query(VaultQuery::Folder(FolderQuery::EmmetPreview {
            expr: expr.into(),
        }))
        .unwrap();
    assert_eq!(prev2["analysis"]["new_count"], json!(0));
    assert_eq!(prev2["analysis"]["existing_count"], json!(9));
}

#[test]
fn deterministic_jsonl_and_turtle_snapshot_roundtrip() {
    let vault_src = TempDirGuard::new("vvault_snap_src");
    let vault_dst = TempDirGuard::new("vvault_snap_dst");

    let mut d1 = Dispatcher::new();
    d1.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_src.0.to_string_lossy().to_string(),
        name: "Portable Vault".into(),
    }))
    .unwrap();

    let fid = d1
        .dispatch(VaultMessage::Folder(FolderAction::Create {
            name: "Concepts".into(),
            parent_id: None,
        }))
        .unwrap()
        .payload["folder_id"]
        .as_str()
        .unwrap()
        .to_string();

    let eid = d1
        .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
            title: "Worldbuilding Note".into(),
            file_type: "md".into(),
            note: Some("Solarpunk orbital ring".into()),
            folder_ids: vec![fid],
        }))
        .unwrap()
        .payload["entry_id"]
        .as_i64()
        .unwrap();

    let tid = d1
        .dispatch(VaultMessage::Tag(TagAction::Create {
            name: "Solarpunk".into(),
            group_id: None,
            color: Some("#22c55e".into()),
        }))
        .unwrap()
        .payload["tag_id"]
        .as_i64()
        .unwrap();

    d1.dispatch(VaultMessage::Tag(TagAction::Assign {
        entry_ids: vec![eid],
        tag_ids: vec![tid],
    }))
    .unwrap();

    let fdef_id = d1
        .dispatch(VaultMessage::Field(FieldAction::Define {
            key: "era".into(),
            label: "Era".into(),
            field_type: "text".into(),
            options: vec![],
            searchable: true,
            scope: None,
            entry_ids: vec![],
        }))
        .unwrap()
        .payload["field_id"]
        .as_i64()
        .unwrap();
    d1.dispatch(VaultMessage::Field(FieldAction::SetValue {
        entry_id: eid,
        field_id: fdef_id,
        value: json!("22nd Century"),
    }))
    .unwrap();

    d1.dispatch(VaultMessage::Relation(RelationAction::Add {
        subject_kind: "entry".into(),
        subject_id: eid.to_string(),
        predicate: "belongs_to_genre".into(),
        object_kind: "tag".into(),
        object_id: tid.to_string(),
        metadata_json: None,
    }))
    .unwrap();

    // Deterministic JSONL check
    let jsonl_1 = d1
        .dispatch(VaultMessage::Snapshot(SnapshotAction::Export {
            format: SnapshotFormat::Jsonl,
            out_path: None,
        }))
        .unwrap();
    let p_jsonl = PathBuf::from(jsonl_1.payload["path"].as_str().unwrap());
    let bytes_1 = fs::read(&p_jsonl).unwrap();

    d1.dispatch(VaultMessage::Snapshot(SnapshotAction::Export {
        format: SnapshotFormat::Jsonl,
        out_path: None,
    }))
    .unwrap();
    let bytes_2 = fs::read(&p_jsonl).unwrap();
    assert_eq!(bytes_1, bytes_2, "JSONL snapshot must be byte-deterministic");

    let diff_clean = d1.query(VaultQuery::Snapshot(SnapshotQuery::Diff)).unwrap();
    assert_eq!(diff_clean["added"], json!(0));
    assert_eq!(diff_clean["removed"], json!(0));

    // RDF Turtle (.ttl) export + import into clean empty vault
    let ttl_out = d1
        .dispatch(VaultMessage::Snapshot(SnapshotAction::Export {
            format: SnapshotFormat::Turtle,
            out_path: None,
        }))
        .unwrap();
    let ttl_path = ttl_out.payload["path"].as_str().unwrap().to_string();
    let ttl_text = fs::read_to_string(&ttl_path).unwrap();
    assert!(ttl_text.contains("@prefix vv:"));

    let mut d2 = Dispatcher::new();
    d2.dispatch(VaultMessage::Vault(VaultAction::Create {
        vault_dir: vault_dst.0.to_string_lossy().to_string(),
        name: "Restored Vault".into(),
    }))
    .unwrap();
    d2.dispatch(VaultMessage::Snapshot(SnapshotAction::Import {
        format: SnapshotFormat::Turtle,
        in_path: ttl_path,
        mode: None,
        dry_run: false,
    }))
    .unwrap();

    let restored_search = d2
        .query(search_win(json!({
            "text": "orbital field:era=22nd",
            "tags": ["Solarpunk"]
        })))
        .unwrap();
    assert_eq!(restored_search["total_count"], json!(1));
}

#[test]
fn notify_watcher_detects_new_file_in_watched_root() {
    let root = TempDirGuard::new("vvault_watch_root");
    let watcher = VaultWatcher::start(&[(1, root.0.clone())]).unwrap();
    thread::sleep(Duration::from_millis(80));
    fs::write(root.0.join("fresh.txt"), b"hello watcher").unwrap();

    let mut got_event = false;
    for _ in 0..20 {
        let evs = watcher.drain_events();
        if evs.iter().any(|e| e.root_id == 1 && e.path.ends_with("fresh.txt")) {
            got_event = true;
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    assert!(got_event, "expected notify watcher event for fresh.txt");
}

fn search_win(params: serde_json::Value) -> VaultQuery {
    let q: SearchQuery =
        serde_json::from_value(json!({ "op": "window", "params": params })).unwrap();
    VaultQuery::Search(q)
}
