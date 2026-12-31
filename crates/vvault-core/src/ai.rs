use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app_paths;
use crate::db::VaultDb;
use crate::handlers::clipboard_ai::handle_ai_action;
use crate::media::mime_type_for_ext;
use crate::messages::{AiAction, AiQuery};
use crate::CoreError;

const DEFAULT_CHAT_PATH: &str = "chat/completions";
const DEFAULT_MODELS_PATH: &str = "models";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum AiCapability {
    Chat,
    Vision,
    Embeddings,
    Rerank,
    Upscale,
    ImageGeneration,
}

impl AiCapability {
    fn route_key(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::Vision => "vision",
            Self::Embeddings => "embeddings",
            Self::Rerank => "rerank",
            Self::Upscale => "upscale",
            Self::ImageGeneration => "image_generation",
        }
    }

}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AiModelConfig {
    pub id: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub capabilities: Vec<AiCapability>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AiProviderConfig {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default = "default_protocol")]
    pub protocol: String,
    pub base_url: String,
    #[serde(default)]
    pub api_key_ref: Option<String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub models: Vec<AiModelConfig>,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default = "default_chat_path")]
    pub chat_path: String,
    #[serde(default = "default_models_path")]
    pub models_path: String,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AiModelRef {
    pub provider_id: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AiConfig {
    #[serde(default)]
    pub providers: Vec<AiProviderConfig>,
    #[serde(default)]
    pub routing: BTreeMap<String, AiModelRef>,
    #[serde(default = "default_true")]
    pub personalization: bool,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            providers: Vec::new(),
            routing: BTreeMap::new(),
            personalization: true,
        }
    }
}

#[cfg(test)]
mod locale_tests {
    use super::normalize_locale_translations;
    use serde_json::json;
    use std::collections::BTreeMap;

    fn source() -> BTreeMap<String, String> {
        BTreeMap::from([
            ("hello".to_string(), "Hello {name}".to_string()),
            ("open".to_string(), "Open".to_string()),
            ("count".to_string(), "{count} assets".to_string()),
        ])
    }

    #[test]
    fn locale_validation_keeps_known_keys_and_valid_placeholders() {
        let parsed = json!({
            "messages": {
                "hello": "Hola {name}",
                "open": "Abrir",
                "count": "{count} recursos",
                "unknown": "ignored"
            }
        });
        let got = normalize_locale_translations(&parsed, &source());
        assert_eq!(got.len(), 3);
        assert_eq!(got["hello"], "Hola {name}");
        assert!(!got.contains_key("unknown"));
    }

    #[test]
    fn locale_validation_rejects_empty_or_placeholder_drift() {
        let parsed = json!({
            "hello": "Hola",
            "open": "  ",
            "count": "{totally_wrong} assets"
        });
        let got = normalize_locale_translations(&parsed, &source());
        assert!(got.is_empty());
    }
}

#[cfg(test)]
mod vision_tier_tests {
    use super::*;

    #[test]
    fn vision_tiers_produce_1024_square_sheets_and_default_to_detailed_2x2() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("vvault_vision_tier_{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        let mut items = Vec::new();
        for idx in 0..3 {
            let path = dir.join(format!("tile-{idx}.png"));
            image::RgbImage::from_pixel(32, 32, image::Rgb([40 + idx as u8 * 30, 90, 160]))
                .save(&path)
                .unwrap();
            items.push((idx as i64, format!("Tile {idx}"), path));
        }
        assert_eq!(parse_vision_tier(None).key, "detailed_2x2");
        assert_eq!(parse_vision_tier(Some("fast_4x4")).grid, 4);
        assert_eq!(parse_vision_tier(Some("deep_1x1")).cell, 1024);
        assert!(vision_tier_rank("deep_1x1") > vision_tier_rank("detailed_2x2"));
        assert!(vision_tier_rank("detailed_2x2") > vision_tier_rank("fast_4x4"));
        for tier in [FAST_4X4, DETAILED_2X2, DEEP_1X1] {
            let jpeg = build_contact_sheet_jpeg(&items, tier).unwrap();
            let decoded = image::load_from_memory(&jpeg).unwrap();
            assert_eq!(decoded.width(), 1024, "tier {}", tier.key);
            assert_eq!(decoded.height(), 1024, "tier {}", tier.key);
            assert_eq!(tier.grid * tier.cell, 1024, "tier {}", tier.key);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}

fn default_protocol() -> String {
    "openai_compatible".to_string()
}
fn default_enabled() -> bool {
    true
}
fn default_true() -> bool {
    true
}
fn default_chat_path() -> String {
    DEFAULT_CHAT_PATH.to_string()
}
fn default_models_path() -> String {
    DEFAULT_MODELS_PATH.to_string()
}

#[derive(Debug, Clone)]
struct ResolvedTarget {
    provider: Option<AiProviderConfig>,
    model: String,
    local: bool,
    vision: bool,
}

#[derive(Debug, Clone)]
struct FolderInfo {
    id: String,
    name: String,
    path: String,
}

#[derive(Debug, Clone)]
struct EntryContext {
    title: String,
    filename: String,
    ext: String,
    width: i64,
    height: i64,
    size_bytes: i64,
    note: String,
    rel_path: Option<String>,
    thumbnail: Option<Vec<u8>>,
    thumbnail_ext: String,
    tags: Vec<String>,
    folders: Vec<String>,
    links: Vec<String>,
    colors: Vec<String>,
}

fn load_config(vault: &VaultDb) -> Result<AiConfig, CoreError> {
    let value = crate::app_config::load_or_migrate_ai_config(vault)?;
    serde_json::from_value(value)
        .map_err(|err| CoreError::Validation(format!("invalid AI configuration: {err}")))
}

fn secret_ref_label(api_key_ref: Option<&str>) -> Option<String> {
    api_key_ref
        .map(str::trim)
        .filter(|value| !value.is_empty() && *value != "none")
        .map(ToString::to_string)
}

fn resolve_api_key(provider: &AiProviderConfig) -> Result<Option<String>, CoreError> {
    let Some(key_ref) = secret_ref_label(provider.api_key_ref.as_deref()) else {
        return Ok(None);
    };
    if let Some(var) = key_ref.strip_prefix("env:") {
        let var = var.trim();
        if var.is_empty() {
            return Err(CoreError::Validation(
                "API key reference env: requires a variable name".into(),
            ));
        }
        return std::env::var(var)
            .map(Some)
            .map_err(|_| CoreError::Validation(format!("environment variable {var} is not set")));
    }
    if key_ref == "keyring" || key_ref.starts_with("keyring:") {
        #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
        {
            let account = key_ref.strip_prefix("keyring:").unwrap_or(&provider.id);
            if let Ok(entry) = keyring::Entry::new(app_paths::keyring_service(), account) {
                if let Ok(secret) = entry.get_password() {
                    return Ok(Some(secret));
                }
            }
            if app_paths::keyring_service() != app_paths::legacy_keyring_service() {
                if let Ok(legacy) =
                    keyring::Entry::new(app_paths::legacy_keyring_service(), account)
                {
                    if let Ok(secret) = legacy.get_password() {
                        if let Ok(current) =
                            keyring::Entry::new(app_paths::keyring_service(), account)
                        {
                            let _ = current.set_password(&secret);
                        }
                        return Ok(Some(secret));
                    }
                }
            }
            return Err(CoreError::Validation(
                "API key is not present in the OS keychain".into(),
            ));
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            return Err(CoreError::Validation(
                "OS keychain secret refs are not supported on this platform; use env:VAR".into(),
            ));
        }
    }
    Err(CoreError::Validation(format!(
        "unsupported API key reference: {key_ref}"
    )))
}

pub fn set_ai_secret(provider_id: &str, secret: &str) -> Result<(), CoreError> {
    let secret = secret.trim();
    if secret.is_empty() {
        return Err(CoreError::Validation("API key cannot be empty".into()));
    }
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(app_paths::keyring_service(), provider_id)
            .map_err(|err| CoreError::Validation(format!("OS keychain unavailable: {err}")))?;
        entry
            .set_password(secret)
            .map_err(|err| CoreError::Validation(format!("could not store API key: {err}")))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (provider_id, secret);
        Err(CoreError::Validation(
            "OS keychain is not supported on this platform; use env:VAR".into(),
        ))
    }
}

pub fn delete_ai_secret(provider_id: &str) -> Result<(), CoreError> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(app_paths::keyring_service(), provider_id)
            .map_err(|err| CoreError::Validation(format!("OS keychain unavailable: {err}")))?;
        entry.delete_credential().map_err(|err| {
            CoreError::Validation(format!("could not delete API key: {err}"))
        })?;
        if let Ok(legacy) = keyring::Entry::new(app_paths::legacy_keyring_service(), provider_id) {
            let _ = legacy.delete_credential();
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = provider_id;
        Err(CoreError::Validation(
            "OS keychain is not supported on this platform; use env:VAR".into(),
        ))
    }
}

pub fn ai_secret_status(provider_id: &str) -> bool {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let current_present = keyring::Entry::new(app_paths::keyring_service(), provider_id)
            .ok()
            .and_then(|entry| entry.get_password().ok())
            .is_some();
        current_present
            || keyring::Entry::new(app_paths::legacy_keyring_service(), provider_id)
                .ok()
                .and_then(|entry| entry.get_password().ok())
                .is_some()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = provider_id;
        false
    }
}

fn provider_key_present(provider: &AiProviderConfig) -> bool {
    let Some(key_ref) = secret_ref_label(provider.api_key_ref.as_deref()) else {
        return false;
    };
    if let Some(var) = key_ref.strip_prefix("env:") {
        return std::env::var(var.trim()).ok().is_some_and(|value| !value.is_empty());
    }
    if let Some(account) = key_ref.strip_prefix("keyring:") {
        return ai_secret_status(account);
    }
    if key_ref == "keyring" {
        return ai_secret_status(&provider.id);
    }
    false
}

