use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use vvault_brain::{BrainError, OcrEngine};

const OCR_TIMEOUT: Duration = Duration::from_secs(15);
const OCR_WORKER_IDLE_REUSE: Duration = Duration::from_secs(25);

struct PersistentOcrWorker {
    child: Child,
    stdin: ChildStdin,
    line_rx: Receiver<String>,
    model_dir: PathBuf,
    last_used: Instant,
}

impl PersistentOcrWorker {
    fn shutdown(mut self) {
        let _ = writeln!(self.stdin, r#"{{"op":"shutdown"}}"#);
        let _ = self.stdin.flush();
        let deadline = Instant::now() + Duration::from_millis(800);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    fn kill_now(mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

static OCR_WORKER: OnceLock<Mutex<Option<PersistentOcrWorker>>> = OnceLock::new();

fn ocr_worker_slot() -> &'static Mutex<Option<PersistentOcrWorker>> {
    OCR_WORKER.get_or_init(|| Mutex::new(None))
}

/// Windows built-in WinRT OCR adapter (zero extra download, works offline on Windows 10/11).
/// Uses an ephemeral hidden PowerShell call with a strict 15s timeout so a stalled file
/// can never wedge the background Asset Brain thread.
pub struct WinRtOcrEngine;

fn mean_luma_of_rgb(rgb: &image::RgbImage) -> f32 {
    if rgb.is_empty() {
        return 255.0;
    }
    let step = ((rgb.width() * rgb.height()) / 4096).max(1) as usize;
    let mut sum = 0f64;
    let mut count = 0u64;
    for (i, px) in rgb.pixels().enumerate() {
        if i % step == 0 {
            sum += 0.2126 * px[0] as f64 + 0.7152 * px[1] as f64 + 0.0722 * px[2] as f64;
            count += 1;
        }
    }
    if count == 0 {
        255.0
    } else {
        (sum / count as f64) as f32
    }
}

/// Alpha-aware compositing, 10% solid border padding, and optional contrast-stretched inversion
/// so white-on-transparent and light-on-dark logos (like stylized wordmarks) read cleanly.
fn prepare_ocr_image(img: &image::DynamicImage, max_edge_px: u32, invert: bool) -> (image::RgbImage, f32) {
    let target = max_edge_px.max(1600);
    let scaled = if img.width().max(img.height()) > target {
        img.resize(target, target, image::imageops::FilterType::Triangle)
    } else if img.width().max(img.height()) < 900 && img.width() > 0 && img.height() > 0 {
        let up = (900.0 / img.width().max(img.height()) as f32).min(2.5);
        img.resize(
            (img.width() as f32 * up) as u32,
            (img.height() as f32 * up) as u32,
            image::imageops::FilterType::CatmullRom,
        )
    } else {
        img.clone()
    };
    let rgba = scaled.to_rgba8();
    // Estimate opaque pixel luminance so transparent PNGs with white text composite onto dark.
    let mut op_sum = 0f64;
    let mut op_count = 0u64;
    let mut has_transparent = false;
    for px in rgba.pixels() {
        if px[3] < 245 {
            has_transparent = true;
        }
        if px[3] >= 128 {
            op_sum += 0.2126 * px[0] as f64 + 0.7152 * px[1] as f64 + 0.0722 * px[2] as f64;
            op_count += 1;
        }
    }
    let bg_val: f32 = if has_transparent && op_count > 0 && (op_sum / op_count as f64) > 170.0 {
        24.0
    } else {
        255.0
    };
    let (w, h) = (rgba.width(), rgba.height());
    let mut raw_rgb = image::RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let r = (px[0] as f32 * a + bg_val * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        let g = (px[1] as f32 * a + bg_val * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        let b = (px[2] as f32 * a + bg_val * (1.0 - a)).round().clamp(0.0, 255.0) as u8;
        raw_rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }
    let luma = mean_luma_of_rgb(&raw_rgb);
    let pad = (w.max(h) / 10).clamp(16, 80);
    let border_rgb = if luma < 110.0 {
        if invert { image::Rgb([255, 255, 255]) } else { image::Rgb([18, 18, 18]) }
    } else if invert {
        image::Rgb([18, 18, 18])
    } else {
        image::Rgb([255, 255, 255])
    };
    let mut out = image::RgbImage::from_pixel(w + pad * 2, h + pad * 2, border_rgb);
    for (x, y, px) in raw_rgb.enumerate_pixels() {
        let p = if invert {
            let l = 0.2126 * px[0] as f32 + 0.7152 * px[1] as f32 + 0.0722 * px[2] as f32;
            let inv = 255.0 - l;
            // Gentle contrast stretch to sharpen glowing/metallic text against dark backdrops.
            let stretched = ((inv - 32.0) * (255.0 / 192.0)).round().clamp(0.0, 255.0) as u8;
            image::Rgb([stretched, stretched, stretched])
        } else {
            *px
        };
        out.put_pixel(x + pad, y + pad, p);
    }
    (out, luma)
}

fn ocr_alnum_len(s: &str) -> usize {
    s.chars().filter(|c| c.is_alphanumeric()).count()
}

fn decode_for_ocr(path: &Path, max_edge_px: u32, temp_png: &Path) -> Option<image::DynamicImage> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "psd" | "psb" => {
            if crate::media::extract_psd_preview_png(path, temp_png, max_edge_px.max(1800)).ok() == Some(true) {
                image::open(temp_png).ok()
            } else {
                None
            }
        }
        _ => crate::media::open_image_sniffed(path).ok(),
    }
}

#[cfg(windows)]
fn run_winrt_ps(ocr_input_path: &str) -> Result<String, BrainError> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let escaped = ocr_input_path.replace('\'', "''");
    let ps_script = format!(
        r#"$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Runtime.WindowsRuntime;
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime];
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime];
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime];
$null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType=WindowsRuntime];
$null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType=WindowsRuntime];
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime];
function Await($op, $type) {{
  $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{ $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }})[0];
  $task = $m.MakeGenericMethod($type).Invoke($null, @($op));
  $task.Wait();
  return $task.Result;
}}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync('{escaped}')) ([Windows.Storage.StorageFile]);
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream]);
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder]);
$rawBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);
$bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($rawBmp, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied);
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages();
if ($null -eq $engine) {{
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages;
  if ($langs.Count -gt 0) {{
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langs[0]);
  }}
}}
if ($null -eq $engine) {{ Write-Error 'No Windows OCR language pack installed'; exit 2; }}
$result = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult]);
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;
Write-Output $result.Text;
$stream.Dispose();"#
    );
    let mut child = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| BrainError::Ocr(e.to_string()))?;

    let deadline = Instant::now() + OCR_TIMEOUT;
    let timed_out = loop {
        match child.try_wait() {
            Ok(Some(_)) => break false,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break true;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break true,
        }
    };
    if timed_out {
        return Err(BrainError::Ocr("Windows OCR timed out after 15s".into()));
    }
    let out = child.wait_with_output();
    match out {
        Ok(o) if o.status.success() => Ok(String::from_utf8_lossy(&o.stdout).trim().to_string()),
        Ok(o) => Err(BrainError::Ocr(String::from_utf8_lossy(&o.stderr).trim().to_string())),
        Err(e) => Err(BrainError::Ocr(e.to_string())),
    }
}

