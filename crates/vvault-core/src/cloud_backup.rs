use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::cloud_hydration::detect_cloud_folder;
use crate::messages::SnapshotFormat;
use crate::CoreError;
use crate::VaultDb;

pub const CLOUD_BACKUP_DIR: &str = "VisionaryVault-Snapshots";
pub const CLOUD_BUNDLE_KIND: &str = "visionary_vault_cloud_snapshot";

fn sha256_file(path: &Path) -> Result<String, CoreError> {
    let bytes = fs::read(path)?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    Ok(format!("{:x}", hasher.finalize()))
}

fn vault_slug(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out.truncate(40);
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "vault".into()
    } else {
        out
    }
}

fn vault_scope(vault: &VaultDb) -> Result<PathBuf, CoreError> {
    let name = vault.vault_name()?;
    let canonical = fs::canonicalize(&vault.vault_dir).unwrap_or_else(|_| vault.vault_dir.clone());
    let hash = blake3::hash(canonical.to_string_lossy().as_bytes());
    Ok(PathBuf::from(format!(
        "{}-{}",
        vault_slug(&name),
        &hash.to_hex()[..10]
    )))
}

fn canonical_cloud_folder(folder: &str) -> Result<PathBuf, CoreError> {
    let path = Path::new(folder.trim());
    if folder.trim().is_empty() {
        return Err(CoreError::Validation("cloud backup folder is required".into()));
    }
    if !path.is_dir() {
        return Err(CoreError::Validation(format!(
            "cloud backup folder does not exist: {}",
            path.display()
        )));
    }
    Ok(fs::canonicalize(path)?)
}

pub fn create_cloud_snapshot(vault: &VaultDb, folder: &str) -> Result<Value, CoreError> {
    let cloud_folder = canonical_cloud_folder(folder)?;
    let backup_root = cloud_folder.join(CLOUD_BACKUP_DIR);
    let vault_root = backup_root.join(vault_scope(vault)?);
    fs::create_dir_all(&vault_root)?;

    let created_at = Utc::now();
    let timestamp = created_at.format("%Y%m%d-%H%M%S-%3f").to_string();
    let mut bundle_dir = vault_root.join(format!("snapshot-{timestamp}"));
    if bundle_dir.exists() {
        bundle_dir = vault_root.join(format!(
            "snapshot-{timestamp}-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..6]
        ));
    }
    fs::create_dir_all(&bundle_dir)?;

    let jsonl_path = bundle_dir.join("vault.jsonl");
    let turtle_path = bundle_dir.join("vault.ttl");
    let export_result = (|| -> Result<(), CoreError> {
        crate::snapshot::export_snapshot(
            vault,
            SnapshotFormat::Jsonl,
            Some(jsonl_path.to_string_lossy().as_ref()),
        )?;
        crate::snapshot::export_snapshot(
            vault,
            SnapshotFormat::Turtle,
            Some(turtle_path.to_string_lossy().as_ref()),
        )?;
        for path in [&jsonl_path, &turtle_path] {
            let size = fs::metadata(path)?.len();
            if size == 0 {
                return Err(CoreError::Validation(
                    "cloud snapshot export is empty".into(),
                ));
            }
        }
        Ok(())
    })();
    if let Err(err) = export_result {
        let _ = fs::remove_dir_all(&bundle_dir);
        return Err(err);
    }

    let mut files = Vec::new();
    let mut total_bytes = 0u64;
    for path in [&jsonl_path, &turtle_path] {
        let size = fs::metadata(path)?.len();
        total_bytes = total_bytes.saturating_add(size);
        files.push(json!({
            "path": path.file_name().and_then(|name| name.to_str()).unwrap_or("snapshot"),
            "size_bytes": size,
            "sha256": sha256_file(path)?,
        }));
    }

    let provider = detect_cloud_folder(&cloud_folder);
    let provider_id = provider.map(|p| p.id()).unwrap_or("local_folder");
    let provider_label = provider.map(|p| p.label()).unwrap_or("Local folder");
    let transfer_message = if provider.is_some() {
        format!(
            "Snapshot written to the {provider_label} folder. Upload timing is controlled by {provider_label} or its sync client; Visionary Vault cannot confirm when the upload finishes."
        )
    } else {
        "Snapshot written to the selected local folder. Sync or copy it to your provider to create an offsite backup.".into()
    };
    let transfer = json!({
        "written": true,
        "upload_confirmed": false,
        "provider": provider_id,
        "provider_label": provider_label,
        "message": transfer_message,
    });
    let manifest = json!({
        "schema": 1,
        "kind": CLOUD_BUNDLE_KIND,
        "created_at": created_at.to_rfc3339(),
        "vault_name": vault.vault_name()?,
        "source_vault_dir": vault.vault_dir.to_string_lossy(),
        "bundle_dir": bundle_dir.to_string_lossy(),
        "provider": provider_id,
        "provider_label": provider_label,
        "files": files,
        "total_bytes": total_bytes,
        "transfer": transfer,
        "redaction": "Secrets are redacted by the snapshot exporter. Monitored originals are not copied.",
        "restore_notes": "Use Restore in Settings to preview and import vault.jsonl. Replace mode removes vault content not present in the snapshot.",
    });
    let manifest_path = bundle_dir.join("manifest.json");
    fs::write(&manifest_path, serde_json::to_string_pretty(&manifest)?)?;

    Ok(json!({
        "bundle_dir": bundle_dir.to_string_lossy(),
        "manifest_path": manifest_path.to_string_lossy(),
        "restore_path": jsonl_path.to_string_lossy(),
        "vault_name": vault.vault_name()?,
        "created_at": created_at.to_rfc3339(),
        "provider": provider_id,
        "provider_label": provider_label,
        "files": files,
        "total_bytes": total_bytes,
        "transfer": transfer,
        "backup_root": backup_root.to_string_lossy(),
    }))
}

