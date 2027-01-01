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
            // Dev nightly builds share the target release version (e.g. 0.5.5-dev vs 0.5.5),
            // so do not nag nightly testers to "update" to the same stable version.
            (false, true) => !cpre_s.starts_with("dev"),
            (true, false) => false,
            (true, true) => lpre_s > cpre_s,
            (false, false) => false,
        },
    }
}

fn releases_cache_path() -> PathBuf {
    crate::app_paths::app_data_dir().join("releases_cache.json")
}

fn save_releases_cache(val: &Value) {
    let path = releases_cache_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(raw) = serde_json::to_string_pretty(val) {
        let _ = std::fs::write(path, raw);
    }
}

fn load_releases_cache(current_version: &str, include_prerelease: bool) -> Option<Value> {
    let raw = std::fs::read_to_string(releases_cache_path()).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    let all_releases = val.get("releases").and_then(Value::as_array)?;
    let filtered: Vec<Value> = all_releases
        .iter()
        .filter(|r| include_prerelease || !r.get("prerelease").and_then(Value::as_bool).unwrap_or(false))
        .cloned()
        .collect();
    let best = pick_best_release(&filtered, include_prerelease);
    let latest_version = best
        .and_then(|r| r.get("tag_name").and_then(Value::as_str))
        .map(|s| s.trim_start_matches(['v', 'V']).to_string())
        .unwrap_or_else(|| current_version.to_string());
    let update_available = is_newer_version(&latest_version, current_version);
    Some(json!({
        "offline_cached": true,
        "synced_at": val.get("synced_at").cloned().unwrap_or(Value::Null),
        "current_version": current_version,
        "latest_version": latest_version,
        "update_available": update_available,
        "include_prerelease": include_prerelease,
        "is_msix": is_msix_packaged(),
        "releases": filtered,
        "total_cached": all_releases.len(),
    }))
}

/// Fetches the full GitHub releases feed (`per_page=50`), caches all non-draft releases locally
/// for offline viewing, and falls back to the cached copy when offline or rate-limited.
pub fn fetch_all_github_releases(
    current_version: &str,
    include_prerelease: bool,
) -> Result<Value, CoreError> {
    let msix = is_msix_packaged();
    let url = format!("{GITHUB_RELEASES_URL}?per_page=50");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(format!("VisionaryVault/{current_version}"))
        .build()
        .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;

    let resp = match client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
    {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            if let Some(cached) = load_releases_cache(current_version, include_prerelease) {
                return Ok(cached);
            }
            return Err(CoreError::Io(std::io::Error::other(format!(
                "GitHub Releases returned HTTP {}",
                r.status()
            ))));
        }
        Err(e) => {
            if let Some(cached) = load_releases_cache(current_version, include_prerelease) {
                return Ok(cached);
            }
            return Err(CoreError::Io(std::io::Error::other(format!(
                "offline and no cached releases found: {e}"
            ))));
        }
    };

    let raw_releases: Vec<Value> = resp
        .json()
        .map_err(|e| CoreError::Validation(format!("invalid release feed JSON: {e}")))?;

    let normalized: Vec<Value> = raw_releases
        .into_iter()
        .filter(|rel| !rel.get("draft").and_then(Value::as_bool).unwrap_or(false))
        .map(|rel| {
            let tag = rel.get("tag_name").and_then(Value::as_str).unwrap_or("").to_string();
            let version = tag.trim_start_matches(['v', 'V']).to_string();
            let name = rel
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&tag)
                .to_string();
            let prerelease = rel.get("prerelease").and_then(Value::as_bool).unwrap_or(false);
            let published_at = rel
                .get("published_at")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let html_url = rel
                .get("html_url")
                .and_then(Value::as_str)
                .unwrap_or("https://github.com/StudioEaZY/Visionary-Vault/releases")
                .to_string();
            let body = rel.get("body").and_then(Value::as_str).unwrap_or("").to_string();
            let (download_url, sha256_url) = if !msix {
                if let Some(assets) = rel.get("assets").and_then(Value::as_array) {
                    pick_platform_installer_assets(assets, std::env::consts::OS, std::env::consts::ARCH)
                } else {
                    (None, None)
                }
            } else {
                (None, None)
            };
            json!({
                "tag_name": tag,
                "version": version,
                "name": name,
                "prerelease": prerelease,
                "published_at": published_at,
                "html_url": html_url,
                "body": body,
                "download_url": download_url,
                "sha256_url": sha256_url,
            })
        })
        .collect();

    let synced_at = chrono::Utc::now().to_rfc3339();
    save_releases_cache(&json!({
        "synced_at": synced_at,
        "releases": normalized,
    }));

    let filtered: Vec<Value> = normalized
        .iter()
        .filter(|r| include_prerelease || !r.get("prerelease").and_then(Value::as_bool).unwrap_or(false))
        .cloned()
        .collect();
    let best = pick_best_release(&filtered, include_prerelease);
    let latest_version = best
        .and_then(|r| r.get("tag_name").and_then(Value::as_str))
        .map(|s| s.trim_start_matches(['v', 'V']).to_string())
        .unwrap_or_else(|| current_version.to_string());
    let update_available = is_newer_version(&latest_version, current_version);

    Ok(json!({
        "offline_cached": false,
        "synced_at": synced_at,
        "current_version": current_version,
        "latest_version": latest_version,
        "update_available": update_available,
        "include_prerelease": include_prerelease,
        "is_msix": msix,
        "releases": filtered,
        "total_cached": normalized.len(),
    }))
}

