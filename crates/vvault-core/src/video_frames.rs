use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::CoreError;

const VIDEO_EXTS: &[&str] = &["mp4", "mov", "webm", "mkv", "avi", "ogv", "m4v"];
const LONG_VIDEO_DURATION_SECS: f64 = 600.0;
const LARGE_VIDEO_BYTES: u64 = 500 * 1024 * 1024;
const FAST_SEEK_TARGET_FRAMES: usize = 24;

/// Returns true if the extension is a video container eligible for keyframe indexing.
pub fn is_video_ext(ext: &str) -> bool {
    let lower = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    VIDEO_EXTS.contains(&lower.as_str())
}

/// Computes the adaptive maximum number of distinct frames to keep for a video.
/// Dense 1 fps sampling is strictly opt-in per folder or per video and capped at 300 frames.
pub fn adaptive_frame_cap(duration_secs: f64, dense_1fps: bool) -> usize {
    let safe_dur = if duration_secs.is_finite() && duration_secs > 0.0 {
        duration_secs
    } else {
        60.0
    };
    if dense_1fps {
        return (safe_dur.ceil() as usize).clamp(1, 300);
    }
    if safe_dur <= 30.0 {
        12
    } else if safe_dur <= 300.0 {
        30
    } else {
        60
    }
}

/// Returns true if a video should use container-index fast-seek (`-ss` before `-i`)
/// instead of sequential demuxing across the whole file.
pub fn should_use_fast_seek(duration_secs: f64, file_size_bytes: u64) -> bool {
    duration_secs > LONG_VIDEO_DURATION_SECS || file_size_bytes >= LARGE_VIDEO_BYTES
}

