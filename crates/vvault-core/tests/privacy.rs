use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{TimeZone, Utc};
use serde_json::Value;
use vvault_core::privacy::{
    automatic_tick, capture, clear_queue, dismiss_reminder, queue, record_crash, record_launch,
    record_operation, send_pending_with, set_config, status, PrivacyCategories, PrivacyCounters,
    PrivacyMode, PrivacyPaths,
};

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("{prefix}_{nanos}_{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn now() -> chrono::DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap()
}

fn enabled_all() -> PrivacyCategories {
    PrivacyCategories {
        app_info: true,
        feature_usage: true,
        reliability: true,
    }
}

#[test]
fn privacy_defaults_local_remind_and_corrupt_config_fails_closed_off() {
    let tmp = TempDir::new("vvault_privacy_default");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    let initial = status(&paths, &counters, now()).unwrap();
    assert_eq!(initial["mode"], "remind");
    assert_eq!(initial["categories"]["app_info"], true);
    assert_eq!(initial["categories"]["feature_usage"], true);
    assert_eq!(initial["categories"]["reliability"], true);
    assert_eq!(initial["queue_count"], 0);
    assert_eq!(initial["reminder_due"], false);
    assert_eq!(
        initial["collector_available"],
        serde_json::json!(vvault_core::privacy::collector_available())
    );
    // Default local Remind mode must never auto-send via automatic_tick.
    record_launch(&paths, &mut counters);
    let tick = automatic_tick(&paths, &mut counters, now() + chrono::Duration::days(40)).unwrap();
    assert_eq!(tick["skipped"], true);

    fs::create_dir_all(paths.config_file.parent().unwrap()).unwrap();
    fs::write(
        &paths.config_file,
        r#"{"schema":1,"mode":"manual","categories":{"app_info":true,"feature_usage":true,"reliability":true},"personal_path":"C:\\private"}"#,
    )
    .unwrap();
    let corrupt = status(&paths, &counters, now()).unwrap();
    assert_eq!(corrupt["mode"], "off");
    assert_eq!(corrupt["categories"]["feature_usage"], false);
}

#[test]
fn off_blocks_capture_and_sending() {
    let tmp = TempDir::new("vvault_privacy_off");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    set_config(&paths, &mut counters, PrivacyMode::Off, PrivacyCategories::default(), now()).unwrap();
    record_launch(&paths, &mut counters);
    assert!(capture(&paths, &mut counters, now()).is_err());
    let err = send_pending_with(&paths, None, "https://collector.invalid", |_, _| Ok(true))
        .expect_err("off mode must block sending");
    assert!(err.to_string().contains("off"));
    assert_eq!(counters.launches, 0);
    assert_eq!(queue(&paths).unwrap()["count"], 0);
}

#[test]
fn capture_builds_only_enabled_fixed_counters_and_sends_exact_queued_bytes() {
    let tmp = TempDir::new("vvault_privacy_capture");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    let only_usage = PrivacyCategories {
        app_info: false,
        feature_usage: true,
        reliability: false,
    };
    set_config(&paths, &mut counters, PrivacyMode::Manual, only_usage, now()).unwrap();
    record_launch(&paths, &mut counters);
    record_operation(&paths, &mut counters, "search.window", 5, true);
    record_operation(&paths, &mut counters, "ai.describe_batch", 9, true);
    record_operation(&paths, &mut counters, "snapshot.export", 9, false);
    record_operation(&paths, &mut counters, "unrelated.op", 300, true);
    assert_eq!(counters.launches, 1);
    assert_eq!(counters.searches, 1);
    assert_eq!(counters.ai_describes, 1);
    assert_eq!(counters.snapshot_exports, 0, "failed operations are not feature usage");
    assert_eq!(counters.slow_operations, 0, "disabled reliability category must not count");

    let captured = capture(&paths, &mut counters, now()).unwrap();
    assert_eq!(captured["id"].as_str().unwrap().len(), 32);
    let payload = captured["payload_json"].as_str().unwrap();
    let parsed: Value = serde_json::from_str(payload).unwrap();
    assert_eq!(parsed["schema"], 1);
    assert!(parsed["categories"].get("app_info").is_none());
    assert!(parsed["categories"].get("reliability").is_none());
    assert_eq!(parsed["categories"]["feature_usage"]["launches"], 1);
    assert_eq!(parsed["categories"]["feature_usage"]["searches"], 1);
    assert_eq!(parsed["categories"]["feature_usage"]["ai_describes"], 1);
    assert_eq!(parsed["categories"]["feature_usage"]["snapshot_exports"], 0);
    assert!(!payload.contains("C:\\"));
    assert_eq!(counters.launches, 0);

    let listed = queue(&paths).unwrap();
    assert_eq!(listed["count"], 1);
    assert_eq!(listed["items"][0]["id"], captured["id"]);
    assert_eq!(listed["items"][0]["payload_json"], payload);

    let mut sent_payloads = Vec::new();
    let summary = send_pending_with(
        &paths,
        None,
        "https://collector.example/v1",
        |endpoint, body| {
            assert_eq!(endpoint, "https://collector.example/v1");
            sent_payloads.push(body.to_string());
            Ok(true)
        },
    )
    .unwrap();
    assert_eq!(summary["sent"], 1);
    assert_eq!(summary["remaining"], 0);
    assert_eq!(sent_payloads, vec![payload.to_string()]);
    assert_eq!(queue(&paths).unwrap()["count"], 0);
}

