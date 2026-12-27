use std::fs::File;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Command;

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::CoreError;

const GITHUB_RELEASES_URL: &str =
    "https://api.github.com/repos/StudioEaZY/Visionary-Vault/releases";

/// Detects whether the current Windows process is running inside an MSIX / Microsoft Store package.
/// Uses dynamic `GetProcAddress` against `kernel32.dll` so zero extra `windows` crate features are required.
#[cfg(windows)]
pub fn is_msix_packaged() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentPackageFullName(
            package_full_name_length: *mut u32,
            package_full_name: *mut u16,
        ) -> i32;
    }
    const ERROR_SUCCESS: i32 = 0;
    const ERROR_INSUFFICIENT_BUFFER: i32 = 122;

    let mut len: u32 = 0;
    let rc = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    rc == ERROR_SUCCESS || rc == ERROR_INSUFFICIENT_BUFFER
}

#[cfg(not(windows))]
pub fn is_msix_packaged() -> bool {
    false
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64, bool, String) {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, pre) = match trimmed.split_once('-') {
        Some((c, p)) => (c, p.to_string()),
        None => (trimmed, String::new()),
    };
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch, !pre.is_empty(), pre)
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let (lmaj, lmin, lpat, lpre, lpre_s) = parse_semver_tuple(latest);
    let (cmaj, cmin, cpat, cpre, cpre_s) = parse_semver_tuple(current);
    match (lmaj, lmin, lpat).cmp(&(cmaj, cmin, cpat)) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        std::cmp::Ordering::Equal => match (lpre, cpre) {
            (false, true) => true,
            (true, false) => false,
            (true, true) => lpre_s > cpre_s,
            (false, false) => false,
        },
    }
}

pub fn check_github_update(
    current_version: &str,
    include_prerelease: bool,
) -> Result<Value, CoreError> {
    if is_msix_packaged() {
        return Ok(json!({
            "channel": "ms_store",
            "is_msix": true,
            "update_available": false,
            "current_version": current_version,
            "latest_version": current_version,
            "update_url": "ms-windows-store://downloadsandupdates",
            "release_notes": "Managed by Microsoft Store. Open the Store updates page to check for newer builds.",
        }));
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(format!("VisionaryVault/{current_version}"))
        .build()
        .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;

    let resp = client
        .get(GITHUB_RELEASES_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .map_err(|e| CoreError::Io(std::io::Error::other(format!("update check failed: {e}"))))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(CoreError::Io(std::io::Error::other(format!(
            "GitHub Releases returned HTTP {status}"
        ))));
    }
    let releases: Vec<Value> = resp
        .json()
        .map_err(|e| CoreError::Validation(format!("invalid release feed JSON: {e}")))?;

    let candidate = releases.into_iter().find(|rel| {
        let draft = rel.get("draft").and_then(Value::as_bool).unwrap_or(false);
        if draft {
            return false;
        }
        let pre = rel
            .get("prerelease")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        !pre || include_prerelease
    });

    let Some(rel) = candidate else {
        return Ok(json!({
            "channel": "github",
            "is_msix": false,
            "update_available": false,
            "current_version": current_version,
            "latest_version": current_version,
            "release_notes": "No matching releases published yet.",
            "html_url": "https://github.com/StudioEaZY/Visionary-Vault/releases",
        }));
    };

    let tag = rel
        .get("tag_name")
        .and_then(Value::as_str)
        .unwrap_or(current_version);
    let latest_version = tag.trim_start_matches(['v', 'V']);
    let is_prerelease = rel
        .get("prerelease")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let release_notes = rel
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let html_url = rel
        .get("html_url")
        .and_then(Value::as_str)
        .unwrap_or("https://github.com/StudioEaZY/Visionary-Vault/releases")
        .to_string();

    let mut download_url: Option<String> = None;
    let mut sha256_url: Option<String> = None;
    if let Some(assets) = rel.get("assets").and_then(Value::as_array) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            let url = asset
                .get("browser_download_url")
                .and_then(Value::as_str)
                .map(String::from);
            if name.ends_with(".exe")
                && (name.contains("setup") || name.contains("vvault") || name.contains("visionary"))
                && download_url.is_none()
            {
                download_url = url.clone();
            } else if name.ends_with(".sha256") && sha256_url.is_none() {
                sha256_url = url.clone();
            }
        }
    }

    let update_available = is_newer_version(latest_version, current_version);
    Ok(json!({
        "channel": "github",
        "is_msix": false,
        "update_available": update_available,
        "current_version": current_version,
        "latest_version": latest_version,
        "tag_name": tag,
        "is_prerelease": is_prerelease,
        "release_notes": release_notes,
        "html_url": html_url,
        "download_url": download_url,
        "sha256_url": sha256_url,
    }))
}

pub fn download_and_launch_installer(
    download_url: &str,
    expected_sha256: Option<&str>,
) -> Result<Value, CoreError> {
    if !download_url.starts_with("https://") {
        return Err(CoreError::Validation(
            "update installer URL must use https://".into(),
        ));
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .user_agent("VisionaryVault-Updater/0.1.0")
        .build()
        .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;

    let mut resp = client
        .get(download_url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| {
            CoreError::Io(std::io::Error::other(format!(
                "installer download failed: {e}"
            )))
        })?;

    let dest: PathBuf = std::env::temp_dir().join("vvault-update-installer.exe");
    let mut out = File::create(&dest)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    let mut total_bytes = 0u64;
    loop {
        let n = resp
            .read(&mut buf)
            .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])?;
        hasher.update(&buf[..n]);
        total_bytes += n as u64;
    }
    out.flush()?;
    drop(out);

    let actual_sha = format!("{:x}", hasher.finalize());
    if let Some(expected_raw) = expected_sha256 {
        let expected_clean = expected_raw
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if !expected_clean.is_empty() && expected_clean != actual_sha {
            let _ = std::fs::remove_file(&dest);
            return Err(CoreError::Validation(format!(
                "SHA-256 mismatch: expected {expected_clean}, got {actual_sha}"
            )));
        }
    }

    Command::new(&dest)
        .spawn()
        .map_err(|e| CoreError::Io(std::io::Error::other(format!("failed to launch installer: {e}"))))?;

    Ok(json!({
        "launched": true,
        "path": dest.to_string_lossy(),
        "bytes": total_bytes,
        "sha256": actual_sha,
    }))
}
