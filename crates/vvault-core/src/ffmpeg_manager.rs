use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};

use crate::CoreError;

const WINDOWS_FFMPEG_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

static FFMPEG_DOWNLOADING: AtomicBool = AtomicBool::new(false);
static FFMPEG_BYTES_DONE: AtomicU64 = AtomicU64::new(0);
static FFMPEG_BYTES_TOTAL: AtomicU64 = AtomicU64::new(0);
static FFMPEG_LAST_ERROR: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn last_error_slot() -> &'static Mutex<Option<String>> {
    FFMPEG_LAST_ERROR.get_or_init(|| Mutex::new(None))
}

fn set_last_error(err: Option<String>) {
    if let Ok(mut g) = last_error_slot().lock() {
        *g = err;
    }
}

/// Shared user-writable bin directory across Dev and Normal channels (zero UAC required).
pub fn managed_bin_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local_app_data)
                .join("StudioEaZY.VisionaryVault")
                .join("bin");
        }
        std::env::temp_dir().join("StudioEaZY.VisionaryVault").join("bin")
    }
    #[cfg(not(windows))]
    {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("StudioEaZY.VisionaryVault")
                .join("bin");
        }
        std::env::temp_dir().join("StudioEaZY.VisionaryVault").join("bin")
    }
}

fn exe_name(base: &str) -> String {
    if cfg!(windows) {
        format!("{base}.exe")
    } else {
        base.to_string()
    }
}

fn find_on_system_path(bin_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    let managed = managed_bin_dir();
    for dir in std::env::split_paths(&path_var) {
        if dir == managed {
            continue;
        }
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn resolve_ffmpeg() -> Option<PathBuf> {
    let name = exe_name("ffmpeg");
    if let Some(sys) = find_on_system_path(&name) {
        return Some(sys);
    }
    let managed = managed_bin_dir().join(&name);
    if managed.is_file() {
        return Some(managed);
    }
    None
}

pub fn resolve_ffprobe() -> Option<PathBuf> {
    let name = exe_name("ffprobe");
    if let Some(sys) = find_on_system_path(&name) {
        return Some(sys);
    }
    let managed = managed_bin_dir().join(&name);
    if managed.is_file() {
        return Some(managed);
    }
    None
}

fn is_dir_in_user_path(dir: &Path) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    let target = dir.to_string_lossy().to_ascii_lowercase();
    std::env::split_paths(&path_var)
        .any(|p| p.to_string_lossy().to_ascii_lowercase().trim_end_matches(['\\', '/']) == target.trim_end_matches(['\\', '/']))
}

pub fn ffmpeg_status_json() -> Value {
    let name_ffmpeg = exe_name("ffmpeg");
    let sys_ffmpeg = find_on_system_path(&name_ffmpeg);
    let ff = resolve_ffmpeg();
    let fp = resolve_ffprobe();
    let source = if sys_ffmpeg.is_some() {
        "system"
    } else if ff.is_some() {
        "managed"
    } else {
        "none"
    };
    let installed = ff.is_some() && fp.is_some();
    let last_error = last_error_slot().lock().ok().and_then(|g| g.clone());
    let dir = managed_bin_dir();

    json!({
        "installed": installed,
        "source": source,
        "ffmpeg_path": ff.map(|p| p.to_string_lossy().to_string()),
        "ffprobe_path": fp.map(|p| p.to_string_lossy().to_string()),
        "managed_dir": dir.to_string_lossy().to_string(),
        "in_user_path": is_dir_in_user_path(&dir),
        "downloading": FFMPEG_DOWNLOADING.load(Ordering::Relaxed),
        "bytes_done": FFMPEG_BYTES_DONE.load(Ordering::Relaxed),
        "bytes_total": FFMPEG_BYTES_TOTAL.load(Ordering::Relaxed),
        "last_error": last_error,
    })
}

/// Downloads and installs the smallest essentials FFmpeg + FFprobe pair into `managed_bin_dir()`
/// if not already available on system PATH or in the managed folder.
pub fn install_ffmpeg_managed() -> Result<Value, CoreError> {
    if resolve_ffmpeg().is_some() && resolve_ffprobe().is_some() {
        set_last_error(None);
        return Ok(ffmpeg_status_json());
    }
    if FFMPEG_DOWNLOADING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(ffmpeg_status_json());
    }

    struct DownloadingGuard;
    impl Drop for DownloadingGuard {
        fn drop(&mut self) {
            FFMPEG_DOWNLOADING.store(false, Ordering::SeqCst);
            crate::brain_telemetry::notify_status_changed(true);
        }
    }
    let _guard = DownloadingGuard;
    set_last_error(None);
    FFMPEG_BYTES_DONE.store(0, Ordering::Relaxed);
    FFMPEG_BYTES_TOTAL.store(0, Ordering::Relaxed);
    crate::brain_telemetry::notify_status_changed(true);

    #[cfg(windows)]
    {
        let bin_dir = managed_bin_dir();
        fs::create_dir_all(&bin_dir)?;
        let tmp_root = std::env::temp_dir().join(format!("vvault_ffmpeg_{}", uuid::Uuid::new_v4()));
        let zip_path = tmp_root.join("ffmpeg-essentials.zip");
        let extract_dir = tmp_root.join("extracted");
        fs::create_dir_all(&extract_dir)?;

        let result = (|| -> Result<(), CoreError> {
            crate::brain_telemetry::record_event(
                "ffmpeg",
                "info",
                "download.start",
                "Downloading FFmpeg essentials archive",
            );
            let client = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(300))
                .connect_timeout(Duration::from_secs(20))
                .build()
                .map_err(|e| CoreError::Validation(format!("HTTP client error: {e}")))?;
            let mut resp = client
                .get(WINDOWS_FFMPEG_URL)
                .send()
                .map_err(|e| CoreError::Validation(format!("FFmpeg download failed: {e}")))?;
            if !resp.status().is_success() {
                return Err(CoreError::Validation(format!(
                    "FFmpeg download returned HTTP {}",
                    resp.status().as_u16()
                )));
            }
            let total = resp.content_length().unwrap_or(0);
            FFMPEG_BYTES_TOTAL.store(total, Ordering::Relaxed);
            let mut out = File::create(&zip_path)?;
            let mut buf = [0u8; 64 * 1024];
            let mut done = 0u64;
            loop {
                let n = resp
                    .read(&mut buf)
                    .map_err(|e| CoreError::Validation(format!("FFmpeg stream error: {e}")))?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n])?;
                done += n as u64;
                FFMPEG_BYTES_DONE.store(done, Ordering::Relaxed);
                crate::brain_telemetry::notify_status_changed(false);
            }
            out.flush()?;
            drop(out);

            use std::os::windows::process::CommandExt;
            let zip_esc = zip_path.to_string_lossy().replace('\'', "''");
            let ext_esc = extract_dir.to_string_lossy().replace('\'', "''");
            let status = Command::new("powershell.exe")
                .creation_flags(0x0800_0000)
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    &format!("Expand-Archive -LiteralPath '{zip_esc}' -DestinationPath '{ext_esc}' -Force"),
                ])
                .status()
                .map_err(|e| CoreError::Validation(format!("FFmpeg extract failed: {e}")))?;
            if !status.success() {
                return Err(CoreError::Validation("Expand-Archive failed for FFmpeg".into()));
            }

            let mut found_ffmpeg: Option<PathBuf> = None;
            let mut found_ffprobe: Option<PathBuf> = None;
            if let Ok(rd) = fs::read_dir(&extract_dir) {
                for ent in rd.flatten() {
                    let bin = ent.path().join("bin");
                    let ff = bin.join("ffmpeg.exe");
                    let fp = bin.join("ffprobe.exe");
                    if ff.is_file() {
                        found_ffmpeg = Some(ff);
                    }
                    if fp.is_file() {
                        found_ffprobe = Some(fp);
                    }
                }
            }
            let Some(src_ff) = found_ffmpeg else {
                return Err(CoreError::Validation("ffmpeg.exe not found inside archive".into()));
            };
            let Some(src_fp) = found_ffprobe else {
                return Err(CoreError::Validation("ffprobe.exe not found inside archive".into()));
            };
            let dst_ff = bin_dir.join("ffmpeg.exe");
            let dst_fp = bin_dir.join("ffprobe.exe");
            fs::copy(&src_ff, &dst_ff)?;
            fs::copy(&src_fp, &dst_fp)?;

            let ver_ok = Command::new(&dst_ff)
                .creation_flags(0x0800_0000)
                .arg("-version")
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false);
            if !ver_ok {
                return Err(CoreError::Validation("Downloaded ffmpeg.exe failed verification".into()));
            }
            crate::brain_telemetry::record_event(
                "ffmpeg",
                "info",
                "download.done",
                format!("Installed to {}", bin_dir.display()),
            );
            Ok(())
        })();

        let _ = fs::remove_dir_all(&tmp_root);
        if let Err(ref e) = result {
            let msg = e.to_string();
            set_last_error(Some(msg.clone()));
            crate::brain_telemetry::record_event("ffmpeg", "error", "download.failed", msg);
            return result.map(|_| ffmpeg_status_json());
        }
        Ok(ffmpeg_status_json())
    }

    #[cfg(not(windows))]
    {
        let msg = "Install ffmpeg via your OS package manager (e.g. brew install ffmpeg or apt install ffmpeg).".to_string();
        set_last_error(Some(msg.clone()));
        Err(CoreError::Validation(msg))
    }
}

