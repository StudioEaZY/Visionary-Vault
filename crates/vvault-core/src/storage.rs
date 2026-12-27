use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;

pub const STORAGE_LAYOUT_VERSION: &str = "3";

/// Master directory holding everything Visionary Vault owns itself (managed files,
/// clipboard captures, and sharded WebP thumbnails). External root media stays outside.
pub fn library_dir(vault_dir: &Path) -> PathBuf {
    vault_dir.join("library")
}

/// Managed root directory holding dropped/copied loose files (`<vault_dir>/library/files`).
/// Kept separate from `library/clipboard` and `library/thumbs` so root scans never walk them.
pub fn library_files_root(vault_dir: &Path) -> PathBuf {
    library_dir(vault_dir).join("files")
}

/// Month-sharded folder for managed loose files (`<vault_dir>/library/files/YYYY-MM`).
pub fn library_files_dir(vault_dir: &Path, month: &str) -> PathBuf {
    library_files_root(vault_dir).join(sanitize_month_bucket(month))
}

/// Managed root directory holding vault-owned clipboard captures (`<vault_dir>/library/clipboard`).
pub fn clipboard_dir(vault_dir: &Path) -> PathBuf {
    library_dir(vault_dir).join("clipboard")
}

/// Month-sharded folder for clipboard captures (`<vault_dir>/library/clipboard/YYYY-MM`).
pub fn clipboard_month_dir(vault_dir: &Path, month: &str) -> PathBuf {
    clipboard_dir(vault_dir).join(sanitize_month_bucket(month))
}

/// Sharded thumbnail root directory (`<vault_dir>/library/thumbs`).
pub fn thumbs_dir(vault_dir: &Path) -> PathBuf {
    library_dir(vault_dir).join("thumbs")
}

/// Returns the 2-character lowercase hex/alphanumeric bucket name for a thumbnail key
/// (Git-style 256-bucket fanout so no folder holds thousands of flat files).
pub fn thumb_bucket_name(thumb_key: &str) -> String {
    let safe = sanitize_storage_key(thumb_key);
    let mut chars = safe
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase());
    let c1 = chars.next().unwrap_or('0');
    let c2 = chars.next().unwrap_or('0');
    format!("{c1}{c2}")
}

/// Bucket subdirectory holding thumbnails (`<vault_dir>/library/thumbs/<2-char>`).
pub fn thumb_bucket_dir(vault_dir: &Path, thumb_key: &str) -> PathBuf {
    thumbs_dir(vault_dir).join(thumb_bucket_name(thumb_key))
}

/// Canonical sharded thumbnail path (`<vault_dir>/library/thumbs/<2-char>/<safe_key>.webp`).
pub fn entry_thumb_path(vault_dir: &Path, thumb_key: &str) -> PathBuf {
    let safe_key = sanitize_storage_key(thumb_key);
    thumb_bucket_dir(vault_dir, &safe_key).join(format!("{safe_key}.webp"))
}

/// Shadow root directory (`<vault_dir>/shadow`).
pub fn shadow_dir(vault_dir: &Path) -> PathBuf {
    vault_dir.join("shadow")
}

/// Month-sharded folder for shadow hardlinks/copies (`<vault_dir>/shadow/YYYY-MM`).
pub fn shadow_month_dir(vault_dir: &Path, month: &str) -> PathBuf {
    shadow_dir(vault_dir).join(sanitize_month_bucket(month))
}

/// Current UTC `YYYY-MM` bucket string.
pub fn current_month_bucket() -> String {
    Utc::now().format("%Y-%m").to_string()
}

fn sanitize_month_bucket(month: &str) -> String {
    let trimmed = month.trim();
    let valid = trimmed.len() == 7
        && trimmed.as_bytes()[4] == b'-'
        && trimmed
            .bytes()
            .enumerate()
            .all(|(i, b)| i == 4 || b.is_ascii_digit());
    if valid {
        trimmed.to_string()
    } else {
        current_month_bucket()
    }
}

/// Sanitizes a storage key so it is always a single safe path segment.
pub fn sanitize_storage_key(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ch == '.' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() || out == "." || out == ".." {
        "entry".to_string()
    } else {
        out
    }
}

/// Strips Windows verbatim prefixes (`\\?\UNC\` -> `\\`, `\\?\` -> ``) so Explorer,
/// `cmd /C start`, and OLE drag-and-drop accept the path reliably.
pub fn strip_windows_verbatim(path: &Path) -> String {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.to_string()
    }
}

