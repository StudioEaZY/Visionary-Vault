use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

use crate::db::VaultDb;
use crate::fs_engine::is_cloud_placeholder;
use crate::CoreError;

pub const DEFAULT_HYDRATION_TIMEOUT_SECS: u64 = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloudProvider {
    OneDrive,
    Dropbox,
    GoogleDrive,
    ICloud,
    Box,
    Generic,
}

impl CloudProvider {
    pub fn id(self) -> &'static str {
        match self {
            Self::OneDrive => "onedrive",
            Self::Dropbox => "dropbox",
            Self::GoogleDrive => "google_drive",
            Self::ICloud => "icloud",
            Self::Box => "box",
            Self::Generic => "generic",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::OneDrive => "OneDrive",
            Self::Dropbox => "Dropbox",
            Self::GoogleDrive => "Google Drive",
            Self::ICloud => "iCloud Drive",
            Self::Box => "Box",
            Self::Generic => "Cloud storage",
        }
    }

    pub fn from_id(id: &str) -> Option<Self> {
        match id {
            "onedrive" => Some(Self::OneDrive),
            "dropbox" => Some(Self::Dropbox),
            "google_drive" => Some(Self::GoogleDrive),
            "icloud" => Some(Self::ICloud),
            "box" => Some(Self::Box),
            "generic" => Some(Self::Generic),
            _ => None,
        }
    }
}

pub fn detect_provider(path: &Path) -> CloudProvider {
    let normalized = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let components: Vec<&str> = normalized.split('/').collect();
    let any_component = |needle: &str| components.iter().any(|part| part.contains(needle));
    if any_component("onedrive") || any_component("one drive") {
        CloudProvider::OneDrive
    } else if any_component("dropbox") {
        CloudProvider::Dropbox
    } else if any_component("google drive")
        || any_component("googledrive")
        || any_component("googledrvfs")
        || any_component("my drive")
        || any_component("shared drives")
    {
        CloudProvider::GoogleDrive
    } else if any_component("icloud")
        || any_component("mobile documents")
        || any_component("com~apple~clouddocs")
    {
        CloudProvider::ICloud
    } else if components.iter().any(|part| {
        *part == "box" || part.starts_with("box sync") || part.starts_with("box drive")
    }) {
        CloudProvider::Box
    } else {
        CloudProvider::Generic
    }
}

/// Detects a cloud-synced root without marking ordinary local folders as cloud.
/// Known providers are matched by path; generic providers need a recognizable sync/cloud
/// component such as "Cloud", "MEGA", "pCloud" or "Nextcloud".
pub fn detect_cloud_folder(path: &Path) -> Option<CloudProvider> {
    let provider = detect_provider(path);
    if provider != CloudProvider::Generic {
        return Some(provider);
    }
    let normalized = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    let markers = [
        "cloud",
        "sync",
        "mega",
        "pcloud",
        "nextcloud",
        "seafile",
        "sharepoint",
        "resilio",
        "syncthing",
    ];
    normalized
        .split('/')
        .any(|part| markers.iter().any(|marker| part.contains(marker)))
        .then_some(CloudProvider::Generic)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HydrateOutcome {
    AlreadyLocal,
    Hydrated,
    TimedOut,
    Offline,
}

impl HydrateOutcome {
    pub fn is_available(self) -> bool {
        matches!(self, Self::AlreadyLocal | Self::Hydrated)
    }
}

fn run_with_timeout<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
    timeout: Duration,
) -> Option<T> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(work());
    });
    rx.recv_timeout(timeout).ok()
}

fn probe_hydration(path: PathBuf) -> Result<(), String> {
    let mut file = File::open(&path).map_err(|err| err.to_string())?;
    let mut first_byte = [0u8; 1];
    file.read(&mut first_byte)
        .map(|_| ())
        .map_err(|err| err.to_string())
}

pub fn hydrate_path_with_timeout(
    path: &Path,
    timeout: Duration,
) -> Result<HydrateOutcome, CoreError> {
    let meta = fs::metadata(path)
        .map_err(|err| CoreError::NotFound(format!("source file unavailable: {err}")))?;
    if !is_cloud_placeholder(&meta) {
        return Ok(HydrateOutcome::AlreadyLocal);
    }
    let path_owned = path.to_path_buf();
    match run_with_timeout(move || probe_hydration(path_owned), timeout) {
        Some(Ok(())) => Ok(HydrateOutcome::Hydrated),
        Some(Err(_)) => Ok(HydrateOutcome::Offline),
        None => Ok(HydrateOutcome::TimedOut),
    }
}

