use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use rusqlite::params;
use serde_json::{json, Value};

use crate::db::{refresh_entry_fts, VaultDb};
use crate::handlers::{
    entries::{handle_entry_action, query_entry},
    folders::{handle_folder_action, query_folder},
    relations_fields::{handle_field_action, handle_relation_action, query_field, query_relation},
    search::query_search,
    settings::{handle_palette_action, handle_settings_action},
    trash_salvage::{handle_salvage_action, handle_trash_action, query_salvage, query_trash},
    vault::{handle_root_action, handle_vault_action, query_root, query_vault},
    UndoRecord,
};
use crate::messages::{
    DispatchOutcome, HistoryAction, InternalAction, SnapshotAction, SnapshotQuery, StateDelta,
    VaultAction, VaultMessage, VaultQuery,
};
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
                    SnapshotAction::Import { format, in_path } => {
                        let (payload, delta) = import_snapshot(vault, format, &in_path)?;
                        Ok((payload, delta, vec![], None))
                    }
                }
            }
            VaultMessage::Clipboard(_) => Err(CoreError::NotImplementedYet(
                "Phase 4: Smart clipboard ingestion arrives in Phase 4".into(),
            )),
            VaultMessage::Ai(_) => Err(CoreError::NotImplementedYet(
                "Phase 4: Gemini/local AI integration arrives in Phase 4".into(),
            )),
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
        match q {
            VaultQuery::Vault(op) => query_vault(self.db.as_ref(), self.processed_messages, op),
            VaultQuery::Root(q) => query_root(self.db.as_ref(), q),
            VaultQuery::Entry(q) => query_entry(self.db.as_ref(), q),
            VaultQuery::Folder(q) => query_folder(self.db.as_ref(), q),
            VaultQuery::Tag(q) => query_tag_wrap(self.db.as_ref(), q),
            VaultQuery::Relation(q) => query_relation(self.db.as_ref(), q),
            VaultQuery::Field(q) => query_field(self.db.as_ref(), q),
            VaultQuery::Search(q) => query_search(self.db.as_ref(), q),
            VaultQuery::Trash(q) => query_trash(self.db.as_ref(), q),
            VaultQuery::Salvage(q) => query_salvage(self.db.as_ref(), q),
            VaultQuery::Snapshot(SnapshotQuery::Diff) => {
                let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
                diff_snapshot(vault)
            }
        }
    }

    /// Resolves the physical source file path and lowercase extension for an entry (for HTTP/custom-protocol streaming).
    pub fn resolve_asset_file(&self, entry_id: i64) -> Result<Option<(PathBuf, String)>, CoreError> {
        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
        let row: Option<(Option<String>, Option<String>, String)> = vault
            .reader
            .query_row(
                "SELECT r.abs_path, e.rel_path, e.ext
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.id = ?1",
                params![entry_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .ok();
        let Some((Some(abs_path), Some(rel_path), ext)) = row else {
            return Ok(None);
        };
        let full = PathBuf::from(abs_path).join(rel_path);
        if full.is_file() {
            Ok(Some((full, ext)))
        } else {
            Ok(None)
        }
    }

    /// Resolves `<vault_dir>/thumbs/<thumb_key>.webp`, generating it on demand from disk if supported.
    pub fn resolve_thumb_file(&self, entry_id: i64) -> Result<Option<PathBuf>, CoreError> {
        let vault = self.db.as_ref().ok_or(CoreError::VaultNotOpen)?;
        let row: Option<(Option<String>, Option<String>, String, String)> = vault
            .reader
            .query_row(
                "SELECT r.abs_path, e.rel_path, e.ext, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                 FROM entries e
                 LEFT JOIN roots r ON r.id = e.root_id
                 WHERE e.id = ?1",
                params![entry_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .ok();
        let Some((root_abs, rel_path, ext, thumb_key)) = row else {
            return Ok(None);
        };
        let thumbs_dir = vault.vault_dir.join("thumbs");
        let thumb_path = thumbs_dir.join(format!("{thumb_key}.webp"));
        if thumb_path.is_file() {
            return Ok(Some(thumb_path));
        }

        if let (Some(abs), Some(rel)) = (root_abs, rel_path) {
            let disk_path = PathBuf::from(abs).join(rel);
            if disk_path.is_file() {
                let res = crate::media::generate_thumbnail_and_palette(
                    &disk_path,
                    &ext,
                    &thumbs_dir,
                    &thumb_key,
                    480,
                )?;
                if res.thumb_written && thumb_path.is_file() {
                    return Ok(Some(thumb_path));
                }
            }
        }
        Ok(None)
    }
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
