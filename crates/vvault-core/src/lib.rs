mod ai;
pub mod db;
pub mod dispatcher;
pub mod eagle;
pub mod emmet;
pub mod fs_engine;
pub mod handlers;
pub mod idle_scheduler;
pub mod media;
pub mod messages;
pub mod ocr;
pub mod shadow;
pub mod snapshot;
pub mod storage;

pub use ai::{ai_secret_status, delete_ai_secret, set_ai_secret};
pub use db::{hex_to_rgb_oklab, normalize_hex, refresh_entry_fts, slugify_tag, VaultDb};
pub use dispatcher::{
    query_vault_dir, query_with_db, resolve_asset_file_for_db, resolve_asset_file_for_dir,
    resolve_thumb_file_for_db, resolve_thumb_file_for_dir, Dispatcher,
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
    file_hardlink_count, library_dir, library_files_dir, library_files_root, remove_entry_storage,
    resolve_existing_thumb, shadow_dir, shadow_month_dir, strip_windows_verbatim, thumb_bucket_dir,
    thumb_bucket_name, thumbs_dir, STORAGE_LAYOUT_VERSION,
};
pub use media::{
    extract_colors_from_text, extract_palette_from_rgba, generate_thumbnail_and_palette,
    is_animated_file, is_apng_bytes, is_apng_file, mime_type_for_ext, parse_http_range,
    prepare_os_drag_preview_png, probe_dimensions, read_file_range, ByteRange,
};
pub use messages::{
    op_catalog, parse_dot_op, DispatchOutcome, EagleAction, EagleQuery, EntryAction, EntryCardDto,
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
}