fn folder_catalog(vault: &VaultDb) -> Result<Vec<FolderInfo>, CoreError> {
    let mut stmt = vault.reader.prepare(
        "SELECT id, name, parent_id FROM folders WHERE deletion_date IS NULL ORDER BY sort_order, name",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let by_id: HashMap<String, (String, Option<String>)> = rows
        .iter()
        .map(|(id, name, parent)| (id.clone(), (name.clone(), parent.clone())))
        .collect();
    let mut out = Vec::new();
    for (id, name, _) in &rows {
        let mut parts = vec![name.clone()];
        let mut parent = by_id.get(id).and_then(|(_, p)| p.clone());
        let mut guard = 0usize;
        while let Some(pid) = parent {
            guard += 1;
            if guard > 256 {
                break;
            }
            let Some((pname, next)) = by_id.get(&pid) else {
                break;
            };
            parts.push(pname.clone());
            parent = next.clone();
        }
        parts.reverse();
        out.push(FolderInfo {
            id: id.clone(),
            name: name.clone(),
            path: parts.join("/"),
        });
    }
    out.sort_by_key(|a| a.path.to_lowercase());
    Ok(out)
}

fn load_entry_context(vault: &VaultDb, entry_id: i64) -> Result<EntryContext, CoreError> {
    let row = vault.reader.query_row(
        "SELECT e.title, e.filename, e.ext, e.width, e.height, e.size_bytes, e.note,
                e.rel_path, r.abs_path, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
         FROM entries e LEFT JOIN roots r ON r.id = e.root_id WHERE e.id = ?1",
        rusqlite::params![entry_id],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, String>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, Option<String>>(8)?,
                r.get::<_, String>(9)?,
            ))
        },
    );
    let (
        title,
        filename,
        ext,
        width,
        height,
        size_bytes,
        note,
        rel_path,
        root_abs,
        thumb_key,
    ) = row.map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;
    let abs_path = root_abs.and_then(|root| rel_path.as_ref().map(|rel| format!("{root}/{rel}")));

    let mut tag_stmt = vault.reader.prepare(
        "SELECT t.name FROM tags t JOIN entry_tags et ON et.tag_id = t.id
         WHERE et.entry_id = ?1 ORDER BY t.name",
    )?;
    let tags: Vec<String> = tag_stmt
        .query_map(rusqlite::params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let folder_catalog = folder_catalog(vault)?;
    let folder_by_id: HashMap<&str, &FolderInfo> =
        folder_catalog.iter().map(|f| (f.id.as_str(), f)).collect();
    let mut folder_stmt = vault.reader.prepare(
        "SELECT folder_id FROM entry_folders WHERE entry_id = ?1 ORDER BY folder_id",
    )?;
    let folders: Vec<String> = folder_stmt
        .query_map(rusqlite::params![entry_id], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .filter_map(|id| folder_by_id.get(id.as_str()).map(|f| f.path.clone()))
        .collect();

    let mut link_stmt = vault
        .reader
        .prepare("SELECT url FROM entry_links WHERE entry_id = ?1 ORDER BY id")?;
    let links: Vec<String> = link_stmt
        .query_map(rusqlite::params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut pal_stmt = vault
        .reader
        .prepare("SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank")?;
    let colors: Vec<String> = pal_stmt
        .query_map(rusqlite::params![entry_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;

    let thumb_path = crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key);
    let mut thumbnail = thumb_path.as_ref().and_then(|p| fs::read(p).ok());
    let mut thumbnail_ext = "webp".to_string();
    if thumbnail.is_none() {
        let source_ext = ext.to_ascii_lowercase();
        if matches!(
            source_ext.as_str(),
            "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif"
        ) {
            if let Some(path) = abs_path.as_ref() {
                if let Ok(meta) = fs::metadata(path) {
                    if meta.len() <= 6 * 1024 * 1024 {
                        if let Ok(bytes) = fs::read(path) {
                            thumbnail = Some(bytes);
                            thumbnail_ext = source_ext;
                        }
                    }
                }
            }
        }
    }

    Ok(EntryContext {
        title,
        filename,
        ext,
        width,
        height,
        size_bytes,
        note,
        rel_path,
        thumbnail,
        thumbnail_ext,
        tags,
        folders,
        links,
        colors,
    })
}

fn provider_candidates(config: &AiConfig) -> Vec<(&AiProviderConfig, &AiModelConfig)> {
    let mut out = Vec::new();
    for provider in &config.providers {
        if !provider.enabled {
            continue;
        }
        for model in &provider.models {
            out.push((provider, model));
        }
    }
    out
}

fn model_has_capability(model: &AiModelConfig, capability: AiCapability) -> bool {
    model.capabilities.contains(&capability)
}

fn resolve_target(
    config: &AiConfig,
    wants_vision: bool,
    provider_id: Option<&str>,
    model: Option<&str>,
) -> Result<ResolvedTarget, CoreError> {
    let explicit_provider = provider_id.map(str::trim).filter(|p| !p.is_empty());
    let explicit_model = model.map(str::trim).filter(|m| !m.is_empty());

    if explicit_provider == Some("local") || (explicit_provider.is_none() && explicit_model == Some("heuristics")) {
        return Ok(ResolvedTarget {
            provider: None,
            model: "heuristics".into(),
            local: true,
            vision: false,
        });
    }

    let route = if explicit_provider.is_none() && explicit_model.is_none() {
        config
            .routing
            .get(if wants_vision { "vision" } else { "chat" })
            .or_else(|| (wants_vision).then(|| config.routing.get("chat")).flatten())
    } else {
        None
    };

    if let Some(route) = route {
        if route.provider_id == "local" {
            return Ok(ResolvedTarget {
                provider: None,
                model: "heuristics".into(),
                local: true,
                vision: false,
            });
        }
        let Some(provider) = config.providers.iter().find(|p| p.id == route.provider_id && p.enabled) else {
            return Err(CoreError::Validation(format!(
                "AI route references missing provider {}",
                route.provider_id
            )));
        };
        let model_config = provider.models.iter().find(|m| m.id == route.model).cloned();
        let vision = model_config
            .as_ref()
            .map(|m| model_has_capability(m, AiCapability::Vision))
            .unwrap_or(wants_vision);
        return Ok(ResolvedTarget {
            provider: Some(provider.clone()),
            model: route.model.clone(),
            local: false,
            vision,
        });
    }

    if let Some(provider) = explicit_provider {
        let Some(provider) = config.providers.iter().find(|p| p.id == provider && p.enabled) else {
            return Err(CoreError::Validation(format!(
                "AI provider {provider} is not configured"
            )));
        };
        if let Some(model_id) = explicit_model {
            let model_config = provider.models.iter().find(|m| m.id == model_id).cloned();
            let vision = model_config
                .as_ref()
                .map(|m| model_has_capability(m, AiCapability::Vision))
                .unwrap_or(wants_vision);
            return Ok(ResolvedTarget {
                provider: Some(provider.clone()),
                model: model_id.to_string(),
                local: false,
                vision,
            });
        }
        let selected = provider
            .models
            .iter()
            .find(|model| model_has_capability(model, if wants_vision { AiCapability::Vision } else { AiCapability::Chat }))
            .or_else(|| provider.models.first())
            .ok_or_else(|| {
                CoreError::Validation(format!("AI provider {provider} has no configured models", provider = provider.id))
            })?;
        return Ok(ResolvedTarget {
            provider: Some(provider.clone()),
            model: selected.id.clone(),
            local: false,
            vision: model_has_capability(selected, AiCapability::Vision),
        });
    }

    if let Some(model_id) = explicit_model {
        if let Some((provider, model_config)) = provider_candidates(config)
            .into_iter()
            .find(|(_, model)| model.id == model_id)
        {
            return Ok(ResolvedTarget {
                provider: Some(provider.clone()),
                model: model_config.id.clone(),
                local: false,
                vision: model_has_capability(model_config, AiCapability::Vision),
            });
        }
    }

    let capability = if wants_vision { AiCapability::Vision } else { AiCapability::Chat };
    if let Some((provider, model)) = provider_candidates(config)
        .into_iter()
        .find(|(_, model)| model_has_capability(model, capability))
        .or_else(|| {
            (wants_vision).then(|| {
                provider_candidates(config)
                    .into_iter()
                    .find(|(_, model)| model_has_capability(model, AiCapability::Chat))
            })
            .flatten()
        })
    {
        return Ok(ResolvedTarget {
            provider: Some(provider.clone()),
            model: model.id.clone(),
            local: false,
            vision: model_has_capability(model, AiCapability::Vision),
        });
    }

    Err(CoreError::Validation(
        "No AI provider configured. Open Settings → AI Providers and add an OpenAI-compatible provider, or select the local heuristics provider.".into(),
    ))
}

fn join_url(base: &str, path: &str) -> String {
    let base = base.trim_end_matches('/');
    let path = path.trim_start_matches('/');
    if base.ends_with(&format!("/{path}")) {
        base.to_string()
    } else {
        format!("{base}/{path}")
    }
}

static SHARED_HTTP_CLIENT: OnceLock<Client> = OnceLock::new();
static CLOUD_ENRICH_RUNNING: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static CLOUD_ENRICH_CANCEL: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static CLOUD_ENRICH_STATUS: OnceLock<Mutex<CloudEnrichLiveStatus>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Default)]
struct CloudEnrichLiveStatus {
    running: bool,
    vault_dir: Option<String>,
    total: usize,
    total_sheets: usize,
    enriched: usize,
    failed: usize,
    sheets_sent: usize,
    tokens: usize,
    elapsed_ms: u64,
    last_error: Option<String>,
    feed: Vec<Value>,
    failed_items: Vec<Value>,
    last_report: Option<Value>,
}

fn cloud_enrich_slot() -> &'static Mutex<CloudEnrichLiveStatus> {
    CLOUD_ENRICH_STATUS.get_or_init(|| Mutex::new(CloudEnrichLiveStatus::default()))
}

fn load_persisted_cloud_report(vault_dir: &Path) -> Option<Value> {
    let conn = rusqlite::Connection::open_with_flags(
        vault_dir.join("vault.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    let raw: String = conn
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'cloud_vision_last_report'",
            [],
            |r| r.get(0),
        )
        .ok()?;
    serde_json::from_str(&raw).ok()
}

fn persist_cloud_report(vault_dir: &Path, report: &Value) {
    if let Ok(conn) = rusqlite::Connection::open(vault_dir.join("vault.sqlite")) {
        let _ = conn.busy_timeout(Duration::from_secs(3));
        if let Ok(raw) = serde_json::to_string(report) {
            let now = crate::db::now_iso();
            let _ = conn.execute(
                "INSERT INTO settings (key, value_json, updated_at) VALUES ('cloud_vision_last_report', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                rusqlite::params![raw, now],
            );
        }
    }
}

pub fn cloud_enrich_live_status() -> Value {
    let snap = cloud_enrich_slot()
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    serde_json::to_value(snap).unwrap_or_else(|_| json!({ "running": false }))
}

pub fn cloud_enrich_live_status_for_vault(vault_dir: &Path) -> Value {
    let mut snap = cloud_enrich_slot()
        .lock()
        .ok()
        .map(|g| g.clone())
        .unwrap_or_default();
    let vdir_str = vault_dir.to_string_lossy().to_string();
    if (snap.last_report.is_none() || snap.vault_dir.as_deref() != Some(vdir_str.as_str()))
        && !snap.running
    {
        snap.last_report = load_persisted_cloud_report(vault_dir);
        if snap.vault_dir.as_deref() != Some(vdir_str.as_str()) {
            snap.vault_dir = Some(vdir_str);
        }
    }
    serde_json::to_value(snap).unwrap_or_else(|_| json!({ "running": false }))
}

fn is_fatal_vision_error(msg: &str) -> bool {
    let low = msg.to_ascii_lowercase();
    low.contains("401")
        || low.contains("403")
        || low.contains("unauthorized")
        || low.contains("invalid api key")
        || low.contains("requires a configured")
        || low.contains("no vision")
}

fn mark_cloud_vision_failed(vault_dir: &Path, entry_id: i64, err: &str) {
    if let Ok(conn) = rusqlite::Connection::open(vault_dir.join("vault.sqlite")) {
        let _ = conn.busy_timeout(Duration::from_secs(3));
        if let Some(sig) = crate::pipeline_brain::entry_source_sig(&conn, entry_id) {
            let truncated: String = err.chars().take(240).collect();
            let _ = crate::pipeline_brain::mark_stage(
                &conn,
                entry_id,
                crate::pipeline_brain::STAGE_CLOUD_VISION,
                "failed",
                &sig,
                Some(&truncated),
            );
        }
    }
}

pub fn stop_cloud_enrich_background() -> Value {
    CLOUD_ENRICH_CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
    crate::brain_telemetry::record_event("cloud_vision", "info", "stop.requested", "User requested stop");
    crate::brain_telemetry::notify_status_changed(true);
    cloud_enrich_live_status()
}

pub fn start_cloud_enrich_background(
    vault_dir: PathBuf,
    max_images: u32,
    max_tokens: u32,
    detail_tier: String,
    upgrade_lower_tier: bool,
) -> Result<Value, CoreError> {
    use std::sync::atomic::Ordering;
    if CLOUD_ENRICH_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(cloud_enrich_live_status_for_vault(&vault_dir));
    }
    CLOUD_ENRICH_CANCEL.store(false, Ordering::SeqCst);
    let vdir_str = vault_dir.to_string_lossy().to_string();
    if let Ok(mut g) = cloud_enrich_slot().lock() {
        *g = CloudEnrichLiveStatus {
            running: true,
            vault_dir: Some(vdir_str.clone()),
            ..Default::default()
        };
    }
    crate::brain_telemetry::notify_status_changed(true);

    let vault_dir_ret = vault_dir.clone();
    let spawned = std::thread::Builder::new()
        .name("vvault-cloud-enrich".into())
        .spawn(move || {
            struct Guard;
            impl Drop for Guard {
                fn drop(&mut self) {
                    CLOUD_ENRICH_RUNNING.store(false, Ordering::SeqCst);
                    if let Ok(mut g) = cloud_enrich_slot().lock() {
                        g.running = false;
                    }
                    crate::brain_telemetry::notify_status_changed(true);
                }
            }
            let _guard = Guard;

            let db = match VaultDb::open(&vault_dir) {
                Ok(d) => d,
                Err(e) => {
                    let msg = e.to_string();
                    let report = json!({
                        "finished_at": crate::db::now_iso(),
                        "enriched": 0,
                        "failed": 0,
                        "sheets_sent": 0,
                        "tokens": 0,
                        "elapsed_ms": 0,
                        "stopped_by_user": false,
                        "fatal_error": msg,
                        "failed_items": [],
                    });
                    persist_cloud_report(&vault_dir, &report);
                    if let Ok(mut g) = cloud_enrich_slot().lock() {
                        g.last_error = Some(msg);
                        g.last_report = Some(report);
                    }
                    return;
                }
            };
            let tier = parse_vision_tier(Some(&detail_tier));
            let per_sheet = (tier.grid * tier.grid) as usize;
            let cap = max_images.clamp(1, 50_000) as usize;
            let token_cap = max_tokens.clamp(500, 50_000_000) as usize;
            let all_candidates = match select_cloud_enrich_candidates(
                &db,
                &[],
                false,
                cap,
                tier,
                upgrade_lower_tier,
            ) {
                Ok(c) => c,
                Err(e) => {
                    let msg = e.to_string();
                    let report = json!({
                        "finished_at": crate::db::now_iso(),
                        "enriched": 0,
                        "failed": 0,
                        "sheets_sent": 0,
                        "tokens": 0,
                        "elapsed_ms": 0,
                        "stopped_by_user": false,
                        "fatal_error": msg,
                        "failed_items": [],
                    });
                    persist_cloud_report(&vault_dir, &report);
                    if let Ok(mut g) = cloud_enrich_slot().lock() {
                        g.last_error = Some(msg.clone());
                        g.last_report = Some(report);
                    }
                    crate::brain_telemetry::record_event("cloud_vision", "error", "estimate.failed", msg);
                    return;
                }
            };
            let total = all_candidates.len();
            let total_sheets = (total + per_sheet - 1) / per_sheet.max(1);
            let started = Instant::now();
            if let Ok(mut g) = cloud_enrich_slot().lock() {
                g.total = total;
                g.total_sheets = total_sheets;
            }
            crate::brain_telemetry::record_event(
                "cloud_vision",
                "info",
                "run.start",
                format!("{total} assets across {total_sheets} sheets ({detail_tier})"),
            );
            crate::brain_telemetry::notify_status_changed(true);

            let mut enriched = 0usize;
            let mut failed_count = 0usize;
            let mut sheets_sent = 0usize;
            let mut tokens = 0usize;
            let mut feed: Vec<Value> = Vec::new();
            let mut failed_items: Vec<Value> = Vec::new();
            let mut fatal_error: Option<String> = None;

            for chunk in all_candidates.chunks(per_sheet.max(1)) {
                if CLOUD_ENRICH_CANCEL.load(Ordering::Relaxed) || tokens >= token_cap {
                    break;
                }
                let remaining_budget = token_cap.saturating_sub(tokens).max(500) as u32;
                let chunk_ids: Vec<i64> = chunk.iter().map(|(eid, _, _, _)| *eid).collect();
                match handle_ai_query(
                    Some(&db),
                    AiQuery::CloudEnrichBatch {
                        entry_ids: chunk_ids.clone(),
                        max_images: Some(chunk_ids.len() as u32),
                        max_tokens: Some(remaining_budget),
                        only_sparse: Some(false),
                        provider_id: None,
                        model: None,
                        detail_tier: Some(detail_tier.clone()),
                        upgrade_lower_tier: Some(upgrade_lower_tier),
                        max_sheets: Some(1),
                    },
                ) {
                    Ok(res) => {
                        let got = res.get("enriched_count").and_then(Value::as_u64).unwrap_or(0) as usize;
                        let sent = res.get("sheets_sent").and_then(Value::as_u64).unwrap_or(0) as usize;
                        let used = res.get("estimated_tokens_used").and_then(Value::as_u64).unwrap_or(0) as usize;
                        let ok_set: HashSet<i64> = res
                            .get("enriched_entry_ids")
                            .and_then(Value::as_array)
                            .map(|arr| arr.iter().filter_map(Value::as_i64).collect())
                            .unwrap_or_default();
                        tokens += used;
                        enriched += got;
                        sheets_sent += sent;
                        // Flag any item in this chunk that the model omitted or returned empty so it never stalls the turn.
                        for (eid, title, _, _) in chunk {
                            if !ok_set.contains(eid) {
                                failed_count += 1;
                                let reason = "Model omitted or returned empty summary for this tile";
                                mark_cloud_vision_failed(&vault_dir, *eid, reason);
                                if failed_items.len() < 120 {
                                    failed_items.push(json!({
                                        "entry_id": eid,
                                        "title": title,
                                        "error": reason,
                                    }));
                                }
                            }
                        }
                        if let Some(items) = res.get("enriched_items").and_then(Value::as_array) {
                            for item in items.iter().rev() {
                                feed.insert(0, item.clone());
                            }
                            feed.truncate(4);
                        }
                        if let Ok(mut g) = cloud_enrich_slot().lock() {
                            g.enriched = enriched;
                            g.failed = failed_count;
                            g.sheets_sent = sheets_sent;
                            g.tokens = tokens;
                            g.elapsed_ms = started.elapsed().as_millis() as u64;
                            g.feed = feed.clone();
                            g.failed_items = failed_items.clone();
                            g.last_error = None;
                        }
                        crate::brain_telemetry::notify_status_changed(true);
                    }
                    Err(e) => {
                        let msg = e.to_string();
                        sheets_sent += 1;
                        if is_fatal_vision_error(&msg) {
                            fatal_error = Some(msg.clone());
                            if let Ok(mut g) = cloud_enrich_slot().lock() {
                                g.elapsed_ms = started.elapsed().as_millis() as u64;
                                g.last_error = Some(msg.clone());
                            }
                            crate::brain_telemetry::record_event("cloud_vision", "error", "sheet.fatal", msg);
                            break;
                        }
                        for (eid, title, _, _) in chunk {
                            failed_count += 1;
                            mark_cloud_vision_failed(&vault_dir, *eid, &msg);
                            if failed_items.len() < 120 {
                                failed_items.push(json!({
                                    "entry_id": eid,
                                    "title": title,
                                    "error": msg,
                                }));
                            }
                        }
                        if let Ok(mut g) = cloud_enrich_slot().lock() {
                            g.failed = failed_count;
                            g.sheets_sent = sheets_sent;
                            g.elapsed_ms = started.elapsed().as_millis() as u64;
                            g.failed_items = failed_items.clone();
                            g.last_error = Some(msg.clone());
                        }
                        crate::brain_telemetry::record_event("cloud_vision", "warn", "sheet.error_skipped", msg);
                        crate::brain_telemetry::notify_status_changed(true);
                    }
                }
            }
            let stopped_by_user = CLOUD_ENRICH_CANCEL.load(Ordering::Relaxed);
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let report = json!({
                "finished_at": crate::db::now_iso(),
                "total": total,
                "enriched": enriched,
                "failed": failed_count,
                "sheets_sent": sheets_sent,
                "tokens": tokens,
                "elapsed_ms": elapsed_ms,
                "stopped_by_user": stopped_by_user,
                "fatal_error": fatal_error,
                "failed_items": failed_items,
            });
            persist_cloud_report(&vault_dir, &report);
            if let Ok(mut g) = cloud_enrich_slot().lock() {
                g.elapsed_ms = elapsed_ms;
                g.last_report = Some(report);
            }
            crate::brain_telemetry::record_event(
                "cloud_vision",
                "info",
                "run.done",
                format!("enriched {enriched}/{total}, failed {failed_count} ({sheets_sent} sheets, ~{tokens} tok)"),
            );
        });

    if spawned.is_err() {
        CLOUD_ENRICH_RUNNING.store(false, Ordering::SeqCst);
        return Err(CoreError::Validation("failed to spawn Vision Handoff thread".into()));
    }
    Ok(cloud_enrich_live_status_for_vault(&vault_dir_ret))
}

