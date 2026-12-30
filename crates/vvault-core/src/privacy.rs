use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::app_paths;
use crate::CoreError;

const MAX_QUEUE_ITEMS: usize = 30;
const MAX_PAYLOAD_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PrivacyMode {
    #[default]
    Off,
    Manual,
    Remind,
    Automatic,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default, deny_unknown_fields)]
pub struct PrivacyCategories {
    pub app_info: bool,
    pub feature_usage: bool,
    pub reliability: bool,
}

impl PrivacyCategories {
    fn any_enabled(self) -> bool {
        self.app_info || self.feature_usage || self.reliability
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
struct PrivacyConfig {
    pub schema: u32,
    pub mode: PrivacyMode,
    pub categories: PrivacyCategories,
}

impl PrivacyConfig {
    fn off() -> Self {
        Self {
            schema: 1,
            mode: PrivacyMode::Off,
            categories: PrivacyCategories::default(),
        }
    }
}

impl Default for PrivacyConfig {
    fn default() -> Self {
        Self {
            schema: 1,
            mode: PrivacyMode::Remind,
            categories: PrivacyCategories {
                app_info: true,
                feature_usage: true,
                reliability: true,
            },
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct PrivacyCounters {
    pub launches: u64,
    pub searches: u64,
    pub ai_describes: u64,
    pub ai_organizes: u64,
    pub snapshot_exports: u64,
    pub clipboard_ingests: u64,
    pub eagle_ports: u64,
    pub crash_reports: u64,
    pub slow_operations: u64,
}

impl PrivacyCounters {
    fn any_activity(&self) -> bool {
        self.launches
            + self.searches
            + self.ai_describes
            + self.ai_organizes
            + self.snapshot_exports
            + self.clipboard_ingests
            + self.eagle_ports
            + self.crash_reports
            + self.slow_operations
            > 0
    }

    fn feature_usage(&self) -> UsageCounters {
        UsageCounters {
            launches: self.launches,
            searches: self.searches,
            ai_describes: self.ai_describes,
            ai_organizes: self.ai_organizes,
            snapshot_exports: self.snapshot_exports,
            clipboard_ingests: self.clipboard_ingests,
            eagle_ports: self.eagle_ports,
        }
    }

    fn reliability(&self) -> ReliabilityCounters {
        ReliabilityCounters {
            crash_reports: self.crash_reports,
            slow_operations: self.slow_operations,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AppInfo {
    version: String,
    channel: String,
    os: String,
    arch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct UsageCounters {
    launches: u64,
    searches: u64,
    ai_describes: u64,
    ai_organizes: u64,
    snapshot_exports: u64,
    clipboard_ingests: u64,
    eagle_ports: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReliabilityCounters {
    crash_reports: u64,
    slow_operations: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct PayloadCategories {
    #[serde(skip_serializing_if = "Option::is_none")]
    app_info: Option<AppInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    feature_usage: Option<UsageCounters>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reliability: Option<ReliabilityCounters>,
}

impl PayloadCategories {
    fn any_enabled(&self) -> bool {
        self.app_info.is_some() || self.feature_usage.is_some() || self.reliability.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PrivacyPayload {
    schema: u32,
    categories: PayloadCategories,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct PrivacyState {
    last_capture_at: Option<String>,
    reminder_snoozed_until: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PrivacyPaths {
    pub config_file: PathBuf,
    pub data_dir: PathBuf,
}

impl PrivacyPaths {
    pub fn channel_default() -> Self {
        Self {
            config_file: app_paths::config_dir().join("privacy.json"),
            data_dir: app_paths::app_data_dir().join("privacy"),
        }
    }

    pub fn for_root(root: &Path) -> Self {
        Self {
            config_file: root.join("config").join("privacy.json"),
            data_dir: root.join("data").join("privacy"),
        }
    }

    fn queue_dir(&self) -> PathBuf {
        self.data_dir.join("queue")
    }

    fn state_file(&self) -> PathBuf {
        self.data_dir.join("state.json")
    }
}

fn write_atomic(path: &Path, content: &str) -> Result<(), CoreError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, content.as_bytes())?;
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

fn load_config(paths: &PrivacyPaths) -> PrivacyConfig {
    match fs::read_to_string(&paths.config_file) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => PrivacyConfig::default(),
        Err(_) => PrivacyConfig::off(),
        Ok(raw) => serde_json::from_str::<PrivacyConfig>(&raw)
            .ok()
            .filter(|config| config.schema == 1)
            .unwrap_or_else(PrivacyConfig::off),
    }
}

fn save_config(paths: &PrivacyPaths, config: &PrivacyConfig) -> Result<(), CoreError> {
    write_atomic(&paths.config_file, &serde_json::to_string_pretty(config)?)
}

fn load_state(paths: &PrivacyPaths) -> PrivacyState {
    fs::read_to_string(paths.state_file())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_state(paths: &PrivacyPaths, state: &PrivacyState) -> Result<(), CoreError> {
    write_atomic(&paths.state_file(), &serde_json::to_string_pretty(state)?)
}

fn queue_files(paths: &PrivacyPaths) -> Result<Vec<PathBuf>, CoreError> {
    let dir = paths.queue_dir();
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut files: Vec<PathBuf> = fs::read_dir(dir)?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("json"))
        .collect();
    files.sort();
    Ok(files)
}

fn valid_queue_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
}

fn validate_payload(raw: &str) -> bool {
    match serde_json::from_str::<PrivacyPayload>(raw) {
        Ok(payload) => payload.schema == 1 && payload.categories.any_enabled(),
        Err(_) => false,
    }
}

fn build_payload(config: &PrivacyConfig, counters: &PrivacyCounters) -> Option<String> {
    if config.mode == PrivacyMode::Off || !config.categories.any_enabled() {
        return None;
    }
    let categories = PayloadCategories {
        app_info: config.categories.app_info.then(|| AppInfo {
            version: env!("CARGO_PKG_VERSION").to_string(),
            channel: app_paths::channel().to_string(),
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
        }),
        feature_usage: config.categories.feature_usage.then(|| counters.feature_usage()),
        reliability: config.categories.reliability.then(|| counters.reliability()),
    };
    serde_json::to_string_pretty(&PrivacyPayload {
        schema: 1,
        categories,
    })
    .ok()
}

fn reminder_due(
    config: &PrivacyConfig,
    state: &PrivacyState,
    counters: &PrivacyCounters,
    queue_count: usize,
    now: DateTime<Utc>,
) -> bool {
    if config.mode != PrivacyMode::Remind {
        return false;
    }
    if queue_count == 0 && !counters.any_activity() {
        return false;
    }
    let snoozed = state
        .reminder_snoozed_until
        .as_deref()
        .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
        .map(|until| until.with_timezone(&Utc) > now)
        .unwrap_or(false);
    !snoozed
}

fn queue_summary(paths: &PrivacyPaths) -> Result<(usize, usize), CoreError> {
    let mut valid = 0usize;
    let mut invalid = 0usize;
    for path in queue_files(paths)? {
        match fs::read_to_string(&path) {
            Ok(raw) if validate_payload(&raw) => valid += 1,
            _ => invalid += 1,
        }
    }
    Ok((valid, invalid))
}

pub fn status(
    paths: &PrivacyPaths,
    counters: &PrivacyCounters,
    now: DateTime<Utc>,
) -> Result<Value, CoreError> {
    let config = load_config(paths);
    let state = load_state(paths);
    let (valid, invalid) = queue_summary(paths)?;
    let due = reminder_due(&config, &state, counters, valid, now);
    Ok(json!({
        "mode": config.mode,
        "categories": config.categories,
        "collector_available": collector_available(),
        "queue_count": valid,
        "invalid_queue_count": invalid,
        "reminder_due": due,
        "uncaptured": {
            "launches": counters.launches,
            "searches": counters.searches,
            "ai_describes": counters.ai_describes,
            "ai_organizes": counters.ai_organizes,
            "snapshot_exports": counters.snapshot_exports,
            "clipboard_ingests": counters.clipboard_ingests,
            "eagle_ports": counters.eagle_ports,
            "crash_reports": counters.crash_reports,
            "slow_operations": counters.slow_operations,
        }
    }))
}

fn clear_queue_files(paths: &PrivacyPaths) -> Result<usize, CoreError> {
    let mut removed = 0usize;
    for path in queue_files(paths)? {
        if fs::remove_file(path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

pub fn set_config(
    paths: &PrivacyPaths,
    counters: &mut PrivacyCounters,
    mode: PrivacyMode,
    categories: PrivacyCategories,
    now: DateTime<Utc>,
) -> Result<Value, CoreError> {
    let previous = load_config(paths);
    let next = PrivacyConfig {
        schema: 1,
        mode,
        categories,
    };
    save_config(paths, &next)?;
    clear_queue_files(paths)?;
    *counters = PrivacyCounters::default();
    let mut state = load_state(paths);
    if mode == PrivacyMode::Remind
        && (previous.mode != PrivacyMode::Remind || state.reminder_snoozed_until.is_none())
    {
        state.reminder_snoozed_until = Some((now + ChronoDuration::days(30)).to_rfc3339());
    } else if mode != PrivacyMode::Remind {
        state.reminder_snoozed_until = None;
    }
    save_state(paths, &state)?;
    status(paths, counters, now)
}

pub fn capture(
    paths: &PrivacyPaths,
    counters: &mut PrivacyCounters,
    now: DateTime<Utc>,
) -> Result<Value, CoreError> {
    let config = load_config(paths);
    if config.mode == PrivacyMode::Off {
        return Err(CoreError::Validation(
            "privacy sharing is off; enable a mode first".into(),
        ));
    }
    if !config.categories.any_enabled() {
        return Err(CoreError::Validation(
            "enable at least one category before capturing a summary".into(),
        ));
    }
    let (queue_count, _) = queue_summary(paths)?;
    if queue_count >= MAX_QUEUE_ITEMS {
        return Err(CoreError::Validation(format!(
            "local privacy queue is full ({MAX_QUEUE_ITEMS} items); clear or send summaries first"
        )));
    }
    let payload = build_payload(&config, counters)
        .ok_or_else(|| CoreError::Validation("no categories are enabled".into()))?;
    if payload.len() > MAX_PAYLOAD_BYTES {
        return Err(CoreError::Validation(
            "privacy payload exceeds the local size limit".into(),
        ));
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    let path = paths.queue_dir().join(format!("{id}.json"));
    write_atomic(&path, &payload)?;
    *counters = PrivacyCounters::default();
    let mut state = load_state(paths);
    state.last_capture_at = Some(now.to_rfc3339());
    save_state(paths, &state)?;
    Ok(json!({
        "id": id,
        "payload_json": payload,
        "bytes": payload.len(),
    }))
}

pub fn queue(paths: &PrivacyPaths) -> Result<Value, CoreError> {
    let mut items = Vec::new();
    let mut invalid = 0usize;
    for path in queue_files(paths)? {
        let id = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("")
            .to_string();
        let Ok(raw) = fs::read_to_string(&path) else {
            invalid += 1;
            continue;
        };
        if !valid_queue_id(&id) || !validate_payload(&raw) {
            invalid += 1;
            continue;
        }
        let created_at = fs::metadata(&path)
            .and_then(|meta| meta.modified())
            .ok()
            .map(DateTime::<Utc>::from)
            .unwrap_or_else(Utc::now)
            .to_rfc3339();
        items.push(json!({
            "id": id,
            "payload_json": raw,
            "bytes": raw.len(),
            "created_at": created_at,
        }));
    }
    items.sort_by(|a, b| {
        b.get("created_at")
            .and_then(Value::as_str)
            .cmp(&a.get("created_at").and_then(Value::as_str))
    });
    Ok(json!({
        "count": items.len(),
        "invalid_count": invalid,
        "items": items,
    }))
}

pub fn clear_queue(paths: &PrivacyPaths) -> Result<Value, CoreError> {
    let removed = clear_queue_files(paths)?;
    Ok(json!({ "removed": removed }))
}

pub fn dismiss_reminder(
    paths: &PrivacyPaths,
    counters: &PrivacyCounters,
    now: DateTime<Utc>,
) -> Result<Value, CoreError> {
    let mut state = load_state(paths);
    state.reminder_snoozed_until = Some((now + ChronoDuration::days(30)).to_rfc3339());
    save_state(paths, &state)?;
    status(paths, counters, now)
}

pub fn record_operation(
    paths: &PrivacyPaths,
    counters: &mut PrivacyCounters,
    op: &str,
    elapsed_ms: u128,
    success: bool,
) {
    let clean = op.strip_prefix("vvault.").unwrap_or(op);
    let feature = matches!(
        clean,
        "search.window"
            | "ai.describe_batch"
            | "ai.organize_batch"
            | "snapshot.export"
            | "clipboard.ingest_smart"
            | "eagle.port"
    );
    if !feature && elapsed_ms <= 250 {
        return;
    }
    let config = load_config(paths);
    if config.mode == PrivacyMode::Off {
        return;
    }
    if success && config.categories.feature_usage {
        match clean {
            "search.window" => counters.searches += 1,
            "ai.describe_batch" => counters.ai_describes += 1,
            "ai.organize_batch" => counters.ai_organizes += 1,
            "snapshot.export" => counters.snapshot_exports += 1,
            "clipboard.ingest_smart" => counters.clipboard_ingests += 1,
            "eagle.port" => counters.eagle_ports += 1,
            _ => {}
        }
    }
    if elapsed_ms > 250 && config.categories.reliability {
        counters.slow_operations += 1;
    }
}

pub fn record_launch(paths: &PrivacyPaths, counters: &mut PrivacyCounters) {
    let config = load_config(paths);
    if config.mode != PrivacyMode::Off && config.categories.feature_usage {
        counters.launches += 1;
    }
}

pub fn record_crash(paths: &PrivacyPaths, counters: &mut PrivacyCounters) {
    let config = load_config(paths);
    if config.mode != PrivacyMode::Off && config.categories.reliability {
        counters.crash_reports += 1;
    }
}

fn collector_endpoint(
    endpoint: Option<&str>,
    debug_build: bool,
    nightly: bool,
) -> Option<String> {
    if debug_build || nightly {
        return None;
    }
    let endpoint = endpoint?.trim();
    if endpoint.is_empty() {
        return None;
    }
    let url = reqwest::Url::parse(endpoint).ok()?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    Some(endpoint.to_string())
}

pub fn collector_available() -> bool {
    collector_endpoint(
        option_env!("VVAULT_ANALYTICS_ENDPOINT"),
        cfg!(debug_assertions),
        cfg!(feature = "nightly"),
    )
    .is_some()
}

fn post_json(endpoint: &str, payload: &str) -> Result<bool, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("VisionaryVault-Analytics/1")
        .build()
        .map_err(|err| err.to_string())?;
    let response = client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .body(payload.to_string())
        .send()
        .map_err(|err| err.to_string())?;
    Ok(response.status().is_success())
}

pub fn send_pending_with<F>(
    paths: &PrivacyPaths,
    ids: Option<&[String]>,
    endpoint: &str,
    mut post: F,
) -> Result<Value, CoreError>
where
    F: FnMut(&str, &str) -> Result<bool, String>,
{
    let config = load_config(paths);
    if config.mode == PrivacyMode::Off {
        return Err(CoreError::Validation(
            "privacy sharing is off; enable a mode before sending".into(),
        ));
    }
    if !config.categories.any_enabled() {
        return Err(CoreError::Validation(
            "enable at least one category before sending".into(),
        ));
    }
    if endpoint.trim().is_empty() {
        return Err(CoreError::Validation(
            "no analytics collector endpoint is available".into(),
        ));
    }
    let mut sent = 0usize;
    let mut failed = 0usize;
    let mut errors = Vec::new();
    let all_files = queue_files(paths)?;
    for path in &all_files {
        let id = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("");
        if let Some(selected) = ids {
            if !selected.iter().any(|wanted| wanted == id) {
                continue;
            }
        }
        let raw = match fs::read_to_string(path) {
            Ok(raw) if valid_queue_id(id) && validate_payload(&raw) => raw,
            _ => {
                failed += 1;
                errors.push(format!("queue item '{id}' failed validation"));
                continue;
            }
        };
        match post(endpoint, &raw) {
            Ok(true) => {
                let _ = fs::remove_file(path);
                sent += 1;
            }
            Ok(false) => {
                failed += 1;
                errors.push(format!("queue item '{id}' was rejected by the collector"));
            }
            Err(err) => {
                failed += 1;
                errors.push(format!("queue item '{id}' was not sent: {err}"));
            }
        }
    }
    let (remaining, _) = queue_summary(paths)?;
    Ok(json!({
        "sent": sent,
        "failed": failed,
        "remaining": remaining,
        "errors": errors,
    }))
}

pub fn send_pending(paths: &PrivacyPaths, ids: Option<&[String]>) -> Result<Value, CoreError> {
    let endpoint = collector_endpoint(
        option_env!("VVAULT_ANALYTICS_ENDPOINT"),
        cfg!(debug_assertions),
        cfg!(feature = "nightly"),
    )
    .ok_or_else(|| {
        CoreError::Validation(
            "this build has no release-configured analytics collector".into(),
        )
    })?;
    send_pending_with(paths, ids, &endpoint, post_json)
}

pub fn automatic_tick(
    paths: &PrivacyPaths,
    counters: &mut PrivacyCounters,
    now: DateTime<Utc>,
) -> Result<Value, CoreError> {
    let config = load_config(paths);
    if config.mode != PrivacyMode::Automatic {
        return Ok(json!({ "skipped": true, "reason": "not_automatic" }));
    }
    if !collector_available() {
        return Ok(json!({
            "skipped": true,
            "reason": "collector_not_configured",
        }));
    }
    let state = load_state(paths);
    let due = state
        .last_capture_at
        .as_deref()
        .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
        .map(|last| last.with_timezone(&Utc) + ChronoDuration::hours(24) <= now)
        .unwrap_or(true);
    let mut captured = 0usize;
    if due && config.categories.any_enabled() {
        capture(paths, counters, now)?;
        captured = 1;
    }
    let send = send_pending(paths, None)?;
    Ok(json!({
        "skipped": false,
        "captured": captured,
        "send": send,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collector_requires_release_https_without_embedded_userinfo() {
        assert!(collector_endpoint(Some("https://collector.example/v1"), false, false).is_some());
        assert!(collector_endpoint(Some("http://collector.example/v1"), false, false).is_none());
        assert!(collector_endpoint(Some("https://user:pass@collector.example/v1"), false, false).is_none());
        assert!(collector_endpoint(Some("https://collector.example/v1"), true, false).is_none());
        assert!(collector_endpoint(Some("https://collector.example/v1"), false, true).is_none());
        assert!(collector_endpoint(None, false, false).is_none());
    }
}
