use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde_json::{json, Value};

const APP_DIR_NAME: &str = "StudioEaZY.VisionaryVault";
const LEGACY_KEYRING_SERVICE: &str = "vvault.ai";

/// The build channel is decided at compile time so release and nightly never share secrets.
pub fn channel() -> &'static str {
    if cfg!(feature = "nightly") {
        "nightly"
    } else {
        "release"
    }
}

pub fn keyring_service() -> &'static str {
    if cfg!(feature = "nightly") {
        "vvault.ai.nightly"
    } else {
        "vvault.ai.release"
    }
}

pub fn legacy_keyring_service() -> &'static str {
    LEGACY_KEYRING_SERVICE
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

fn is_cargo_test_binary() -> bool {
    std::env::current_exe()
        .ok()
        .is_some_and(|exe| exe.components().any(|part| part.as_os_str() == "deps"))
}

pub fn app_data_dir() -> PathBuf {
    if let Some(override_dir) = std::env::var_os("VVAULT_APP_DATA_DIR") {
        if !override_dir.is_empty() {
            return PathBuf::from(override_dir);
        }
    }
    if is_cargo_test_binary() {
        return std::env::temp_dir().join(format!(
            "vvault-test-appdata-{}-{}",
            channel(),
            std::process::id()
        ));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        if !local.is_empty() {
            return PathBuf::from(local).join(APP_DIR_NAME).join(channel());
        }
    }
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg)
                .join("StudioEaZY")
                .join("VisionaryVault")
                .join(channel());
        }
    }
    if let Some(home) = home_dir() {
        return home
            .join(".local")
            .join("share")
            .join("StudioEaZY")
            .join("VisionaryVault")
            .join(channel());
    }
    std::env::temp_dir().join("StudioEaZY").join("VisionaryVault").join(channel())
}

fn app_subdir(name: &str) -> PathBuf {
    ensure_app_data_ready();
    app_data_dir().join(name)
}

pub fn config_dir() -> PathBuf {
    app_subdir("config")
}

pub fn logs_dir() -> PathBuf {
    app_subdir("logs")
}

pub fn models_dir() -> PathBuf {
    app_subdir("models")
}

pub fn ghost_vault_dir() -> PathBuf {
    app_subdir("ghost_eagle_preview")
}

fn legacy_app_roots() -> Vec<PathBuf> {
    if let Some(override_dir) = std::env::var_os("VVAULT_LEGACY_APP_DATA_DIR") {
        if !override_dir.is_empty() {
            return vec![PathBuf::from(override_dir)];
        }
    }
    // Isolated test app-data overrides must never touch the real legacy directory.
    if std::env::var_os("VVAULT_APP_DATA_DIR").is_some_and(|value| !value.is_empty()) {
        return Vec::new();
    }
    if is_cargo_test_binary() {
        return Vec::new();
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        if !local.is_empty() {
            return vec![PathBuf::from(local).join("vVault")];
        }
    }
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
        if !xdg.is_empty() {
            return vec![PathBuf::from(xdg).join("vvault")];
        }
    }
    home_dir()
        .map(|home| vec![home.join(".vvault")])
        .unwrap_or_default()
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if ty.is_file() {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

fn move_legacy_dir(src: &Path, dst: &Path) -> Result<bool, String> {
    if !src.is_dir() || dst.exists() {
        return Ok(false);
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    if fs::rename(src, dst).is_ok() {
        return Ok(true);
    }
    copy_dir_recursive(src, dst).map_err(|err| err.to_string())?;
    fs::remove_dir_all(src).map_err(|err| err.to_string())?;
    Ok(true)
}

/// Moves known legacy app-data folders into the canonical channel directory.
///
/// Vault directories in Documents/AppData are deliberately never touched. If a
/// destination already exists, the legacy source is left intact for manual cleanup.
pub fn migrate_legacy_app_data() -> Value {
    let mut moved: Vec<String> = Vec::new();
    let mut skipped: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut removed_roots: Vec<String> = Vec::new();
    let dest = app_data_dir();
    for root in legacy_app_roots() {
        if root == dest || !root.is_dir() {
            continue;
        }
        for (name, target_name) in [
            ("models", "models"),
            ("logs", "logs"),
            ("ghost_eagle_preview", "ghost_eagle_preview"),
        ] {
            let src = root.join(name);
            if !src.exists() {
                continue;
            }
            let dst = dest.join(target_name);
            if dst.exists() {
                skipped.push(src.to_string_lossy().to_string());
                continue;
            }
            match move_legacy_dir(&src, &dst) {
                Ok(true) => moved.push(src.to_string_lossy().to_string()),
                Ok(false) => {}
                Err(err) => errors.push(format!("{}: {err}", src.display())),
            }
        }
        let empty = fs::read_dir(&root)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false);
        if empty && fs::remove_dir(&root).is_ok() {
            removed_roots.push(root.to_string_lossy().to_string());
        }
    }
    json!({
        "app_data_dir": dest.to_string_lossy(),
        "channel": channel(),
        "moved": moved,
        "skipped_existing": skipped,
        "removed_empty_legacy_roots": removed_roots,
        "errors": errors,
    })
}

static APP_READY: OnceLock<()> = OnceLock::new();

/// One-time startup preparation: migrate legacy models/logs/cache and create app folders.
pub fn ensure_app_data_ready() {
    APP_READY.get_or_init(|| {
        let isolated = std::env::var_os("VVAULT_APP_DATA_DIR").is_some_and(|v| !v.is_empty());
        let explicit_legacy =
            std::env::var_os("VVAULT_LEGACY_APP_DATA_DIR").is_some_and(|v| !v.is_empty());
        if !isolated || explicit_legacy {
            let report = migrate_legacy_app_data();
            if let Some(items) = report.get("errors").and_then(Value::as_array) {
                for err in items {
                    eprintln!("vvault app-data migration: {err}");
                }
            }
        }
        let base = app_data_dir();
        for name in ["config", "logs", "models", "ghost_eagle_preview"] {
            let _ = fs::create_dir_all(base.join(name));
        }
    });
}
