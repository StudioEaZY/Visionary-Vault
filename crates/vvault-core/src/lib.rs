mod ai;
pub mod app_config;
pub mod app_paths;
pub mod brain_telemetry;
pub mod cloud_backup;
pub mod cloud_hydration;
pub mod db;
pub mod dispatcher;
pub mod eagle;
pub mod emmet;
pub mod external_metadata;
pub mod ffmpeg_manager;
pub mod fs_engine;
pub mod git_sync;
pub mod handlers;
pub mod idle_scheduler;
pub mod labs;
pub mod mass_deletion;
pub mod mass_deletion_scheduler;
pub mod media;
pub mod messages;
pub mod ocr;
pub mod offboarding;
pub mod pipeline_brain;
pub mod privacy;
pub mod shadow;
pub mod snapshot;
pub mod storage;
pub mod updater;
pub mod video_frames;

pub use ai::{ai_secret_status, delete_ai_secret, set_ai_secret};
pub use db::{
    hex_to_rgb_oklab, normalize_hex, refresh_entries_fts_batch, refresh_entry_fts, slugify_tag,
    VaultDb,
};
pub use dispatcher::{
    query_vault_dir, query_with_db, resolve_asset_file_for_db, resolve_asset_file_for_dir,
    resolve_thumb_cached_only_for_db, resolve_thumb_file_for_db, resolve_thumb_file_for_dir,
    Dispatcher,
};
pub use eagle::{
    audit_eagle_cleanup, execute_eagle_cleanup, inspect_eagle_library, port_eagle_library,
};
pub use emmet::{analyze_emmet_tree, parse_folder_emmet, EmmetAnalysis, EmmetNode};
pub use fs_engine::{
    compute_full_hash_blake3, compute_quick_hash_blake3, is_cloud_placeholder, scan_roots,
    scan_roots_with_progress, FsWatchEvent, ScanProgressEvent, VaultWatcher,
};
pub use shadow::{
    check_same_volume, ensure_shadow_copy, ensure_shadow_hardlink, query_shadow_reconcile_queue,
    reconcile_shadow_entries, resolve_shadow_batch, set_root_shadow_enabled, VolumeCheckInfo,
};
pub use storage::{
    clipboard_dir, clipboard_month_dir, current_month_bucket, entry_thumb_path,
    file_hardlink_count, join_normalized_path, library_dir, library_files_dir, library_files_root,
    remove_entry_storage, resolve_existing_thumb, shadow_dir, shadow_month_dir,
    strip_windows_verbatim, thumb_bucket_dir, thumb_bucket_name, thumbs_dir,
    STORAGE_LAYOUT_VERSION,
};
pub use updater::{
    check_github_update, download_and_launch_installer, fetch_all_github_releases, is_msix_packaged,
};
pub use labs::{active_psd_engine, canvas_mode_enabled, get_labs_config, save_labs_config, LabsConfig, PsdEngine};
pub use media::{
    extract_colors_from_text, extract_palette_from_rgba, generate_thumbnail_and_palette,
    inspect_psd_with_craft, is_animated_file, is_apng_bytes, is_apng_file, mime_type_for_ext,
    parse_http_range, prepare_os_drag_preview_png, probe_dimensions, read_file_range,
    render_design_preview_png, render_psd_composite_png_with_craft, render_psd_layer_png_with_craft, ByteRange,
};
pub use messages::{
    op_catalog, parse_dot_op, CanvasAction, CanvasQuery, DispatchOutcome, EagleAction, EagleQuery, EntryAction, EntryCardDto,
    EntryQuery, FieldAction, FieldQuery, FolderAction, FolderQuery, HistoryAction, OpKind, OpSpec,
    PaletteAction, ParsedOp, RelationAction, RelationQuery, RootAction, RootQuery, SalvageAction,
    SalvageQuery, SearchQuery, SearchWindowParams, SettingsAction, ShadowAction, ShadowQuery,
    SnapshotAction, SnapshotFormat, SnapshotQuery, StateDelta, TagAction, TagQuery, TrashAction,
    TrashQuery, VaultAction, VaultMessage, VaultQuery, VaultQueryOp, VaultStatsDto,
};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("unknown operation: {0}")]
    UnknownOp(String),
    #[error("invalid parameters: {0}")]
    InvalidParams(String),
    #[error("dispatcher chain limit exceeded ({0} steps)")]
    ChainLimitExceeded(usize),
    #[error("no vault is currently open")]
    VaultNotOpen,
    #[error("not found: {0}")]
    NotFound(String),
    #[error("validation error: {0}")]
    Validation(String),
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("not implemented yet: {0}")]
    NotImplementedYet(String),
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sequential_dispatcher_processes_ping_and_chained_followup() {
        let mut dispatcher = Dispatcher::new();
        let outcome = dispatcher
            .dispatch(VaultMessage::Vault(VaultAction::Ping {
                echo: Some("vvault-10k".into()),
            }))
            .expect("ping dispatch should succeed");

        assert_eq!(outcome.chained_count, 1);
        assert_eq!(outcome.message_seq, 2);
        assert_eq!(outcome.payload["pong"], json!(true));
        assert_eq!(outcome.payload["echo"], json!("vvault-10k"));
        assert_eq!(outcome.payload["telemetry_recorded"], json!(true));
    }

    #[test]
    fn dot_op_projection_roundtrips_message_and_query() {
        let parsed_msg = parse_dot_op("vault.ping", json!({"echo": "mcp"})).unwrap();
        assert!(matches!(
            parsed_msg,
            ParsedOp::Message(VaultMessage::Vault(VaultAction::Ping { .. }))
        ));

        let parsed_qry = parse_dot_op("vvault.vault.stats", json!({})).unwrap();
        assert!(matches!(
            parsed_qry,
            ParsedOp::Query(VaultQuery::Vault(VaultQueryOp::Stats))
        ));

        let parsed_rename = parse_dot_op(
            "entry.rename_on_disk",
            json!({"entry_id": 42, "new_filename": "hero.psd"}),
        )
        .unwrap();
        assert!(matches!(
            parsed_rename,
            ParsedOp::Message(VaultMessage::Entry(_))
        ));
    }

    #[test]
    fn op_catalog_has_all_core_domains_and_valid_schemas() {
        let ops = op_catalog();
        assert!(ops.len() >= 60);
        for spec in &ops {
            assert!(spec.op.contains('.'), "op must contain dot: {}", spec.op);
            assert!(!spec.description.is_empty());
        }
    }

    #[test]
    fn query_stats_reflects_processed_messages() {
        let mut dispatcher = Dispatcher::new();
        dispatcher
            .dispatch(VaultMessage::Vault(VaultAction::Ping { echo: None }))
            .unwrap();
        let stats = dispatcher
            .query(VaultQuery::Vault(VaultQueryOp::Stats))
            .unwrap();
        assert_eq!(stats["processed_messages"], json!(2));
        assert_eq!(
            stats["dispatch_model"],
            json!("nested-enum-sequential-dispatcher")
        );
    }

    #[test]
    fn every_op_in_catalog_maps_in_parse_dot_op() {
        for spec in op_catalog() {
            match parse_dot_op(&spec.op, json!({})) {
                Ok(_) => {}
                Err(CoreError::UnknownOp(op)) => {
                    panic!("catalog op '{op}' returned UnknownOp in parse_dot_op");
                }
                Err(CoreError::InvalidParams(msg)) => {
                    assert!(
                        !msg.contains("expected unit variant"),
                        "catalog op '{}' has unit-variant serde mismatch: {}",
                        spec.op,
                        msg
                    );
                }
                Err(other) => {
                    panic!("unexpected parse error for '{}': {other}", spec.op);
                }
            }
        }
    }

    #[test]
    fn join_normalized_path_strips_verbatim_and_normalizes_separators() {
        let joined = join_normalized_path(r"\\?\C:\Users\demo\Assets", "sub/dir/hero.png");
        let s = joined.to_string_lossy();
        assert!(!s.contains(r"\\?\"), "verbatim prefix should be stripped: {s}");
        assert!(s.ends_with("hero.png"), "filename should be preserved: {s}");
    }

    #[test]
    fn refresh_entries_fts_batch_handles_600_entries_without_chain_limit() {
        let tmp = std::env::temp_dir().join(format!("vvault_fts_batch_{}", uuid::Uuid::new_v4()));
        let mut db = VaultDb::create(&tmp, "Batch Test").unwrap();
        let now = crate::db::now_iso();
        let mut ids = Vec::with_capacity(620);
        {
            let tx = db.writer.transaction().unwrap();
            for i in 0..620 {
                tx.execute(
                    "INSERT INTO entries (filename, ext, title, note, size_bytes, width, height, created_at, modified_at, indexed_at)
                     VALUES (?1, 'png', ?2, ?3, 100, 10, 10, ?4, ?4, ?4)",
                    rusqlite::params![format!("img_{i}.png"), format!("Asset {i}"), format!("note_{i}"), now],
                )
                .unwrap();
                ids.push(tx.last_insert_rowid());
            }
            tx.execute(
                "INSERT INTO entry_ai_knowledge (entry_id, summary, source, model_id, confidence, updated_at)
                 VALUES (?1, 'watercolor fox illustration', 'cloud_sheet', 'test', 0.9, ?2)",
                rusqlite::params![ids[0], now],
            )
            .unwrap();
            tx.commit().unwrap();
        }
        refresh_entries_fts_batch(&db.writer, &ids).unwrap();

        let hit: i64 = db
            .reader
            .query_row(
                "SELECT COUNT(*) FROM entries_fts WHERE entries_fts MATCH '\"watercolor\"'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(hit, 1, "entry_ai_knowledge summary must be searchable via FTS");
        let note_still_intact: String = db
            .reader
            .query_row(
                "SELECT note FROM entries WHERE id = ?1",
                rusqlite::params![ids[0]],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(note_still_intact, "note_0", "user note must remain untouched");
        drop(db);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn cluster_common_colors_oklab_merges_near_duplicates_and_picks_vibrant_first() {
        let (_, _, _, l1, a1, b1) = hex_to_rgb_oklab("#808080").unwrap();
        let (_, _, _, l2, a2, b2) = hex_to_rgb_oklab("#828282").unwrap();
        let (_, _, _, l3, a3, b3) = hex_to_rgb_oklab("#e11d48").unwrap();
        let (_, _, _, l4, a4, b4) = hex_to_rgb_oklab("#2563eb").unwrap();
        let raw = vec![
            ("#808080".into(), l1, a1, b1, 100),
            ("#828282".into(), l2, a2, b2, 90),
            ("#e11d48".into(), l3, a3, b3, 40),
            ("#2563eb".into(), l4, a4, b4, 35),
        ];
        let picked = crate::handlers::search::cluster_common_colors_oklab(&raw, 4, 0.11);
        assert_eq!(picked.len(), 3, "near-duplicate grays should cluster together");
        assert_ne!(picked[0], "#808080", "most vibrant frequent color should lead");
    }

    #[test]
    fn smart_auto_ignore_rules_are_selective() {
        let root = std::path::Path::new("C:/vault_root");
        assert!(crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/History.json"),
            root,
            &[],
            &[]
        ));
        assert!(crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/desktop.ini"),
            root,
            &[],
            &[]
        ));
        assert!(crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/cache.sqlite-wal"),
            root,
            &[],
            &[]
        ));
        assert!(crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/temp.tmp"),
            root,
            &[],
            &["*.bak".into()]
        ));
        assert!(!crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/design_notes.json"),
            root,
            &[],
            &[]
        ));
        assert!(crate::fs_engine::is_smart_auto_ignored(
            std::path::Path::new("C:/vault_root/secret/ignore_me.png"),
            root,
            &[],
            &["ignore_me.png".into()]
        ));
    }

    #[test]
    fn color_fusion_queries_real_oklab_columns_and_refresh_palettes_falls_back_to_thumb() {
        let tmp = std::env::temp_dir().join(format!("vvault_r2_verify_{}", uuid::Uuid::new_v4()));
        let mut disp = Dispatcher::new();
        disp.dispatch(VaultMessage::Vault(VaultAction::Create {
            vault_dir: tmp.to_string_lossy().to_string(),
            name: "Color Verify".into(),
        }))
        .unwrap();
        let entry_out = disp
            .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
                title: "Crimson Sketch".into(),
                file_type: "png".into(),
                note: Some("red fox".into()),
                folder_ids: vec![],
            }))
            .unwrap();
        let eid = entry_out.payload["entry_id"].as_i64().unwrap();
        disp.dispatch(VaultMessage::Palette(PaletteAction::Set {
            entry_id: eid,
            colors: vec!["#dc2626".into()],
        }))
        .unwrap();

        let res = disp
            .query(VaultQuery::Search(SearchQuery::Window(Box::new(
                SearchWindowParams {
                    text: Some("red".into()),
                    search_mode: Some("fuzzy".into()),
                    limit: 10,
                    ..Default::default()
                },
            ))))
            .unwrap();
        assert!(
            res["window"].as_array().is_some_and(|a| !a.is_empty()),
            "fuzzy color search must match via ep.l/ep.a/ep.b_ok: {res}"
        );

        let ref_out = disp
            .dispatch(VaultMessage::Entry(EntryAction::RefreshPalettes {
                entry_ids: vec![eid],
                force: true,
            }))
            .unwrap();
        assert!(ref_out.payload.get("updated").is_some());
        drop(disp);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn oklab_extracts_vivid_accents_on_dark_cover() {
        // Construct a 100x100 RGBA image: 80% dark charcoal (#121216), 8% vivid yellow (#c1c642),
        // 6% red (#811615), 6% deep blue (#002e56).
        let mut rgba = Vec::with_capacity(100 * 100 * 4);
        for i in 0..10_000 {
            let (r, g, b) = if i < 8_000 {
                (0x12, 0x12, 0x16)
            } else if i < 8_800 {
                (0xc1, 0xc6, 0x42)
            } else if i < 9_400 {
                (0x81, 0x16, 0x15)
            } else {
                (0x00, 0x2e, 0x56)
            };
            rgba.extend_from_slice(&[r, g, b, 255]);
        }
        let pal = crate::media::extract_palette_from_rgba(&rgba, 6);
        let dist = |h1: &str, h2: &str| -> f64 {
            let (_, _, _, l1, a1, b1) = hex_to_rgb_oklab(h1).unwrap();
            let (_, _, _, l2, a2, b2) = hex_to_rgb_oklab(h2).unwrap();
            ((l1 - l2).powi(2) + (a1 - a2).powi(2) + (b1 - b2).powi(2)).sqrt()
        };
        assert!(
            pal.iter().any(|c| dist(c, "#c1c642") < 0.08),
            "expected yellow accent near #c1c642 in {pal:?}"
        );
        assert!(
            pal.iter().any(|c| dist(c, "#811615") < 0.08),
            "expected red accent near #811615 in {pal:?}"
        );
        assert!(
            pal.iter().any(|c| dist(c, "#002e56") < 0.08),
            "expected deep blue accent near #002e56 in {pal:?}"
        );
    }

    #[test]
    fn gallery_reconcile_prunes_unmodified_junk_and_preserves_user_edits() {
        let tmp = std::env::temp_dir().join(format!("vvault_gal_heal_{}", uuid::Uuid::new_v4()));
        let root_dir = tmp.join("root");
        std::fs::create_dir_all(&root_dir).unwrap();
        std::fs::write(root_dir.join("desktop.ini"), "[.ShellClassInfo]").unwrap();
        std::fs::write(root_dir.join("History.json"), "{}").unwrap();
        let vault_dir = tmp.join("vault");
        let mut vdb = VaultDb::create(&vault_dir, "Gallery").unwrap();
        vdb.writer
            .execute(
                "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_kind', 'gallery')",
                [],
            )
            .unwrap();
        vdb.writer
            .execute(
                "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, created_at) VALUES ('R', ?1, 1, 0, '2026-01-01T00:00:00Z')",
                rusqlite::params![root_dir.to_string_lossy().to_string()],
            )
            .unwrap();
        let rid = vdb.writer.last_insert_rowid();
        vdb.writer
            .execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, created_at, modified_at, indexed_at)
                 VALUES (?1, 'desktop.ini', 'desktop.ini', 'ini', 'desktop', '', 16, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                rusqlite::params![rid],
            )
            .unwrap();
        vdb.writer
            .execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, created_at, modified_at, indexed_at)
                 VALUES (?1, 'History.json', 'History.json', 'json', 'History', 'User kept this note', 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                rusqlite::params![rid],
            )
            .unwrap();
        let edited_id = vdb.writer.last_insert_rowid();

        let (pruned, conflicts) = crate::fs_engine::reconcile_gallery_standards(&mut vdb).unwrap();
        assert_eq!(pruned, 1, "unmodified desktop.ini must be pruned");
        assert_eq!(conflicts.len(), 1, "user-modified History.json must be flagged");
        assert_eq!(conflicts[0]["entry_id"].as_i64(), Some(edited_id));
        drop(vdb);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn gallery_reconcile_prunes_unmodified_missing_and_keeps_modified_missing() {
        let tmp = std::env::temp_dir().join(format!("vvault_gal_miss_{}", uuid::Uuid::new_v4()));
        let root_dir = tmp.join("root");
        std::fs::create_dir_all(&root_dir).unwrap();
        let vault_dir = tmp.join("vault");
        let mut vdb = VaultDb::create(&vault_dir, "Gallery").unwrap();
        vdb.writer
            .execute(
                "INSERT OR REPLACE INTO vault_meta (key, value) VALUES ('vault_kind', 'gallery')",
                [],
            )
            .unwrap();
        vdb.writer
            .execute(
                "INSERT INTO roots (label, abs_path, watch_enabled, shadow_enabled, created_at) VALUES ('R', ?1, 1, 0, '2026-01-01T00:00:00Z')",
                rusqlite::params![root_dir.to_string_lossy().to_string()],
            )
            .unwrap();
        let rid = vdb.writer.last_insert_rowid();
        vdb.writer
            .execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, link_status, created_at, modified_at, indexed_at)
                 VALUES (?1, 'gone_plain.png', 'gone_plain.png', 'png', 'Gone Plain', '', 16, 'missing', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                rusqlite::params![rid],
            )
            .unwrap();
        vdb.writer
            .execute(
                "INSERT INTO entries (root_id, rel_path, filename, ext, title, note, size_bytes, link_status, created_at, modified_at, indexed_at)
                 VALUES (?1, 'gone_noted.png', 'gone_noted.png', 'png', 'Gone Noted', 'keep me', 16, 'missing', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
                rusqlite::params![rid],
            )
            .unwrap();
        let kept_id = vdb.writer.last_insert_rowid();

        let (pruned, conflicts) = crate::fs_engine::reconcile_gallery_standards(&mut vdb).unwrap();
        assert_eq!(pruned, 1, "unmodified missing Gallery entry must be pruned");
        assert!(conflicts.is_empty(), "modified missing entries stay in Relink without cluttering hygiene conflicts");
        let remaining: Vec<i64> = vdb
            .reader
            .prepare("SELECT id FROM entries WHERE deletion_date IS NULL")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(remaining, vec![kept_id]);

        drop(vdb);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn auto_search_blends_exact_and_fuzzy_hits() {
        let tmp = std::env::temp_dir().join(format!("vvault_auto_blend_{}", uuid::Uuid::new_v4()));
        let mut disp = Dispatcher::new();
        disp.dispatch(VaultMessage::Vault(VaultAction::Create {
            vault_dir: tmp.to_string_lossy().to_string(),
            name: "Auto Blend".into(),
        }))
        .unwrap();
        disp.dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
            title: "Forest Cat Study".into(),
            file_type: "md".into(),
            note: Some("cat reference".into()),
            folder_ids: vec![],
        }))
        .unwrap();
        disp.dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
            title: "Orange Kitty Sketch".into(),
            file_type: "md".into(),
            note: Some("kitten illustration".into()),
            folder_ids: vec![],
        }))
        .unwrap();
        let res = disp
            .query(VaultQuery::Search(SearchQuery::Window(Box::new(
                SearchWindowParams {
                    text: Some("cat".into()),
                    search_mode: Some("auto".into()),
                    limit: 10,
                    ..Default::default()
                },
            ))))
            .unwrap();
        assert_eq!(res["auto_blended"].as_bool(), Some(true));
        let titles: Vec<String> = res["window"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["title"].as_str().unwrap_or("").to_string())
            .collect();
        assert!(titles.iter().any(|t| t.contains("Cat")), "missing exact hit: {titles:?}");
        drop(disp);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn field_local_visibility_hides_on_other_entries() {
        let tmp = std::env::temp_dir().join(format!("vvault_field_vis_{}", uuid::Uuid::new_v4()));
        let mut disp = Dispatcher::new();
        disp.dispatch(VaultMessage::Vault(VaultAction::Create {
            vault_dir: tmp.to_string_lossy().to_string(),
            name: "Field Vis".into(),
        }))
        .unwrap();
        let e1 = disp
            .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
                title: "A".into(),
                file_type: "md".into(),
                note: None,
                folder_ids: vec![],
            }))
            .unwrap()
            .payload["entry_id"]
            .as_i64()
            .unwrap();
        let e2 = disp
            .dispatch(VaultMessage::Entry(EntryAction::CreateVirtual {
                title: "B".into(),
                file_type: "md".into(),
                note: None,
                folder_ids: vec![],
            }))
            .unwrap()
            .payload["entry_id"]
            .as_i64()
            .unwrap();
        let fid = disp
            .dispatch(VaultMessage::Field(FieldAction::Define {
                key: "client_note".into(),
                label: "Client Note".into(),
                field_type: "text".into(),
                options: vec![],
                searchable: true,
                scope: Some("local".into()),
                entry_ids: vec![e1],
            }))
            .unwrap()
            .payload["field_id"]
            .as_i64()
            .unwrap();

        let d1 = disp
            .query(VaultQuery::Entry(EntryQuery::GetDetail { entry_id: e1 }))
            .unwrap();
        let d2 = disp
            .query(VaultQuery::Entry(EntryQuery::GetDetail { entry_id: e2 }))
            .unwrap();
        let h1 = d1["hidden_field_ids"].as_array().unwrap();
        let h2 = d2["hidden_field_ids"].as_array().unwrap();
        assert!(!h1.iter().any(|v| v.as_i64() == Some(fid)), "local field must be visible on e1");
        assert!(h2.iter().any(|v| v.as_i64() == Some(fid)), "local field must be hidden on e2");
        drop(disp);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