/// Joins a root directory (which may carry a Windows `\\?\` verbatim prefix) with a
/// forward-slash relative path, normalizing separators so Win32 APIs (`is_file()`,
/// `StorageFile::GetFileFromPathAsync`, `SHCreateItemFromParsingName`) always resolve it.
pub fn join_normalized_path(root_abs: &str, rel_path: &str) -> PathBuf {
    let clean_root = strip_windows_verbatim(Path::new(root_abs));
    let mut base = PathBuf::from(clean_root);
    let norm_rel = rel_path.replace('\\', "/");
    for seg in norm_rel.split('/') {
        if !seg.is_empty() && seg != "." {
            base.push(seg);
        }
    }
    base
}

/// Looks up an existing thumbnail for `thumb_key` in the sharded `library/thumbs/<2-char>/` layout.
pub fn resolve_existing_thumb(vault_dir: &Path, thumb_key: &str) -> Option<PathBuf> {
    let path = entry_thumb_path(vault_dir, thumb_key);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

/// Removes an entry's sharded thumbnail file if present.
pub fn remove_entry_storage(vault_dir: &Path, thumb_key: &str) {
    let thumb = entry_thumb_path(vault_dir, thumb_key);
    if thumb.is_file() {
        let _ = fs::remove_file(&thumb);
    }
}

/// Returns the OS hardlink count (`nNumberOfLinks` on Windows, `st_nlink` on Unix).
/// Falls back to `1` if the file exists but metadata cannot be queried, or `0` if missing.
#[cfg(windows)]
pub fn file_hardlink_count(path: &Path) -> u32 {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        FILE_ATTRIBUTE_NORMAL, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_EXISTING,
    };

    if !path.is_file() {
        return 0;
    }
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let handle = match CreateFileW(
            PCWSTR(wide.as_ptr()),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        ) {
            Ok(h) if h != INVALID_HANDLE_VALUE => h,
            _ => return 1,
        };
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let ok = GetFileInformationByHandle(handle, &mut info).is_ok();
        let _ = CloseHandle(handle);
        if ok && info.nNumberOfLinks > 0 {
            info.nNumberOfLinks
        } else {
            1
        }
    }
}

#[cfg(unix)]
pub fn file_hardlink_count(path: &Path) -> u32 {
    use std::os::unix::fs::MetadataExt;
    match fs::metadata(path) {
        Ok(m) => m.nlink() as u32,
        Err(_) => 0,
    }
}

#[cfg(not(any(windows, unix)))]
pub fn file_hardlink_count(path: &Path) -> u32 {
    if path.is_file() {
        1
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn strip_windows_verbatim_handles_standard_and_unc_paths() {
        assert_eq!(
            strip_windows_verbatim(Path::new(r"\\?\C:\Users\demo\pic.png")),
            r"C:\Users\demo\pic.png"
        );
        assert_eq!(
            strip_windows_verbatim(Path::new(r"\\?\UNC\server\share\file.png")),
            r"\\server\share\file.png"
        );
        assert_eq!(
            strip_windows_verbatim(Path::new(r"C:\plain\file.png")),
            r"C:\plain\file.png"
        );
    }

    #[test]
    fn sharded_storage_paths_and_hardlink_count() {
        let base = std::env::temp_dir().join(format!("vvault_storage_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&base).unwrap();

        let files_dir = library_files_dir(&base, "2026-12");
        assert!(files_dir.to_string_lossy().replace('\\', "/").ends_with("library/files/2026-12"));

        let clip_dir = clipboard_month_dir(&base, "2026-12");
        assert!(clip_dir.to_string_lossy().replace('\\', "/").ends_with("library/clipboard/2026-12"));

        let sh_dir = shadow_month_dir(&base, "2026-12");
        assert!(sh_dir.to_string_lossy().replace('\\', "/").ends_with("shadow/2026-12"));

        let thumb = entry_thumb_path(&base, "AB12cd34hash");
        assert!(thumb
            .to_string_lossy()
            .replace('\\', "/")
            .ends_with("library/thumbs/ab/AB12cd34hash.webp"));
        fs::create_dir_all(thumb.parent().unwrap()).unwrap();
        fs::write(&thumb, b"fakewebp").unwrap();
        assert_eq!(resolve_existing_thumb(&base, "AB12cd34hash"), Some(thumb.clone()));
        assert_eq!(file_hardlink_count(&thumb), 1);

        let hardlink = base.join("linked.webp");
        fs::hard_link(&thumb, &hardlink).unwrap();
        assert_eq!(file_hardlink_count(&thumb), 2);
        assert_eq!(file_hardlink_count(&hardlink), 2);

        remove_entry_storage(&base, "AB12cd34hash");
        assert!(!thumb.exists());
        assert_eq!(resolve_existing_thumb(&base, "AB12cd34hash"), None);
        assert_eq!(file_hardlink_count(&base.join("does_not_exist.bin")), 0);

        let _ = fs::remove_dir_all(&base);
    }
}
