use std::path::Path;

use vvault_brain::{BrainError, OcrEngine};

/// Sharp-resolution OCR engine using Windows built-in `Windows.Media.Ocr` (zero download).
/// Always reads from the sharp source file scaled up to `max_edge_px` (default 1800px),
/// never from blurry 320px thumbnails.
pub struct WinRtOcrEngine;

impl OcrEngine for WinRtOcrEngine {
    fn engine_id(&self) -> &str {
        "winrt"
    }

    #[cfg(windows)]
    fn extract_text(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let clean = crate::storage::strip_windows_verbatim(path).replace('/', "\\");
        // Scale down only if image exceeds max_edge_px to preserve sharp text legibility.
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let temp_png = std::env::temp_dir().join(format!(
            "vvault_ocr_{}_{}.png",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let is_psd = matches!(ext.as_str(), "psd" | "psb");
        let is_direct_raster = matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff"
        );
        if !is_direct_raster && !is_psd {
            return Ok(String::new());
        }

        let ocr_input_path = if is_psd {
            match crate::media::extract_psd_preview_png(path, &temp_png, max_edge_px) {
                Ok(true) => crate::storage::strip_windows_verbatim(&temp_png).replace('/', "\\"),
                _ => return Ok(String::new()),
            }
        } else {
            match crate::media::open_image_sniffed(path) {
                Ok(img) => {
                    let target = max_edge_px.clamp(640, 3200);
                    let scaled = if img.width().max(img.height()) > target {
                        img.resize(target, target, image::imageops::FilterType::Triangle)
                    } else {
                        img
                    };
                    // Flatten RGBA onto opaque white so transparent screenshots OCR crisply.
                    let rgba = scaled.to_rgba8();
                    let mut rgb = image::RgbImage::new(rgba.width(), rgba.height());
                    for (x, y, px) in rgba.enumerate_pixels() {
                        let a = px[3] as f32 / 255.0;
                        let r = (px[0] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
                        let g = (px[1] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
                        let b = (px[2] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
                        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
                    }
                    if image::DynamicImage::ImageRgb8(rgb)
                        .save_with_format(&temp_png, image::ImageFormat::Png)
                        .is_ok()
                    {
                        crate::storage::strip_windows_verbatim(&temp_png).replace('/', "\\")
                    } else {
                        clean
                    }
                }
                Err(_) => clean,
            }
        };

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

        let out = std::process::Command::new("powershell.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .output();
        let _ = std::fs::remove_file(&temp_png);

        match out {
            Ok(o) if o.status.success() => Ok(String::from_utf8_lossy(&o.stdout).trim().to_string()),
            Ok(o) => Err(BrainError::Ocr(
                String::from_utf8_lossy(&o.stderr).trim().to_string(),
            )),
            Err(e) => Err(BrainError::Ocr(e.to_string())),
        }
    }

    #[cfg(not(windows))]
    fn extract_text(&self, _path: &Path, _max_edge_px: u32) -> Result<String, BrainError> {
        Ok(String::new())
    }
}

/// Optional PaddleOCR PP-OCRv4 Mobile ONNX adapter invoking the ephemeral `vvault embed-worker`
/// subprocess when installed, falling back cleanly to `WinRtOcrEngine` on Windows.
pub struct PaddleOcrOnnxEngine {
    pub model_dir: std::path::PathBuf,
}

impl PaddleOcrOnnxEngine {
    pub fn is_installed(&self) -> bool {
        self.model_dir.join("ch_PP-OCRv4_det_infer.onnx").is_file()
            && self.model_dir.join("ch_PP-OCRv4_rec_infer.onnx").is_file()
            && self.model_dir.join("ppocr_keys_v1.txt").is_file()
    }

    pub fn try_extract_paddle(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        if !self.is_installed() {
            return Err(BrainError::Ocr(
                "PaddleOCR pack incomplete (needs det, rec, and ppocr_keys_v1.txt)".into(),
            ));
        }
        let cli_bin = find_vvault_cli_binary()?;
        use std::io::{BufRead, BufReader, Write};
        use std::process::{Command, Stdio};
        let mut cmd = Command::new(cli_bin);
        cmd.args([
            "embed-worker",
            "--model-dir",
            &self.model_dir.to_string_lossy(),
            "--mode",
            "ocr",
            "--idle-timeout-secs",
            "5",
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

        let mut out_err = String::from("PaddleOCR worker did not respond");
        if let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            let _ = reader.read_line(&mut line);
            let clean = crate::storage::strip_windows_verbatim(path).replace('/', "\\");
            let req = serde_json::json!({
                "op": "ocr",
                "path": clean,
                "max_edge_px": max_edge_px
            });
            let _ = writeln!(stdin, "{req}");
            let _ = stdin.flush();
            line.clear();
            if reader.read_line(&mut line).is_ok() {
                if let Ok(resp) = serde_json::from_str::<serde_json::Value>(&line) {
                    if resp.get("ok").and_then(|v| v.as_bool()) == Some(true) {
                        let text = resp
                            .get("text")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
                        let _ = child.wait();
                        return Ok(text);
                    }
                    if let Some(err) = resp.get("error").and_then(|v| v.as_str()) {
                        out_err = err.to_string();
                    }
                }
            }
            let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
            let _ = child.wait();
        }
        Err(BrainError::Ocr(out_err))
    }
}

impl OcrEngine for PaddleOcrOnnxEngine {
    fn engine_id(&self) -> &str {
        "paddleocr-onnx"
    }

    fn extract_text(&self, path: &Path, max_edge_px: u32) -> Result<String, BrainError> {
        if let Ok(text) = self.try_extract_paddle(path, max_edge_px) {
            return Ok(text);
        }
        // Clean fallback to zero-download built-in Windows OCR when PaddleOCR pack is not ready.
        WinRtOcrEngine.extract_text(path, max_edge_px)
    }
}

pub fn find_vvault_cli_binary() -> Result<std::path::PathBuf, BrainError> {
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
