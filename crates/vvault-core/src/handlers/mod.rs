pub mod canvas;
pub mod clipboard_ai;
pub mod entries;
pub mod folders;
pub mod relations_fields;
pub mod search;
pub mod semantic;
pub mod settings;
pub mod tags;
pub mod trash_salvage;
pub mod vault;

use serde_json::Value;

use crate::messages::{StateDelta, VaultMessage};
use crate::CoreError;

pub type HandlerResult = Result<(Value, StateDelta, Vec<VaultMessage>, Option<UndoRecord>), CoreError>;

#[derive(Debug, Clone)]
pub struct UndoRecord {
    pub label: String,
    pub undo_msg: VaultMessage,
    pub redo_msg: VaultMessage,
}
