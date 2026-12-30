use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use rusqlite::params;
use serde_json::{json, Value};

use crate::db::VaultDb;
use crate::CoreError;

const SCHEDULER_SETTING: &str = "mass_deletion_scheduler_enabled";

fn canonical_vault_dir(vault_dir: &Path) -> PathBuf {
    fs::canonicalize(vault_dir).unwrap_or_else(|_| vault_dir.to_path_buf())
}

fn vault_hash(vault_dir: &Path) -> String {
    let canonical = canonical_vault_dir(vault_dir);
    let hash = blake3::hash(canonical.to_string_lossy().as_bytes());
    hash.to_hex().chars().take(12).collect()
}

fn task_name(hash: &str) -> String {
    format!("VisionaryVault-MassDeletionSweep-{hash}")
}

fn scheduler_dir() -> PathBuf {
    crate::app_paths::app_data_dir().join("scheduler")
}

fn script_path(hash: &str) -> PathBuf {
    scheduler_dir().join(format!("mass-deletion-sweep-{hash}.cmd"))
}

fn log_path(hash: &str) -> PathBuf {
    scheduler_dir().join(format!("mass-deletion-sweep-{hash}.log"))
}

fn dry_run() -> bool {
    std::env::var_os("VVAULT_SCHEDULER_DRY_RUN").is_some()
}

fn find_cli() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("VVAULT_CLI_PATH") {
        let path = PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    if let Ok(current) = std::env::current_exe() {
        if let Some(dir) = current.parent() {
            for name in ["vvault.exe", "vvault"] {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in ["vvault.exe", "vvault"] {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn quote_cmd_path(path: &Path) -> String {
    path.to_string_lossy().replace('"', "\"\"")
}

fn write_setting(vault: &VaultDb, key: &str, value: Value) -> Result<(), CoreError> {
    vault.writer.execute(
        "INSERT OR REPLACE INTO settings (key, value_json) VALUES (?1, ?2)",
        params![key, serde_json::to_string(&value)?],
    )?;
    Ok(())
}

fn run_schtasks(args: &[String]) -> Result<bool, CoreError> {
    if !cfg!(target_os = "windows") {
        return Err(CoreError::Validation(
            "Windows Task Scheduler is only available on Windows".into(),
        ));
    }
    if dry_run() {
        return Ok(true);
    }
    let output = Command::new("schtasks")
        .args(args)
        .output()
        .map_err(|err| CoreError::Validation(format!("could not run schtasks: {err}")))?;
    Ok(output.status.success())
}

pub fn set_enabled(vault: &mut VaultDb, enabled: bool) -> Result<Value, CoreError> {
    let canonical = canonical_vault_dir(&vault.vault_dir);
    let hash = vault_hash(&canonical);
    let task = task_name(&hash);
    let script = script_path(&hash);
    let log = log_path(&hash);

    if enabled {
        let cli = find_cli().ok_or_else(|| {
            CoreError::Validation(
                "the vvault CLI was not found next to the app or on PATH; install it to enable the scheduled sweep".into(),
            )
        })?;
        fs::create_dir_all(scheduler_dir())?;
        let script_body = format!(
            "@echo off\r\nsetlocal\r\n\"{}\" --vault \"{}\" call root.scan \"{{}}\" >> \"{}\" 2>&1\r\nendlocal\r\n",
            quote_cmd_path(&cli),
            quote_cmd_path(&canonical),
            quote_cmd_path(&log)
        );
        fs::write(&script, script_body.as_bytes())?;
        let task_command = format!("cmd.exe /c \"{}\"", quote_cmd_path(&script));
        let created = match run_schtasks(&[
            "/Create".into(),
            "/TN".into(),
            task.clone(),
            "/TR".into(),
            task_command,
            "/SC".into(),
            "DAILY".into(),
            "/ST".into(),
            "03:00".into(),
            "/F".into(),
        ]) {
            Ok(created) => created,
            Err(err) => {
                let _ = fs::remove_file(&script);
                return Err(err);
            }
        };
        if !created {
            let _ = fs::remove_file(&script);
            return Err(CoreError::Validation(
                "schtasks could not create the mass-deletion sweep task".into(),
            ));
        }
        write_setting(vault, SCHEDULER_SETTING, json!(true))?;
        Ok(json!({
            "enabled": true,
            "supported": cfg!(target_os = "windows"),
            "task_name": task,
            "script_path": script.to_string_lossy(),
            "log_path": log.to_string_lossy(),
            "cli_path": cli.to_string_lossy(),
            "schedule": "daily at 03:00",
            "dry_run": dry_run(),
            "never_auto_deletes": true,
        }))
    } else {
        let _ = run_schtasks(&[
            "/Delete".into(),
            "/TN".into(),
            task.clone(),
            "/F".into(),
        ]);
        if script.exists() {
            fs::remove_file(&script)?;
        }
        write_setting(vault, SCHEDULER_SETTING, json!(false))?;
        Ok(json!({
            "enabled": false,
            "supported": cfg!(target_os = "windows"),
            "task_name": task,
            "script_path": script.to_string_lossy(),
            "log_path": log.to_string_lossy(),
            "dry_run": dry_run(),
        }))
    }
}

pub fn remove_for_vault(vault_dir: &Path) -> Result<Value, CoreError> {
    let hash = vault_hash(vault_dir);
    let task = task_name(&hash);
    let script = script_path(&hash);
    let task_removed = run_schtasks(&[
        "/Delete".into(),
        "/TN".into(),
        task.clone(),
        "/F".into(),
    ])
    .unwrap_or(false);
    let script_removed = if script.exists() {
        fs::remove_file(&script).is_ok()
    } else {
        false
    };
    Ok(json!({
        "task_name": task,
        "task_removed": task_removed,
        "script_removed": script_removed,
    }))
}