fn shared_http_client() -> Result<&'static Client, CoreError> {
    if let Some(c) = SHARED_HTTP_CLIENT.get() {
        return Ok(c);
    }
    let client = Client::builder()
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(8)
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|err| CoreError::Validation(format!("could not initialize HTTP client: {err}")))?;
    let _ = SHARED_HTTP_CLIENT.set(client);
    Ok(SHARED_HTTP_CLIENT.get().expect("client initialized"))
}

fn build_client(_provider: &AiProviderConfig) -> Result<&'static Client, CoreError> {
    shared_http_client()
}

fn apply_auth_and_headers(
    request: reqwest::blocking::RequestBuilder,
    provider: &AiProviderConfig,
) -> Result<reqwest::blocking::RequestBuilder, CoreError> {
    let mut request = request;
    if let Some(key) = resolve_api_key(provider)? {
        request = request.bearer_auth(key);
    }
    for (name, value) in &provider.headers {
        request = request.header(name, value);
    }
    Ok(request)
}

fn redact_error(status: u16, body: &str, provider: &AiProviderConfig) -> String {
    let mut text = body.trim().chars().take(600).collect::<String>();
    if let Some(key) = resolve_api_key(provider).ok().flatten() {
        if !key.is_empty() {
            text = text.replace(&key, "***");
        }
    }
    format!("AI provider {} returned HTTP {status}: {text}", provider.id)
}

fn chat_content(value: &Value) -> Option<String> {
    let content = value.get("choices")?.get(0)?.get("message")?.get("content")?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    if let Some(parts) = content.as_array() {
        let text = parts
            .iter()
            .filter_map(|part| part.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n");
        if !text.trim().is_empty() {
            return Some(text);
        }
    }
    None
}

fn complete_text(
    provider: &AiProviderConfig,
    model: &str,
    messages: &[Value],
) -> Result<String, CoreError> {
    let client = build_client(provider)?;
    let url = join_url(&provider.base_url, &provider.chat_path);
    let request = client
        .post(&url)
        .timeout(Duration::from_secs(provider.timeout_secs.unwrap_or(120)))
        .json(&json!({ "model": model, "messages": messages }));
    let request = apply_auth_and_headers(request, provider)?;
    let response = request
        .send()
        .map_err(|err| CoreError::Validation(format!("AI provider {} request failed: {err}", provider.id)))?;
    let status = response.status();
    let body = response
        .text()
        .map_err(|err| CoreError::Validation(format!("AI provider response read failed: {err}")))?;
    if !status.is_success() {
        return Err(CoreError::Validation(redact_error(status.as_u16(), &body, provider)));
    }
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|err| CoreError::Validation(format!("AI provider returned invalid JSON: {err}")))?;
    chat_content(&parsed)
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| CoreError::Validation("AI provider returned an empty response".into()))
}

fn list_provider_models(provider: &AiProviderConfig) -> Result<Vec<String>, CoreError> {
    let client = build_client(provider)?;
    let url = join_url(&provider.base_url, &provider.models_path);
    let request = client
        .get(&url)
        .timeout(Duration::from_secs(provider.timeout_secs.unwrap_or(30)));
    let request = apply_auth_and_headers(request, provider)?;
    let response = request
        .send()
        .map_err(|err| CoreError::Validation(format!("AI provider {} models request failed: {err}", provider.id)))?;
    let status = response.status();
    let body = response
        .text()
        .map_err(|err| CoreError::Validation(format!("AI provider response read failed: {err}")))?;
    if !status.is_success() {
        return Err(CoreError::Validation(redact_error(status.as_u16(), &body, provider)));
    }
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|err| CoreError::Validation(format!("AI provider returned invalid JSON: {err}")))?;
    let mut models: Vec<String> = parsed
        .get("data")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id").and_then(Value::as_str).map(ToString::to_string))
                .collect()
        })
        .unwrap_or_default();
    models.sort();
    models.dedup();
    if models.is_empty() {
        models = provider.models.iter().map(|model| model.id.clone()).collect();
    }
    Ok(models)
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    let mut i = 0usize;
    while i < data.len() {
        let b0 = data[i];
        let b1 = if i + 1 < data.len() { data[i + 1] } else { 0 };
        let b2 = if i + 2 < data.len() { data[i + 2] } else { 0 };
        let n = (u32::from(b0) << 16) | (u32::from(b1) << 8) | u32::from(b2);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if i + 1 < data.len() { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if i + 2 < data.len() { TABLE[(n & 63) as usize] as char } else { '=' });
        i += 3;
    }
    out
}

fn trim_for_prompt(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    text.chars().take(max_chars).collect::<String>() + "…"
}

fn entry_context_prompt(context: &EntryContext, include_personalization: bool) -> String {
    let mut lines = vec![
        format!("Title: {}", context.title),
        format!("Filename: {}", context.filename),
        format!("Extension: {}", context.ext),
        format!("Size: {} bytes", context.size_bytes),
        format!("Dimensions: {}×{}", context.width, context.height),
    ];
    if let Some(path) = &context.rel_path {
        lines.push(format!("Relative path: {path}"));
    }
    if !context.note.trim().is_empty() {
        lines.push(format!("Note: {}", trim_for_prompt(context.note.trim(), 1600)));
    }
    if !context.tags.is_empty() {
        lines.push(format!("Current tags: {}", context.tags.join(", ")));
    }
    if !context.folders.is_empty() {
        lines.push(format!("Current folders: {}", context.folders.join(", ")));
    }
    if !context.links.is_empty() {
        lines.push(format!("Links: {}", context.links.join(", ")));
    }
    if !context.colors.is_empty() {
        lines.push(format!("Palette: {}", context.colors.join(" ")));
    }
    if include_personalization {
        lines.push("Personalization: use your knowledge of the vault context carefully; do not invent facts.".into());
    }
    lines.join("\n")
}

fn user_message_with_image(prompt: String, context: &EntryContext, target: &ResolvedTarget) -> Value {
    if target.vision {
        if let Some(bytes) = &context.thumbnail {
            let mime = mime_type_for_ext(&context.thumbnail_ext);
            let data_uri = format!("data:{mime};base64,{}", base64_encode(bytes));
            return json!({
                "role": "user",
                "content": [
                    { "type": "text", "text": prompt },
                    { "type": "image_url", "image_url": { "url": data_uri } }
                ]
            });
        }
    }
    json!({ "role": "user", "content": prompt })
}

fn extract_json(raw: &str) -> Result<Value, CoreError> {
    let trimmed = raw.trim();
    let trimmed = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim_end_matches("```")
        .trim();
    if let Ok(value) = serde_json::from_str(trimmed) {
        return Ok(value);
    }
    let start = trimmed.find(['{', '[']);
    let end = trimmed.rfind(['}', ']']);
    if let (Some(start), Some(end)) = (start, end) {
        if end > start {
            if let Ok(value) = serde_json::from_str(&trimmed[start..=end]) {
                return Ok(value);
            }
        }
    }
    Err(CoreError::Validation(format!(
        "AI response was not valid JSON: {}",
        trim_for_prompt(trimmed, 240)
    )))
}

fn run_local_fallback(vault: &VaultDb, action: AiAction) -> Result<Value, CoreError> {
    let mut local_db = Some(VaultDb::open_readonly(&vault.vault_dir)?);
    let (payload, _, _, _) = handle_ai_action(&mut local_db, action)?;
    Ok(payload)
}

fn with_engine(mut payload: Value, target: &ResolvedTarget) -> Value {
    if let Some(object) = payload.as_object_mut() {
        object.insert(
            "engine".into(),
            json!(if target.local {
                "local-heuristics"
            } else {
                "openai-compatible"
            }),
        );
        object.insert(
            "provider_id".into(),
            json!(if target.local { "local" } else { target.provider.as_ref().map(|p| p.id.as_str()).unwrap_or("") }),
        );
        object.insert("model".into(), json!(target.model));
    }
    payload
}

