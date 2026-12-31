//! Channel-scoped experimental Labs feature flags (`config/labs.json`).

use std::fs;
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{app_paths, CoreError};

pub const LABS_CONFIG_KEY: &str = "labs.config";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PsdEngine {
    #[default]
    Legacy,
    CraftPsd,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LabsConfig {
    #[serde(default)]
    pub psd_engine: PsdEngine,
    #[serde(default)]
    pub canvas_mode: bool,
}

static LABS_CACHE: OnceLock<RwLock<LabsConfig>> = OnceLock::new();

pub fn labs_config_path() -> PathBuf {
    app_paths::config_dir().join("labs.json")
}

fn read_labs_from_disk() -> LabsConfig {
    let path = labs_config_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return LabsConfig::default();
    };
    serde_json::from_str::<LabsConfig>(&raw).unwrap_or_default()
}

fn cache() -> &'static RwLock<LabsConfig> {
    LABS_CACHE.get_or_init(|| RwLock::new(read_labs_from_disk()))
}

pub fn get_labs_config() -> LabsConfig {
    cache()
        .read()
        .map(|g| g.clone())
        .unwrap_or_else(|_| read_labs_from_disk())
}

pub fn active_psd_engine() -> PsdEngine {
    get_labs_config().psd_engine
}

pub fn canvas_mode_enabled() -> bool {
    get_labs_config().canvas_mode
}

pub fn save_labs_config(cfg: LabsConfig) -> Result<LabsConfig, CoreError> {
    let dir = app_paths::config_dir();
    fs::create_dir_all(&dir)?;
    let path = dir.join("labs.json");
    let tmp = dir.join(format!("labs.json.tmp-{}", std::process::id()));
    let bytes = serde_json::to_vec_pretty(&cfg)?;
    fs::write(&tmp, bytes)?;
    if path.is_file() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp, &path).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        CoreError::Io(err)
    })?;
    if let Ok(mut g) = cache().write() {
        *g = cfg.clone();
    }
    Ok(cfg)
}

pub fn save_labs_config_value(value: &Value) -> Result<Value, CoreError> {
    let cfg: LabsConfig = serde_json::from_value(value.clone())
        .map_err(|e| CoreError::Validation(format!("invalid labs.config: {e}")))?;
    let saved = save_labs_config(cfg)?;
    Ok(serde_json::to_value(saved)?)
}

pub fn get_labs_config_value() -> Value {
    serde_json::to_value(get_labs_config()).unwrap_or_else(|_| serde_json::json!({}))
}
