use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{refresh_entries_fts_batch, refresh_entry_fts, VaultDb};
use crate::eagle::{
    audit_eagle_cleanup, execute_eagle_cleanup, inspect_eagle_library, port_eagle_library,
};
use crate::handlers::{
    canvas::{handle_canvas_action, query_canvas},
    clipboard_ai::{handle_ai_action, handle_clipboard_action},
    entries::{handle_entry_action, query_entry},
    folders::{handle_folder_action, handle_smart_folder_action, query_folder, query_smart_folder},
    relations_fields::{handle_field_action, handle_relation_action, query_field, query_relation},
    search::query_search,
    semantic::{handle_semantic_action, query_semantic},
    settings::{handle_palette_action, handle_settings_action},
    trash_salvage::{handle_salvage_action, handle_trash_action, query_salvage, query_trash},
    vault::{handle_root_action, handle_vault_action, query_root, query_vault},
    UndoRecord,
};
use crate::messages::{
    DispatchOutcome, EagleAction, EagleQuery, HistoryAction, InternalAction, ShadowAction,
    ShadowQuery, SnapshotAction, SnapshotQuery, StateDelta, VaultAction, VaultMessage, VaultQuery,
};
use crate::shadow;
use crate::snapshot::{diff_snapshot, export_snapshot, import_snapshot};
use crate::CoreError;

const DEFAULT_MAX_CHAIN_DEPTH: usize = 512;

/// Central sequential message-passing dispatcher.
/// Every write mutation enters `queue` and runs sequentially in deterministic order,
/// preventing SQLite write races and supporting chained follow-up messages + Undo/Redo.
pub struct Dispatcher {
    queue: VecDeque<VaultMessage>,
    processed_messages: u64,
    undo_stack: Vec<UndoRecord>,
    redo_stack: Vec<UndoRecord>,
    max_chain_depth: usize,
    pub(crate) db: Option<VaultDb>,
}

impl Default for Dispatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl Dispatcher {
    pub fn new() -> Self {
        Self {
            queue: VecDeque::new(),
            processed_messages: 0,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            max_chain_depth: DEFAULT_MAX_CHAIN_DEPTH,
            db: None,
        }
    }

    pub fn open_vault(&mut self, vault_dir: &Path) -> Result<(), CoreError> {
        let opened = VaultDb::open(vault_dir)?;
        self.db = Some(opened);
        Ok(())
    }

    pub fn vault_dir(&self) -> Option<&Path> {
        self.db.as_ref().map(|d| d.vault_dir.as_path())
    }

    pub fn db(&self) -> Option<&VaultDb> {
        self.db.as_ref()
    }

    pub fn processed_messages(&self) -> u64 {
        self.processed_messages
    }

    /// Enqueues a message onto the sequential queue without immediately draining.
    pub fn enqueue(&mut self, msg: VaultMessage) {
        self.queue.push_back(msg);
    }

    /// Enqueues `msg` and drains the sequential queue (including any chained follow-up messages).
    pub fn dispatch(&mut self, msg: VaultMessage) -> Result<DispatchOutcome, CoreError> {
        let is_history = matches!(msg, VaultMessage::History(_));
        self.enqueue(msg);
        let mut chain_steps = 0usize;
        let mut merged_delta = StateDelta::default();
        let mut primary_payload: Option<Value> = None;
        let mut last_payload = Value::Null;
        let mut recorded_undo: Option<UndoRecord> = None;

        while let Some(next) = self.queue.pop_front() {
            chain_steps += 1;
            if chain_steps > self.max_chain_depth {
                self.queue.clear();
                return Err(CoreError::ChainLimitExceeded(self.max_chain_depth));
            }
            self.processed_messages += 1;
            let is_internal = matches!(next, VaultMessage::Internal(_));
            let (payload, delta, followups, undo) = self.handle_single(next)?;
            merged_delta.updated_entry_ids.extend(delta.updated_entry_ids);
            merged_delta.removed_entry_ids.extend(delta.removed_entry_ids);
            merged_delta.facets_dirty |= delta.facets_dirty;
            merged_delta.folders_dirty |= delta.folders_dirty;
            if !is_internal || primary_payload.is_none() {
                primary_payload = Some(payload.clone());
            }
            last_payload = payload;
            if !is_history && undo.is_some() {
                recorded_undo = undo;
            }
            for f in followups {
                self.queue.push_back(f);
            }
        }

        if let Some(u) = recorded_undo {
            self.undo_stack.push(u);
            self.redo_stack.clear();
        }

        Ok(DispatchOutcome {
            message_seq: self.processed_messages,
            chained_count: chain_steps.saturating_sub(1),
            delta: merged_delta,
            payload: if chain_steps > 1 && matches!(primary_payload, Some(ref p) if p.get("pong") == Some(&json!(true))) {
                last_payload
            } else {
                primary_payload.unwrap_or(last_payload)
            },
        })
    }