#[allow(clippy::too_many_arguments)]
fn run_remote_or_local(
    vault: &VaultDb,
    config: &AiConfig,
    wants_vision: bool,
    provider_id: Option<&str>,
    model: Option<&str>,
    prompt: String,
    entry_context: Option<&EntryContext>,
    local_action: AiAction,
) -> Result<(Value, ResolvedTarget), CoreError> {
    let target = resolve_target(config, wants_vision, provider_id, model)?;
    if target.local {
        let payload = run_local_fallback(vault, local_action)?;
        return Ok((payload, target));
    }
    let provider = target
        .provider
        .clone()
        .ok_or_else(|| CoreError::Validation("resolved remote AI provider is missing".into()))?;
    let system = "You are the AI assistant inside Visionary Vault, a local digital asset manager. Return only valid JSON matching the requested schema. Do not invent facts that are not in the supplied context.";
    let user = match entry_context {
        Some(context) => user_message_with_image(prompt, context, &target),
        None => json!({ "role": "user", "content": prompt }),
    };
    let messages = vec![json!({ "role": "system", "content": system }), user];
    let text = complete_text(&provider, &target.model, &messages)?;
    let parsed = extract_json(&text).unwrap_or(Value::String(text));
    Ok((parsed, target))
}

fn provider_status_list(config: &AiConfig) -> Vec<Value> {
    config
        .providers
        .iter()
        .map(|provider| {
            let caps: HashSet<String> = provider
                .models
                .iter()
                .flat_map(|model| model.capabilities.iter().map(|cap| cap.route_key().to_string()))
                .collect();
            json!({
                "id": provider.id,
                "label": provider.label,
                "protocol": provider.protocol,
                "base_url": provider.base_url,
                "enabled": provider.enabled,
                "api_key_ref": provider.api_key_ref,
                "key_present": provider_key_present(provider),
                "models": provider.models,
                "capabilities": caps
            })
        })
        .collect()
}

fn handle_entry_task_prompt(
    context: &EntryContext,
    include_personalization: bool,
    task: &str,
) -> String {
    let base = entry_context_prompt(context, include_personalization);
    match task {
        "describe" => format!(
            "{base}\n\nDescribe this asset for a searchable creative library. Return JSON: {{\"description\":\"short markdown note\"}}. Focus on visible/useful content, not file-system trivia. Do not invent unseen details."
        ),
        "tags" => format!(
            "{base}\n\nSuggest concise reusable tags. Return JSON: {{\"tags\":[\"tag\"]}}. Prefer existing-style lowercase tags; include only useful tags, at most 12. Do not invent folders or facts."
        ),
        "folders" => {
            let mut prompt = format!(
                "{base}\n\nSuggest the best matching existing folders (or new folder paths if necessary). Return JSON: {{\"folders\":[{{\"path\":\"Parent/Child\",\"reason\":\"why\"}}]}}. Use at most 6 results."
            );
            prompt.push_str("\nExisting vault folders are supplied in the next section when personalization is enabled.");
            prompt
        }
        _ => base,
    }
}

fn folder_task_prompt(config: &AiConfig, folders: &[FolderInfo]) -> String {
    if !config.personalization {
        return "\nVault folder catalog omitted because AI personalization is disabled.".into();
    }
    let paths: Vec<String> = folders.iter().map(|folder| folder.path.clone()).collect();
    format!(
        "\nExisting vault folder paths (use exact paths when matching): {}",
        paths.join(" | ")
    )
}

fn tag_task_prompt(config: &AiConfig, vault: &VaultDb) -> Result<String, CoreError> {
    if !config.personalization {
        return Ok(String::new());
    }
    let mut stmt = vault
        .reader
        .prepare("SELECT name FROM tags WHERE name IS NOT NULL ORDER BY name LIMIT 200")?;
    let tags: Vec<String> = stmt
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(if tags.is_empty() {
        String::new()
    } else {
        format!("\nExisting vault tags for style/context: {}", tags.join(", "))
    })
}

fn normalize_folder_key(path: &str) -> String {
    path.chars()
        .filter(|ch| !ch.is_whitespace())
        .flat_map(|ch| ch.to_lowercase())
        .collect()
}

fn suggest_folders_from_ai(
    data: &Value,
    folder_catalog: &[FolderInfo],
) -> Vec<Value> {
    let existing: HashMap<String, &FolderInfo> = folder_catalog
        .iter()
        .map(|folder| (normalize_folder_key(&folder.path), folder))
        .collect();
    let names: HashMap<String, &FolderInfo> = folder_catalog
        .iter()
        .map(|folder| (folder.name.to_lowercase(), folder))
        .collect();
    let items = data
        .get("folders")
        .or_else(|| data.get("suggested_folders"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for item in items {
        let (raw_path, reason, raw_name) = if let Some(path) = item.as_str() {
            (path.to_string(), None, None)
        } else if let Some(object) = item.as_object() {
            let path = object
                .get("path")
                .and_then(Value::as_str)
                .or_else(|| object.get("name").and_then(Value::as_str))
                .unwrap_or("")
                .to_string();
            let name = object
                .get("name")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let reason = object
                .get("reason")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            (path, reason, name)
        } else {
            continue;
        };
        if raw_path.trim().is_empty() {
            continue;
        }
        let normalized = normalize_folder_key(&raw_path);
        let matched = existing.get(&normalized).copied().or_else(|| {
            raw_name
                .as_deref()
                .map(str::to_lowercase)
                .and_then(|name| names.get(&name).copied())
        });
        out.push(json!({
            "folder_id": matched.map(|folder| folder.id.clone()),
            "name": matched.map(|folder| folder.name.clone()).or(raw_name).unwrap_or_else(|| raw_path.rsplit('/').next().unwrap_or(&raw_path).to_string()),
            "path": matched.map(|folder| folder.path.clone()).unwrap_or(raw_path.clone()),
            "score": 0.9,
            "is_new": matched.is_none(),
            "reason": reason
        }));
        if out.len() >= 8 {
            break;
        }
    }
    out
}

fn normalize_tag_suggestions(
    data: &Value,
    catalog: &[String],
    current_tags: &[String],
) -> Vec<Value> {
    let existing: HashMap<String, String> = catalog
        .iter()
        .map(|name| (name.to_lowercase(), name.clone()))
        .collect();
    let assigned: HashSet<String> = current_tags
        .iter()
        .map(|name| name.to_lowercase())
        .collect();
    let items = data
        .get("tags")
        .or_else(|| data.get("suggested_tags"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let raw = item
            .as_str()
            .map(ToString::to_string)
            .or_else(|| item.get("name").and_then(Value::as_str).map(ToString::to_string));
        let Some(raw) = raw else {
            continue;
        };
        let clean = raw.trim().trim_start_matches('#').trim().to_lowercase();
        if clean.is_empty()
            || clean.chars().count() > 40
            || assigned.contains(&clean)
            || !seen.insert(clean.clone())
        {
            continue;
        }
        let matched = existing.get(&clean).cloned();
        out.push(json!({
            "name": matched.clone().unwrap_or(clean),
            "is_new": matched.is_none()
        }));
        if out.len() >= 12 {
            break;
        }
    }
    out
}

fn organize_task_prompt(
    context: &EntryContext,
    knowledge: &str,
    config: &AiConfig,
    folders: &[FolderInfo],
    vault: &VaultDb,
) -> Result<String, CoreError> {
    let base = entry_context_prompt(context, config.personalization);
    let mut prompt = format!(
        "{base}\n\nOrganize this asset by suggesting reusable tags and matching folders together. Return JSON: {{\"tags\":[\"tag\"],\"folders\":[{{\"path\":\"Parent/Child\",\"reason\":\"why\"}}]}}.\n\
         Prefer exact existing vault tag names and exact existing folder paths. Only propose a new tag or folder when nothing existing fits. Normalize new tags to lowercase, skip tags and folders already assigned, avoid duplicates, and return at most 8 tags and 4 folders."
    );
    if !knowledge.trim().is_empty() {
        prompt.push_str(&format!(
            "\nStored AI knowledge for this asset (reuse it; do not restate blindly): {}",
            trim_for_prompt(knowledge.trim(), 1400)
        ));
    }
    prompt.push_str(&tag_task_prompt(config, vault)?);
    prompt.push_str(&folder_task_prompt(config, folders));
    Ok(prompt)
}

fn normalize_theme_tokens(data: &Value) -> Result<Value, CoreError> {
    let tokens = data
        .get("tokens")
        .and_then(Value::as_object)
        .or_else(|| data.as_object())
        .cloned()
        .ok_or_else(|| CoreError::Validation("AI theme response did not contain tokens".into()))?;
    let allowed = [
        "accentPrimary",
        "accentSecondary",
        "accentHover",
        "accentSoft",
        "accentContrast",
        "surfaceCanvas",
        "surfacePanel",
        "surfaceStage",
        "surfaceElevated",
        "surfaceInset",
        "surfaceOverlay",
        "borderSubtle",
        "borderStrong",
        "borderFocus",
        "textPrimary",
        "textSecondary",
        "textMuted",
        "statusSuccess",
        "statusWarning",
        "statusDanger",
        "statusInfo",
        "lightboxMatte",
        "lightboxChrome",
        "lightboxPanel",
        "lightboxBorder",
        "lightboxOverlayText",
        "lightboxAnnotation",
    ];
    let mut safe = serde_json::Map::new();
    for key in allowed {
        if let Some(Value::String(value)) = tokens.get(key) {
            if value.starts_with('#') || value.starts_with("rgba(") || value.starts_with("rgb(") {
                safe.insert(key.to_string(), Value::String(value.clone()));
            }
        }
    }
    if safe.is_empty() {
        return Err(CoreError::Validation(
            "AI theme response contained no valid color tokens".into(),
        ));
    }
    let color_mode = data
        .get("color_mode")
        .and_then(Value::as_str)
        .filter(|mode| *mode == "light" || *mode == "dark")
        .unwrap_or("dark");
    let name = data
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("AI Theme");
    let mut out = json!({ "name": name, "color_mode": color_mode, "tokens": Value::Object(safe) });
    if let Some(vis) = data.get("visual_options").or_else(|| data.get("visualOptions")) {
        if let Some(vo) = vis.as_object() {
            let mut safe_vis = serde_json::Map::new();
            for vk in [
                "colorMode",
                "density",
                "treeLineStyle",
                "atmosphere",
                "paletteShapeMode",
                "expressiveRandomizeTiming",
                "expressiveAnimations",
                "popupBackdropBlur",
                "popupSurfaceAlpha",
            ] {
                if let Some(val) = vo.get(vk) {
                    safe_vis.insert(vk.to_string(), val.clone());
                }
            }
            if !safe_vis.is_empty() {
                out.as_object_mut()
                    .unwrap()
                    .insert("visual_options".into(), Value::Object(safe_vis));
            }
        }
    }
    Ok(out)
}

fn persist_ai_description(
    vault_dir: &std::path::Path,
    entry_id: i64,
    description: &str,
    source: &str,
    model_id: &str,
) {
    if let Ok(conn) = rusqlite::Connection::open(vault_dir.join("vault.sqlite")) {
        let _ = conn.busy_timeout(Duration::from_secs(3));
        let now = crate::db::now_iso();
        if let Err(err) = conn.execute(
            "UPDATE entries SET ai_description = ?1 WHERE id = ?2",
            rusqlite::params![description, entry_id],
        ) {
            eprintln!("vvault-core failed to persist ai_description for {entry_id}: {err}");
        }
        let _ = conn.execute(
            "INSERT INTO entry_ai_knowledge (entry_id, summary, source, model_id, confidence, updated_at)
             VALUES (?1, ?2, ?3, ?4, 0.85, ?5)
             ON CONFLICT(entry_id) DO UPDATE SET
               summary = excluded.summary,
               source = excluded.source,
               model_id = excluded.model_id,
               confidence = excluded.confidence,
               updated_at = excluded.updated_at",
            rusqlite::params![entry_id, description, source, model_id, now],
        );
        let _ = crate::db::refresh_entry_fts(&conn, entry_id);
    }
}

fn draw_cell_badge(canvas: &mut image::RgbImage, ox: u32, oy: u32, num: usize) {
    // Minimal 3x5 bitmap digits painted into a crisp dark pill at top-left of each 256x256 cell
    const FONT: [[u8; 5]; 10] = [
        [0b111, 0b101, 0b101, 0b101, 0b111],
        [0b010, 0b110, 0b010, 0b010, 0b111],
        [0b111, 0b001, 0b111, 0b100, 0b111],
        [0b111, 0b001, 0b111, 0b001, 0b111],
        [0b101, 0b101, 0b111, 0b001, 0b001],
        [0b111, 0b100, 0b111, 0b001, 0b111],
        [0b111, 0b100, 0b111, 0b101, 0b111],
        [0b111, 0b001, 0b001, 0b010, 0b010],
        [0b111, 0b101, 0b111, 0b101, 0b111],
        [0b111, 0b101, 0b111, 0b001, 0b111],
    ];
    let digits = num.to_string();
    let scale = 3u32;
    let badge_w = (digits.len() as u32) * (4 * scale) + 10;
    let badge_h = 5 * scale + 10;
    for y in oy + 4..(oy + 4 + badge_h).min(canvas.height()) {
        for x in ox + 4..(ox + 4 + badge_w).min(canvas.width()) {
            canvas.put_pixel(x, y, image::Rgb([12, 14, 20]));
        }
    }
    let mut cx = ox + 9;
    let cy = oy + 9;
    for ch in digits.bytes() {
        let d = (ch.saturating_sub(b'0') as usize).min(9);
        for (ry, row_bits) in FONT[d].iter().enumerate() {
            for rx in 0..3u32 {
                if (row_bits >> (2 - rx)) & 1 == 1 {
                    for sy in 0..scale {
                        for sx in 0..scale {
                            let px = cx + rx * scale + sx;
                            let py = cy + (ry as u32) * scale + sy;
                            if px < canvas.width() && py < canvas.height() {
                                canvas.put_pixel(px, py, image::Rgb([255, 255, 255]));
                            }
                        }
                    }
                }
            }
        }
        cx += 4 * scale;
    }
}

#[derive(Clone, Copy)]
struct VisionTier {
    key: &'static str,
    grid: u32,
    cell: u32,
    tokens_per_image: usize,
    overhead: usize,
    rank: u8,
}

const FAST_4X4: VisionTier = VisionTier {
    key: "fast_4x4",
    grid: 4,
    cell: 256,
    tokens_per_image: 70,
    overhead: 180,
    rank: 1,
};
const DETAILED_2X2: VisionTier = VisionTier {
    key: "detailed_2x2",
    grid: 2,
    cell: 512,
    tokens_per_image: 260,
    overhead: 240,
    rank: 2,
};
const DEEP_1X1: VisionTier = VisionTier {
    key: "deep_1x1",
    grid: 1,
    cell: 1024,
    tokens_per_image: 700,
    overhead: 220,
    rank: 3,
};

fn parse_vision_tier(raw: Option<&str>) -> VisionTier {
    match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
        "fast_4x4" | "4x4" | "fast" => FAST_4X4,
        "deep_1x1" | "1x1" | "deep" => DEEP_1X1,
        _ => DETAILED_2X2,
    }
}

fn vision_tier_rank(raw: &str) -> u8 {
    match raw.trim().to_ascii_lowercase().as_str() {
        "fast_4x4" | "4x4" | "fast" => 1,
        "detailed_2x2" | "2x2" | "detailed" => 2,
        "deep_1x1" | "1x1" | "deep" => 3,
        _ => 0,
    }
}

fn build_contact_sheet_jpeg(
    items: &[(i64, String, std::path::PathBuf)],
    tier: VisionTier,
) -> Result<Vec<u8>, CoreError> {
    use image::imageops::FilterType;
    let cell = tier.cell;
    let grid = tier.grid;
    let mut sheet =
        image::RgbImage::from_pixel(cell * grid, cell * grid, image::Rgb([20, 22, 28]));
    let filter = if grid == 4 { FilterType::Triangle } else { FilterType::Lanczos3 };
    for (idx, (_eid, _title, path)) in items.iter().take((grid * grid) as usize).enumerate() {
        let col = (idx as u32) % grid;
        let row = (idx as u32) / grid;
        let ox = col * cell;
        let oy = row * cell;
        if let Ok(img) = crate::media::open_image_sniffed(path) {
            let inset = if grid == 1 { 0 } else { 8 };
            let resized = img.resize(cell - inset, cell - inset, filter).to_rgb8();
            let dx = ox + (cell - resized.width()) / 2;
            let dy = oy + (cell - resized.height()) / 2;
            for y in 0..resized.height() {
                for x in 0..resized.width() {
                    sheet.put_pixel(dx + x, dy + y, *resized.get_pixel(x, y));
                }
            }
        }
        if grid > 1 {
            draw_cell_badge(&mut sheet, ox, oy, idx + 1);
        }
    }
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    image::DynamicImage::ImageRgb8(sheet)
        .write_to(&mut cursor, image::ImageFormat::Jpeg)
        .map_err(|e| CoreError::Validation(format!("failed to encode contact sheet: {e}")))?;
    Ok(out)
}

fn select_cloud_enrich_candidates(
    vault: &VaultDb,
    entry_ids: &[i64],
    only_sparse: bool,
    max_images: usize,
    tier: VisionTier,
    upgrade_lower_tier: bool,
) -> Result<Vec<(i64, String, String, std::path::PathBuf)>, CoreError> {
    let filter_set: HashSet<i64> = entry_ids.iter().copied().collect();
    let mut stmt = vault.reader.prepare(
        "SELECT e.id, e.title, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                COALESCE(ak.summary, ''), COALESCE(ak.source_hash, ''), COALESCE(e.note, ''),
                (SELECT COUNT(*) FROM entry_tags et WHERE et.entry_id = e.id),
                COALESCE(NULLIF(ak.detail_tier, ''), 'fast_4x4')
         FROM entries e
         LEFT JOIN entry_ai_knowledge ak ON ak.entry_id = e.id
         WHERE e.deletion_date IS NULL
           AND COALESCE(e.link_status, 'ok') != 'missing'
         ORDER BY e.id DESC",
    )?;
    let mut out = Vec::new();
    for row in stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, i64>(6)?,
            r.get::<_, String>(7)?,
        ))
    })? {
        let (eid, title, thumb_key, ai_summary, source_hash, note, tag_count, existing_tier) = row?;
        if !filter_set.is_empty() && !filter_set.contains(&eid) {
            continue;
        }
        let same_content =
            !ai_summary.trim().is_empty() && !source_hash.is_empty() && source_hash == thumb_key;
        let lower_tier_upgrade = upgrade_lower_tier && vision_tier_rank(&existing_tier) < tier.rank;
        // Strict idempotency unless the caller explicitly upgrades rows from a lower tier.
        if same_content && !lower_tier_upgrade {
            continue;
        }
        if only_sparse
            && !lower_tier_upgrade
            && (!ai_summary.trim().is_empty() || (note.trim().len() >= 40 && tag_count >= 2))
        {
            continue;
        }
        if let Some(p) = crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key) {
            out.push((eid, title, thumb_key, p));
            if out.len() >= max_images {
                break;
            }
        }
    }
    Ok(out)
}