fn update_cache_path() -> Option<PathBuf> {
    Some(crate::app_paths::app_data_dir().join("update_cache.json"))
}

fn load_cached_update(current_version: &str, include_prerelease: bool) -> Option<Value> {
    let path = update_cache_path()?;
    let raw = std::fs::read_to_string(path).ok()?;
    let mut val: Value = serde_json::from_str(&raw).ok()?;
    let cached_pre = val
        .get("is_prerelease")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if cached_pre && !include_prerelease {
        return None;
    }
    if let Some(obj) = val.as_object_mut() {
        obj.insert("offline_cached".into(), json!(true));
        obj.insert("current_version".into(), json!(current_version));
        if let Some(latest) = obj.get("latest_version").and_then(Value::as_str).map(String::from) {
            obj.insert("update_available".into(), json!(is_newer_version(&latest, current_version)));
        }
    }
    Some(val)
}

fn pick_best_release(releases: &[Value], include_prerelease: bool) -> Option<&Value> {
    releases
        .iter()
        .filter(|rel| {
            let draft = rel.get("draft").and_then(Value::as_bool).unwrap_or(false);
            if draft {
                return false;
            }
            let pre = rel
                .get("prerelease")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            !pre || include_prerelease
        })
        .max_by(|a, b| {
            let ta = a.get("tag_name").and_then(Value::as_str).unwrap_or("");
            let tb = b.get("tag_name").and_then(Value::as_str).unwrap_or("");
            let (amaj, amin, apat, apre, apre_s) = parse_semver_tuple(ta);
            let (bmaj, bmin, bpat, bpre, bpre_s) = parse_semver_tuple(tb);
            match (amaj, amin, apat).cmp(&(bmaj, bmin, bpat)) {
                std::cmp::Ordering::Equal => match (apre, bpre) {
                    (false, true) => std::cmp::Ordering::Greater,
                    (true, false) => std::cmp::Ordering::Less,
                    (true, true) => apre_s.cmp(&bpre_s),
                    (false, false) => std::cmp::Ordering::Equal,
                },
                ord => ord,
            }
        })
}

fn pick_platform_installer_assets(
    assets: &[Value],
    target_os: &str,
    target_arch: &str,
) -> (Option<String>, Option<String>) {
    let mut download_url: Option<String> = None;
    let mut fallback_exe: Option<String> = None;
    let mut sha256_url: Option<String> = None;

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

        if name.ends_with(".sha256") && sha256_url.is_none() {
            sha256_url = url.clone();
            continue;
        }

        match target_os {
            "windows" => {
                if !name.ends_with(".exe")
                    || !(name.contains("setup") || name.contains("vvault") || name.contains("visionary"))
                {
                    continue;
                }
                let is_arm = name.contains("arm64") || name.contains("aarch64");
                let is_x64 = name.contains("x64") || name.contains("x86_64") || name.contains("amd64");
                if target_arch == "aarch64" {
                    if is_arm && download_url.is_none() {
                        download_url = url.clone();
                    }
                } else if !is_arm {
                    if is_x64 && download_url.is_none() {
                        download_url = url.clone();
                    } else if fallback_exe.is_none() {
                        fallback_exe = url.clone();
                    }
                }
            }
            "macos" => {
                if name.ends_with(".dmg") && download_url.is_none() {
                    download_url = url.clone();
                }
            }
            "linux" => {
                if name.ends_with(".appimage") && download_url.is_none() {
                    download_url = url.clone();
                } else if name.ends_with(".deb") && fallback_exe.is_none() {
                    fallback_exe = url.clone();
                }
            }
            _ => {}
        }
    }

    (download_url.or(fallback_exe), sha256_url)
}

fn save_cached_update(val: &Value) {
    if let Some(path) = update_cache_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(raw) = serde_json::to_string_pretty(val) {
            let _ = std::fs::write(path, raw);
        }
    }
}

