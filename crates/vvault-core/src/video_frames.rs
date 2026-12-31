use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::CoreError;

const VIDEO_EXTS: &[&str] = &["mp4", "mov", "webm", "mkv", "avi", "ogv", "m4v"];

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

/// Probes video duration in seconds via `ffprobe`. Returns `None` if unavailable or unreadable.
pub fn probe_video_duration_secs(path: &Path) -> Option<f64> {
    let mut cmd = Command::new("ffprobe");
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

/// Extracts keyframes / scene-sampled frames via `ffmpeg`, deduplicates consecutive frames
/// using PDQ visual fingerprints (Hamming distance <= 28 skipped), and caps count adaptively.
/// Returns `Vec<(timestamp_ms, frame_jpeg_path, pdq_hash_bytes)>`.
pub fn extract_deduped_keyframes(
    path: &Path,
    out_dir: &Path,
    dense_1fps: bool,
) -> Result<Vec<(i64, PathBuf, Vec<u8>)>, CoreError> {
    fs::create_dir_all(out_dir)?;
    let duration = probe_video_duration_secs(path).unwrap_or(60.0);
    let cap = adaptive_frame_cap(duration, dense_1fps);
    let step_secs = if dense_1fps {
        1.0
    } else {
        (duration / (cap as f64 * 1.5)).max(2.0)
    };
    let max_raw_frames = (cap * 2).min(600);
    let pattern = out_dir.join("frame_%04d.jpg");

    let run_ffmpeg = |skip_nokey: bool| -> bool {
        let mut cmd = Command::new("ffmpeg");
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
    let ok = run_ffmpeg(!dense_1fps);
    if ok {
        if let Ok(rd) = fs::read_dir(out_dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.extension().and_then(|e| e.to_str()) == Some("jpg") {
                    files.push(p);
                }
            }
        }
    }
    if files.is_empty() && !dense_1fps && run_ffmpeg(false) {
        if let Ok(rd) = fs::read_dir(out_dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.extension().and_then(|e| e.to_str()) == Some("jpg") {
                    files.push(p);
                }
            }
        }
    }
    files.sort();

    let mut kept: Vec<(i64, PathBuf, Vec<u8>)> = Vec::new();
    let mut prev_pdq: Option<Vec<u8>> = None;
    for (idx, frame_path) in files.into_iter().enumerate() {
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
        let timestamp_ms = (idx as f64 * step_secs * 1000.0).round() as i64;
        prev_pdq = Some(pdq_bytes.clone());
        kept.push((timestamp_ms, frame_path, pdq_bytes));
    }

    Ok(kept)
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
    fn is_video_ext_recognizes_common_containers() {
        assert!(is_video_ext("mp4"));
        assert!(is_video_ext(".MOV"));
        assert!(is_video_ext("webm"));
        assert!(!is_video_ext("png"));
        assert!(!is_video_ext("pdf"));
    }
}