impl OcrEngine for WinRtOcrEngine {
    fn engine_id(&self) -> &str {
        "winrt"
    }

    #[cfg(windows)]
    fn extract_text(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        let clean = crate::storage::strip_windows_verbatim(path).replace('/', "\\");
        let temp_png = std::env::temp_dir().join(format!(
            "vvault_ocr_{}_{}.png",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let decoded = decode_for_ocr(path, max_edge_px, &temp_png);
        let (primary_path, luma) = if let Some(ref img) = decoded {
            let (rgb, l) = prepare_ocr_image(img, max_edge_px, false);
            if image::DynamicImage::ImageRgb8(rgb)
                .save_with_format(&temp_png, image::ImageFormat::Png)
                .is_ok()
            {
                (crate::storage::strip_windows_verbatim(&temp_png).replace('/', "\\"), l)
            } else {
                (clean.clone(), l)
            }
        } else {
            (clean.clone(), 255.0)
        };
        let mut best = run_winrt_ps(&primary_path)?;
        if ocr_alnum_len(&best) < 4 && luma < 110.0 {
            if let Some(ref img) = decoded {
                let (inv_rgb, _) = prepare_ocr_image(img, max_edge_px, true);
                if image::DynamicImage::ImageRgb8(inv_rgb)
                    .save_with_format(&temp_png, image::ImageFormat::Png)
                    .is_ok()
                {
                    let inv_path = crate::storage::strip_windows_verbatim(&temp_png).replace('/', "\\");
                    if let Ok(alt) = run_winrt_ps(&inv_path) {
                        if ocr_alnum_len(&alt) > ocr_alnum_len(&best) {
                            best = alt;
                        }
                    }
                }
            }
        }
        let _ = std::fs::remove_file(&temp_png);
        Ok(best)
    }

    #[cfg(not(windows))]
    fn extract_text(&self, _path: &Path, _max_edge_px: u32) -> Result<String, BrainError> {
        Ok(String::new())
    }
}

/// Persistent 30s-idle PaddleOCR PP-OCRv4 Mobile ONNX adapter reusing a warm `vvault embed-worker`
/// subprocess with a strict 15s per-image timeout watchdog, falling back cleanly to `WinRtOcrEngine`.
pub struct PaddleOcrOnnxEngine {
    pub model_dir: PathBuf,
}

impl PaddleOcrOnnxEngine {
    pub fn is_installed(&self) -> bool {
        self.model_dir.join("ch_PP-OCRv4_det_infer.onnx").is_file()
            && self.model_dir.join("ch_PP-OCRv4_rec_infer.onnx").is_file()
            && self.model_dir.join("ppocr_keys_v1.txt").is_file()
    }

    fn spawn_worker(&self) -> Result<PersistentOcrWorker, BrainError> {
        let cli_bin = find_vvault_cli_binary()?;
        let mut cmd = Command::new(cli_bin);
        cmd.args([
            "embed-worker",
            "--model-dir",
            &self.model_dir.to_string_lossy(),
            "--mode",
            "ocr",
            "--idle-timeout-secs",
            "30",
            "--threads",
            "2",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| BrainError::Ocr(e.to_string()))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| BrainError::Ocr("PaddleOCR worker stdin unavailable".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| BrainError::Ocr("PaddleOCR worker stdout unavailable".into()))?;

        let (tx, line_rx) = mpsc::channel::<String>();
        std::thread::Builder::new()
            .name("vvault-ocr-stdout".into())
            .spawn(move || {
                let reader = BufReader::new(stdout);
                for line_res in reader.lines() {
                    match line_res {
                        Ok(line) => {
                            if tx.send(line).is_err() {
                                break;
                            }
                        }
                        Err(_) => break,
                    }
                }
            })
            .map_err(|e| BrainError::Ocr(e.to_string()))?;

        let mut worker = PersistentOcrWorker {
            child,
            stdin,
            line_rx,
            model_dir: self.model_dir.clone(),
            last_used: Instant::now(),
        };

        // Wait up to 15s for the worker ready banner.
        match worker.line_rx.recv_timeout(OCR_TIMEOUT) {
            Ok(ready_line) => {
                let ready = serde_json::from_str::<serde_json::Value>(ready_line.trim())
                    .ok()
                    .and_then(|v| v.get("engine_ready").and_then(|b| b.as_bool()))
                    .unwrap_or(true);
                if !ready {
                    worker.kill_now();
                    return Err(BrainError::Ocr("PaddleOCR worker failed to initialize".into()));
                }
                worker.last_used = Instant::now();
                Ok(worker)
            }
            Err(_) => {
                worker.kill_now();
                Err(BrainError::Ocr("PaddleOCR worker timed out on startup (15s)".into()))
            }
        }
    }

    pub fn try_extract_paddle(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        if !self.is_installed() {
            return Err(BrainError::Ocr(
                "PaddleOCR pack incomplete (needs det, rec, and ppocr_keys_v1.txt)".into(),
            ));
        }
        let temp_png = std::env::temp_dir().join(format!(
            "vvault_pocr_{}_{}.png",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let decoded = decode_for_ocr(path, max_edge_px, &temp_png);
        let (target_path, luma) = if let Some(ref img) = decoded {
            let (rgb, l) = prepare_ocr_image(img, max_edge_px, false);
            if image::DynamicImage::ImageRgb8(rgb)
                .save_with_format(&temp_png, image::ImageFormat::Png)
                .is_ok()
            {
                (temp_png.clone(), l)
            } else {
                (path.to_path_buf(), l)
            }
        } else {
            (path.to_path_buf(), 255.0)
        };
        let mut best = self.run_worker_once(&target_path, max_edge_px);
        if let Ok(ref txt) = best {
            if ocr_alnum_len(txt) < 4 && luma < 110.0 {
                if let Some(ref img) = decoded {
                    let (inv_rgb, _) = prepare_ocr_image(img, max_edge_px, true);
                    if image::DynamicImage::ImageRgb8(inv_rgb)
                        .save_with_format(&temp_png, image::ImageFormat::Png)
                        .is_ok()
                    {
                        if let Ok(alt) = self.run_worker_once(&temp_png, max_edge_px) {
                            if ocr_alnum_len(&alt) > ocr_alnum_len(txt) {
                                best = Ok(alt);
                            }
                        }
                    }
                }
            }
        }
        let _ = std::fs::remove_file(&temp_png);
        best
    }

    fn run_worker_once(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        let mut slot = ocr_worker_slot()
            .lock()
            .map_err(|_| BrainError::Ocr("OCR worker mutex poisoned".into()))?;

        let needs_respawn = match slot.as_ref() {
            Some(w) => w.model_dir != self.model_dir || w.last_used.elapsed() >= OCR_WORKER_IDLE_REUSE,
            None => true,
        };
        if needs_respawn {
            if let Some(old) = slot.take() {
                old.shutdown();
            }
            *slot = Some(self.spawn_worker()?);
        }

        let clean = crate::storage::strip_windows_verbatim(path).replace('/', "\\");
        let req = serde_json::json!({
            "op": "ocr",
            "path": clean,
            "max_edge_px": max_edge_px
        });

        let send_ok = if let Some(ref mut w) = *slot {
            writeln!(w.stdin, "{req}").is_ok() && w.stdin.flush().is_ok()
        } else {
            false
        };
        if !send_ok {
            if let Some(old) = slot.take() {
                old.kill_now();
            }
            return Err(BrainError::Ocr("PaddleOCR worker pipe closed".into()));
        }

        let resp_res = if let Some(ref mut w) = *slot {
            w.line_rx.recv_timeout(OCR_TIMEOUT)
        } else {
            return Err(BrainError::Ocr("PaddleOCR worker unavailable".into()));
        };

        match resp_res {
            Ok(line) => {
                if let Some(ref mut w) = *slot {
                    w.last_used = Instant::now();
                }
                let resp = serde_json::from_str::<serde_json::Value>(line.trim())
                    .map_err(|e| BrainError::Ocr(e.to_string()))?;
                if resp.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                    return Ok(resp
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string());
                }
                let err = resp
                    .get("error")
                    .and_then(|v| v.as_str())
                    .unwrap_or("PaddleOCR error")
                    .to_string();
                Err(BrainError::Ocr(err))
            }
            Err(_) => {
                if let Some(old) = slot.take() {
                    old.kill_now();
                }
                Err(BrainError::Ocr("PaddleOCR worker timed out after 15s".into()))
            }
        }
    }
}

impl OcrEngine for PaddleOcrOnnxEngine {
    fn engine_id(&self) -> &str {
        "paddleocr-onnx"
    }

    fn extract_text(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        if let Ok(text) = self.try_extract_paddle(path, max_edge_px) {
            if !text.trim().is_empty() {
                return Ok(text);
            }
        }
        // Clean fallback to zero-download built-in Windows OCR when PaddleOCR is missing or empty.
        WinRtOcrEngine.extract_text(path, max_edge_px)
    }
}

pub fn find_vvault_cli_binary() -> Result<PathBuf, BrainError> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = if cfg!(windows) {
                dir.join("vvault.exe")
            } else {
                dir.join("vvault")
            };
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    Err(BrainError::Ocr("vvault CLI binary not found next to executable".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paddle_is_not_installed_for_empty_dir_and_cli_lookup_safe() {
        let dir = std::env::temp_dir().join(format!("vvault_ocr_empty_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        let engine = PaddleOcrOnnxEngine { model_dir: dir.clone() };
        assert!(!engine.is_installed());
        let _ = find_vvault_cli_binary();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
