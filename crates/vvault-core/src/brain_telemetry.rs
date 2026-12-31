use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Value};

const MAX_EVENTS: usize = 30;
const NOTIFY_THROTTLE_MS: u64 = 250;

pub type StatusNotifier = Arc<dyn Fn() + Send + Sync>;

static STATE: OnceLock<Mutex<BrainTelemetryState>> = OnceLock::new();
static NOTIFIER: OnceLock<Mutex<Option<StatusNotifier>>> = OnceLock::new();
static LAST_NOTIFY_MS: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize)]
pub struct IdleWorkerTelemetry {
    pub state: String,
    pub vault_dir: Option<String>,
    pub stage: Option<String>,
    pub tool: Option<String>,
    pub current_entry_id: Option<i64>,
    pub current_label: Option<String>,
    pub processed_session: u64,
    pub failed_session: u64,
    pub avail_ram_mb: u64,
    pub ram_gate_mb: u64,
    pub idle_for_secs: u64,
    pub idle_gate_secs: u64,
    pub heavy_dirty: bool,
    pub enrichment_dirty: bool,
    pub last_heartbeat_unix: u64,
    pub last_item_ms: u64,
    pub last_error: Option<String>,
}

impl Default for IdleWorkerTelemetry {
    fn default() -> Self {
        Self {
            state: "parked".to_string(),
            vault_dir: None,
            stage: None,
            tool: None,
            current_entry_id: None,
            current_label: None,
            processed_session: 0,
            failed_session: 0,
            avail_ram_mb: 0,
            ram_gate_mb: 256,
            idle_for_secs: 0,
            idle_gate_secs: 2,
            heavy_dirty: false,
            enrichment_dirty: false,
            last_heartbeat_unix: 0,
            last_item_ms: 0,
            last_error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct VisionWorkerTelemetry {
    pub state: String,
    pub vault_dir: Option<String>,
    pub generation: u64,
    pub child_pid: Option<u32>,
    pub tool: Option<String>,
    pub current_entry_id: Option<i64>,
    pub current_label: Option<String>,
    pub processed_session: u64,
    pub failed_session: u64,
    pub retry_attempt: u32,
    pub last_heartbeat_unix: u64,
    pub last_error: Option<String>,
    pub last_stderr: Option<String>,
}

impl Default for VisionWorkerTelemetry {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            vault_dir: None,
            generation: 0,
            child_pid: None,
            tool: Some("vvault.exe embed-worker --mode vision".to_string()),
            current_entry_id: None,
            current_label: None,
            processed_session: 0,
            failed_session: 0,
            retry_attempt: 0,
            last_heartbeat_unix: 0,
            last_error: None,
            last_stderr: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct BrainEventEntry {
    pub ts_ms: u64,
    pub worker: String,
    pub level: String,
    pub event: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default)]
struct BrainTelemetryState {
    idle: IdleWorkerTelemetry,
    vision: VisionWorkerTelemetry,
    events: VecDeque<BrainEventEntry>,
}

fn state_lock() -> &'static Mutex<BrainTelemetryState> {
    STATE.get_or_init(|| Mutex::new(BrainTelemetryState::default()))
}

fn notifier_lock() -> &'static Mutex<Option<StatusNotifier>> {
    NOTIFIER.get_or_init(|| Mutex::new(None))
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn set_status_notifier(cb: StatusNotifier) {
    if let Ok(mut g) = notifier_lock().lock() {
        *g = Some(cb);
    }
}

pub fn notify_status_changed(force: bool) {
    let now = now_epoch_ms();
    if !force {
        let prev = LAST_NOTIFY_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < NOTIFY_THROTTLE_MS {
            return;
        }
    }
    LAST_NOTIFY_MS.store(now, Ordering::Relaxed);
    let cb_opt = notifier_lock().lock().ok().and_then(|g| g.clone());
    if let Some(cb) = cb_opt {
        cb();
    }
}

pub fn update_idle<F: FnOnce(&mut IdleWorkerTelemetry)>(f: F, force_notify: bool) {
    if let Ok(mut g) = state_lock().lock() {
        f(&mut g.idle);
        g.idle.last_heartbeat_unix = now_unix_secs();
    }
    notify_status_changed(force_notify);
}

pub fn update_vision<F: FnOnce(&mut VisionWorkerTelemetry)>(f: F, force_notify: bool) {
    if let Ok(mut g) = state_lock().lock() {
        f(&mut g.vision);
        g.vision.last_heartbeat_unix = now_unix_secs();
    }
    notify_status_changed(force_notify);
}

pub fn record_event(worker: &str, level: &str, event: &str, detail: impl Into<String>) {
    let entry = BrainEventEntry {
        ts_ms: now_epoch_ms(),
        worker: worker.to_string(),
        level: level.to_string(),
        event: event.to_string(),
        detail: detail.into(),
    };
    if let Ok(mut g) = state_lock().lock() {
        if g.events.len() >= MAX_EVENTS {
            g.events.pop_front();
        }
        g.events.push_back(entry);
    }
    notify_status_changed(level == "error" || level == "warn");
}

pub fn reset_session_errors() {
    if let Ok(mut g) = state_lock().lock() {
        g.idle.last_error = None;
        if g.idle.state == "error" || g.idle.state == "backoff" {
            g.idle.state = "parked".to_string();
        }
        g.vision.last_error = None;
        g.vision.last_stderr = None;
        g.vision.retry_attempt = 0;
        if g.vision.state == "error" || g.vision.state == "recovering" {
            g.vision.state = "idle".to_string();
        }
    }
    notify_status_changed(true);
}

pub fn snapshot_json() -> Value {
    let snap = state_lock().lock().ok().map(|g| g.clone()).unwrap_or_default();
    let idle_active = snap.idle.state == "running";
    let vision_active = matches!(
        snap.vision.state.as_str(),
        "spawning" | "loading_onnx" | "embedding" | "recovering"
    );
    let active = idle_active || vision_active;

    let (summary_state, active_stage, active_tool, wait_reason) = if snap.idle.state == "error"
        || snap.vision.state == "error"
    {
        (
            "error",
            snap.idle.stage.clone(),
            if snap.vision.state == "error" {
                snap.vision.tool.clone()
            } else {
                snap.idle.tool.clone()
            },
            None,
        )
    } else if idle_active {
        (
            "running",
            snap.idle.stage.clone(),
            snap.idle.tool.clone(),
            None,
        )
    } else if vision_active {
        (
            "running",
            Some("semantic".to_string()),
            snap.vision.tool.clone(),
            None,
        )
    } else if snap.idle.state == "paused_by_vault" || snap.vision.state == "paused_by_vault" {
        ("paused", None, None, Some("paused".to_string()))
    } else if snap.idle.state == "waiting_ram" {
        (
            "waiting",
            snap.idle.stage.clone(),
            None,
            Some(format!("RAM {} / {} MB", snap.idle.avail_ram_mb, snap.idle.ram_gate_mb)),
        )
    } else if snap.idle.state == "waiting_scan" {
        ("waiting", None, None, Some("folder scan".to_string()))
    } else if snap.idle.state == "waiting_idle" {
        (
            "waiting",
            snap.idle.stage.clone(),
            None,
            Some(format!("idle {}s / {}s", snap.idle.idle_for_secs, snap.idle.idle_gate_secs)),
        )
    } else if snap.idle.state == "backoff" {
        (
            "waiting",
            snap.idle.stage.clone(),
            snap.idle.tool.clone(),
            Some("backoff".to_string()),
        )
    } else {
        ("idle", None, None, None)
    };

    let last_error = snap
        .vision
        .last_error
        .clone()
        .or_else(|| snap.idle.last_error.clone());

    let events: Vec<&BrainEventEntry> = snap.events.iter().collect();

    json!({
        "idle": snap.idle,
        "vision": snap.vision,
        "events": events,
        "summary": {
            "active": active,
            "state": summary_state,
            "active_stage": active_stage,
            "active_tool": active_tool,
            "wait_reason": wait_reason,
            "last_error": last_error,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn telemetry_ring_buffer_caps_and_snapshot_shape() {
        reset_session_errors();
        for i in 0..38 {
            record_event("idle", "info", "tick", format!("item {i}"));
        }
        update_idle(
            |s| {
                s.state = "running".to_string();
                s.stage = Some("visual_hash".to_string());
                s.tool = Some("pdq-hash".to_string());
                s.processed_session = 7;
            },
            false,
        );
        update_vision(
            |v| {
                v.state = "idle".to_string();
                v.generation = 3;
            },
            false,
        );

        let snap = snapshot_json();
        let events = snap["events"].as_array().expect("events array");
        assert!(events.len() <= MAX_EVENTS);
        assert_eq!(snap["idle"]["stage"], "visual_hash");
        assert_eq!(snap["idle"]["tool"], "pdq-hash");
        assert_eq!(snap["vision"]["generation"], 3);
        assert_eq!(snap["summary"]["active"], true);
        assert_eq!(snap["summary"]["state"], "running");
        assert_eq!(snap["summary"]["active_stage"], "visual_hash");
    }
}