    fn handle_single(
        &mut self,
        msg: VaultMessage,
    ) -> Result<(Value, StateDelta, Vec<VaultMessage>, Option<UndoRecord>), CoreError> {
        match msg {
            VaultMessage::Vault(VaultAction::Ping { echo }) => {
                let followup = VaultMessage::Internal(InternalAction::PingTelemetryRecorded {
                    echo: echo.clone(),
                });
                Ok((
                    json!({
                        "pong": true,
                        "echo": echo,
                        "engine": "vvault-core",
                        "dispatcher": "sequential-nested-enum"
                    }),
                    StateDelta::default(),
                    vec![followup],
                    None,
                ))
            }
            VaultMessage::Vault(action) => handle_vault_action(&mut self.db, action),
            VaultMessage::Root(action) => handle_root_action(&mut self.db, action),
            VaultMessage::Entry(action) => handle_entry_action(&mut self.db, action),
            VaultMessage::Folder(action) => handle_folder_action(&mut self.db, action),
            VaultMessage::SmartFolder(action) => handle_smart_folder_action(&mut self.db, action),
            VaultMessage::Semantic(action) => handle_semantic_action(&mut self.db, action),
            VaultMessage::Ai(action) => handle_ai_action(&mut self.db, action),
            VaultMessage::Canvas(action) => handle_canvas_action(&mut self.db, action),
            VaultMessage::Tag(action) => handle_tag_action_wrap(&mut self.db, action),
            VaultMessage::Relation(action) => handle_relation_action(&mut self.db, action),
            VaultMessage::Field(action) => handle_field_action(&mut self.db, action),
            VaultMessage::Palette(action) => handle_palette_action(&mut self.db, action),
            VaultMessage::Trash(action) => handle_trash_action(&mut self.db, action),
            VaultMessage::Salvage(action) => handle_salvage_action(&mut self.db, action),
            VaultMessage::Settings(action) => handle_settings_action(&mut self.db, action),
            VaultMessage::History(HistoryAction::Undo) => {
                let rec = self
                    .undo_stack
                    .pop()
                    .ok_or_else(|| CoreError::Validation("nothing to undo".into()))?;
                let label = rec.label.clone();
                let redo_rec = UndoRecord {
                    label: label.clone(),
                    undo_msg: rec.undo_msg.clone(),
                    redo_msg: rec.redo_msg.clone(),
                };
                let (payload, delta, followups, _) = self.handle_single(rec.undo_msg)?;
                self.redo_stack.push(redo_rec);
                Ok((
                    json!({ "undone": label, "result": payload }),
                    delta,
                    followups,
                    None,
                ))
            }
            VaultMessage::History(HistoryAction::Redo) => {
                let rec = self
                    .redo_stack
                    .pop()
                    .ok_or_else(|| CoreError::Validation("nothing to redo".into()))?;
                let label = rec.label.clone();
                let undo_rec = UndoRecord {
                    label: label.clone(),
                    undo_msg: rec.undo_msg.clone(),
                    redo_msg: rec.redo_msg.clone(),
                };
                let (payload, delta, followups, _) = self.handle_single(rec.redo_msg)?;
                self.undo_stack.push(undo_rec);
                Ok((
                    json!({ "redone": label, "result": payload }),
                    delta,
                    followups,
                    None,
                ))
            }
            VaultMessage::Snapshot(action) => {
                let vault = self.db.as_mut().ok_or(CoreError::VaultNotOpen)?;
                match action {
                    SnapshotAction::Export { format, out_path } => {
                        let payload = export_snapshot(vault, format, out_path.as_deref())?;
                        Ok((payload, StateDelta::default(), vec![], None))
                    }
                    SnapshotAction::Import {
                        format,
                        in_path,
                        mode,
                        dry_run,
                    } => {
                        let (payload, delta) =
                            import_snapshot(vault, format, &in_path, mode.as_deref(), dry_run)?;
                        Ok((payload, delta, vec![], None))
                    }
                    SnapshotAction::GitSync {
                        repo_dir,
                        remote_url,
                        message,
                    } => {
                        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
                        let payload = crate::git_sync::git_sync(
                            vault,
                            &repo_dir,
                            remote_url.as_deref(),
                            message.as_deref(),
                        )?;
                        Ok((payload, StateDelta::default(), vec![], None))
                    }
                    SnapshotAction::CloudBackup { folder } => {
                        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
                        let payload = crate::cloud_backup::create_cloud_snapshot(vault, &folder)?;
                        Ok((payload, StateDelta::default(), vec![], None))
                    }
                }
            }
            VaultMessage::Clipboard(action) => handle_clipboard_action(&mut self.db, action),
            VaultMessage::Shadow(action) => match action {
                ShadowAction::EnableRoot { root_id, enabled } => {
                    let vault = self.db.as_mut().ok_or(CoreError::VaultNotOpen)?;
                    let (payload, delta) = shadow::set_root_shadow_enabled(vault, root_id, enabled)?;
                    Ok((payload, delta, vec![], None))
                }
                ShadowAction::Reconcile => {
                    let vault = self.db.as_mut().ok_or(CoreError::VaultNotOpen)?;
                    let (payload, delta) = shadow::reconcile_shadow_entries(vault)?;
                    Ok((payload, delta, vec![], None))
                }
                ShadowAction::ResolveBatch {
                    entry_ids,
                    resolution,
                    policy,
                } => {
                    let (payload, delta) = shadow::resolve_shadow_batch(
                        &mut self.db,
                        &entry_ids,
                        &resolution,
                        policy.as_deref(),
                    )?;
                    Ok((payload, delta, vec![], None))
                }
            },
            VaultMessage::Eagle(action) => {
                let vault = self.db.as_mut().ok_or(CoreError::VaultNotOpen)?;
                match action {
                    EagleAction::Port {
                        library_path,
                        port_mode,
                        excluded_folder_ids,
                        include_trashed,
                    } => {
                        let (payload, delta) = port_eagle_library(
                            vault,
                            Path::new(&library_path),
                            &port_mode,
                            &excluded_folder_ids,
                            include_trashed,
                        )?;
                        Ok((payload, delta, vec![], None))
                    }
                    EagleAction::CleanupExecute {
                        library_path,
                        confirm_token,
                    } => {
                        let (payload, delta) =
                            execute_eagle_cleanup(vault, Path::new(&library_path), &confirm_token)?;
                        Ok((payload, delta, vec![], None))
                    }
                }
            }
            VaultMessage::Internal(InternalAction::PingTelemetryRecorded { echo }) => Ok((
                json!({
                    "pong": true,
                    "echo": echo,
                    "telemetry_recorded": true,
                    "processed_messages": self.processed_messages
                }),
                StateDelta::default(),
                vec![],
                None,
            )),
            VaultMessage::Internal(InternalAction::RefreshFts { entry_id }) => {
                if let Some(ref vault) = self.db {
                    refresh_entry_fts(&vault.writer, entry_id)?;
                }
                Ok((
                    json!({ "fts_refreshed": entry_id }),
                    StateDelta {
                        updated_entry_ids: vec![entry_id],
                        ..Default::default()
                    },
                    vec![],
                    None,
                ))
            }
            VaultMessage::Internal(InternalAction::RefreshFtsBatch { entry_ids }) => {
                if let Some(ref vault) = self.db {
                    refresh_entries_fts_batch(&vault.writer, &entry_ids)?;
                }
                Ok((
                    json!({ "fts_refreshed_count": entry_ids.len() }),
                    StateDelta {
                        updated_entry_ids: entry_ids,
                        ..Default::default()
                    },
                    vec![],
                    None,
                ))
            }
            VaultMessage::Internal(InternalAction::BatchIndexed { root_id, count }) => Ok((
                json!({ "root_id": root_id, "indexed": count }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
                None,
            )),
            VaultMessage::Internal(InternalAction::ThumbReady { entry_id })
            | VaultMessage::Internal(InternalAction::PaletteReady { entry_id }) => Ok((
                json!({ "entry_id": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
                None,
            )),
        }
    }

    /// Executes a concurrent read-only query against the WAL reader connection.
    pub fn query(&self, q: VaultQuery) -> Result<Value, CoreError> {
        query_with_db(self.db.as_ref(), self.processed_messages, q)
    }

    /// Resolves the physical source file path (falling back to shadow hardlink/copy) and lowercase extension.
    pub fn resolve_asset_file(&self, entry_id: i64) -> Result<Option<(PathBuf, String)>, CoreError> {
        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
        resolve_asset_file_for_db(vault, entry_id)
    }

    /// Resolves `<vault_dir>/thumbs/<thumb_key>.webp`, generating it on demand from disk (or shadow) if supported.
    pub fn resolve_thumb_file(&self, entry_id: i64) -> Result<Option<PathBuf>, CoreError> {
        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
        resolve_thumb_file_for_db(vault, entry_id)
    }
}

/// Runs a read-only `VaultQuery` against an already-open `VaultDb` reference.
pub fn query_with_db(
    db: Option<&VaultDb>,
    processed_messages: u64,
    q: VaultQuery,
) -> Result<Value, CoreError> {
    match q {
        VaultQuery::Vault(op) => query_vault(db, processed_messages, op),
        VaultQuery::Root(q) => query_root(db, q),
        VaultQuery::Entry(q) => query_entry(db, q),
        VaultQuery::Folder(q) => query_folder(db, q),
        VaultQuery::SmartFolder(q) => query_smart_folder(db, q),
        VaultQuery::Semantic(q) => query_semantic(db, q),
        VaultQuery::Tag(q) => query_tag_wrap(db, q),
        VaultQuery::Relation(q) => query_relation(db, q),
        VaultQuery::Field(q) => query_field(db, q),
        VaultQuery::Search(q) => query_search(db, q),
        VaultQuery::Trash(q) => query_trash(db, q),
        VaultQuery::Salvage(q) => query_salvage(db, q),
        VaultQuery::Ai(q) => crate::ai::handle_ai_query(db, q),
        VaultQuery::Canvas(q) => query_canvas(db, q),
        VaultQuery::Snapshot(snapshot_query) => match snapshot_query {
            SnapshotQuery::Diff => {
                let vault = db.ok_or(CoreError::VaultNotOpen)?;
                diff_snapshot(vault)
            }
            SnapshotQuery::CloudBundles { folder } => {
                crate::cloud_backup::list_cloud_snapshots(&folder)
            }
        },
        VaultQuery::Shadow(sq) => {
            let vault = db.ok_or(CoreError::VaultNotOpen)?;
            match sq {
                ShadowQuery::CheckVolume { path } => {
                    let info = shadow::check_same_volume(
                        Path::new(&path),
                        &vault.vault_dir.join("shadow"),
                    );
                    Ok(serde_json::to_value(info)?)
                }
                ShadowQuery::ReconcileQueue => shadow::query_shadow_reconcile_queue(vault),
            }
        }
        VaultQuery::Eagle(eq) => match eq {
            EagleQuery::Inspect { library_path } => inspect_eagle_library(
                db.map(|v| v.vault_dir.as_path()),
                Path::new(&library_path),
            ),
            EagleQuery::CleanupAudit { library_path } => {
                let vault = db.ok_or(CoreError::VaultNotOpen)?;
                audit_eagle_cleanup(vault, Path::new(&library_path))
            }
        },
    }
}

/// Opens a concurrent WAL read-only connection and executes `q` without acquiring any write lock.
pub fn query_vault_dir(
    vault_dir: Option<&Path>,
    processed_messages: u64,
    q: VaultQuery,
) -> Result<Value, CoreError> {
    let ro = vault_dir.map(VaultDb::open_readonly_fast).transpose()?;
    query_with_db(ro.as_ref(), processed_messages, q)
}

type AssetResolveRow = (Option<String>, Option<String>, Option<String>, String);
type ThumbResolveRow = (Option<String>, Option<String>, Option<String>, String, String);

pub fn resolve_asset_file_for_db(
    vault: &VaultDb,
    entry_id: i64,
) -> Result<Option<(PathBuf, String)>, CoreError> {
    let row: Option<AssetResolveRow> = vault
        .reader
        .query_row(
            "SELECT r.abs_path, e.rel_path, e.shadow_rel_path, e.ext
             FROM entries e
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.id = ?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok();
    let Some((abs_path, rel_path, shadow_rel, ext)) = row else {
        return Ok(None);
    };
    if let (Some(abs), Some(rel)) = (abs_path, rel_path) {
        let full = crate::storage::join_normalized_path(&abs, &rel);
        if full.is_file() {
            return Ok(Some((full, ext)));
        }
    }
    if let Some(srel) = shadow_rel {
        let shadow_full = vault.vault_dir.join("shadow").join(srel);
        if shadow_full.is_file() {
            return Ok(Some((shadow_full, ext)));
        }
    }
    Ok(None)
}

/// Fast cache-only thumbnail lookup (zero image decoding, zero shell COM calls).
/// Used by `THUMB_SERVE_POOL` so uncached heavy assets never starve cached thumbnails.
pub fn resolve_thumb_cached_only_for_db(
    vault: &VaultDb,
    entry_id: i64,
) -> Result<Option<PathBuf>, CoreError> {
    let thumb_key: Option<String> = vault
        .reader
        .query_row(
            "SELECT COALESCE(quick_hash_blake3, CAST(id AS TEXT)) FROM entries WHERE id = ?1",
            params![entry_id],
            |r| r.get(0),
        )
        .ok();
    Ok(thumb_key.and_then(|k| crate::storage::resolve_existing_thumb(&vault.vault_dir, &k)))
}

pub fn resolve_asset_file_for_dir(
    vault_dir: &Path,
    entry_id: i64,
) -> Result<Option<(PathBuf, String)>, CoreError> {
    let vault = VaultDb::open_readonly_fast(vault_dir)?;
    resolve_asset_file_for_db(&vault, entry_id)
}

pub fn resolve_thumb_file_for_db(
    vault: &VaultDb,
    entry_id: i64,
) -> Result<Option<PathBuf>, CoreError> {
    let row: Option<ThumbResolveRow> = vault
        .reader
        .query_row(
            "SELECT r.abs_path, e.rel_path, e.shadow_rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
             FROM entries e
             LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.id = ?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .ok();
    let Some((root_abs, rel_path, shadow_rel, ext, thumb_key)) = row else {
        return Ok(None);
    };
    if let Some(existing) = crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key) {
        return Ok(Some(existing));
    }

    let disk_candidate = root_abs
        .zip(rel_path)
        .map(|(abs, rel)| crate::storage::join_normalized_path(&abs, &rel))
        .filter(|p| p.is_file())
        .or_else(|| {
            shadow_rel
                .map(|srel| vault.vault_dir.join("shadow").join(srel))
                .filter(|p| p.is_file())
        });

    if let Some(disk_path) = disk_candidate {
        let thumb_path = crate::storage::entry_thumb_path(&vault.vault_dir, &thumb_key);
        let is_cloud = thumb_key.starts_with("cloud_")
            || std::fs::metadata(&disk_path)
                .map(|m| crate::fs_engine::is_cloud_placeholder(&m))
                .unwrap_or(false);
        if is_cloud {
            if let Some(img) =
                crate::media::extract_windows_shell_thumbnail_cached_only(&disk_path, 480)
            {
                if let Some(parent) = thumb_path.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                if img.save_with_format(&thumb_path, image::ImageFormat::WebP).is_ok()
                    && thumb_path.is_file()
                {
                    return Ok(Some(thumb_path));
                }
            }
            return Ok(None);
        }
        let res = crate::media::generate_entry_thumbnail_and_palette(
            &disk_path,
            &ext,
            &vault.vault_dir,
            &thumb_key,
            480,
        )?;
        if res.thumb_written && thumb_path.is_file() {
            return Ok(Some(thumb_path));
        }
    }
    Ok(None)
}

pub fn resolve_thumb_file_for_dir(
    vault_dir: &Path,
    entry_id: i64,
) -> Result<Option<PathBuf>, CoreError> {
    let vault = VaultDb::open_readonly_fast(vault_dir)?;
    resolve_thumb_file_for_db(&vault, entry_id)
}

fn handle_tag_action_wrap(
    db: &mut Option<VaultDb>,
    action: crate::messages::TagAction,
) -> Result<(Value, StateDelta, Vec<VaultMessage>, Option<UndoRecord>), CoreError> {
    crate::handlers::tags::handle_tag_action(db, action)
}

fn query_tag_wrap(db: Option<&VaultDb>, q: crate::messages::TagQuery) -> Result<Value, CoreError> {
    crate::handlers::tags::query_tag(db, q)
}
