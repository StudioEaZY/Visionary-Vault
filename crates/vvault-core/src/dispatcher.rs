use std::collections::VecDeque;

use serde_json::{json, Value};

use crate::messages::{
    op_catalog, DispatchOutcome, InternalAction, StateDelta, VaultAction, VaultMessage,
    VaultQuery, VaultQueryOp, VaultStatsDto,
};
use crate::CoreError;

const DEFAULT_MAX_CHAIN_DEPTH: usize = 32;

/// Central sequential message-passing dispatcher.
/// Every write mutation enters `queue` and runs sequentially in deterministic order,
/// preventing write races and allowing chained follow-up messages + undo capture.
pub struct Dispatcher {
    queue: VecDeque<VaultMessage>,
    processed_messages: u64,
    undo_stack: Vec<String>,
    max_chain_depth: usize,
    vault_open: bool,
    vault_dir: Option<String>,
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
            max_chain_depth: DEFAULT_MAX_CHAIN_DEPTH,
            vault_open: false,
            vault_dir: None,
        }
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
        self.enqueue(msg);
        let mut chain_steps = 0usize;
        let mut merged_delta = StateDelta::default();
        let mut last_payload = Value::Null;

        while let Some(next) = self.queue.pop_front() {
            chain_steps += 1;
            if chain_steps > self.max_chain_depth {
                self.queue.clear();
                return Err(CoreError::ChainLimitExceeded(self.max_chain_depth));
            }
            self.processed_messages += 1;
            let (payload, delta, followups) = self.handle_single(next)?;
            merged_delta.updated_entry_ids.extend(delta.updated_entry_ids);
            merged_delta.removed_entry_ids.extend(delta.removed_entry_ids);
            merged_delta.facets_dirty |= delta.facets_dirty;
            merged_delta.folders_dirty |= delta.folders_dirty;
            last_payload = payload;
            for f in followups {
                self.queue.push_back(f);
            }
        }

        Ok(DispatchOutcome {
            message_seq: self.processed_messages,
            chained_count: chain_steps.saturating_sub(1),
            delta: merged_delta,
            payload: last_payload,
        })
    }

    fn handle_single(
        &mut self,
        msg: VaultMessage,
    ) -> Result<(Value, StateDelta, Vec<VaultMessage>), CoreError> {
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
                ))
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
            )),
            VaultMessage::Internal(InternalAction::RefreshFts { entry_id }) => Ok((
                json!({ "fts_refreshed": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
            )),
            VaultMessage::Internal(InternalAction::BatchIndexed { root_id, count }) => Ok((
                json!({ "root_id": root_id, "indexed": count }),
                StateDelta {
                    facets_dirty: true,
                    folders_dirty: true,
                    ..Default::default()
                },
                vec![],
            )),
            VaultMessage::Internal(InternalAction::ThumbReady { entry_id })
            | VaultMessage::Internal(InternalAction::PaletteReady { entry_id }) => Ok((
                json!({ "entry_id": entry_id }),
                StateDelta {
                    updated_entry_ids: vec![entry_id],
                    ..Default::default()
                },
                vec![],
            )),
            other => {
                let domain_hint = serde_json::to_value(&other)
                    .ok()
                    .and_then(|v| v.get("domain").and_then(|d| d.as_str()).map(str::to_string))
                    .unwrap_or_else(|| "unknown".to_string());
                self.undo_stack.clear();
                Err(CoreError::NotImplementedYet(format!(
                    "Phase 0 scaffold: domain '{domain_hint}' implementation arrives in Phase 1/2"
                )))
            }
        }
    }

    /// Executes a concurrent read-only query.
    pub fn query(&self, q: VaultQuery) -> Result<Value, CoreError> {
        match q {
            VaultQuery::Vault(VaultQueryOp::Stats) => {
                let stats = VaultStatsDto {
                    engine_version: env!("CARGO_PKG_VERSION").to_string(),
                    dispatch_model: "nested-enum-sequential-dispatcher".to_string(),
                    processed_messages: self.processed_messages,
                    registered_ops: op_catalog().len(),
                    vault_open: self.vault_open,
                    vault_dir: self.vault_dir.clone(),
                    total_entries: 0,
                    total_roots: 0,
                    total_tags: 0,
                    total_folders: 0,
                };
                Ok(serde_json::to_value(stats)?)
            }
            VaultQuery::Vault(VaultQueryOp::OpsCatalog) => {
                Ok(serde_json::to_value(op_catalog())?)
            }
            VaultQuery::Vault(VaultQueryOp::Info) => Ok(json!({
                "vault_open": self.vault_open,
                "vault_dir": self.vault_dir,
                "zero_sidecars": true,
                "min_asset_target": 10000
            })),
            _ => Err(CoreError::NotImplementedYet(
                "Phase 0 scaffold: query handler arrives in Phase 1/2".to_string(),
            )),
        }
    }
}