/// Probes video duration in seconds via managed or system `ffprobe`.
pub fn probe_video_duration_secs(path: &Path) -> Option<f64> {
    let ffprobe_bin = crate::ffmpeg_manager::resolve_ffprobe()?;
    let mut cmd = Command::new(ffprobe_bin);
    cmd.args([
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
    ])
    .arg(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let secs = raw.trim().parse::<f64>().ok()?;
    if secs.is_finite() && secs > 0.0 {
        Some(secs)
    } else {
        None
    }
}

fn hamming_distance_bytes(a: &[u8], b: &[u8]) -> u32 {
    a.iter()
        .zip(b.iter())
        .map(|(x, y)| (x ^ y).count_ones())
        .sum()
}

fn dedup_frames(raw_frames: Vec<(i64, PathBuf)>, cap: usize) -> Vec<(i64, PathBuf, Vec<u8>)> {
    let mut kept: Vec<(i64, PathBuf, Vec<u8>)> = Vec::new();
    let mut prev_pdq: Option<Vec<u8>> = None;
    for (timestamp_ms, frame_path) in raw_frames {
        if kept.len() >= cap {
            break;
        }
        let Ok(img) = crate::media::open_image_sniffed(&frame_path) else {
            continue;
        };
        let fp = vvault_brain::compute_visual_fingerprint(&img);
        let pdq_bytes = fp.pdq.0.to_vec();
        if let Some(ref prev) = prev_pdq {
            if hamming_distance_bytes(prev, &pdq_bytes) <= 28 {
                continue;
            }
        }
        prev_pdq = Some(pdq_bytes.clone());
        kept.push((timestamp_ms, frame_path, pdq_bytes));
    }
    kept
}

fn extract_fast_seek_frames(
    ffmpeg_bin: &Path,
    path: &Path,
    out_dir: &Path,
    duration: f64,
    target_count: usize,
) -> Vec<(i64, PathBuf)> {
    let mut out = Vec::new();
    let safe_dur = duration.max(1.0);
    let start = safe_dur * 0.03;
    let span = (safe_dur * 0.94).max(0.5);
    let count = target_count.max(1);
    for i in 0..count {
        let frac = if count == 1 {
            0.5
        } else {
            i as f64 / (count - 1) as f64
        };
        let t_secs = start + span * frac;
        let frame_path = out_dir.join(format!("seek_{i:04}.jpg"));
        let mut cmd = Command::new(ffmpeg_bin);
        cmd.args(["-y", "-v", "error", "-ss", &format!("{t_secs:.3}")])
            .arg("-i")
            .arg(path)
            .args(["-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "5"])
            .arg(&frame_path);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        if cmd.status().map(|s| s.success()).unwrap_or(false) && frame_path.is_file() {
            out.push(((t_secs * 1000.0).round() as i64, frame_path));
        }
    }
    out
}

/// Extracts keyframes / scene-sampled frames via `ffmpeg`, deduplicates consecutive frames
/// using PDQ visual fingerprints (Hamming distance <= 28 skipped), and caps count adaptively.
/// Skips cloud-only placeholders and uses container-index fast-seek (`-ss` before `-i`) for
/// long (>10 min) or large (>=500 MB) videos without ever running a full-decode fallback.
pub fn extract_deduped_keyframes(
    path: &Path,
    out_dir: &Path,
    dense_1fps: bool,
) -> Result<Vec<(i64, PathBuf, Vec<u8>)>, CoreError> {
    let meta = fs::metadata(path).ok();
    if meta.as_ref().is_some_and(crate::fs_engine::is_cloud_placeholder) {
        return Ok(vec![]);
    }
    let Some(ffmpeg_bin) = crate::ffmpeg_manager::resolve_ffmpeg() else {
        return Ok(vec![]);
    };
    fs::create_dir_all(out_dir)?;
    let file_size = meta.map(|m| m.len()).unwrap_or(0);
    let duration = probe_video_duration_secs(path).unwrap_or(60.0);
    let cap = adaptive_frame_cap(duration, dense_1fps);

    // Long (>10m) or large (>=500MB) videos always use fast container-index seeking.
    if should_use_fast_seek(duration, file_size) {
        let target = if dense_1fps {
            cap.min(60)
        } else {
            FAST_SEEK_TARGET_FRAMES.min(cap)
        };
        let raw = extract_fast_seek_frames(&ffmpeg_bin, path, out_dir, duration, target);
        return Ok(dedup_frames(raw, cap));
    }

    let step_secs = if dense_1fps {
        1.0
    } else {
        (duration / (cap as f64 * 1.5)).max(2.0)
    };
    let max_raw_frames = (cap * 2).min(600);
    let pattern = out_dir.join("frame_%04d.jpg");

    let run_ffmpeg = |skip_nokey: bool| -> bool {
        let mut cmd = Command::new(&ffmpeg_bin);
        cmd.args(["-y", "-v", "error"]);
        if skip_nokey {
            cmd.args(["-skip_frame", "nokey"]);
        }
        cmd.arg("-i")
            .arg(path)
            .args([
                "-vf",
                &format!("fps=1/{step_secs:.3},scale=320:-2"),
                "-frames:v",
                &max_raw_frames.to_string(),
                "-q:v",
                "5",
            ])
            .arg(&pattern);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.status().map(|s| s.success()).unwrap_or(false)
    };

    let mut files: Vec<PathBuf> = Vec::new();
    if run_ffmpeg(!dense_1fps) {
        if let Ok(rd) = fs::read_dir(out_dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.extension().and_then(|e| e.to_str()) == Some("jpg") {
                    files.push(p);
                }
            }
        }
    }
    if files.is_empty() && !dense_1fps {
        let raw = extract_fast_seek_frames(&ffmpeg_bin, path, out_dir, duration, cap.min(16));
        if !raw.is_empty() {
            return Ok(dedup_frames(raw, cap));
        }
        if run_ffmpeg(false) {
            if let Ok(rd) = fs::read_dir(out_dir) {
                for ent in rd.flatten() {
                    let p = ent.path();
                    if p.extension().and_then(|e| e.to_str()) == Some("jpg") {
                        files.push(p);
                    }
                }
            }
        }
    }
    files.sort();
    let raw = files
        .into_iter()
        .enumerate()
        .map(|(idx, frame_path)| ((idx as f64 * step_secs * 1000.0).round() as i64, frame_path))
        .collect();
    Ok(dedup_frames(raw, cap))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adaptive_frame_cap_scales_by_duration_and_dense_flag() {
        assert_eq!(adaptive_frame_cap(12.0, false), 12);
        assert_eq!(adaptive_frame_cap(120.0, false), 30);
        assert_eq!(adaptive_frame_cap(900.0, false), 60);
        assert_eq!(adaptive_frame_cap(18.5, true), 19);
        assert_eq!(adaptive_frame_cap(600.0, true), 300);
    }

    #[test]
    fn fast_seek_guard_triggers_for_long_or_large_videos() {
        assert!(!should_use_fast_seek(300.0, 100 * 1024 * 1024));
        assert!(should_use_fast_seek(601.0, 50 * 1024 * 1024));
        assert!(should_use_fast_seek(120.0, 500 * 1024 * 1024));
    }

    #[test]
    fn is_video_ext_recognizes_common_containers() {
        assert!(is_video_ext("mp4"));
        assert!(is_video_ext(".MOV"));
        assert!(is_video_ext("webm"));
        assert!(!is_video_ext("png"));
        assert!(!is_video_ext("pdf"));
    }
}