fn entry_ai_knowledge_prompt(vault: &VaultDb, entry_id: i64) -> String {
    let description: String = vault
        .reader
        .query_row(
            "SELECT COALESCE(ai_description, '') FROM entries WHERE id = ?1",
            rusqlite::params![entry_id],
            |r| r.get(0),
        )
        .unwrap_or_default();
    let row: Option<(String, String, String, String, String, String)> = vault
        .reader
        .query_row(
            "SELECT COALESCE(summary, ''), COALESCE(keywords_json, '[]'),
                    COALESCE(objects_json, '[]'), COALESCE(style_mood, ''),
                    COALESCE(asset_type, ''), COALESCE(visible_text, '')
             FROM entry_ai_knowledge WHERE entry_id = ?1",
            rusqlite::params![entry_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .ok();
    let Some((summary, keywords, objects, style, asset_type, visible_text)) = row else {
        return if description.trim().is_empty() {
            String::new()
        } else {
            format!("description: {}", trim_for_prompt(description.trim(), 900))
        };
    };
    let mut parts = Vec::new();
    if !description.trim().is_empty() {
        parts.push(format!("description: {}", trim_for_prompt(description.trim(), 900)));
    }
    if !summary.trim().is_empty() {
        parts.push(format!("summary: {}", trim_for_prompt(summary.trim(), 900)));
    }
    if !asset_type.trim().is_empty() {
        parts.push(format!("asset_type: {}", trim_for_prompt(asset_type.trim(), 80)));
    }
    if !visible_text.trim().is_empty() {
        parts.push(format!(
            "visible_text: {}",
            trim_for_prompt(visible_text.trim(), 500)
        ));
    }
    if !style.trim().is_empty() {
        parts.push(format!("style_mood: {}", trim_for_prompt(style.trim(), 240)));
    }
    for (label, raw) in [("keywords", keywords), ("objects", objects)] {
        let cleaned = raw.trim();
        if !cleaned.is_empty() && cleaned != "[]" {
            parts.push(format!("{label}: {}", trim_for_prompt(cleaned, 320)));
        }
    }
    parts.join("; ")
}

fn resolve_entry_vision_path(
    vault: &VaultDb,
    thumb_key: &str,
    ext: &str,
    rel_path: Option<&str>,
    root_abs: Option<&str>,
) -> Option<std::path::PathBuf> {
    if let Some(path) = crate::storage::resolve_existing_thumb(&vault.vault_dir, thumb_key) {
        if image::image_dimensions(&path).is_ok() {
            return Some(path);
        }
    }
    let lower_ext = ext.to_ascii_lowercase();
    if !matches!(
        lower_ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "avif"
    ) {
        return None;
    }
    let abs_path = root_abs.and_then(|root| rel_path.map(|rel| std::path::Path::new(root).join(rel)))?;
    let meta = fs::metadata(&abs_path).ok()?;
    if meta.len() > 6 * 1024 * 1024 || image::image_dimensions(&abs_path).is_err() {
        return None;
    }
    Some(abs_path)
}

fn persist_salvage_lore(vault_dir: &std::path::Path, salvage_id: i64, lore: &str) {
    if let Ok(conn) = rusqlite::Connection::open(vault_dir.join("vault.sqlite")) {
        let _ = conn.busy_timeout(Duration::from_secs(3));
        if let Err(err) = conn.execute(
            "UPDATE salvage_palettes SET lore = ?1 WHERE id = ?2",
            rusqlite::params![lore, salvage_id],
        ) {
            eprintln!("vvault-core failed to persist salvage lore for {salvage_id}: {err}");
        }
    }
}

fn locale_placeholder_re() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"\{[A-Za-z0-9_]+\}").expect("locale placeholder regex is valid")
    })
}

fn locale_placeholders(value: &str) -> Vec<String> {
    let mut found: Vec<String> = locale_placeholder_re()
        .find_iter(value)
        .map(|m| m.as_str().to_string())
        .collect();
    found.sort();
    found.dedup();
    found
}

fn normalize_locale_translations(
    payload: &Value,
    source: &BTreeMap<String, String>,
) -> BTreeMap<String, String> {
    let map = payload
        .get("messages")
        .and_then(Value::as_object)
        .or_else(|| payload.get("translations").and_then(Value::as_object))
        .or_else(|| payload.as_object());
    let Some(map) = map else {
        return BTreeMap::new();
    };
    let mut translations = BTreeMap::new();
    for (key, english) in source {
        let Some(value) = map.get(key).and_then(Value::as_str) else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        if locale_placeholders(english) != locale_placeholders(value) {
            continue;
        }
        translations.insert(key.clone(), value.to_string());
    }
    translations
}

type DescribeBatchEntryRow = (
    String,
    String,
    String,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
);

