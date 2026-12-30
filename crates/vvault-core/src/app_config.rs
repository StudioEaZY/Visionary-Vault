use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::app_paths;
use crate::db::VaultDb;
use crate::CoreError;

pub const AI_CONFIG_KEY: &str = "ai.config";

static CONFIG_LOCK: Mutex<()> = Mutex::new(());

pub fn ai_config_path() -> PathBuf {
    app_paths::config_dir().join("ai.json")
}

fn parse_ai_config_object(raw: &str) -> Result<Value, CoreError> {
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|err| CoreError::Validation(format!("invalid AI configuration: {err}")))?;
    if !parsed.is_object() {
        return Err(CoreError::Validation(
            "AI configuration must be a JSON object".into(),
        ));
    }
    Ok(parsed)
}

fn read_ai_file(path: &PathBuf) -> Result<Option<Value>, CoreError> {
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(path)?;
    parse_ai_config_object(&raw).map(Some)
}

/// Loads user-scoped AI provider configuration. A corrupt primary file falls back to its `.bak`.
pub fn load_ai_config_value() -> Result<Option<Value>, CoreError> {
    let path = ai_config_path();
    match read_ai_file(&path) {
        Ok(found) => Ok(found),
        Err(primary_err) => {
            let backup = path.with_extension("json.bak");
            if let Ok(Some(value)) = read_ai_file(&backup) {
                let _ = fs::copy(&backup, &path);
                return Ok(Some(value));
            }
            Err(primary_err)
        }
    }
}

/// Atomically writes user-scoped AI provider config with a recoverable backup.
pub fn save_ai_config_value(value: &Value) -> Result<(), CoreError> {
    if !value.is_object() {
        return Err(CoreError::Validation(
            "AI configuration must be a JSON object".into(),
        ));
    }
    let _guard = CONFIG_LOCK
        .lock()
        .map_err(|_| CoreError::Validation("AI config lock poisoned".into()))?;
    let dir = app_paths::config_dir();
    fs::create_dir_all(&dir)?;
    let path = dir.join("ai.json");
    let tmp = dir.join(format!("ai.json.tmp-{}", std::process::id()));
    let bytes = serde_json::to_vec_pretty(value)?;
    fs::write(&tmp, bytes)?;
    if path.is_file() {
        let _ = fs::copy(&path, path.with_extension("json.bak"));
        fs::remove_file(&path)?;
    }
    fs::rename(&tmp, &path).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        CoreError::Io(err)
    })?;
    Ok(())
}

fn default_ai_config() -> Value {
    json!({
        "providers": [],
        "routing": {},
        "personalization": true
    })
}

/// Returns the canonical user-level config, migrating the legacy per-vault setting once.
pub fn load_or_migrate_ai_config(vault: &VaultDb) -> Result<Value, CoreError> {
    if let Some(value) = load_ai_config_value()? {
        return Ok(value);
    }
    let legacy: Option<String> = vault
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            rusqlite::params![AI_CONFIG_KEY],
            |r| r.get(0),
        )
        .ok();
    if let Some(raw) = legacy {
        if !raw.trim().is_empty() {
            let parsed = parse_ai_config_object(&raw)?;
            save_ai_config_value(&parsed)?;
            return Ok(parsed);
        }
    }
    Ok(default_ai_config())
}
