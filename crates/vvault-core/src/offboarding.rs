use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::app_paths;
use crate::db::VaultDb;
use crate::messages::SnapshotFormat;
use crate::CoreError;

pub struct GoodbyeBundle {
    pub goodbye_dir: PathBuf,
    pub manifest_path: PathBuf,
    pub db_backup: PathBuf,
    pub jsonl_export: PathBuf,
    pub turtle_export: PathBuf,
    pub files: Vec<Value>,
    pub total_bytes: u64,
    pub keyring_accounts: Vec<String>,
}

fn slug_vault_name(name: &str) -> String {
    let slug: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() {
                ch.to_ascii_lowercase()
            } else if ch.is_whitespace() || ch == '-' || ch == '_' {
                '-'
            } else {
                '_'
            }
        })
        .collect();
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        "vault".to_string()
    } else {
        slug.to_string()
    }
}

fn goodbye_root() -> PathBuf {
    if let Some(override_dir) = std::env::var_os("VVAULT_GOODBYE_DIR") {
        if !override_dir.is_empty() {
            return PathBuf::from(override_dir);
        }
    }
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join("Desktop").join("vvault_goodbye")
}

fn unique_goodbye_dir(root: &Path, name: &str) -> Result<PathBuf, CoreError> {
    fs::create_dir_all(root)?;
    let base = format!("{}-{}", slug_vault_name(name), Utc::now().format("%Y%m%d-%H%M%S"));
    for suffix in 0..1000u32 {
        let candidate = if suffix == 0 {
            root.join(&base)
        } else {
            root.join(format!("{base}-{suffix}"))
        };
        if !candidate.exists() {
            fs::create_dir_all(&candidate)?;
            return Ok(candidate);
        }
    }
    Err(CoreError::Validation(
        "could not allocate a unique vvault_goodbye folder".into(),
    ))
}

fn copy_managed_dir(src: &Path, dst: &Path) -> Result<(), CoreError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_text = name.to_string_lossy();
        if name_text == "vault.sqlite" || name_text.starts_with("vault.sqlite-") {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_managed_dir(&from, &to)?;
        } else if file_type.is_file() {
            fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), CoreError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            collect_files(root, &path, out)?;
        } else if file_type.is_file() {
            if path.parent() == Some(root)
                && path.file_name().and_then(|name| name.to_str()) == Some("manifest.json")
            {
                continue;
            }
            out.push(path);
        }
    }
    Ok(())
}

fn relative_path(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn sha256_file(path: &Path) -> Result<String, CoreError> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn verify_sqlite_backup(path: &Path) -> Result<(), CoreError> {
    let conn = rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    let result: String = conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
    if result != "ok" {
        return Err(CoreError::Validation(format!(
            "SQLite goodbye backup failed integrity_check: {result}"
        )));
    }
    Ok(())
}

fn verify_manifest_files(manifest_path: &Path) -> Result<(), CoreError> {
    let root = manifest_path
        .parent()
        .ok_or_else(|| CoreError::Validation("manifest path has no parent".into()))?;
    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(manifest_path)?)?;
    let files = manifest
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| CoreError::Validation("goodbye manifest has no files list".into()))?;
    for file in files {
        let relative = file
            .get("path")
            .and_then(Value::as_str)
            .ok_or_else(|| CoreError::Validation("goodbye manifest file has no path".into()))?;
        let expected_size = file
            .get("size_bytes")
            .and_then(Value::as_u64)
            .ok_or_else(|| CoreError::Validation("goodbye manifest file has no size".into()))?;
        let expected_hash = file
            .get("sha256")
            .and_then(Value::as_str)
            .ok_or_else(|| CoreError::Validation("goodbye manifest file has no sha256".into()))?;
        let path = root.join(relative);
        let metadata = fs::metadata(&path).map_err(|err| {
            CoreError::Validation(format!(
                "goodbye file {} is missing: {err}",
                path.to_string_lossy()
            ))
        })?;
        if metadata.len() != expected_size {
            return Err(CoreError::Validation(format!(
                "goodbye file {} size changed before deletion",
                path.to_string_lossy()
            )));
        }
        if sha256_file(&path)? != expected_hash {
            return Err(CoreError::Validation(format!(
                "goodbye file {} checksum changed before deletion",
                path.to_string_lossy()
            )));
        }
    }
    Ok(())
}

