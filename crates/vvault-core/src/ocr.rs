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

        let clean = crate::storage::strip_windows_verbatim(path);
        // Scale down only if image exceeds max_edge_px to preserve sharp text legibility.
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tif" | "tiff"
        ) {
            return Ok(String::new());
        }

        let temp_png = std::env::temp_dir().join(format!(
            "vvault_ocr_{}_{}.png",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let ocr_input_path = match image::open(path) {
            Ok(img) => {
                let target = max_edge_px.clamp(640, 3200);
                let scaled = if img.width().max(img.height()) > target {
                    img.resize(target, target, image::imageops::FilterType::Triangle)
                } else {
                    img
                };
                if scaled.save_with_format(&temp_png, image::ImageFormat::Png).is_ok() {
                    crate::storage::strip_windows_verbatim(&temp_png)
                } else {
                    clean
                }
            }
            Err(_) => clean,
        };

        let escaped = ocr_input_path.replace('\'', "''");
        let ps_script = format!(
            r#"$ErrorActionPreference = 'Stop';
Add-Type -AssemblyName System.Runtime.WindowsRuntime;
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime];
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime];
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
$bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]);
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages();
if ($null -eq $engine) {{ Write-Output ''; exit 0; }}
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