#[test]
fn failed_send_retains_item_and_changing_config_clears_queue_and_counters() {
    let tmp = TempDir::new("vvault_privacy_retain");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    set_config(&paths, &mut counters, PrivacyMode::Manual, enabled_all(), now()).unwrap();
    record_launch(&paths, &mut counters);
    capture(&paths, &mut counters, now()).unwrap();
    let failed = send_pending_with(&paths, None, "https://collector.invalid", |_, _| {
        Err("offline".to_string())
    })
    .unwrap();
    assert_eq!(failed["sent"], 0);
    assert_eq!(failed["failed"], 1);
    assert_eq!(failed["remaining"], 1);
    assert_eq!(queue(&paths).unwrap()["count"], 1);

    record_launch(&paths, &mut counters);
    let narrowed = set_config(
        &paths,
        &mut counters,
        PrivacyMode::Remind,
        PrivacyCategories {
            app_info: true,
            feature_usage: false,
            reliability: false,
        },
        now(),
    )
    .unwrap();
    assert_eq!(narrowed["mode"], "remind");
    assert_eq!(narrowed["queue_count"], 0);
    assert_eq!(narrowed["uncaptured"]["launches"], 0);
    assert_eq!(queue(&paths).unwrap()["count"], 0);
}

#[test]
fn tampered_queue_items_are_never_listed_as_valid_or_sent() {
    let tmp = TempDir::new("vvault_privacy_tamper");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    set_config(&paths, &mut counters, PrivacyMode::Manual, enabled_all(), now()).unwrap();
    record_launch(&paths, &mut counters);
    let captured = capture(&paths, &mut counters, now()).unwrap();
    let id = captured["id"].as_str().unwrap();
    let path = paths.data_dir.join("queue").join(format!("{id}.json"));
    let raw = fs::read_to_string(&path).unwrap();
    let tampered = raw.replacen(
        "\"version\": \"0.5.0\"",
        "\"version\": \"0.5.0\", \"file_path\": \"C:/private/secret.txt\"",
        1,
    );
    fs::write(&path, tampered).unwrap();
    let listed = queue(&paths).unwrap();
    assert_eq!(listed["count"], 0);
    assert_eq!(listed["invalid_count"], 1);
    let summary = send_pending_with(&paths, None, "https://collector.invalid", |_, _| Ok(true))
        .unwrap();
    assert_eq!(summary["sent"], 0);
    assert_eq!(summary["failed"], 1);
    assert_eq!(summary["remaining"], 0);
}

#[test]
fn reminder_waits_for_activity_and_snoozes_for_a_month() {
    let tmp = TempDir::new("vvault_privacy_remind");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    set_config(&paths, &mut counters, PrivacyMode::Remind, enabled_all(), now()).unwrap();
    assert_eq!(status(&paths, &counters, now()).unwrap()["reminder_due"], false);
    record_launch(&paths, &mut counters);
    record_operation(&paths, &mut counters, "search.window", 1, true);
    assert_eq!(status(&paths, &counters, now()).unwrap()["reminder_due"], false);
    let week_later = now() + chrono::Duration::days(8);
    assert_eq!(status(&paths, &counters, week_later).unwrap()["reminder_due"], false);
    let month_later = now() + chrono::Duration::days(31);
    assert_eq!(status(&paths, &counters, month_later).unwrap()["reminder_due"], true);
    dismiss_reminder(&paths, &counters, month_later).unwrap();
    assert_eq!(status(&paths, &counters, month_later).unwrap()["reminder_due"], false);
    assert!(capture(&paths, &mut counters, month_later).is_ok());
    clear_queue(&paths).unwrap();
    record_crash(&paths, &mut counters);
    let next_month = month_later + chrono::Duration::days(31);
    assert_eq!(status(&paths, &counters, next_month).unwrap()["reminder_due"], true);
}

#[test]
fn automatic_mode_does_nothing_without_a_release_configured_collector() {
    if vvault_core::privacy::collector_available() {
        return;
    }
    let tmp = TempDir::new("vvault_privacy_auto");
    let paths = PrivacyPaths::for_root(&tmp.0);
    let mut counters = PrivacyCounters::default();
    set_config(&paths, &mut counters, PrivacyMode::Automatic, enabled_all(), now()).unwrap();
    record_launch(&paths, &mut counters);
    let tick = automatic_tick(&paths, &mut counters, now() + chrono::Duration::days(2)).unwrap();
    assert_eq!(tick["skipped"], true);
    assert_eq!(tick["reason"], "collector_not_configured");
    assert_eq!(queue(&paths).unwrap()["count"], 0);
    assert_eq!(counters.launches, 1, "unconfigured automatic mode must not consume counters");
    assert_eq!(
        send_pending_with(&paths, None, "https://collector.invalid", |_, _| Ok(true)).unwrap()["sent"],
        0
    );
}