fn keyring_accounts(vault: &VaultDb) -> Vec<String> {
    let Ok(config) = crate::app_config::load_or_migrate_ai_config(vault) else {
        return Vec::new();
    };
    let mut accounts = HashSet::new();
    if let Some(providers) = config.get("providers").and_then(Value::as_array) {
        for provider in providers {
            let provider_id = provider
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let key_ref = provider
                .get("api_key_ref")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            let account = if key_ref == "keyring" {
                provider_id
            } else if let Some(account) = key_ref.strip_prefix("keyring:") {
                account.trim()
            } else {
                ""
            };
            if !account.is_empty() {
                accounts.insert(account.to_string());
            }
        }
    }
    let mut result: Vec<String> = accounts.into_iter().collect();
    result.sort();
    result
}

fn table_count(vault: &VaultDb, table: &str) -> Result<i64, CoreError> {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    Ok(vault.reader.query_row(&sql, [], |row| row.get(0))?)
}

pub fn prepare_goodbye(vault: &VaultDb) -> Result<GoodbyeBundle, CoreError> {
    if !vault.vault_dir.join("vault.sqlite").is_file() {
        return Err(CoreError::NotFound(format!(
            "vault.sqlite not found in {}",
            vault.vault_dir.to_string_lossy()
        )));
    }
    let vault_name = vault.vault_name()?;
    let goodbye_dir = unique_goodbye_dir(&goodbye_root(), &vault_name)?;

    let db_backup = vault.backup(Some(&goodbye_dir))?;
    let jsonl_export = goodbye_dir.join("vault.jsonl");
    let turtle_export = goodbye_dir.join("vault.ttl");
    crate::snapshot::export_snapshot(
        vault,
        SnapshotFormat::Jsonl,
        Some(jsonl_export.to_string_lossy().as_ref()),
    )?;
    crate::snapshot::export_snapshot(
        vault,
        SnapshotFormat::Turtle,
        Some(turtle_export.to_string_lossy().as_ref()),
    )?;
    copy_managed_dir(
        &vault.vault_dir,
        &goodbye_dir.join("vault_data"),
    )?;
    fs::write(
        goodbye_dir.join("README.txt"),
        format!(
            "Visionary Vault goodbye bundle\n\
             Vault: {vault_name}\n\
             Source vault: {}\n\
             Created: {}\n\n\
             Contents:\n\
             - vault.jsonl and vault.ttl: portable metadata snapshots\n\
             - vault-*.sqlite: consistent SQLite backup\n\
             - vault_data/: managed vault files (thumbnails, snapshots, shadows, backups)\n\
             - manifest.json: file sizes and SHA-256 checksums\n\n\
             Restore: keep this folder, install Visionary Vault, then open the SQLite backup\n\
             or import vault.jsonl / vault.ttl from Settings. Originals in monitored folders\n\
             are never included in this bundle and are never deleted by permanent leave.\n",
            vault.vault_dir.to_string_lossy(),
            Utc::now().to_rfc3339(),
        ),
    )?;

    verify_sqlite_backup(&db_backup)?;
    if fs::metadata(&jsonl_export)?.len() == 0 || fs::metadata(&turtle_export)?.len() == 0 {
        return Err(CoreError::Validation(
            "goodbye snapshot export is empty".into(),
        ));
    }

    let mut paths = Vec::new();
    collect_files(&goodbye_dir, &goodbye_dir, &mut paths)?;
    paths.sort();
    let mut files = Vec::new();
    let mut total_bytes = 0u64;
    for path in &paths {
        let metadata = fs::metadata(path)?;
        let size = metadata.len();
        total_bytes = total_bytes.saturating_add(size);
        files.push(json!({
            "path": relative_path(&goodbye_dir, path),
            "size_bytes": size,
            "sha256": sha256_file(path)?,
        }));
    }

    let manifest_path = goodbye_dir.join("manifest.json");
    let manifest = json!({
        "schema": 1,
        "kind": "visionary_vault_goodbye",
        "created_at": Utc::now().to_rfc3339(),
        "vault_name": vault_name,
        "source_vault_dir": vault.vault_dir.to_string_lossy(),
        "goodbye_dir": goodbye_dir.to_string_lossy(),
        "verified": true,
        "files": files,
        "counts": {
            "entries": table_count(vault, "entries")?,
            "folders": table_count(vault, "folders")?,
            "tags": table_count(vault, "tags")?,
            "relations": table_count(vault, "relations")?,
            "annotations": table_count(vault, "entry_annotations")?,
            "smart_folders": table_count(vault, "smart_folders")?,
        },
        "restore_notes": "Originals in monitored folders are never included or deleted. Open the SQLite backup or import the JSONL/Turtle snapshot after reinstalling.",
    });
    fs::write(&manifest_path, serde_json::to_string_pretty(&manifest)?)?;
    verify_manifest_files(&manifest_path)?;

    Ok(GoodbyeBundle {
        goodbye_dir,
        manifest_path,
        db_backup,
        jsonl_export,
        turtle_export,
        files,
        total_bytes,
        keyring_accounts: keyring_accounts(vault),
    })
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
fn delete_keyring_account(account: &str) -> bool {
    let mut deleted = false;
    for service in [
        app_paths::keyring_service(),
        app_paths::legacy_keyring_service(),
    ] {
        if let Ok(entry) = keyring::Entry::new(service, account) {
            if entry.delete_credential().is_ok() {
                deleted = true;
            }
        }
    }
    deleted
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn delete_keyring_account(_account: &str) -> bool {
    false
}

fn safe_remove_dir(path: &Path) -> Result<bool, CoreError> {
    if !path.exists() {
        return Ok(false);
    }
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if canonical.parent().is_none() {
        return Err(CoreError::Validation(
            "refusing to remove a filesystem root".into(),
        ));
    }
    fs::remove_dir_all(&canonical)?;
    Ok(true)
}

pub fn finalize_leave(
    vault_dir: &Path,
    bundle: &GoodbyeBundle,
    purge_app_data: bool,
) -> Result<Value, CoreError> {
    if !bundle.manifest_path.is_file() {
        return Err(CoreError::Validation(
            "goodbye manifest is missing; refusing to remove vault data".into(),
        ));
    }
    verify_sqlite_backup(&bundle.db_backup)?;
    verify_manifest_files(&bundle.manifest_path)?;
    if !vault_dir.join("vault.sqlite").is_file() {
        return Err(CoreError::Validation(format!(
            "refusing to remove non-vault folder (vault.sqlite missing): {}",
            vault_dir.to_string_lossy()
        )));
    }

    let _ = crate::mass_deletion_scheduler::remove_for_vault(vault_dir);
    let removed_vault_dir = safe_remove_dir(vault_dir)?;
    let mut deleted_credentials = 0usize;
    let mut purge_errors: Vec<String> = Vec::new();
    let mut purged_app_data = false;
    if purge_app_data {
        for account in &bundle.keyring_accounts {
            if delete_keyring_account(account) {
                deleted_credentials += 1;
            }
        }
        let app_data = app_paths::app_data_dir();
        match safe_remove_dir(&app_data) {
            Ok(removed) => purged_app_data = removed,
            Err(err) => purge_errors.push(format!(
                "could not remove app data {}: {err}",
                app_data.to_string_lossy()
            )),
        }
    }

    Ok(json!({
        "left": true,
        "verified": true,
        "goodbye_dir": bundle.goodbye_dir.to_string_lossy(),
        "manifest_path": bundle.manifest_path.to_string_lossy(),
        "db_backup": bundle.db_backup.to_string_lossy(),
        "jsonl_export": bundle.jsonl_export.to_string_lossy(),
        "turtle_export": bundle.turtle_export.to_string_lossy(),
        "files": bundle.files,
        "total_bytes": bundle.total_bytes,
        "removed_vault_dir": removed_vault_dir,
        "purged_app_data": purged_app_data,
        "deleted_credentials": deleted_credentials,
        "purge_errors": purge_errors,
    }))
}