pub(crate) fn handle_ai_query(db: Option<&VaultDb>, q: AiQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    let config = load_config(vault)?;
    match q {
        AiQuery::Status => {
            let local_provider = json!({
                "id": "local",
                "label": "Local heuristics (offline)",
                "protocol": "local",
                "base_url": null,
                "enabled": true,
                "api_key_ref": null,
                "key_present": true,
                "models": [{ "id": "heuristics", "label": "Deterministic local heuristics", "capabilities": ["chat"] }],
                "capabilities": ["chat"],
                "built_in": true
            });
            Ok(json!({
                "configured": !config.providers.is_empty() || !config.routing.is_empty(),
                "providers": provider_status_list(&config),
                "local_provider": local_provider,
                "routing": config.routing,
                "personalization": config.personalization
            }))
        }
        AiQuery::TestProvider {
            provider_id,
            base_url,
            api_key_ref,
            models_path,
        } => {
            if provider_id == "local" {
                return Ok(json!({ "ok": true, "provider_id": "local", "latency_ms": 0, "models": ["heuristics"] }));
            }
            let saved_provider = config
                .providers
                .iter()
                .find(|p| p.id == provider_id && p.enabled);
            let provider_owned;
            let provider = if let Some(base_url) = base_url {
                provider_owned = AiProviderConfig {
                    id: provider_id.clone(),
                    label: provider_id.clone(),
                    protocol: "openai_compatible".into(),
                    base_url,
                    api_key_ref: api_key_ref.or_else(|| {
                        saved_provider.and_then(|p| p.api_key_ref.clone())
                    }),
                    headers: Default::default(),
                    models: Vec::new(),
                    enabled: true,
                    chat_path: default_chat_path(),
                    models_path: models_path.unwrap_or_else(default_models_path),
                    timeout_secs: Some(30),
                };
                &provider_owned
            } else {
                saved_provider
                    .ok_or_else(|| CoreError::NotFound(format!("AI provider {provider_id} not found")))?
            };
            let started = Instant::now();
            let models = list_provider_models(provider)?;
            let probe_model = saved_provider
                .and_then(|p| p.models.first().map(|m| m.id.clone()))
                .or_else(|| models.first().cloned())
                .ok_or_else(|| {
                    CoreError::Validation(format!(
                        "AI provider {} returned no models to verify the API key",
                        provider.id
                    ))
                })?;

            // Real authenticated chat completion probe so unauthenticated `/models`
            // endpoints (like DeepSeek) cannot pass with a wrong or invalid API key.
            let client = build_client(provider)?;
            let url = join_url(&provider.base_url, &provider.chat_path);
            let chat_body = json!({
                "model": probe_model,
                "messages": [{ "role": "user", "content": "ping" }],
                "max_tokens": 1,
                "temperature": 0
            });
            let chat_resp = apply_auth_and_headers(
                client
                    .post(&url)
                    .timeout(Duration::from_secs(provider.timeout_secs.unwrap_or(30)))
                    .json(&chat_body),
                provider,
            )?
                .send()
                .map_err(|err| {
                    CoreError::Validation(format!(
                        "AI provider {} auth probe failed: {err}",
                        provider.id
                    ))
                })?;
            let chat_status = chat_resp.status();
            let chat_text = chat_resp.text().unwrap_or_default();
            if !chat_status.is_success() {
                return Err(CoreError::Validation(redact_error(
                    chat_status.as_u16(),
                    &chat_text,
                    provider,
                )));
            }

            let mut detected_caps: Vec<AiCapability> = vec![AiCapability::Chat];
            let lower_model = probe_model.to_ascii_lowercase();
            let known_vision = (provider.base_url.to_ascii_lowercase().contains("deepseek.com")
                && lower_model.contains("flash"))
                || lower_model.contains("gemini")
                || lower_model.contains("claude")
                || lower_model.contains("gpt-4o")
                || lower_model.contains("gpt-4.1")
                || lower_model.contains("gpt-5");
            // Minimal 1x1 transparent PNG vision probe to auto-detect vision capability.
            const TINY_PNG_DATA_URL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
            let vision_body = json!({
                "model": probe_model,
                "messages": [{
                    "role": "user",
                    "content": [
                        { "type": "text", "text": "ok" },
                        { "type": "image_url", "image_url": { "url": TINY_PNG_DATA_URL } }
                    ]
                }],
                "max_tokens": 1,
                "temperature": 0
            });
            let mut probe_ok = false;
            if let Ok(req) = apply_auth_and_headers(
                client
                    .post(&url)
                    .timeout(Duration::from_secs(20))
                    .json(&vision_body),
                provider,
            ) {
                if let Ok(resp) = req.send() {
                    if resp.status().is_success() {
                        probe_ok = true;
                    }
                }
            }
            if probe_ok || known_vision {
                detected_caps.push(AiCapability::Vision);
            }

            let latency_ms = started.elapsed().as_millis() as u64;
            Ok(json!({
                "ok": true,
                "provider_id": provider.id,
                "latency_ms": latency_ms,
                "models": models,
                "probe_model": probe_model,
                "detected_capabilities": detected_caps
            }))
        }
        AiQuery::ListModels { provider_id } => {
            if provider_id == "local" {
                return Ok(json!(["heuristics"]));
            }
            let provider = config
                .providers
                .iter()
                .find(|p| p.id == provider_id && p.enabled)
                .ok_or_else(|| CoreError::NotFound(format!("AI provider {provider_id} not found")))?;
            Ok(json!(list_provider_models(provider)?))
        }
        AiQuery::DescribeEntry {
            entry_id,
            provider_id,
            model,
            force,
        } => {
            if !force {
                let cached: Option<String> = vault
                    .reader
                    .query_row(
                        "SELECT ai_description FROM entries WHERE id = ?1",
                        rusqlite::params![entry_id],
                        |r| r.get(0),
                    )
                    .ok()
                    .flatten();
                if let Some(existing) = cached.filter(|d| !d.trim().is_empty()) {
                    return Ok(json!({
                        "entry_id": entry_id,
                        "description": existing,
                        "cached": true,
                        "engine": "cached"
                    }));
                }
            }
            let context = load_entry_context(vault, entry_id)?;
            let prompt = handle_entry_task_prompt(&context, config.personalization, "describe");
            let (payload, target) = run_remote_or_local(
                vault,
                &config,
                true,
                provider_id.as_deref(),
                model.as_deref(),
                prompt,
                Some(&context),
                AiAction::DescribeEntry { entry_id },
            )?;
            let mut description = payload
                .get("description")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .or_else(|| payload.as_str().map(ToString::to_string))
                .unwrap_or_default();
            if description.trim().is_empty() {
                return Err(CoreError::Validation("AI provider returned no description".into()));
            }
            if description.chars().count() > 5000 {
                description = description.chars().take(5000).collect();
            }
            let src_label = if target.local { "local" } else { "cloud" };
            persist_ai_description(&vault.vault_dir, entry_id, &description, src_label, &target.model);
            Ok(with_engine(
                json!({
                    "entry_id": entry_id,
                    "description": description,
                    "had_note": !context.note.trim().is_empty(),
                    "cached": false
                }),
                &target,
            ))
        }
        AiQuery::DescribeBatch {
            entry_ids,
            detail_tier,
            force,
            provider_id,
            model,
        } => {
            let tier = parse_vision_tier(detail_tier.as_deref());
            let per_sheet = (tier.grid * tier.grid) as usize;
            let mut seen_ids = HashSet::new();
            let mut ordered_ids = Vec::new();
            for id in entry_ids {
                if seen_ids.insert(id) {
                    ordered_ids.push(id);
                }
            }
            if ordered_ids.is_empty() {
                return Err(CoreError::Validation(
                    "select at least one entry to describe".into(),
                ));
            }

            struct PendingDescription {
                entry_id: i64,
                title: String,
                ext: String,
                note: String,
                knowledge: String,
                path: std::path::PathBuf,
            }

            let mut pending: Vec<PendingDescription> = Vec::new();
            let mut by_id: HashMap<i64, Value> = HashMap::new();
            let mut skipped_items: Vec<Value> = Vec::new();
            let mut accounted: HashSet<i64> = HashSet::new();
            let mut cached_count = 0usize;
            let mut described_count = 0usize;
            let mut sheets_sent = 0usize;
            let mut estimated_tokens_used = 0usize;

            for entry_id in &ordered_ids {
                let row: Option<DescribeBatchEntryRow> = vault
                    .reader
                    .query_row(
                        "SELECT e.title, e.ext, COALESCE(e.note, ''),
                                COALESCE(e.ai_description, ''), COALESCE(ak.summary, ''),
                                COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT)),
                                e.rel_path, r.abs_path
                         FROM entries e
                         LEFT JOIN entry_ai_knowledge ak ON ak.entry_id = e.id
                         LEFT JOIN roots r ON r.id = e.root_id
                         WHERE e.id = ?1 AND e.deletion_date IS NULL",
                        rusqlite::params![entry_id],
                        |r| {
                            Ok((
                                r.get(0)?,
                                r.get(1)?,
                                r.get(2)?,
                                r.get(3)?,
                                r.get(4)?,
                                r.get(5)?,
                                r.get(6)?,
                                r.get(7)?,
                            ))
                        },
                    )
                    .ok();
                let Some((title, ext, note, ai_description, ai_summary, thumb_key, rel_path, root_abs)) =
                    row
                else {
                    accounted.insert(*entry_id);
                    skipped_items.push(json!({
                        "entry_id": entry_id,
                        "title": "",
                        "reason": "entry not found or deleted"
                    }));
                    continue;
                };
                if !force && (!ai_description.trim().is_empty() || !ai_summary.trim().is_empty()) {
                    let (description, cache_source) = if !ai_description.trim().is_empty() {
                        (ai_description, "description")
                    } else {
                        (ai_summary, "knowledge")
                    };
                    by_id.insert(
                        *entry_id,
                        json!({
                            "entry_id": entry_id,
                            "title": title,
                            "description": description,
                            "cached": true,
                            "cache_source": cache_source
                        }),
                    );
                    accounted.insert(*entry_id);
                    cached_count += 1;
                    continue;
                }
                let Some(path) = resolve_entry_vision_path(
                    vault,
                    &thumb_key,
                    &ext,
                    rel_path.as_deref(),
                    root_abs.as_deref(),
                ) else {
                    accounted.insert(*entry_id);
                    skipped_items.push(json!({
                        "entry_id": entry_id,
                        "title": title,
                        "reason": "no readable cached thumbnail or source image"
                    }));
                    continue;
                };
                let knowledge = entry_ai_knowledge_prompt(vault, *entry_id);
                pending.push(PendingDescription {
                    entry_id: *entry_id,
                    title,
                    ext,
                    note,
                    knowledge,
                    path,
                });
                accounted.insert(*entry_id);
            }

            let mut result_target: Option<ResolvedTarget> = None;
            if !pending.is_empty() {
                let target = resolve_target(&config, true, provider_id.as_deref(), model.as_deref())?;
                if target.local {
                    for item in &pending {
                        let payload = run_local_fallback(
                            vault,
                            AiAction::DescribeEntry {
                                entry_id: item.entry_id,
                            },
                        )?;
                        let mut description = payload
                            .get("description")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .trim()
                            .to_string();
                        if description.is_empty() {
                            skipped_items.push(json!({
                                "entry_id": item.entry_id,
                                "title": item.title,
                                "reason": "local heuristics returned no description"
                            }));
                            continue;
                        }
                        if description.chars().count() > 5000 {
                            description = description.chars().take(5000).collect();
                        }
                        persist_ai_description(
                            &vault.vault_dir,
                            item.entry_id,
                            &description,
                            "local",
                            &target.model,
                        );
                        by_id.insert(
                            item.entry_id,
                            json!({
                                "entry_id": item.entry_id,
                                "title": item.title,
                                "description": description,
                                "cached": false,
                                "sheet": null,
                                "tile": null
                            }),
                        );
                        described_count += 1;
                    }
                } else {
                    let provider = target
                        .provider
                        .clone()
                        .ok_or_else(|| CoreError::Validation("resolved AI provider is missing".into()))?;
                    for (sheet_index, chunk) in pending.chunks(per_sheet).enumerate() {
                        let sheet_inputs: Vec<(i64, String, std::path::PathBuf)> = chunk
                            .iter()
                            .map(|item| {
                                (item.entry_id, item.title.clone(), item.path.clone())
                            })
                            .collect();
                        let jpeg_bytes = build_contact_sheet_jpeg(&sheet_inputs, tier)?;
                        let data_uri =
                            format!("data:image/jpeg;base64,{}", base64_encode(&jpeg_bytes));
                        let manifest = chunk
                            .iter()
                            .enumerate()
                            .map(|(index, item)| {
                                let mut line = format!(
                                    "#{}: {} (.{})",
                                    index + 1,
                                    trim_for_prompt(&item.title, 56),
                                    item.ext
                                );
                                if !item.note.trim().is_empty() {
                                    line.push_str(&format!(
                                        " | note: {}",
                                        trim_for_prompt(item.note.trim(), 160)
                                    ));
                                }
                                if !item.knowledge.trim().is_empty() {
                                    line.push_str(&format!(
                                        " | knowledge: {}",
                                        trim_for_prompt(item.knowledge.trim(), 240)
                                    ));
                                }
                                line
                            })
                            .collect::<Vec<_>>()
                            .join("\n");
                        let user_prompt = format!(
                            "Analyze exactly {} numbered tile(s) (#1 to #{}) in this {}x{} contact sheet. Only these {} tiles exist; never describe blank or nonexistent tiles.\n\
                             Manifest (exact tile order):\n{}\n\
                             Return ONLY valid JSON: {{\"items\":[{{\"index\":1,\"description\":\"concise markdown note for a searchable creative library\"}}]}}.\n\
                             Describe only what is visible. Use the supplied notes/knowledge as supporting context to avoid repetition, not as a substitute for the image. Do not invent unreadable details. Use 1-3 focused sentences per tile.",
                            chunk.len(),
                            chunk.len(),
                            tier.grid,
                            tier.grid,
                            chunk.len(),
                            manifest
                        );
                        let messages = vec![
                            json!({
                                "role": "system",
                                "content": "You describe visual library assets in concise, searchable markdown. Follow the exact tile manifest and never describe nonexistent tiles."
                            }),
                            json!({
                                "role": "user",
                                "content": [
                                    { "type": "text", "text": user_prompt },
                                    { "type": "image_url", "image_url": { "url": data_uri } }
                                ]
                            }),
                        ];
                        let text = complete_text(&provider, &target.model, &messages)?;
                        let parsed = extract_json(&text)?;
                        let items = parsed
                            .get("items")
                            .and_then(Value::as_array)
                            .cloned()
                            .ok_or_else(|| {
                                CoreError::Validation(
                                    "vision response did not contain an items array".into(),
                                )
                            })?;
                        sheets_sent += 1;
                        estimated_tokens_used +=
                            chunk.len() * tier.tokens_per_image + tier.overhead;
                        let mut seen_tiles = HashSet::new();
                        for item in items {
                            let Some(tile_number) =
                                item.get("index").and_then(Value::as_u64)
                            else {
                                continue;
                            };
                            let Some(tile_index) = tile_number.checked_sub(1) else {
                                continue;
                            };
                            let Some(tile) = chunk.get(tile_index as usize) else {
                                continue;
                            };
                            if !seen_tiles.insert(tile_index) {
                                continue;
                            }
                            let mut description = item
                                .get("description")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            if description.is_empty() {
                                continue;
                            }
                            if description.chars().count() > 5000 {
                                description = description.chars().take(5000).collect();
                            }
                            persist_ai_description(
                                &vault.vault_dir,
                                tile.entry_id,
                                &description,
                                "cloud",
                                &target.model,
                            );
                            by_id.insert(
                                tile.entry_id,
                                json!({
                                    "entry_id": tile.entry_id,
                                    "title": tile.title,
                                    "description": description,
                                    "cached": false,
                                    "sheet": sheet_index + 1,
                                    "tile": tile_index + 1
                                }),
                            );
                            described_count += 1;
                        }
                    }
                }
                result_target = Some(target);
            }

            let items: Vec<Value> = ordered_ids
                .iter()
                .filter_map(|entry_id| by_id.get(entry_id).cloned())
                .collect();
            let skipped_ids: HashSet<i64> = skipped_items
                .iter()
                .filter_map(|item| item.get("entry_id").and_then(Value::as_i64))
                .collect();
            for entry_id in &ordered_ids {
                if by_id.contains_key(entry_id) || skipped_ids.contains(entry_id) {
                    continue;
                }
                skipped_items.push(json!({
                    "entry_id": entry_id,
                    "title": "",
                    "reason": "provider did not return a description for this manifest tile"
                }));
            }
            let payload = json!({
                "items": items,
                "requested_count": ordered_ids.len(),
                "described_count": described_count,
                "cached_count": cached_count,
                "skipped_items": skipped_items,
                "sheets_sent": sheets_sent,
                "estimated_tokens_used": estimated_tokens_used,
                "detail_tier": tier.key,
                "engine": if result_target.is_some() { "openai-compatible" } else { "cached" },
                "provider_id": "",
                "model": ""
            });
            match result_target {
                Some(target) => Ok(with_engine(payload, &target)),
                None => Ok(payload),
            }
        }
        AiQuery::OrganizeBatch {
            entry_ids,
            provider_id,
            model,
        } => {
            let mut seen_ids = HashSet::new();
            let mut ordered_ids = Vec::new();
            for id in entry_ids {
                if seen_ids.insert(id) {
                    ordered_ids.push(id);
                }
            }
            if ordered_ids.is_empty() {
                return Err(CoreError::Validation(
                    "select at least one entry to organize".into(),
                ));
            }
            let folders = folder_catalog(vault)?;
            let tag_catalog: Vec<String> = {
                let mut stmt = vault
                    .reader
                    .prepare("SELECT name FROM tags WHERE name IS NOT NULL ORDER BY name")?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                rows
            };
            let mut items = Vec::new();
            let mut skipped_items = Vec::new();
            let mut last_target: Option<ResolvedTarget> = None;
            for entry_id in &ordered_ids {
                let Ok(mut context) = load_entry_context(vault, *entry_id) else {
                    skipped_items.push(json!({
                        "entry_id": entry_id,
                        "title": "",
                        "reason": "entry not found or deleted"
                    }));
                    continue;
                };
                let knowledge = entry_ai_knowledge_prompt(vault, *entry_id);
                let needs_visual = knowledge.trim().is_empty()
                    && context.note.trim().is_empty()
                    && context.thumbnail.is_some();
                if !needs_visual {
                    context.thumbnail = None;
                }
                let target = resolve_target(
                    &config,
                    needs_visual,
                    provider_id.as_deref(),
                    model.as_deref(),
                )?;
                let payload = if target.local {
                    let tags_payload =
                        run_local_fallback(vault, AiAction::SuggestTags { entry_id: *entry_id })?;
                    let folders_payload =
                        run_local_fallback(vault, AiAction::SuggestFolders { entry_id: *entry_id })?;
                    json!({
                        "tags": tags_payload.get("suggested_tags").cloned().unwrap_or_else(|| json!([])),
                        "suggested_folders": folders_payload.get("suggested_folders").cloned().unwrap_or_else(|| json!([]))
                    })
                } else {
                    let provider = target.provider.clone().ok_or_else(|| {
                        CoreError::Validation("resolved AI provider is missing".into())
                    })?;
                    let prompt =
                        organize_task_prompt(&context, &knowledge, &config, &folders, vault)?;
                    let system = "You organize a local digital asset library. Return only valid JSON matching the requested schema. Prefer existing vault tags and folder paths and never invent unrelated facts.";
                    let user = user_message_with_image(prompt, &context, &target);
                    let messages = vec![
                        json!({ "role": "system", "content": system }),
                        user,
                    ];
                    let text = complete_text(&provider, &target.model, &messages)?;
                    extract_json(&text)?
                };
                let suggested_tags =
                    normalize_tag_suggestions(&payload, &tag_catalog, &context.tags);
                let assigned_folders: HashSet<String> = context
                    .folders
                    .iter()
                    .map(|path| normalize_folder_key(path))
                    .collect();
                let mut suggested_folders = suggest_folders_from_ai(&payload, &folders);
                suggested_folders.retain(|folder| {
                    folder
                        .get("path")
                        .and_then(Value::as_str)
                        .map(|path| !assigned_folders.contains(&normalize_folder_key(path)))
                        .unwrap_or(true)
                });
                suggested_folders.truncate(4);
                let target_label = if target.local {
                    "local-heuristics".to_string()
                } else {
                    "openai-compatible".to_string()
                };
                items.push(json!({
                    "entry_id": entry_id,
                    "title": context.title,
                    "suggested_tags": suggested_tags,
                    "suggested_folders": suggested_folders,
                    "used_text_context": !needs_visual,
                    "engine": target_label,
                    "provider_id": if target.local {
                        "local".to_string()
                    } else {
                        target.provider.as_ref().map(|p| p.id.clone()).unwrap_or_default()
                    },
                    "model": target.model.clone()
                }));
                last_target = Some(target);
            }
            let payload = json!({
                "items": items,
                "skipped_items": skipped_items,
                "requested_count": ordered_ids.len(),
                "engine": if last_target.is_some() { "openai-compatible" } else { "none" },
                "provider_id": "",
                "model": ""
            });
            match last_target {
                Some(target) => Ok(with_engine(payload, &target)),
                None => Ok(payload),
            }
        }
        AiQuery::SuggestTags {
            entry_id,
            provider_id,
            model,
        } => {
            let context = load_entry_context(vault, entry_id)?;
            let mut prompt = handle_entry_task_prompt(&context, config.personalization, "tags");
            prompt.push_str(&tag_task_prompt(&config, vault)?);
            let (payload, target) = run_remote_or_local(
                vault,
                &config,
                true,
                provider_id.as_deref(),
                model.as_deref(),
                prompt,
                Some(&context),
                AiAction::SuggestTags { entry_id },
            )?;
            let items = payload
                .get("tags")
                .or_else(|| payload.get("suggested_tags"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let mut tags = Vec::new();
            for item in items {
                let tag = item
                    .as_str()
                    .map(ToString::to_string)
                    .or_else(|| item.get("name").and_then(Value::as_str).map(ToString::to_string));
                if let Some(tag) = tag {
                    let clean = tag.trim().trim_start_matches('#').trim().to_lowercase();
                    if !clean.is_empty() && clean.chars().count() <= 40 && !tags.contains(&clean) {
                        tags.push(clean);
                    }
                }
                if tags.len() >= 16 {
                    break;
                }
            }
            Ok(with_engine(
                json!({
                    "entry_id": entry_id,
                    "suggested_tags": tags
                }),
                &target,
            ))
        }
        AiQuery::SuggestFolders {
            entry_id,
            provider_id,
            model,
        } => {
            let context = load_entry_context(vault, entry_id)?;
            let folders = folder_catalog(vault)?;
            let mut prompt = handle_entry_task_prompt(&context, config.personalization, "folders");
            prompt.push_str(&folder_task_prompt(&config, &folders));
            let (payload, target) = run_remote_or_local(
                vault,
                &config,
                true,
                provider_id.as_deref(),
                model.as_deref(),
                prompt,
                Some(&context),
                AiAction::SuggestFolders { entry_id },
            )?;
            let suggestions = if payload.get("suggested_folders").is_some() && target.local {
                payload
                    .get("suggested_folders")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default()
            } else {
                suggest_folders_from_ai(&payload, &folders)
            };
            Ok(with_engine(
                json!({
                    "entry_id": entry_id,
                    "suggested_folders": suggestions
                }),
                &target,
            ))
        }
        AiQuery::SalvageLore {
            salvage_id,
            provider_id,
            model,
            force,
        } => {
            let (title, cause, colors_json, source_entry_id, cached_lore): (
                String,
                String,
                String,
                Option<i64>,
                Option<String>,
            ) = vault
                .reader
                .query_row(
                    "SELECT title, cause_of_death, colors_json, source_entry_id, lore FROM salvage_palettes WHERE id = ?1",
                    rusqlite::params![salvage_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .map_err(|_| CoreError::NotFound(format!("salvage palette {salvage_id} not found")))?;
            if !force {
                if let Some(existing) = cached_lore.filter(|l| !l.trim().is_empty()) {
                    return Ok(json!({
                        "salvage_id": salvage_id,
                        "lore": existing,
                        "cached": true,
                        "engine": "cached"
                    }));
                }
            }
            let src_desc: Option<String> = source_entry_id.and_then(|eid| {
                vault
                    .reader
                    .query_row(
                        "SELECT COALESCE(NULLIF(TRIM(ai_description), ''), NULLIF(TRIM(note), '')) FROM entries WHERE id = ?1",
                        rusqlite::params![eid],
                        |r| r.get::<_, Option<String>>(0),
                    )
                    .ok()
                    .flatten()
            });
            let src_ctx = source_entry_id.and_then(|eid| load_entry_context(vault, eid).ok());
            let mut prompt = format!(
                "Generate a short, witty epitaph/lore for a deleted asset named \"{title}\". Cause of death: {cause}. Palette: {colors_json}."
            );
            if let Some(desc) = src_desc {
                let snippet: String = desc.replace('\n', " ").chars().take(400).collect();
                prompt.push_str(&format!(" Visual description of the original asset: {snippet}."));
            }
            prompt.push_str(" Keep it under 80 words and do not invent personal data. Return JSON: {\"lore\":\"...\"}.");
            let (payload, target) = run_remote_or_local(
                vault,
                &config,
                src_ctx.is_some(),
                provider_id.as_deref(),
                model.as_deref(),
                prompt,
                src_ctx.as_ref(),
                AiAction::SalvageLore { salvage_id },
            )?;
            let lore = payload
                .get("lore")
                .and_then(Value::as_str)
                .or_else(|| payload.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if lore.is_empty() {
                return Err(CoreError::Validation("AI provider returned empty lore".into()));
            }
            persist_salvage_lore(&vault.vault_dir, salvage_id, &lore);
            Ok(with_engine(
                json!({ "salvage_id": salvage_id, "lore": lore, "cached": false }),
                &target,
            ))
        }
        AiQuery::GenerateTheme {
            prompt,
            provider_id,
            model,
        } => {
            let original_prompt = prompt.clone();
            let prompt = format!(
                "Create a coherent {original_prompt} visual theme for a dark or light desktop asset manager. Return JSON: {{\"name\":\"...\",\"color_mode\":\"dark\",\"tokens\":{{\"accentPrimary\":\"#RRGGBB\",\"accentSecondary\":\"#RRGGBB\",\"accentHover\":\"#RRGGBB\",\"accentSoft\":\"rgba(...)\",\"accentContrast\":\"#RRGGBB\",\"surfaceCanvas\":\"#RRGGBB\",\"surfacePanel\":\"#RRGGBB\",\"surfaceStage\":\"#RRGGBB\",\"surfaceElevated\":\"#RRGGBB\",\"surfaceInset\":\"#RRGGBB\",\"surfaceOverlay\":\"rgba(...)\",\"borderSubtle\":\"rgba(...)\",\"borderStrong\":\"rgba(...)\",\"borderFocus\":\"#RRGGBB\",\"textPrimary\":\"#RRGGBB\",\"textSecondary\":\"#RRGGBB\",\"textMuted\":\"#RRGGBB\",\"statusSuccess\":\"#RRGGBB\",\"statusWarning\":\"#RRGGBB\",\"statusDanger\":\"#RRGGBB\",\"statusInfo\":\"#RRGGBB\",\"lightboxMatte\":\"#RRGGBB\",\"lightboxChrome\":\"#RRGGBB\",\"lightboxPanel\":\"#RRGGBB\",\"lightboxBorder\":\"#RRGGBB\",\"lightboxOverlayText\":\"#RRGGBB\",\"lightboxAnnotation\":\"#RRGGBB\"}},\"visual_options\":{{\"colorMode\":\"dark\",\"density\":\"comfortable\",\"treeLineStyle\":\"classic\",\"atmosphere\":true,\"paletteShapeMode\":\"pill\"}}}}. Use valid hex/rgba colors and ensure strong readable contrast. lightboxMatte must be opaque and distinct from lightboxChrome/lightboxPanel; lightboxOverlayText and lightboxAnnotation must remain readable on all lightbox surfaces."
            );
            let (payload, target) = run_remote_or_local(
                vault,
                &config,
                false,
                provider_id.as_deref(),
                model.as_deref(),
                prompt,
                None,
                AiAction::GenerateTheme {
                    prompt: original_prompt,
                },
            )?;
            let theme = normalize_theme_tokens(&payload)?;
            Ok(with_engine(theme, &target))
        }
        AiQuery::EmmetFromPrompt {
            prompt,
            provider_id,
            model,
        } => {
            let target = resolve_target(&config, false, provider_id.as_deref(), model.as_deref())?;
            if target.local {
                return Err(CoreError::Validation(
                    "AI Emmet generation needs a configured remote chat provider".into(),
                ));
            }
            let provider = target
                .provider
                .clone()
                .ok_or_else(|| CoreError::Validation("resolved AI provider is missing".into()))?;
            let system = "You are a folder-structure generator inside Visionary Vault, a desktop asset manager. Return only valid JSON matching the requested schema. Never invent unrelated folders.";
            let user = format!(
                "Create a concise folder hierarchy for this request: {prompt}\n\nReturn JSON: {{\"emmet\":\"...\"}}. Use only this Emmet grammar: > for child, + for sibling, *N for repeat, $ / $$ for index, and (...) for grouping. Use short ASCII folder names, no slashes or quotes, and at most 80 total folders. The expression must stand alone."
            );
            let messages = vec![
                json!({ "role": "system", "content": system }),
                json!({ "role": "user", "content": user }),
            ];
            let text = complete_text(&provider, &target.model, &messages)?;
            let parsed = extract_json(&text)?;
            let emmet = parsed
                .get("emmet")
                .and_then(Value::as_str)
                .or_else(|| parsed.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if emmet.is_empty() {
                return Err(CoreError::Validation(
                    "AI provider returned an empty Emmet expression".into(),
                ));
            }
            let nodes = crate::emmet::parse_folder_emmet(&emmet)?;
            let analysis = crate::emmet::analyze_emmet_tree(&nodes, &[]);
            if analysis.total_count == 0 {
                return Err(CoreError::Validation(
                    "AI Emmet expression creates no folders".into(),
                ));
            }
            if analysis.total_count > 80 {
                return Err(CoreError::Validation(format!(
                    "AI Emmet expression creates {} folders; the limit is 80",
                    analysis.total_count
                )));
            }
            Ok(with_engine(
                json!({
                    "emmet": emmet,
                    "analysis": {
                        "new_count": analysis.new_count,
                        "existing_count": analysis.existing_count,
                        "total_count": analysis.total_count,
                    }
                }),
                &target,
            ))
        }
        AiQuery::TranslateLocale {
            locale,
            locale_label,
            messages: source_messages,
            provider_id,
            model,
        } => {
            let locale = locale.trim().to_string();
            let locale_label = locale_label.trim().to_string();
            if locale.is_empty() || locale_label.is_empty() {
                return Err(CoreError::Validation(
                    "locale id and label are required for AI translation".into(),
                ));
            }
            if source_messages.is_empty() {
                return Err(CoreError::Validation(
                    "no UI strings were supplied for AI translation".into(),
                ));
            }
            if source_messages.len() > 800 {
                return Err(CoreError::Validation(
                    "AI locale translation is limited to 800 strings per request".into(),
                ));
            }
            let target = resolve_target(&config, false, provider_id.as_deref(), model.as_deref())?;
            if target.local {
                return Err(CoreError::Validation(
                    "AI locale generation needs a configured remote chat provider".into(),
                ));
            }
            let provider = target
                .provider
                .clone()
                .ok_or_else(|| CoreError::Validation("resolved AI provider is missing".into()))?;
            let source_json = serde_json::to_string(&source_messages)?;
            let system = "You are a UI localization engine for Visionary Vault, a desktop media library. Return only valid JSON. Preserve every key exactly. Preserve placeholders such as {name} and {count} exactly. Keep product names, provider names, file paths, code identifiers, and keyboard shortcuts unchanged. Use concise, natural UI language with no added commentary.";
            let user = format!(
                "Translate the following English UI catalog into {locale_label} (locale code: {locale}). Return a JSON object mapping each exact English key to its translated string. Every key supplied must appear exactly once. Source catalog: {source_json}"
            );
            let chat_messages = vec![
                json!({ "role": "system", "content": system }),
                json!({ "role": "user", "content": user }),
            ];
            let text = complete_text(&provider, &target.model, &chat_messages)?;
            let parsed = extract_json(&text)?;
            let translations = normalize_locale_translations(&parsed, &source_messages);
            if translations.is_empty() {
                return Err(CoreError::Validation(
                    "AI provider returned no valid locale translations".into(),
                ));
            }
            let missing_count = source_messages.len().saturating_sub(translations.len());
            Ok(with_engine(
                json!({
                    "locale": locale,
                    "locale_label": locale_label,
                    "translations": translations,
                    "translated_count": translations.len(),
                    "requested_count": source_messages.len(),
                    "missing_count": missing_count,
                }),
                &target,
            ))
        }
        AiQuery::CloudEnrichEstimate {
            entry_ids,
            max_images,
            only_sparse,
            detail_tier,
            upgrade_lower_tier,
        } => {
            let cap = max_images.unwrap_or(10_000).clamp(1, 50_000) as usize;
            let sparse = only_sparse.unwrap_or(false);
            let tier = parse_vision_tier(detail_tier.as_deref());
            let upgrade = upgrade_lower_tier.unwrap_or(false);
            let candidates =
                select_cloud_enrich_candidates(vault, &entry_ids, sparse, cap, tier, upgrade)?;
            let image_count = candidates.len();
            let per_sheet = (tier.grid * tier.grid) as usize;
            let sheet_count = image_count.div_ceil(per_sheet);
            let estimated_tokens =
                image_count * tier.tokens_per_image + sheet_count * tier.overhead;
            let route_info = resolve_target(&config, true, None, None).ok().map(|t| {
                json!({
                    "local": t.local,
                    "provider_id": t.provider.as_ref().map(|p| p.id.clone()).unwrap_or_else(|| "local".into()),
                    "provider_label": t.provider.as_ref().map(|p| p.label.clone()).unwrap_or_else(|| "Local heuristics".into()),
                    "model": t.model,
                })
            });
            Ok(json!({
                "candidate_count": image_count,
                "sheet_count": sheet_count,
                "grid": format!("{0}x{0} (1024x1024 JPEG)", tier.grid),
                "estimated_tokens": estimated_tokens,
                "tokens_per_image_est": tier.tokens_per_image,
                "detail_tier": tier.key,
                "upgrade_lower_tier": upgrade,
                "only_sparse": sparse,
                "max_images": cap,
                "route": route_info,
            }))
        }
        AiQuery::CloudEnrichBatch {
            entry_ids,
            max_images,
            max_tokens,
            only_sparse,
            provider_id,
            model,
            detail_tier,
            upgrade_lower_tier,
            max_sheets,
        } => {
            let cap = max_images.unwrap_or(10_000).clamp(1, 50_000) as usize;
            let token_budget = max_tokens.unwrap_or(50_000_000).clamp(500, 50_000_000) as usize;
            let sparse = only_sparse.unwrap_or(false);
            let tier = parse_vision_tier(detail_tier.as_deref());
            let upgrade = upgrade_lower_tier.unwrap_or(false);
            let per_sheet = (tier.grid * tier.grid) as usize;
            let max_sheets = max_sheets.map(|n| n.max(1) as usize);
            let target = resolve_target(&config, true, provider_id.as_deref(), model.as_deref())?;
            let provider = target
                .provider
                .clone()
                .ok_or_else(|| {
                    CoreError::Validation(
                        "Batch Vision Handoff requires a configured cloud or local OpenAI-compatible vision provider in Settings -> AI Providers".into(),
                    )
                })?;
            let candidates =
                select_cloud_enrich_candidates(vault, &entry_ids, sparse, cap, tier, upgrade)?;
            if candidates.is_empty() {
                return Ok(json!({
                    "enriched_count": 0,
                    "enriched_entry_ids": [],
                    "enriched_items": [],
                    "sheets_sent": 0,
                    "estimated_tokens_used": 0,
                    "remaining_candidates": 0,
                    "detail_tier": tier.key,
                    "message": "All eligible assets with cached thumbnails are already enriched for their current content hash."
                }));
            }

            let mut enriched_ids: Vec<i64> = Vec::new();
            let mut enriched_items: Vec<Value> = Vec::new();
            let mut sheets_sent = 0usize;
            let mut est_tokens_used = 0usize;
            for chunk in candidates.chunks(per_sheet) {
                if max_sheets.is_some_and(|limit| sheets_sent >= limit) {
                    break;
                }
                let sheet_cost = chunk.len() * tier.tokens_per_image + tier.overhead;
                if est_tokens_used + sheet_cost > token_budget && sheets_sent > 0 {
                    break;
                }
                let sheet_inputs: Vec<(i64, String, std::path::PathBuf)> = chunk
                    .iter()
                    .map(|(eid, title, _, p)| (*eid, title.clone(), p.clone()))
                    .collect();
                let jpeg_bytes = build_contact_sheet_jpeg(&sheet_inputs, tier)?;
                let data_uri = format!("data:image/jpeg;base64,{}", base64_encode(&jpeg_bytes));
                let legend = chunk
                    .iter()
                    .enumerate()
                    .map(|(i, (_eid, title, _, _))| format!("#{}: {}", i + 1, trim_for_prompt(title, 48)))
                    .collect::<Vec<_>>()
                    .join("; ");
                let summary_guidance = if tier.rank >= 2 {
                    "2-3 crisp sentences for detailed/deep tiers covering subject, action, composition, dominant palette, and visual hierarchy"
                } else {
                    "1 concise sentence covering subject and key visual content"
                };
                let user_prompt = format!(
                    "Analyze exactly {} numbered tile(s) (#1 to #{}) in this {}x{} contact sheet. Only these {} tiles exist; never describe blank or nonexistent tiles. Legend: {}.\n\
                     Return ONLY valid JSON: {{\"items\":[{{\"index\":1,\"asset_type\":\"normalized 1-3 word medium/format\",\"summary\":\"rich visual description\",\"visible_text\":\"exact readable words, titles, brands, and multilingual text verbatim, or empty string\",\"style_mood\":\"concrete technique, lighting, era, emotional tone\",\"keywords\":[\"extra searchable concepts not already in summary/asset_type/visible_text\"],\"objects\":[\"distinct secondary props not already in summary\"]}}]}}.\n\
                     asset_type must be normalized (for example youtube_thumbnail, book_cover, product_photo, illustration, logo, ui_mockup, poster). summary must be {}. visible_text must be empty when no readable text exists. Forbid filler nouns such as text, dark background, image, graphic, promo. Do not repeat the same nouns across summary, keywords, and objects. Do not invent unreadable details.",
                    chunk.len(),
                    chunk.len(),
                    tier.grid,
                    tier.grid,
                    chunk.len(),
                    legend,
                    summary_guidance
                );
                let messages = vec![
                    json!({
                        "role": "system",
                        "content": "You enrich visual library assets with non-redundant, high-signal searchable metadata. Follow the requested JSON schema exactly and never describe nonexistent tiles."
                    }),
                    json!({
                        "role": "user",
                        "content": [
                            { "type": "text", "text": user_prompt },
                            { "type": "image_url", "image_url": { "url": data_uri } }
                        ]
                    }),
                ];
                let text = complete_text(&provider, &target.model, &messages)?;
                let parsed = extract_json(&text)?;
                let items = parsed
                    .get("items")
                    .and_then(Value::as_array)
                    .cloned()
                    .ok_or_else(|| CoreError::Validation("vision response did not contain an items array".into()))?;
                sheets_sent += 1;
                est_tokens_used += sheet_cost;

                if let Ok(mut conn) = rusqlite::Connection::open(vault.vault_dir.join("vault.sqlite")) {
                    let _ = conn.busy_timeout(Duration::from_secs(3));
                    let now = crate::db::now_iso();
                    if let Ok(tx) = conn.transaction() {
                        for item in items {
                            let Some(idx_1) = item.get("index").and_then(Value::as_u64) else {
                                continue;
                            };
                            let Some((eid, _, src_hash, _)) = idx_1.checked_sub(1).and_then(|i| chunk.get(i as usize)) else {
                                continue;
                            };
                            let summary = item
                                .get("summary")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim();
                            if summary.is_empty() {
                                continue;
                            }
                            let keywords_json = serde_json::to_string(
                                item.get("keywords").unwrap_or(&json!([])),
                            )
                            .unwrap_or_else(|_| "[]".into());
                            let objects_json = serde_json::to_string(
                                item.get("objects").unwrap_or(&json!([])),
                            )
                            .unwrap_or_else(|_| "[]".into());
                            let style_mood = item
                                .get("style_mood")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim();
                            let asset_type = item
                                .get("asset_type")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .chars()
                                .take(80)
                                .collect::<String>();
                            let visible_text = item
                                .get("visible_text")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .chars()
                                .take(4000)
                                .collect::<String>();
                            let _ = tx.execute(
                                "INSERT INTO entry_ai_knowledge (entry_id, summary, keywords_json, objects_json, style_mood, asset_type, visible_text, detail_tier, source, model_id, confidence, source_hash, updated_at)
                                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'cloud_sheet', ?9, 0.9, ?10, ?11)
                                 ON CONFLICT(entry_id) DO UPDATE SET
                                   summary = excluded.summary,
                                   keywords_json = excluded.keywords_json,
                                   objects_json = excluded.objects_json,
                                   style_mood = excluded.style_mood,
                                   asset_type = excluded.asset_type,
                                   visible_text = excluded.visible_text,
                                   detail_tier = excluded.detail_tier,
                                   source = excluded.source,
                                   model_id = excluded.model_id,
                                   confidence = excluded.confidence,
                                   source_hash = excluded.source_hash,
                                   updated_at = excluded.updated_at",
                                rusqlite::params![eid, summary, keywords_json, objects_json, style_mood, asset_type, visible_text, tier.key, target.model, src_hash, now],
                            );
                            let _ = tx.execute(
                                "UPDATE entries SET ai_description = ?1 WHERE id = ?2",
                                rusqlite::params![summary, eid],
                            );
                            if let Some(sig) = crate::pipeline_brain::entry_source_sig(&tx, *eid) {
                                let _ = crate::pipeline_brain::mark_stage(
                                    &tx,
                                    *eid,
                                    crate::pipeline_brain::STAGE_CLOUD_VISION,
                                    "ready",
                                    &sig,
                                    None,
                                );
                            }
                            enriched_ids.push(*eid);
                            let title = chunk
                                .get(idx_1.saturating_sub(1) as usize)
                                .map(|(_, title, _, _)| title.clone())
                                .unwrap_or_default();
                            enriched_items.push(json!({
                                "entry_id": eid,
                                "title": title,
                                "asset_type": asset_type,
                                "summary": summary,
                                "visible_text": visible_text,
                            }));
                        }
                        let _ = tx.commit();
                    }
                    if !enriched_ids.is_empty() {
                        let _ = crate::db::refresh_entries_fts_batch(&conn, &enriched_ids);
                    }
                }
            }
            Ok(with_engine(
                json!({
                    "enriched_count": enriched_ids.len(),
                    "enriched_entry_ids": enriched_ids,
                    "enriched_items": enriched_items,
                    "sheets_sent": sheets_sent,
                    "estimated_tokens_used": est_tokens_used,
                    "token_budget": token_budget,
                    "remaining_candidates": candidates.len().saturating_sub(sheets_sent * per_sheet),
                    "detail_tier": tier.key,
                }),
                &target,
            ))
        }
    }
}