pub fn check_github_update(
    current_version: &str,
    include_prerelease: bool,
) -> Result<Value, CoreError> {
    let msix = is_msix_packaged();
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(format!("VisionaryVault/{current_version}"))
        .build()
        .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;

    let resp = match client
        .get(GITHUB_RELEASES_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
    {
        Ok(r) => r,
        Err(e) => {
            if let Some(cached) = load_cached_update(current_version, include_prerelease) {
                return Ok(cached);
            }
            if msix {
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
            return Err(CoreError::Io(std::io::Error::other(format!("update check failed: {e}"))));
        }
    };
    let status = resp.status();
    if !status.is_success() {
        if let Some(cached) = load_cached_update(current_version, include_prerelease) {
            return Ok(cached);
        }
        return Err(CoreError::Io(std::io::Error::other(format!(
            "GitHub Releases returned HTTP {status}"
        ))));
    }
    let releases: Vec<Value> = resp
        .json()
        .map_err(|e| CoreError::Validation(format!("invalid release feed JSON: {e}")))?;

    let candidate = pick_best_release(&releases, include_prerelease);

    let Some(rel) = candidate else {
        return Ok(json!({
            "channel": if msix { "ms_store" } else { "github" },
            "is_msix": msix,
            "update_available": false,
            "current_version": current_version,
            "latest_version": current_version,
            "update_url": if msix { Some("ms-windows-store://downloadsandupdates") } else { None },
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

    let (download_url, sha256_url) = if !msix {
        if let Some(assets) = rel.get("assets").and_then(Value::as_array) {
            pick_platform_installer_assets(assets, std::env::consts::OS, std::env::consts::ARCH)
        } else {
            (None, None)
        }
    } else {
        (None, None)
    };

    let update_available = is_newer_version(latest_version, current_version);
    let result = json!({
        "channel": if msix { "ms_store" } else { "github" },
        "is_msix": msix,
        "update_available": update_available,
        "current_version": current_version,
        "latest_version": latest_version,
        "tag_name": tag,
        "is_prerelease": is_prerelease,
        "include_prerelease": include_prerelease,
        "release_notes": release_notes,
        "html_url": html_url,
        "update_url": if msix { Some("ms-windows-store://downloadsandupdates") } else { None },
        "download_url": download_url,
        "sha256_url": sha256_url,
        "checked_at": chrono::Utc::now().to_rfc3339(),
        "offline_cached": false,
    });
    save_cached_update(&result);
    Ok(result)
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
        .user_agent(format!("VisionaryVault-Updater/{}", env!("CARGO_PKG_VERSION")))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_ordering_handles_prereleases() {
        assert!(is_newer_version("0.5.5", "0.5.0"));
        assert!(!is_newer_version("0.5.5", "0.5.5-dev"));
        assert!(is_newer_version("0.5.6", "0.5.5-dev"));
        assert!(!is_newer_version("0.5.0", "0.5.0-dev"));
        assert!(is_newer_version("0.5.5", "0.5.5-rc1"));
        assert!(!is_newer_version("0.5.0-dev", "0.5.0"));
        assert!(!is_newer_version("0.5.5", "0.5.5"));
    }

    #[test]
    fn picks_highest_semver_regardless_of_api_order() {
        let releases = vec![
            json!({ "tag_name": "v0.5.0", "draft": false, "prerelease": false }),
            json!({ "tag_name": "v0.5.5", "draft": false, "prerelease": false }),
            json!({ "tag_name": "v0.5.6-dev", "draft": false, "prerelease": true }),
            json!({ "tag_name": "v0.6.0", "draft": true, "prerelease": false }),
        ];
        let stable = pick_best_release(&releases, false).unwrap();
        assert_eq!(stable.get("tag_name").and_then(Value::as_str), Some("v0.5.5"));
        let with_pre = pick_best_release(&releases, true).unwrap();
        assert_eq!(with_pre.get("tag_name").and_then(Value::as_str), Some("v0.5.6-dev"));
    }

    #[test]
    fn selects_correct_windows_arch_installer() {
        let assets = vec![
            json!({
                "name": "Visionary.Vault_0.5.5_arm64-setup.exe",
                "browser_download_url": "https://example.com/arm64.exe"
            }),
            json!({
                "name": "Visionary.Vault_0.5.5_x64-setup.exe",
                "browser_download_url": "https://example.com/x64.exe"
            }),
        ];
        let (x64, _) = pick_platform_installer_assets(&assets, "windows", "x86_64");
        assert_eq!(x64.as_deref(), Some("https://example.com/x64.exe"));
        let (arm64, _) = pick_platform_installer_assets(&assets, "windows", "aarch64");
        assert_eq!(arm64.as_deref(), Some("https://example.com/arm64.exe"));
    }
}