pub fn hydrate_entry(vault: &mut VaultDb, entry_id: i64) -> Result<(Value, bool), CoreError> {
    let row: Option<(Option<String>, Option<String>, String, String)> = vault
        .reader
        .query_row(
            "SELECT r.abs_path, e.rel_path, COALESCE(e.link_status, ''), COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
             FROM entries e LEFT JOIN roots r ON r.id = e.root_id WHERE e.id = ?1",
            params![entry_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((root_abs, rel_path, link_status, thumb_key)) = row else {
        return Err(CoreError::NotFound(format!("entry {entry_id} not found")));
    };
    let (Some(root_abs), Some(rel_path)) = (root_abs, rel_path) else {
        return Err(CoreError::Validation(
            "entry has no source file to hydrate".into(),
        ));
    };
    let path = crate::storage::join_normalized_path(&root_abs, &rel_path);
    if !path.is_file() {
        return Err(CoreError::NotFound(format!(
            "source file unavailable: {}",
            path.display()
        )));
    }
    let provider = detect_provider(&path);
    let timeout_secs = DEFAULT_HYDRATION_TIMEOUT_SECS;
    let outcome = hydrate_path_with_timeout(&path, Duration::from_secs(timeout_secs))?;
    let cached_thumb = crate::storage::resolve_existing_thumb(&vault.vault_dir, &thumb_key).is_some();
    let available = outcome.is_available();
    let already_local = outcome == HydrateOutcome::AlreadyLocal;
    let timed_out = outcome == HydrateOutcome::TimedOut;
    let offline = outcome == HydrateOutcome::Offline;

    if available {
        vault.writer.execute(
            "UPDATE entries SET link_status = 'ok', original_missing_since = NULL WHERE id = ?1",
            params![entry_id],
        )?;
    }

    let message = if available {
        if already_local {
            format!("{} file is already available locally.", provider.label())
        } else {
            format!(
                "Downloaded from {}; the file is now available locally.",
                provider.label()
            )
        }
    } else if timed_out {
        format!(
            "{} did not finish downloading within {timeout_secs}s. Try again or open it in your OS.",
            provider.label()
        )
    } else {
        format!(
            "{} is offline. Reconnect, then try again. The cached preview remains available.",
            provider.label()
        )
    };

    Ok((
        json!({
            "entry_id": entry_id,
            "provider": provider.id(),
            "provider_label": provider.label(),
            "hydrated": available,
            "already_local": already_local,
            "offline": offline,
            "timed_out": timed_out,
            "link_status_before": link_status,
            "link_status": if available { "ok" } else { link_status.as_str() },
            "cached_thumb": cached_thumb,
            "timeout_secs": timeout_secs,
            "message": message,
        }),
        available,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn providers_are_detected_from_common_sync_paths() {
        let cases = [
            (r"C:\Users\a\OneDrive - Studio\media\a.jpg", CloudProvider::OneDrive),
            (r"C:\Users\a\Dropbox\Camera\a.jpg", CloudProvider::Dropbox),
            (r"G:\My Drive\Client\a.jpg", CloudProvider::GoogleDrive),
            (r"C:\Users\a\iCloudDrive\Photos\a.jpg", CloudProvider::ICloud),
            (r"C:\Users\a\Box\Client\a.jpg", CloudProvider::Box),
            (r"D:\Archive\a.jpg", CloudProvider::Generic),
        ];
        for (path, expected) in cases {
            assert_eq!(detect_provider(Path::new(path)), expected, "{path}");
        }
    }

    #[test]
    fn cloud_folders_require_a_known_provider_or_sync_marker() {
        assert_eq!(
            detect_cloud_folder(Path::new(r"C:\Users\a\OneDrive\media")),
            Some(CloudProvider::OneDrive)
        );
        assert_eq!(
            detect_cloud_folder(Path::new(r"D:\pCloud\archive")),
            Some(CloudProvider::Generic)
        );
        assert_eq!(
            detect_cloud_folder(Path::new(r"D:\Photos\archive")),
            None
        );
    }

    #[test]
    fn probe_timeout_is_reported_without_blocking_the_caller() {
        let result = run_with_timeout(
            || {
                thread::sleep(Duration::from_millis(80));
                7
            },
            Duration::from_millis(5),
        );
        assert_eq!(result, None);
    }
}