/// Appends `managed_bin_dir()` to the current user's persistent PATH (Windows HKCU, zero UAC).
pub fn add_managed_bin_to_user_path() -> Result<bool, CoreError> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let dir = managed_bin_dir();
        fs::create_dir_all(&dir)?;
        let dir_esc = dir.to_string_lossy().replace('\'', "''");
        let ps = format!(
            r#"$target = '{dir_esc}';
$cur = [Environment]::GetEnvironmentVariable('Path', 'User');
if ([string]::IsNullOrWhiteSpace($cur)) {{
  [Environment]::SetEnvironmentVariable('Path', $target, 'User');
  exit 0;
}}
$parts = $cur -split ';' | ForEach-Object {{ $_.Trim().TrimEnd('\') }};
if ($parts -icontains $target.TrimEnd('\')) {{
  exit 0;
}}
[Environment]::SetEnvironmentVariable('Path', "$cur;$target", 'User');"#
        );
        let status = Command::new("powershell.exe")
            .creation_flags(0x0800_0000)
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps])
            .status()
            .map_err(|e| CoreError::Validation(format!("Failed updating user PATH: {e}")))?;
        Ok(status.success())
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_bin_dir_and_status_shape_are_valid() {
        let dir = managed_bin_dir();
        assert!(!dir.as_os_str().is_empty());
        let status = ffmpeg_status_json();
        assert!(status.get("installed").and_then(Value::as_bool).is_some());
        assert!(status.get("source").and_then(Value::as_str).is_some());
    }
}