pub fn list_cloud_snapshots(folder: &str) -> Result<Value, CoreError> {
    let cloud_folder = canonical_cloud_folder(folder)?;
    let backup_root = cloud_folder.join(CLOUD_BACKUP_DIR);
    let mut bundles: Vec<Value> = Vec::new();
    if backup_root.is_dir() {
        for scope_entry in fs::read_dir(&backup_root)? {
            let scope_dir = scope_entry?.path();
            if !scope_dir.is_dir() {
                continue;
            }
            for bundle_entry in fs::read_dir(&scope_dir)? {
                let bundle_dir = bundle_entry?.path();
                if !bundle_dir.is_dir() {
                    continue;
                }
                let manifest_path = bundle_dir.join("manifest.json");
                let restore_path = bundle_dir.join("vault.jsonl");
                if !manifest_path.is_file() || !restore_path.is_file() {
                    continue;
                }
                let Ok(raw) = fs::read_to_string(&manifest_path) else {
                    continue;
                };
                let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                if manifest.get("kind").and_then(Value::as_str) != Some(CLOUD_BUNDLE_KIND) {
                    continue;
                }
                bundles.push(json!({
                    "bundle_dir": bundle_dir.to_string_lossy(),
                    "manifest_path": manifest_path.to_string_lossy(),
                    "restore_path": restore_path.to_string_lossy(),
                    "created_at": manifest.get("created_at").and_then(Value::as_str).unwrap_or_default(),
                    "vault_name": manifest.get("vault_name").and_then(Value::as_str).unwrap_or_default(),
                    "provider": manifest.get("provider").and_then(Value::as_str).unwrap_or("local_folder"),
                    "provider_label": manifest.get("provider_label").and_then(Value::as_str).unwrap_or("Local folder"),
                    "files": manifest.get("files").cloned().unwrap_or_else(|| json!([])),
                    "total_bytes": manifest.get("total_bytes").and_then(Value::as_u64).unwrap_or(0),
                    "transfer": manifest.get("transfer").cloned().unwrap_or(Value::Null),
                }));
            }
        }
    }
    bundles.sort_by(|a, b| {
        b.get("created_at")
            .and_then(Value::as_str)
            .cmp(&a.get("created_at").and_then(Value::as_str))
    });
    Ok(json!({
        "folder": cloud_folder.to_string_lossy(),
        "backup_root": backup_root.to_string_lossy(),
        "count": bundles.len(),
        "bundles": bundles,
    }))
}

#[cfg(test)]
mod tests {
    use super::vault_slug;

    #[test]
    fn vault_slugs_are_safe_for_folder_names() {
        assert_eq!(vault_slug("Studio / Client: Nightly"), "studio-client-nightly");
        assert_eq!(vault_slug("***"), "vault");
    }
}
