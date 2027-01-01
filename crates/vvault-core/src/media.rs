use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use image::{imageops::FilterType, DynamicImage, ImageFormat, RgbaImage};
use psd::Psd;
use regex::Regex;

use crate::db::normalize_hex;
use crate::CoreError;

#[derive(Debug, Clone, Default)]
pub struct MediaThumbResult {
    pub width: u32,
    pub height: u32,
    pub thumb_written: bool,
    pub palette: Vec<String>,
}

/// Checks PNG byte slice for the APNG `acTL` chunk appearing before `IDAT`
/// (ported directly from `vVaultNew/utils/apngDetector.ts`).
pub fn is_apng_bytes(bytes: &[u8]) -> bool {
    const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    if bytes.len() < 8 || bytes[..8] != PNG_SIG {
        return false;
    }

    let mut offset = 8usize;
    while offset + 8 <= bytes.len() {
        let len = u32::from_be_bytes([
            bytes[offset],
            bytes[offset + 1],
            bytes[offset + 2],
            bytes[offset + 3],
        ]) as usize;
        let chunk_type = &bytes[offset + 4..offset + 8];
        if chunk_type == b"acTL" {
            return true;
        }
        if chunk_type == b"IDAT" {
            return false;
        }
        match offset.checked_add(12 + len) {
            Some(next) if next > offset => offset = next,
            _ => break,
        }
    }
    false
}

pub fn is_apng_file(path: &Path) -> bool {
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut buf = [0u8; 8192];
    let Ok(n) = f.read(&mut buf) else {
        return false;
    };
    is_apng_bytes(&buf[..n])
}

pub fn is_animated_file(path: &Path, ext: &str) -> bool {
    match ext {
        "apng" => true,
        "png" => is_apng_file(path),
        "gif" => {
            let Ok(mut f) = File::open(path) else {
                return false;
            };
            let mut buf = Vec::with_capacity(65536);
            let _ = (&mut f).take(262_144).read_to_end(&mut buf);
            // Count GIF Graphic Control Extension markers (`0x21 0xF9 0x04`)
            buf.windows(3).filter(|w| *w == [0x21, 0xF9, 0x04]).count() > 1
        }
        "webp" => {
            let Ok(mut f) = File::open(path) else {
                return false;
            };
            let mut buf = [0u8; 4096];
            let Ok(n) = f.read(&mut buf) else {
                return false;
            };
            buf[..n].windows(4).any(|w| w == b"ANIM")
        }
        _ => false,
    }
}

/// Opens an image by sniffing its magic-byte header rather than trusting the file extension.
/// Fixes misnamed files such as JPEGs saved with a `.png` extension (e.g. `upscale_image_03.png`).
pub fn open_image_sniffed(path: &Path) -> Result<DynamicImage, image::ImageError> {
    let reader = image::ImageReader::open(path)?.with_guessed_format()?;
    reader.decode()
}

/// Fast header-only dimension probe using content-sniffed magic bytes.
pub fn sniff_image_dimensions(path: &Path) -> Option<(u32, u32)> {
    image::ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
}

/// Fast header-only dimension probe (avoids decoding full multi-hundred-MB rasters/PSDs).
pub fn probe_dimensions(path: &Path, ext: &str) -> Option<(u32, u32)> {
    match ext {
        "psd" | "psb" => {
            let mut f = File::open(path).ok()?;
            let mut hdr = [0u8; 26];
            f.read_exact(&mut hdr).ok()?;
            if &hdr[0..4] != b"8BPS" {
                return None;
            }
            let h = u32::from_be_bytes([hdr[14], hdr[15], hdr[16], hdr[17]]);
            let w = u32::from_be_bytes([hdr[18], hdr[19], hdr[20], hdr[21]]);
            Some((w, h))
        }
        "jpg" | "jpeg" | "png" | "apng" | "webp" | "gif" | "bmp" | "ico" | "tiff" | "tif" => {
            sniff_image_dimensions(path)
        }
        _ => None,
    }
}

/// Upgraded OKLab perceptual palette extraction:
/// - Samples up to 24,000 pixels and computes mean RGB per bucket (no hard snapping artifacts).
/// - Ignores transparent pixels (alpha < 200) and drops extreme fringe mat backgrounds when transparency exists.
/// - Takes the union of top 120 buckets by pixel count and top 80 buckets by chroma salience so vivid
///   minority accents (e.g. gold title text, red hair, deep blue sky on dark covers) survive truncation.
/// - Caps neutral/dark slots when high-chroma accents (chroma >= 0.08) are present.
pub fn extract_palette_from_rgba(rgba: &[u8], max_colors: usize) -> Vec<String> {
    if rgba.len() < 4 || max_colors == 0 {
        return vec![];
    }
    let pixel_count = rgba.len() / 4;
    let step_pixels = (pixel_count / 24_000).max(1);
    let step = step_pixels * 4;

    let mut transparent_pixels = 0usize;
    let mut opaque_samples = 0usize;
    type BucketKey = (u8, u8, u8);
    type BucketAcc = (usize, u64, u64, u64);
    let mut counts: HashMap<BucketKey, BucketAcc> = HashMap::new();
    let bucket = 12.0f64;

    let mut i = 0usize;
    while i + 3 < rgba.len() {
        let a = rgba[i + 3];
        if a < 200 {
            transparent_pixels += 1;
        } else {
            opaque_samples += 1;
            let q = |v: u8| -> u8 {
                (((v as f64) / bucket).round() * bucket)
                    .clamp(0.0, 255.0)
                    .round() as u8
            };
            let key = (q(rgba[i]), q(rgba[i + 1]), q(rgba[i + 2]));
            let entry = counts.entry(key).or_insert((0, 0, 0, 0));
            entry.0 += 1;
            entry.1 += rgba[i] as u64;
            entry.2 += rgba[i + 1] as u64;
            entry.3 += rgba[i + 2] as u64;
        }
        i += step;
    }

    if counts.is_empty() {
        return vec![];
    }

    type Rgb = (u8, u8, u8);
    type Oklab = (f64, f64, f64);

    let to_oklab = |(r, g, b): Rgb| -> Oklab {
        let hex = format!("#{r:02x}{g:02x}{b:02x}");
        if let Ok((_, _, _, l, a, bv)) = crate::db::hex_to_rgb_oklab(&hex) {
            (l, a, bv)
        } else {
            (0.0, 0.0, 0.0)
        }
    };
    let ok_dist = |p: Oklab, q: Oklab| -> f64 {
        let dl = p.0 - q.0;
        let da = p.1 - q.1;
        let db = p.2 - q.2;
        (dl * dl + da * da + db * db).sqrt()
    };

    let min_noise = (opaque_samples / 850).max(2);
    let mut all_buckets: Vec<(Rgb, usize, Oklab, f64)> = counts
        .into_values()
        .filter(|(cnt, _, _, _)| *cnt >= min_noise || opaque_samples < 64)
        .map(|(cnt, sr, sg, sb)| {
            let r = (sr as f64 / cnt as f64).round().clamp(0.0, 255.0) as u8;
            let g = (sg as f64 / cnt as f64).round().clamp(0.0, 255.0) as u8;
            let b = (sb as f64 / cnt as f64).round().clamp(0.0, 255.0) as u8;
            let rgb = (r, g, b);
            let lab = to_oklab(rgb);
            let chroma = (lab.1 * lab.1 + lab.2 * lab.2).sqrt();
            (rgb, cnt, lab, chroma)
        })
        .collect();

    if all_buckets.is_empty() {
        return vec![];
    }

    // Union of top 120 by raw frequency and top 80 by salience (chroma * sqrt(count)).
    all_buckets.sort_by_key(|a| std::cmp::Reverse(a.1));
    let mut selected_keys: HashSet<Rgb> = HashSet::new();
    let mut cand_lab: Vec<(Rgb, usize, Oklab, f64)> = Vec::new();
    for item in all_buckets.iter().take(120) {
        if selected_keys.insert(item.0) {
            cand_lab.push(*item);
        }
    }
    let mut by_salience = all_buckets;
    by_salience.sort_by(|a, b| {
        let sa = a.3 * (a.1 as f64).sqrt();
        let sb = b.3 * (b.1 as f64).sqrt();
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });
    for item in by_salience.into_iter().take(80) {
        if selected_keys.insert(item.0) {
            cand_lab.push(item);
        }
    }
    cand_lab.sort_by_key(|a| std::cmp::Reverse(a.1));

    // If image has notable transparency (>5% sampled pixels), drop extreme white/black fringe mat
    // when other colors exist.
    let sampled_total = (pixel_count / step_pixels).max(1);
    let has_transparency = transparent_pixels * 20 >= sampled_total;
    if has_transparency && cand_lab.len() > 2 {
        let top = cand_lab[0].0;
        let is_extreme_bg = (top.0 >= 242 && top.1 >= 242 && top.2 >= 242)
            || (top.0 <= 12 && top.1 <= 12 && top.2 <= 12);
        if is_extreme_bg {
            cand_lab.remove(0);
        }
    }

    let is_dark_or_neutral = |lab: Oklab, chroma: f64| -> bool {
        chroma < 0.055 || lab.0 < 0.16
    };
    let has_vivid_accents = cand_lab.iter().any(|(_, _, _, c)| *c >= 0.08);
    let max_neutral_slots = if has_vivid_accents { 2usize } else { max_colors };

    // Seed with the strongest balanced anchor: dominant color, unless top is near-black and a
    // vivid accent is strongly present (still allow neutral anchor in slot 1, capped at 2 total).
    let mut palette: Vec<(Rgb, Oklab, f64)> = vec![(cand_lab[0].0, cand_lab[0].2, cand_lab[0].3)];
    let mut neutral_used = usize::from(is_dark_or_neutral(cand_lab[0].2, cand_lab[0].3));

    // Pass 1: distinct high-chroma accents and well-separated hues (min delta-E >= 0.15).
    while palette.len() < max_colors && palette.len() < cand_lab.len() {
        let mut best: Option<(Rgb, Oklab, f64)> = None;
        let mut best_score = -1.0f64;
        for &(rgb, count, lab, chroma) in &cand_lab {
            if palette.iter().any(|(prgb, _, _)| *prgb == rgb) {
                continue;
            }
            if is_dark_or_neutral(lab, chroma) && neutral_used >= max_neutral_slots {
                continue;
            }
            let min_d = palette
                .iter()
                .map(|(_, plab, _)| ok_dist(lab, *plab))
                .fold(f64::MAX, f64::min);
            if min_d < 0.15 {
                continue;
            }
            let vivid_boost = if chroma >= 0.08 { 0.85 } else { 0.0 };
            let score = min_d * 2.4 + chroma * 3.1 + vivid_boost + (count as f64).ln() * 0.05;
            if score > best_score {
                best_score = score;
                best = Some((rgb, lab, chroma));
            }
        }
        if let Some(chosen) = best {
            if is_dark_or_neutral(chosen.1, chosen.2) {
                neutral_used += 1;
            }
            palette.push(chosen);
        } else {
            break;
        }
    }

    // Pass 2: fill remaining dynamic slots with secondary distinct shades (min delta-E >= 0.07).
    while palette.len() < max_colors && palette.len() < cand_lab.len() {
        let mut best: Option<(Rgb, Oklab, f64)> = None;
        let mut best_score = -1.0f64;
        for &(rgb, count, lab, chroma) in &cand_lab {
            if palette.iter().any(|(prgb, _, _)| *prgb == rgb) {
                continue;
            }
            if is_dark_or_neutral(lab, chroma) && neutral_used >= max_neutral_slots && has_vivid_accents {
                continue;
            }
            let min_d = palette
                .iter()
                .map(|(_, plab, _)| ok_dist(lab, *plab))
                .fold(f64::MAX, f64::min);
            if min_d < 0.07 {
                continue;
            }
            let score = min_d * 1.6 + chroma * 1.8 + (count as f64).ln() * 0.08;
            if score > best_score {
                best_score = score;
                best = Some((rgb, lab, chroma));
            }
        }
        if let Some(chosen) = best {
            if is_dark_or_neutral(chosen.1, chosen.2) {
                neutral_used += 1;
            }
            palette.push(chosen);
        } else {
            break;
        }
    }

    palette
        .into_iter()
        .map(|((r, g, b), _, _)| format!("#{r:02x}{g:02x}{b:02x}"))
        .collect()
}

/// Extracts a fast flattened PNG preview from a PSD/PSB file for OCR or fallback inspection.
/// Prefers embedded 8BIM thumbnails and Windows shell previews before falling back to
/// Experimental read-only PSD/PSB decoder powered by `storytold/craft-libs` (`craft-psd`),
/// gated behind `Settings -> Labs -> PSD Decoder Engine`.
pub(crate) fn decode_psd_with_craft(path: &Path, max_dim: u32) -> Option<DynamicImage> {
    let source = craft_psd::FileSource::open(path).ok().map(craft_psd::Source::new)?;
    // Fast O(1) header/resource path: use embedded thumbnail if it is reasonably sharp.
    if let Ok(head) = craft_psd::Head::from_source(&source) {
        if let Some(res) = head.resource(1036).or_else(|| head.resource(1033)) {
            if let Some(Ok(craft_psd::ResourceData::Thumbnail(thumb))) = res.parsed() {
                if let Ok(img) = image::load_from_memory(thumb) {
                    if img.width() >= 128 || img.height() >= 128 {
                        return Some(img);
                    }
                }
            }
        }
    }
    let decoded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let psd = craft_psd::PsdFile::from_source(source).ok()?;
        let w = psd.header.width;
        let h = psd.header.height;
        if w == 0 || h == 0 || (w as u64 * h as u64) > 64_000_000 {
            return None;
        }
        if let Ok(rgba) = psd.composite_rgba8() {
            return RgbaImage::from_raw(rgba.width, rgba.height, rgba.data)
                .map(DynamicImage::ImageRgba8);
        }
        if let Ok(flt) = psd.composite_f32() {
            let mut out = Vec::with_capacity(flt.data.len() * 4);
            for px in &flt.data {
                for &c in px {
                    out.push((c.clamp(0.0, 1.0) * 255.0).round() as u8);
                }
            }
            return RgbaImage::from_raw(flt.width, flt.height, out).map(DynamicImage::ImageRgba8);
        }
        None
    }))
    .ok()
    .flatten();
    decoded.or_else(|| extract_windows_shell_thumbnail(path, max_dim))
}

fn color_mode_label(mode: craft_psd::ColorMode) -> &'static str {
    match mode {
        craft_psd::ColorMode::Bitmap => "Bitmap",
        craft_psd::ColorMode::Grayscale => "Grayscale",
        craft_psd::ColorMode::Indexed => "Indexed",
        craft_psd::ColorMode::Rgb => "RGB",
        craft_psd::ColorMode::Cmyk => "CMYK",
        craft_psd::ColorMode::Multichannel => "Multichannel",
        craft_psd::ColorMode::Duotone => "Duotone",
        craft_psd::ColorMode::Lab => "Lab",
        craft_psd::ColorMode::Unknown(_) => "Unknown",
    }
}

fn scale_and_encode_png(img: DynamicImage, max_edge: u32) -> Option<Vec<u8>> {
    let target = max_edge.clamp(128, 4096);
    let scaled = if img.width().max(img.height()) > target {
        img.resize(target, target, FilterType::Triangle)
    } else {
        img
    };
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut out);
    scaled.write_to(&mut cursor, ImageFormat::Png).ok()?;
    Some(out)
}

/// Inspects a PSD/PSB file via `craft-psd` and returns metadata and layer list without forcing
/// pixel decode on every layer. Safe for very large and complex layered documents.
pub fn inspect_psd_with_craft(path: &Path) -> Result<serde_json::Value, CoreError> {
    let source = craft_psd::FileSource::open(path)
        .map(craft_psd::Source::new)
        .map_err(|e| CoreError::Io(std::io::Error::other(format!("psd open failed: {e}"))))?;

    let mut fallback_dims: Option<(u32, u32)> = None;
    let mut fallback_depth: Option<u16> = None;
    let mut fallback_mode: Option<&'static str> = None;
    let mut fallback_version: Option<&'static str> = None;
    let mut fallback_dpi: Option<f64> = None;
    let mut has_embedded_thumb = false;

    if let Ok(head) = craft_psd::Head::from_source(&source) {
        fallback_dims = Some((head.header.width, head.header.height));
        fallback_depth = Some(head.header.depth);
        fallback_mode = Some(color_mode_label(head.header.color_mode));
        fallback_version = Some(match head.header.version {
            craft_psd::Version::Psd => "PSD",
            craft_psd::Version::Psb => "PSB",
        });
        if let Some(res) = head.resource(1005) {
            if let Some(Ok(craft_psd::ResourceData::ResolutionInfo(ri))) = res.parsed() {
                let h_res = ri.h_res();
                if h_res.is_finite() && h_res > 0.0 {
                    fallback_dpi = Some((h_res * 10.0).round() / 10.0);
                }
            }
        }
        has_embedded_thumb = head.resource(1036).is_some() || head.resource(1033).is_some();
    }

    let parsed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        craft_psd::PsdFile::from_source(source).ok()
    }))
    .ok()
    .flatten();

    if let Some(psd) = parsed {
        let dpi = psd
            .resolution()
            .map(|r| (r.h_res() * 10.0).round() / 10.0)
            .filter(|v| v.is_finite() && *v > 0.0)
            .or(fallback_dpi);
        let version = match psd.header.version {
            craft_psd::Version::Psd => "PSD",
            craft_psd::Version::Psb => "PSB",
        };
        let layers: Vec<serde_json::Value> = psd
            .layers()
            .iter()
            .enumerate()
            .map(|(index, rec)| {
                let w = rec.rect.width().max(0);
                let h = rec.rect.height().max(0);
                let has_color_or_alpha = rec
                    .channels
                    .iter()
                    .any(|c| c.compression.is_some() && c.id >= -1);
                let has_bitmap = !rec.rect.is_empty() && has_color_or_alpha;
                serde_json::json!({
                    "index": index,
                    "name": rec.name(),
                    "hidden": rec.flags.hidden(),
                    "opacity": rec.opacity,
                    "blend_mode": format!("{:?}", rec.blend_mode),
                    "left": rec.rect.left,
                    "top": rec.rect.top,
                    "width": w,
                    "height": h,
                    "has_bitmap": has_bitmap,
                    "clipped": rec.clipping != 0,
                })
            })
            .collect();
        return Ok(serde_json::json!({
            "engine": "craft_psd",
            "version": version,
            "width": psd.header.width,
            "height": psd.header.height,
            "depth": psd.header.depth,
            "color_mode": color_mode_label(psd.header.color_mode),
            "channels": psd.header.channels,
            "dpi": dpi,
            "has_embedded_thumb": has_embedded_thumb || psd.resource(1036).is_some() || psd.resource(1033).is_some(),
            "layer_count": layers.len(),
            "layers": layers,
        }));
    }

    let (w, h) = fallback_dims.unwrap_or((0, 0));
    Ok(serde_json::json!({
        "engine": "craft_psd",
        "version": fallback_version.unwrap_or("PSD"),
        "width": w,
        "height": h,
        "depth": fallback_depth.unwrap_or(8),
        "color_mode": fallback_mode.unwrap_or("RGB"),
        "channels": 0,
        "dpi": fallback_dpi,
        "has_embedded_thumb": has_embedded_thumb,
        "layer_count": 0,
        "layers": [],
        "partial_metadata": true,
    }))
}

/// Renders a PSD/PSB merged composite PNG via `craft-psd` (never suppresses heavy files; falls
/// back gracefully to embedded thumbnail or Windows shell thumbnail when composite exceeds cap).
pub fn render_psd_composite_png_with_craft(path: &Path, max_edge: u32) -> Option<Vec<u8>> {
    let target = max_edge.clamp(256, 2560);
    let source = craft_psd::FileSource::open(path).ok().map(craft_psd::Source::new)?;

    let decoded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let psd = craft_psd::PsdFile::from_source(source).ok()?;
        let w = psd.header.width;
        let h = psd.header.height;
        if w == 0 || h == 0 || (w as u64 * h as u64) > 128_000_000 {
            return None;
        }
        if let Ok(rgba) = psd.composite_rgba8() {
            return RgbaImage::from_raw(rgba.width, rgba.height, rgba.data)
                .map(DynamicImage::ImageRgba8);
        }
        if let Ok(flt) = psd.composite_f32() {
            let mut out = Vec::with_capacity(flt.data.len() * 4);
            for px in &flt.data {
                for &c in px {
                    out.push((c.clamp(0.0, 1.0) * 255.0).round() as u8);
                }
            }
            return RgbaImage::from_raw(flt.width, flt.height, out).map(DynamicImage::ImageRgba8);
        }
        None
    }))
    .ok()
    .flatten();

    let img = decoded
        .or_else(|| {
            let src = craft_psd::FileSource::open(path).ok().map(craft_psd::Source::new)?;
            let head = craft_psd::Head::from_source(&src).ok()?;
            let res = head.resource(1036).or_else(|| head.resource(1033))?;
            if let Some(Ok(craft_psd::ResourceData::Thumbnail(thumb))) = res.parsed() {
                return image::load_from_memory(thumb).ok();
            }
            None
        })
        .or_else(|| extract_windows_shell_thumbnail(path, target))?;

    scale_and_encode_png(img, target)
}

/// Renders a single PSD/PSB layer bitmap PNG via `craft-psd`. Returns `None` if the layer has
/// no pixel bitmap (e.g. group divider, adjustment, or empty layer) without failing the viewer.
pub fn render_psd_layer_png_with_craft(
    path: &Path,
    layer_index: usize,
    max_edge: u32,
) -> Option<Vec<u8>> {
    let target = max_edge.clamp(128, 2048);
    let source = craft_psd::FileSource::open(path).ok().map(craft_psd::Source::new)?;
    let img = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let psd = craft_psd::PsdFile::from_source(source).ok()?;
        let layer = psd.layer(layer_index)?;
        if layer.record.rect.is_empty() {
            return None;
        }
        let rgba = layer.rgba8().ok()?;
        if rgba.width == 0 || rgba.height == 0 || rgba.data.is_empty() {
            return None;
        }
        RgbaImage::from_raw(rgba.width, rgba.height, rgba.data).map(DynamicImage::ImageRgba8)
    }))
    .ok()
    .flatten()?;
    scale_and_encode_png(img, target)
}

/// Renders a high-resolution embedded preview PNG (up to 2048px) for Affinity and ZIP-based
/// design files (`.af`, `.afphoto`, `.afdesign`, `.afpub`, `.fig`, `.sketch`, `.kra`, `.ora`, `.procreate`).
pub fn render_design_preview_png(path: &Path, ext: &str, max_edge: u32) -> Option<Vec<u8>> {
    let target = max_edge.clamp(256, 2560);
    let ext_lc = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let img = match ext_lc.as_str() {
        "afphoto" | "afdesign" | "afpub" | "af" => extract_affinity_thmb_png(path)
            .or_else(|| extract_embedded_png_thumbnail(path))
            .or_else(|| extract_windows_shell_thumbnail(path, target)),
        "fig" => extract_zip_preview_image(path, &["thumbnail.png"], Some("images/"))
            .or_else(|| extract_windows_shell_thumbnail(path, target)),
        "sketch" => extract_zip_preview_image(path, &["previews/preview.png", "preview.png"], None)
            .or_else(|| extract_windows_shell_thumbnail(path, target)),
        "kra" | "ora" => extract_zip_preview_image(
            path,
            &["mergedimage.png", "preview.png", "Thumbnails/thumbnail.png"],
            None,
        )
        .or_else(|| extract_windows_shell_thumbnail(path, target)),
        "procreate" => extract_zip_preview_image(path, &["QuickLook/Thumbnail.png"], None)
            .or_else(|| extract_windows_shell_thumbnail(path, target)),
        _ => extract_windows_shell_thumbnail(path, target),
    }?;
    scale_and_encode_png(img, target)
}

/// size-guarded, panic-safe `psd` crate decoding (avoiding known slice-OOB panics in psd 0.3.5).
pub fn extract_psd_preview_png(path: &Path, dest_png: &Path, max_edge_px: u32) -> Result<bool, CoreError> {
    let target = max_edge_px.clamp(640, 2400);
    let dyn_img: Option<DynamicImage> = if crate::labs::active_psd_engine() == crate::labs::PsdEngine::CraftPsd {
        decode_psd_with_craft(path, target)
    } else {
        None
    }
    .or_else(|| extract_psd_embedded_thumbnail(path))
        .or_else(|| extract_windows_shell_thumbnail(path, target))
        .or_else(|| {
            let file_size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
            let dims_ok = probe_dimensions(path, "psd")
                .is_some_and(|(w, h)| w <= 6000 && h <= 6000 && (w as u64 * h as u64) <= 36_000_000);
            if file_size > 25 * 1024 * 1024 || !dims_ok {
                return None;
            }
            let bytes = std::fs::read(path).ok()?;
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let psd = Psd::from_bytes(&bytes).ok()?;
                let w = psd.width();
                let h = psd.height();
                if w == 0 || h == 0 {
                    return None;
                }
                RgbaImage::from_raw(w, h, psd.rgba()).map(DynamicImage::ImageRgba8)
            }))
            .ok()
            .flatten()
        });
    let Some(dyn_img) = dyn_img else {
        return Ok(false);
    };
    let w = dyn_img.width();
    let h = dyn_img.height();
    if w == 0 || h == 0 {
        return Ok(false);
    }
    let scaled = if w.max(h) > target {
        dyn_img.resize(target, target, FilterType::Triangle)
    } else {
        dyn_img
    };
    let flat = scaled.to_rgba8();
    let mut rgb = image::RgbImage::new(flat.width(), flat.height());
    for (x, y, px) in flat.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let r = (px[0] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
        let g = (px[1] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
        let b = (px[2] as f32 * a + 255.0 * (1.0 - a)).round() as u8;
        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }
    DynamicImage::ImageRgb8(rgb)
        .save_with_format(dest_png, ImageFormat::Png)
        .map_err(|e| CoreError::Validation(format!("psd preview save failed: {e}")))?;
    Ok(true)
}

/// Port of `vVaultNew/utils/colorParsing.ts` for `.colour` files.
pub fn extract_colors_from_text(text: &str) -> Vec<String> {
    if text.trim().is_empty() {
        return vec![];
    }

    let mut matches: Vec<(usize, String)> = Vec::new();
    let hex_re =
        Regex::new(r"#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b")
            .unwrap();
    for m in hex_re.find_iter(text) {
        let raw = m.as_str();
        let hex6 = if raw.len() == 9 || raw.len() == 5 {
            // Strip alpha channel for DB normalization
            let base = &raw[..if raw.len() == 9 { 7 } else { 4 }];
            normalize_hex(base).ok()
        } else {
            normalize_hex(raw).ok()
        };
        if let Some(h) = hex6 {
            matches.push((m.start(), h));
        }
    }

    let rgb_re = Regex::new(r"(?i)rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)").unwrap();
    for cap in rgb_re.captures_iter(text) {
        if let (Some(m0), Ok(r), Ok(g), Ok(b)) = (
            cap.get(0),
            cap[1].parse::<u8>(),
            cap[2].parse::<u8>(),
            cap[3].parse::<u8>(),
        ) {
            matches.push((m0.start(), format!("#{r:02x}{g:02x}{b:02x}")));
        }
    }

    let hsl_re = Regex::new(r"(?i)hsla?\(\s*(\d+)\s*,\s*(\d+)%\s*,\s*(\d+)%").unwrap();
    for cap in hsl_re.captures_iter(text) {
        if let (Some(m0), Ok(h), Ok(s), Ok(l)) = (
            cap.get(0),
            cap[1].parse::<f64>(),
            cap[2].parse::<f64>(),
            cap[3].parse::<f64>(),
        ) {
            let (r, g, b) = hsl_to_rgb(h, s, l);
            matches.push((m0.start(), format!("#{r:02x}{g:02x}{b:02x}")));
        }
    }

    let named = named_css_colors();
    let word_re = Regex::new(r"\b[a-zA-Z]+\b").unwrap();
    for m in word_re.find_iter(text) {
        let lower = m.as_str().to_ascii_lowercase();
        if let Some(&hex) = named.get(lower.as_str()) {
            matches.push((m.start(), hex.to_string()));
        }
    }

    matches.sort_by_key(|(idx, _)| *idx);
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for (_, hex) in matches {
        if seen.insert(hex.clone()) {
            out.push(hex);
        }
    }
    out
}

fn hsl_to_rgb(h_deg: f64, s_pct: f64, l_pct: f64) -> (u8, u8, u8) {
    let h = (h_deg % 360.0) / 360.0;
    let s = (s_pct / 100.0).clamp(0.0, 1.0);
    let l = (l_pct / 100.0).clamp(0.0, 1.0);
    if s == 0.0 {
        let v = (l * 255.0).round() as u8;
        return (v, v, v);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let hue2rgb = |mut t: f64| -> f64 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            return p + (q - p) * 6.0 * t;
        }
        if t < 0.5 {
            return q;
        }
        if t < 2.0 / 3.0 {
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        }
        p
    };
    (
        (hue2rgb(h + 1.0 / 3.0) * 255.0).round() as u8,
        (hue2rgb(h) * 255.0).round() as u8,
        (hue2rgb(h - 1.0 / 3.0) * 255.0).round() as u8,
    )
}

fn named_css_colors() -> HashMap<&'static str, &'static str> {
    HashMap::from([
        ("black", "#000000"),
        ("white", "#ffffff"),
        ("red", "#ff0000"),
        ("green", "#008000"),
        ("blue", "#0000ff"),
        ("yellow", "#ffff00"),
        ("cyan", "#00ffff"),
        ("magenta", "#ff00ff"),
        ("orange", "#ffa500"),
        ("purple", "#800080"),
        ("pink", "#ffc0cb"),
        ("gold", "#ffd700"),
        ("silver", "#c0c0c0"),
        ("gray", "#808080"),
        ("grey", "#808080"),
        ("teal", "#008080"),
        ("navy", "#000080"),
        ("indigo", "#4b0082"),
        ("coral", "#ff7f50"),
        ("crimson", "#dc143c"),
        ("lime", "#00ff00"),
        ("olive", "#808000"),
        ("violet", "#ee82ee"),
    ])
}

#[cfg(windows)]
fn extract_windows_shell_thumbnail(path: &Path, max_dim: u32) -> Option<DynamicImage> {
    extract_windows_shell_thumbnail_inner(path, max_dim, false)
}

#[cfg(windows)]
pub fn extract_windows_shell_thumbnail_cached_only(path: &Path, max_dim: u32) -> Option<DynamicImage> {
    extract_windows_shell_thumbnail_inner(path, max_dim, true)
}

#[cfg(not(windows))]
pub fn extract_windows_shell_thumbnail_cached_only(_path: &Path, _max_dim: u32) -> Option<DynamicImage> {
    None
}

#[cfg(windows)]
struct ShellThumbReq {
    clean_path: String,
    size_px: i32,
    cached_only: bool,
    retry_resize_to_fit: bool,
    reply: std::sync::mpsc::SyncSender<Option<DynamicImage>>,
}

#[cfg(windows)]
fn shell_thumb_sender() -> &'static std::sync::mpsc::Sender<ShellThumbReq> {
    static SENDER: std::sync::OnceLock<std::sync::mpsc::Sender<ShellThumbReq>> =
        std::sync::OnceLock::new();
    SENDER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<ShellThumbReq>();
        let _ = std::thread::Builder::new()
            .name("vvault-win-shell-sta".into())
            .spawn(move || {
                use windows::Win32::System::Com::{
                    CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
                    COINIT_DISABLE_OLE1DDE,
                };
                let hr = unsafe {
                    CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
                };
                let need_uninit = hr.is_ok();
                while let Ok(req) = rx.recv() {
                    let img = run_shell_image_factory_on_sta(
                        &req.clean_path,
                        req.size_px,
                        req.cached_only,
                        req.retry_resize_to_fit,
                    );
                    let _ = req.reply.send(img);
                }
                if need_uninit {
                    unsafe { CoUninitialize() };
                }
            });
        tx
    })
}

#[cfg(windows)]
fn run_shell_image_factory_on_sta(
    clean_path: &str,
    size_px: i32,
    cached_only: bool,
    retry_resize_to_fit: bool,
) -> Option<DynamicImage> {
    use std::ffi::c_void;
    use windows::core::HSTRING;
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, SelectObject, BITMAP,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
    };
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_INCACHEONLY, SIIGBF_RESIZETOFIT, SIIGBF_THUMBNAILONLY,
    };

    struct BitmapGuard(HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteObject(HGDIOBJ(self.0.0));
            }
        }
    }

    let wide = HSTRING::from(clean_path);
    let primary_flags = if cached_only {
        SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK | SIIGBF_INCACHEONLY
    } else {
        SIIGBF_THUMBNAILONLY | SIIGBF_BIGGERSIZEOK
    };

    unsafe {
        let factory: IShellItemImageFactory = match SHCreateItemFromParsingName(&wide, None) {
            Ok(f) => f,
            Err(err) => {
                eprintln!(
                    "vvault shell thumb SHCreateItemFromParsingName failed ({clean_path}): 0x{:08x}",
                    err.code().0 as u32
                );
                return None;
            }
        };

        let size = SIZE {
            cx: size_px,
            cy: size_px,
        };
        let hbmp = match factory.GetImage(size, primary_flags) {
            Ok(h) => h,
            Err(err) => {
                if retry_resize_to_fit && !cached_only {
                    match factory.GetImage(size, SIIGBF_RESIZETOFIT | SIIGBF_BIGGERSIZEOK) {
                        Ok(h) => h,
                        Err(err2) => {
                            eprintln!(
                                "vvault shell thumb GetImage failed ({clean_path}): primary=0x{:08x} retry=0x{:08x}",
                                err.code().0 as u32,
                                err2.code().0 as u32
                            );
                            return None;
                        }
                    }
                } else {
                    return None;
                }
            }
        };
        let _bmp_guard = BitmapGuard(hbmp);

        let mut bm = BITMAP::default();
        if GetObjectW(
            HGDIOBJ(hbmp.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some((&mut bm as *mut BITMAP).cast::<c_void>()),
        ) == 0
        {
            return None;
        }
        let w = bm.bmWidth.max(0) as u32;
        let h = bm.bmHeight.unsigned_abs();
        if w == 0 || h == 0 || w > 4096 || h > 4096 {
            return None;
        }

        let hdc = CreateCompatibleDC(None);
        if hdc.is_invalid() {
            return None;
        }
        let prev = SelectObject(hdc, HGDIOBJ(hbmp.0));
        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut buf = vec![0u8; (w as usize) * (h as usize) * 4];
        let scan_lines = GetDIBits(
            hdc,
            hbmp,
            0,
            h,
            Some(buf.as_mut_ptr().cast::<c_void>()),
            &mut bi,
            DIB_RGB_COLORS,
        );
        let _ = SelectObject(hdc, prev);
        let _ = DeleteDC(hdc);
        if scan_lines == 0 {
            return None;
        }

        let mut has_nonzero_alpha = false;
        let (chunks, _) = buf.as_chunks_mut::<4>();
        for px in chunks {
            px.swap(0, 2);
            if px[3] != 0 {
                has_nonzero_alpha = true;
            }
        }
        if !has_nonzero_alpha {
            let (chunks, _) = buf.as_chunks_mut::<4>();
            for px in chunks {
                px[3] = 255;
            }
        }
        RgbaImage::from_raw(w, h, buf).map(DynamicImage::ImageRgba8)
    }
}

#[cfg(windows)]
fn extract_windows_shell_thumbnail_inner(
    path: &Path,
    max_dim: u32,
    cached_only: bool,
) -> Option<DynamicImage> {
    let size_px = max_dim.clamp(64, 512) as i32;
    let abs = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    // Strip Win32 verbatim prefix (\\?\) so SHCreateItemFromParsingName never rejects with E_INVALIDARG.
    let clean_path = crate::storage::strip_windows_verbatim(&abs);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let retry_resize_to_fit = matches!(
        ext.as_str(),
        "af" | "afphoto" | "afdesign" | "afpub" | "ai" | "fig" | "psd" | "psb"
    );

    let (reply_tx, reply_rx) = std::sync::mpsc::sync_channel(1);
    shell_thumb_sender()
        .send(ShellThumbReq {
            clean_path,
            size_px,
            cached_only,
            retry_resize_to_fit,
            reply: reply_tx,
        })
        .ok()?;
    reply_rx
        .recv_timeout(std::time::Duration::from_secs(4))
        .ok()
        .flatten()
}

#[cfg(not(windows))]
fn extract_windows_shell_thumbnail(_path: &Path, _max_dim: u32) -> Option<DynamicImage> {
    None
}

fn extract_psd_embedded_thumbnail(path: &Path) -> Option<DynamicImage> {
    let mut f = File::open(path).ok()?;
    let mut hdr = [0u8; 26];
    f.read_exact(&mut hdr).ok()?;
    if &hdr[0..4] != b"8BPS" {
        return None;
    }
    let version = u16::from_be_bytes([hdr[4], hdr[5]]);
    if version != 1 && version != 2 {
        return None;
    }

    let mut len_buf = [0u8; 4];
    f.read_exact(&mut len_buf).ok()?;
    let color_mode_len = u32::from_be_bytes(len_buf) as i64;
    if color_mode_len > 64 * 1024 * 1024 {
        return None;
    }
    if color_mode_len > 0 {
        f.seek(SeekFrom::Current(color_mode_len)).ok()?;
    }

    f.read_exact(&mut len_buf).ok()?;
    let res_len = u32::from_be_bytes(len_buf) as usize;
    if !(12..=16 * 1024 * 1024).contains(&res_len) {
        return None;
    }

    let mut res_buf = vec![0u8; res_len];
    f.read_exact(&mut res_buf).ok()?;

    let mut pos = 0usize;
    while pos + 12 <= res_buf.len() {
        if &res_buf[pos..pos + 4] != b"8BIM" {
            break;
        }
        pos += 4;
        let res_id = u16::from_be_bytes([res_buf[pos], res_buf[pos + 1]]);
        pos += 2;

        if pos >= res_buf.len() {
            break;
        }
        let name_len = res_buf[pos] as usize;
        let padded_name_len = ((1 + name_len) + 1) & !1;
        if pos + padded_name_len + 4 > res_buf.len() {
            break;
        }
        pos += padded_name_len;

        let data_len = u32::from_be_bytes([
            res_buf[pos],
            res_buf[pos + 1],
            res_buf[pos + 2],
            res_buf[pos + 3],
        ]) as usize;
        pos += 4;
        if pos + data_len > res_buf.len() {
            break;
        }

        if (res_id == 1036 || res_id == 1033) && data_len > 28 {
            let thumb_bytes = &res_buf[pos + 28..pos + data_len];
            if let Ok(img) = image::load_from_memory_with_format(thumb_bytes, ImageFormat::Jpeg) {
                if img.width() >= 16 && img.height() >= 16 {
                    return Some(img);
                }
            }
        }

        let padded_data_len = (data_len + 1) & !1;
        pos = pos.saturating_add(padded_data_len);
    }
    None
}

/// Scans BOTH head (first 2 MB) and tail (last 6 MB) of Affinity/creative containers and returns
/// the largest valid embedded PNG preview (skipping tiny icon sprites < 64x64).
pub fn extract_embedded_png_thumbnail(path: &Path) -> Option<DynamicImage> {
    const HEAD_BYTES: u64 = 2 * 1024 * 1024;
    const TAIL_BYTES: u64 = 6 * 1024 * 1024;

    let mut f = File::open(path).ok()?;
    let file_len = f.metadata().ok()?.len();
    let mut best: Option<(u64, DynamicImage)> = None;

    let mut head = Vec::with_capacity(file_len.min(HEAD_BYTES) as usize);
    (&mut f).take(HEAD_BYTES).read_to_end(&mut head).ok()?;
    scan_png_candidates(&head, &mut best);

    if file_len > HEAD_BYTES {
        let tail_start = file_len.saturating_sub(TAIL_BYTES).max(HEAD_BYTES);
        if tail_start < file_len && f.seek(SeekFrom::Start(tail_start)).is_ok() {
            let mut tail = Vec::with_capacity((file_len - tail_start) as usize);
            (&mut f).take(TAIL_BYTES).read_to_end(&mut tail).ok()?;
            scan_png_candidates(&tail, &mut best);
        }
    }

    best.map(|(_, img)| img)
}

/// O(1) seek reader for Affinity v1/v2/v3 (`\x00\xffKA`, `nsrP`, `#Inf`, `Thmb`) embedded preview PNG.
pub fn extract_affinity_thmb_png(path: &Path) -> Option<DynamicImage> {
    use std::io::{Read, Seek, SeekFrom};
    const HEADER_LEN: usize = 72;
    const RECORD_LEN: usize = 29;
    const MAX_PREVIEW_BYTES: usize = 16 << 20;

    let mut f = std::fs::File::open(path).ok()?;
    let file_len = f.metadata().ok()?.len();
    if file_len < HEADER_LEN as u64 {
        return None;
    }
    let mut head = [0u8; HEADER_LEN];
    f.read_exact(&mut head).ok()?;
    if &head[0..4] != b"\x00\xffKA" {
        return None;
    }
    let version = u16::from_le_bytes([head[4], head[5]]);
    let flags = u16::from_le_bytes([head[6], head[7]]);
    if !(8..=12).contains(&version) || (flags & 3) != 0 {
        return None;
    }
    if &head[8..12] != b"nsrP" || &head[12..16] != b"#Inf" || &head[68..72] != b"Prot" {
        return None;
    }
    let thumb_offset = u64::from_le_bytes(head[24..32].try_into().ok()?);
    if thumb_offset < HEADER_LEN as u64 || thumb_offset.checked_add(RECORD_LEN as u64)? > file_len {
        return None;
    }
    f.seek(SeekFrom::Start(thumb_offset)).ok()?;
    let mut rec = [0u8; RECORD_LEN];
    f.read_exact(&mut rec).ok()?;
    if &rec[0..8] != b"\xff\xff\xff\xffThmb" {
        return None;
    }
    let rec_ver = u32::from_le_bytes(rec[8..12].try_into().ok()?);
    let rec_enc = rec[28];
    if rec_ver != 1 || rec_enc != 1 {
        return None;
    }
    let png_size = u32::from_le_bytes(rec[24..28].try_into().ok()?) as usize;
    if png_size == 0 || png_size > MAX_PREVIEW_BYTES {
        return None;
    }
    if thumb_offset.checked_add(RECORD_LEN as u64 + png_size as u64)? > file_len {
        return None;
    }
    let mut png = vec![0u8; png_size];
    f.read_exact(&mut png).ok()?;
    image::load_from_memory_with_format(&png, ImageFormat::Png).ok()
}

/// Reads an embedded preview image from ZIP-based design archives (`.fig`, `.sketch`, `.kra`, `.ora`, `.procreate`).
pub fn extract_zip_preview_image(
    path: &Path,
    candidates: &[&str],
    fallback_largest_in_prefix: Option<&str>,
) -> Option<DynamicImage> {
    use std::io::Read;
    const MAX_MEMBER_BYTES: u64 = 24 << 20;

    let file = std::fs::File::open(path).ok()?;
    let mut archive = zip::ZipArchive::new(file).ok()?;
    for name in candidates {
        let idx_opt = (0..archive.len()).find(|&i| {
            archive
                .by_index(i)
                .ok()
                .is_some_and(|e| e.name().replace('\\', "/").eq_ignore_ascii_case(name))
        });
        if let Some(i) = idx_opt {
            if let Ok(mut entry) = archive.by_index(i) {
                if entry.size() > 0 && entry.size() <= MAX_MEMBER_BYTES {
                    let mut buf = Vec::with_capacity(entry.size() as usize);
                    if entry.read_to_end(&mut buf).is_ok() {
                        if let Ok(img) = image::load_from_memory(&buf) {
                            return Some(img);
                        }
                    }
                }
            }
        }
    }
    if let Some(prefix) = fallback_largest_in_prefix {
        let mut best_idx: Option<(usize, u64)> = None;
        for i in 0..archive.len() {
            if let Ok(entry) = archive.by_index(i) {
                let n = entry.name().replace('\\', "/").to_ascii_lowercase();
                if n.starts_with(prefix)
                    && entry.size() > 4096
                    && entry.size() <= MAX_MEMBER_BYTES
                    && best_idx.is_none_or(|(_, s)| entry.size() > s)
                {
                    best_idx = Some((i, entry.size()));
                }
            }
        }
        if let Some((i, _)) = best_idx {
            if let Ok(mut entry) = archive.by_index(i) {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                if entry.read_to_end(&mut buf).is_ok() {
                    return image::load_from_memory(&buf).ok();
                }
            }
        }
    }
    None
}

/// Fast single-frame FFmpeg fallback thumbnail for videos when Windows Shell returns none.
fn extract_ffmpeg_single_frame(path: &Path) -> Option<DynamicImage> {
    let ffmpeg = crate::ffmpeg_manager::resolve_ffmpeg()?;
    let tmp = std::env::temp_dir().join(format!(
        "vvault_vthumb_{}_{}.jpg",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    let mut cmd = std::process::Command::new(ffmpeg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let ok = cmd
        .args(["-hide_banner", "-loglevel", "error", "-y", "-ss", "0.5", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf", "scale=640:-2"])
        .arg(&tmp)
        .status()
        .is_ok_and(|s| s.success());
    let img = if ok { image::open(&tmp).ok() } else { None };
    let _ = std::fs::remove_file(&tmp);
    img
}

fn scan_png_candidates(buf: &[u8], best: &mut Option<(u64, DynamicImage)>) {
    const PNG_SIG: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    const PNG_IEND: [u8; 8] = [0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82];
    let mut pos = 0usize;
    while pos + 16 <= buf.len() {
        let Some(rel_start) = buf[pos..].windows(8).position(|w| w == PNG_SIG) else {
            break;
        };
        let start = pos + rel_start;
        let Some(rel_end) = buf[start + 8..].windows(8).position(|w| w == PNG_IEND) else {
            break;
        };
        let end = start + 8 + rel_end + 8;
        if let Ok(img) = image::load_from_memory_with_format(&buf[start..end], ImageFormat::Png) {
            let area = img.width() as u64 * img.height() as u64;
            if img.width() >= 64
                && img.height() >= 64
                && best.as_ref().is_none_or(|(best_area, _)| area > *best_area)
            {
                *best = Some((area, img));
            }
        }
        pos = end;
    }
}

/// Computes and stores the compact 72-byte visual fingerprint (PDQ 256-bit + 5-tile dHash)
/// directly from an already-decoded image/thumbnail.
pub fn store_visual_hash_for_image(
    conn: &rusqlite::Connection,
    entry_id: i64,
    img: &DynamicImage,
) -> Result<(), CoreError> {
    let fp = vvault_brain::compute_visual_fingerprint(img);
    let tile_bytes = fp.tile_bytes();
    let now = crate::db::now_iso();
    conn.execute(
        "INSERT INTO entry_visual_hashes (entry_id, pdq_hash, pdq_quality, tile_dhashes, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(entry_id) DO UPDATE SET
           pdq_hash = excluded.pdq_hash,
           pdq_quality = excluded.pdq_quality,
           tile_dhashes = excluded.tile_dhashes,
           updated_at = excluded.updated_at",
        rusqlite::params![entry_id, fp.pdq.0.as_slice(), fp.quality as i64, tile_bytes.as_slice(), now],
    )?;
    Ok(())
}

/// Loads the cached WebP thumbnail for `thumb_key` and persists its PDQ + 5-tile dHash fingerprint.
pub fn store_visual_hash_for_thumb(
    conn: &rusqlite::Connection,
    vault_dir: &Path,
    entry_id: i64,
    thumb_key: &str,
) -> Result<(), CoreError> {
    let Some(thumb_path) = crate::storage::resolve_existing_thumb(vault_dir, thumb_key) else {
        return Ok(());
    };
    let Ok(img) = open_image_sniffed(&thumb_path) else {
        return Ok(());
    };
    store_visual_hash_for_image(conn, entry_id, &img)
}

/// Decodes media and saves directly into `<vault_dir>/library/thumbs/<2-char>/<safe_key>.webp`.
pub fn generate_entry_thumbnail_and_palette(
    path: &Path,
    ext: &str,
    vault_dir: &Path,
    thumb_key: &str,
    max_dim: u32,
) -> Result<MediaThumbResult, CoreError> {
    let target = crate::storage::entry_thumb_path(vault_dir, thumb_key);
    if target.is_file() {
        // A cached thumbnail is still a valid image source for palette backfill.
        let palette = open_image_sniffed(&target)
            .map(|img| extract_palette_from_rgba(img.to_rgba8().as_raw(), 7))
            .unwrap_or_default();
        return Ok(MediaThumbResult {
            width: 0,
            height: 0,
            thumb_written: true,
            palette,
        });
    }
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        generate_thumbnail_to_path(path, ext, &target, max_dim)
    }));
    match outcome {
        Ok(res) => res,
        Err(_) => {
            eprintln!(
                "vvault-core: recovered from panic while generating thumbnail for {}",
                path.display()
            );
            Ok(MediaThumbResult::default())
        }
    }
}

fn generate_thumbnail_to_path(
    path: &Path,
    ext: &str,
    thumb_path: &Path,
    max_dim: u32,
) -> Result<MediaThumbResult, CoreError> {
    let parent = thumb_path
        .parent()
        .ok_or_else(|| CoreError::Validation("invalid thumbnail path".into()))?;
    let stem = thumb_path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| CoreError::Validation("invalid thumbnail filename".into()))?;
    let res = generate_thumbnail_and_palette_inner(path, ext, parent, stem, max_dim)?;
    Ok(MediaThumbResult {
        thumb_written: thumb_path.is_file(),
        ..res
    })
}

/// Decodes raster images, PSDs, Affinity/video/vector Windows shell previews, writes a WebP thumbnail,
/// and extracts up to 7 palette colors.
pub fn generate_thumbnail_and_palette(
    path: &Path,
    ext: &str,
    thumbs_dir: &Path,
    thumb_key: &str,
    max_dim: u32,
) -> Result<MediaThumbResult, CoreError> {
    let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        generate_thumbnail_and_palette_inner(path, ext, thumbs_dir, thumb_key, max_dim)
    }));
    match outcome {
        Ok(res) => res,
        Err(_) => {
            eprintln!(
                "vvault-core: recovered from panic while generating thumbnail for {}",
                path.display()
            );
            Ok(MediaThumbResult::default())
        }
    }
}

fn generate_thumbnail_and_palette_inner(
    path: &Path,
    ext: &str,
    thumbs_dir: &Path,
    thumb_key: &str,
    max_dim: u32,
) -> Result<MediaThumbResult, CoreError> {
    let ext_lc = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    if ext_lc == "colour" {
        let text = std::fs::read_to_string(path).unwrap_or_default();
        return Ok(MediaThumbResult {
            width: 0,
            height: 0,
            thumb_written: false,
            palette: extract_colors_from_text(&text).into_iter().take(7).collect(),
        });
    }

    // Fonts, URLs, plain text/code, audio, and archives carry no image thumbnail/color DNA
    if matches!(
        ext_lc.as_str(),
        "ttf"
            | "otf"
            | "woff"
            | "woff2"
            | "url"
            | "txt"
            | "md"
            | "json"
            | "ts"
            | "tsx"
            | "js"
            | "mjs"
            | "rs"
            | "css"
            | "html"
            | "htm"
            | "yaml"
            | "yml"
            | "toml"
            | "sql"
            | "py"
            | "cpp"
            | "c"
            | "xml"
            | "csv"
            | "log"
            | "ini"
            | "sh"
            | "ps1"
            | "cmd"
            | "bat"
            | "mp3"
            | "wav"
            | "ogg"
            | "flac"
            | "m4a"
            | "zip"
    ) {
        return Ok(MediaThumbResult::default());
    }

    let dyn_img: Option<DynamicImage> = match ext_lc.as_str() {
        "psd" | "psb" => {
            let craft_first = if crate::labs::active_psd_engine() == crate::labs::PsdEngine::CraftPsd {
                decode_psd_with_craft(path, max_dim)
            } else {
                None
            };
            craft_first
                .or_else(|| extract_psd_embedded_thumbnail(path))
                .or_else(|| extract_windows_shell_thumbnail(path, max_dim))
                .or_else(|| {
                    let file_size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                    let dims_ok = probe_dimensions(path, &ext_lc)
                        .is_some_and(|(w, h)| w <= 6000 && h <= 6000 && (w as u64 * h as u64) <= 36_000_000);
                    if file_size > 25 * 1024 * 1024 || !dims_ok {
                        return None;
                    }
                    let bytes = std::fs::read(path).ok()?;
                    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        let psd = Psd::from_bytes(&bytes).ok()?;
                        RgbaImage::from_raw(psd.width(), psd.height(), psd.rgba())
                            .map(DynamicImage::ImageRgba8)
                    }))
                    .ok()
                    .flatten()
                })
        }
        "afphoto" | "afdesign" | "afpub" | "af" => extract_affinity_thmb_png(path)
            .or_else(|| extract_embedded_png_thumbnail(path))
            .or_else(|| extract_windows_shell_thumbnail(path, max_dim)),
        "fig" => extract_zip_preview_image(path, &["thumbnail.png"], Some("images/"))
            .or_else(|| extract_windows_shell_thumbnail(path, max_dim)),
        "sketch" => extract_zip_preview_image(path, &["previews/preview.png", "preview.png"], None)
            .or_else(|| extract_windows_shell_thumbnail(path, max_dim)),
        "kra" | "ora" => extract_zip_preview_image(
            path,
            &["mergedimage.png", "preview.png", "Thumbnails/thumbnail.png"],
            None,
        )
        .or_else(|| extract_windows_shell_thumbnail(path, max_dim)),
        "procreate" => extract_zip_preview_image(path, &["QuickLook/Thumbnail.png"], None)
            .or_else(|| extract_windows_shell_thumbnail(path, max_dim)),
        "mp4" | "mov" | "webm" | "mkv" | "avi" | "ogv" | "m4v" => {
            extract_windows_shell_thumbnail(path, max_dim)
                .or_else(|| extract_ffmpeg_single_frame(path))
        }
        "ai" | "pdf" | "svg" | "eps" => extract_windows_shell_thumbnail(path, max_dim),
        "jpg" | "jpeg" | "png" | "apng" | "webp" | "gif" | "bmp" | "ico" | "tiff" | "tif" | "avif" => {
            static HUGE_RASTER_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let dims = probe_dimensions(path, &ext_lc);
            let pixels = dims.map(|(w, h)| w as u64 * h as u64).unwrap_or(0);
            let within_max = dims.is_none_or(|(w, h)| {
                w <= 24_576 && h <= 24_576 && (w as u64 * h as u64) <= 160_000_000
            });
            if !within_max {
                extract_windows_shell_thumbnail(path, max_dim)
            } else if pixels > 24_000_000 {
                // Huge images (e.g. 8k x 11k = 88 MP): prefer OS shell preview,
                // otherwise serialize strictly to 1 concurrent decode and downscale immediately.
                extract_windows_shell_thumbnail(path, max_dim).or_else(|| {
                    let _guard = HUGE_RASTER_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                    let full = open_image_sniffed(path).ok()?;
                    let small = full.thumbnail(max_dim, max_dim);
                    drop(full);
                    Some(small)
                })
            } else {
                open_image_sniffed(path).ok()
            }
        }
        _ => None,
    };

    let Some(img) = dyn_img else {
        return Ok(MediaThumbResult::default());
    };

    let width = img.width();
    let height = img.height();
    let resized_raw = if width > max_dim || height > max_dim {
        img.resize(max_dim, max_dim, FilterType::Triangle)
    } else {
        img
    };
    // Normalize 16-bit/CMYK/planar sources (e.g. TIFF) to clean 8-bit RGBA before WebP save.
    let rgba_small = resized_raw.to_rgba8();
    let resized = DynamicImage::ImageRgba8(rgba_small.clone());

    std::fs::create_dir_all(thumbs_dir)?;
    let thumb_path = thumbs_dir.join(format!("{thumb_key}.webp"));
    if !thumb_path.exists() {
        let tmp_name = format!("{thumb_key}.{}.tmp.webp", std::process::id());
        let tmp_path = thumbs_dir.join(tmp_name);
        resized
            .save_with_format(&tmp_path, ImageFormat::WebP)
            .map_err(|e| CoreError::Validation(format!("thumbnail save failed: {e}")))?;
        let _ = std::fs::rename(&tmp_path, &thumb_path);
        let _ = std::fs::remove_file(&tmp_path);
    }

    let palette = extract_palette_from_rgba(rgba_small.as_raw(), 7);

    Ok(MediaThumbResult {
        width,
        height,
        thumb_written: thumb_path.exists(),
        palette,
    })
}

/// Converts a cached WebP thumbnail (or generates a crisp 96x96 fallback badge)
/// into a small PNG safe for Windows/macOS OLE drag-and-drop previews.
pub fn prepare_os_drag_preview_png(
    thumb_webp: Option<&Path>,
    out_png: &Path,
) -> Result<std::path::PathBuf, CoreError> {
    let img = thumb_webp
        .and_then(|p| open_image_sniffed(p).ok())
        .map(|im| {
            if im.width() > 128 || im.height() > 128 {
                im.resize(128, 128, FilterType::Triangle)
            } else {
                im
            }
        })
        .unwrap_or_else(|| {
            let sz = 96u32;
            let mut badge = RgbaImage::new(sz, sz);
            for y in 0..sz {
                for x in 0..sz {
                    let dx = x.min(sz - 1 - x);
                    let dy = y.min(sz - 1 - y);
                    let corner = dx < 14 && dy < 14 && ((14 - dx) * (14 - dx) + (14 - dy) * (14 - dy) > 196);
                    if corner {
                        badge.put_pixel(x, y, image::Rgba([0, 0, 0, 0]));
                    } else if dx < 2 || dy < 2 {
                        badge.put_pixel(x, y, image::Rgba([95, 108, 128, 255]));
                    } else {
                        badge.put_pixel(x, y, image::Rgba([30, 34, 44, 240]));
                    }
                }
            }
            DynamicImage::ImageRgba8(badge)
        });

    if let Some(parent) = out_png.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    img.save_with_format(out_png, ImageFormat::Png)
        .map_err(|e| CoreError::Validation(format!("drag preview save failed: {e}")))?;
    Ok(out_png.to_path_buf())
}

/// Maps lowercase file extension to an appropriate MIME content type for streaming.
pub fn mime_type_for_ext(ext: &str) -> &'static str {
    match ext.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
        "png" | "apng" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "tiff" | "tif" => "image/tiff",
        "psd" | "psb" => "application/vnd.adobe.photoshop",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "ogv" => "video/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "obj" | "stl" | "fbx" => "application/octet-stream",
        "pdf" | "ai" => "application/pdf",
        "md" => "text/markdown; charset=utf-8",
        "txt" | "log" | "colour" | "url" => "text/plain; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "ts" | "tsx" | "rs" => "text/plain; charset=utf-8",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "rtf" => "application/rtf",
        _ => "application/octet-stream",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
    pub total: u64,
}

/// Parses an HTTP `Range: bytes=...` header against a file of `total` bytes.
/// Caps open-ended ranges (`bytes=start-`) to `max_open_chunk` so large video seeks stay bounded.
pub fn parse_http_range(header: &str, total: u64, max_open_chunk: u64) -> Option<ByteRange> {
    if total == 0 {
        return None;
    }
    let spec = header.trim().strip_prefix("bytes=")?.split(',').next()?.trim();
    let (start_str, end_str) = spec.split_once('-')?;

    let last_byte = total - 1;
    let chunk_cap = max_open_chunk.max(1);

    if start_str.is_empty() {
        // Suffix range: bytes=-N
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        let capped_end = start.saturating_add(chunk_cap - 1).min(last_byte);
        return Some(ByteRange {
            start,
            end: capped_end,
            total,
        });
    }

    let start: u64 = start_str.trim().parse().ok()?;
    if start > last_byte {
        return None;
    }

    let end = if end_str.trim().is_empty() {
        start.saturating_add(chunk_cap - 1).min(last_byte)
    } else {
        let req_end: u64 = end_str.trim().parse().ok()?;
        if req_end < start {
            return None;
        }
        req_end.min(last_byte)
    };

    Some(ByteRange { start, end, total })
}

/// Reads an exact inclusive `ByteRange` (`start..=end`) from a disk file.
pub fn read_file_range(path: &Path, range: ByteRange) -> Result<Vec<u8>, CoreError> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(range.start))?;
    let len = range.end.saturating_sub(range.start).saturating_add(1);
    let mut buf = Vec::with_capacity(len.min(8 * 1024 * 1024) as usize);
    file.take(len).read_to_end(&mut buf)?;
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_range_parsing_handles_exact_open_and_suffix_ranges() {
        // Exact
        assert_eq!(
            parse_http_range("bytes=0-15", 100, 4096),
            Some(ByteRange {
                start: 0,
                end: 15,
                total: 100
            })
        );
        // Clamped explicit end
        assert_eq!(
            parse_http_range("bytes=90-500", 100, 4096),
            Some(ByteRange {
                start: 90,
                end: 99,
                total: 100
            })
        );
        // Open-ended capped at max_open_chunk
        assert_eq!(
            parse_http_range("bytes=10-", 1000, 128),
            Some(ByteRange {
                start: 10,
                end: 137,
                total: 1000
            })
        );
        // Suffix range
        assert_eq!(
            parse_http_range("bytes=-25", 100, 4096),
            Some(ByteRange {
                start: 75,
                end: 99,
                total: 100
            })
        );
        // Out of bounds / empty
        assert_eq!(parse_http_range("bytes=100-110", 100, 4096), None);
        assert_eq!(parse_http_range("bytes=0-1", 0, 4096), None);
        assert_eq!(parse_http_range("bytes=20-10", 100, 4096), None);
    }

    #[test]
    fn psd_embedded_8bim_thumbnail_extracts_cleanly() {
        let img = DynamicImage::ImageRgba8(RgbaImage::from_pixel(32, 32, image::Rgba([200, 80, 40, 255])));
        let mut jpeg_bytes = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut jpeg_bytes), ImageFormat::Jpeg)
            .unwrap();

        let mut res_block = Vec::new();
        res_block.extend_from_slice(b"8BIM");
        res_block.extend_from_slice(&1036u16.to_be_bytes());
        res_block.extend_from_slice(&[0u8, 0u8]); // empty Pascal name padded to 2 bytes
        let data_len = (28 + jpeg_bytes.len()) as u32;
        res_block.extend_from_slice(&data_len.to_be_bytes());
        res_block.extend_from_slice(&1u32.to_be_bytes()); // kJpegRGB
        res_block.extend_from_slice(&[0u8; 24]); // remaining 28-byte header
        res_block.extend_from_slice(&jpeg_bytes);
        if res_block.len() % 2 == 1 {
            res_block.push(0);
        }

        let mut psd_bytes = Vec::new();
        psd_bytes.extend_from_slice(b"8BPS");
        psd_bytes.extend_from_slice(&1u16.to_be_bytes()); // version 1
        psd_bytes.extend_from_slice(&[0u8; 6]); // reserved
        psd_bytes.extend_from_slice(&3u16.to_be_bytes()); // channels
        psd_bytes.extend_from_slice(&4000u32.to_be_bytes()); // height
        psd_bytes.extend_from_slice(&6000u32.to_be_bytes()); // width
        psd_bytes.extend_from_slice(&8u16.to_be_bytes()); // depth
        psd_bytes.extend_from_slice(&3u16.to_be_bytes()); // RGB color mode
        psd_bytes.extend_from_slice(&0u32.to_be_bytes()); // color mode data len
        psd_bytes.extend_from_slice(&(res_block.len() as u32).to_be_bytes());
        psd_bytes.extend_from_slice(&res_block);

        let tmp = std::env::temp_dir().join(format!("vvault_test_psd_{}.psd", std::process::id()));
        std::fs::write(&tmp, &psd_bytes).unwrap();
        let extracted = extract_psd_embedded_thumbnail(&tmp);
        let _ = std::fs::remove_file(&tmp);

        let decoded = extracted.expect("should extract embedded 8BIM 1036 JPEG thumbnail");
        assert_eq!(decoded.width(), 32);
        assert_eq!(decoded.height(), 32);
    }

    #[test]
    fn oklab_palette_ignores_transparency_and_prefers_distinct_hues() {
        let mut img = RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 0, 0]));
        // Fill most opaque pixels with two close blues, plus a smaller vivid orange block.
        for y in 0..32 {
            for x in 0..32 {
                img.put_pixel(x, y, image::Rgba([30, 80, 210, 255]));
            }
        }
        for y in 0..32 {
            for x in 32..64 {
                img.put_pixel(x, y, image::Rgba([36, 86, 215, 255]));
            }
        }
        for y in 32..48 {
            for x in 0..16 {
                img.put_pixel(x, y, image::Rgba([240, 120, 20, 255]));
            }
        }
        let palette = extract_palette_from_rgba(&img, 4);
        assert!(palette.len() >= 2, "expected at least 2 distinct colors, got {palette:?}");
        // Transparent background (#000000) must not dominate or appear.
        assert!(!palette.contains(&"#000000".to_string()), "transparent bg leaked: {palette:?}");
        // Vivid orange must appear before filling with the second near-identical blue.
        assert!(
            palette.iter().take(2).any(|h| h.starts_with("#f") || h.starts_with("#e")),
            "expected distinct warm hue in top 2, got {palette:?}"
        );
    }

    #[test]
    fn extract_psd_preview_png_handles_malformed_psd_without_panic() {
        let mut bad = Vec::new();
        bad.extend_from_slice(b"8BPS");
        bad.extend_from_slice(&1u16.to_be_bytes());
        bad.extend_from_slice(&[0u8; 6]);
        bad.extend_from_slice(&3u16.to_be_bytes());
        bad.extend_from_slice(&32u32.to_be_bytes());
        bad.extend_from_slice(&32u32.to_be_bytes());
        bad.extend_from_slice(&8u16.to_be_bytes());
        bad.extend_from_slice(&3u16.to_be_bytes());
        bad.extend_from_slice(&0u32.to_be_bytes()); // color mode data len
        bad.extend_from_slice(&0u32.to_be_bytes()); // image resources len
        bad.extend_from_slice(&128u32.to_be_bytes()); // bogus layer/mask len
        bad.extend_from_slice(&[0u8; 16]); // truncated payload

        let src = std::env::temp_dir().join(format!("vvault_bad_psd_{}.psd", std::process::id()));
        let dst = std::env::temp_dir().join(format!("vvault_bad_psd_out_{}.png", std::process::id()));
        std::fs::write(&src, &bad).unwrap();
        let res = extract_psd_preview_png(&src, &dst, 1024);
        let _ = std::fs::remove_file(&src);
        let _ = std::fs::remove_file(&dst);

        assert!(res.is_ok(), "expected safe non-panicking result, got {res:?}");
    }

    #[test]
    fn jpeg_saved_as_png_sniffs_and_generates_thumb_and_palette() {
        let dir = std::env::temp_dir().join(format!("vvault_sniff_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let misnamed = dir.join("fake_png.png");
        let mut rgb = image::RgbImage::new(64, 48);
        for px in rgb.pixels_mut() {
            *px = image::Rgb([220, 80, 40]);
        }
        DynamicImage::ImageRgb8(rgb)
            .save_with_format(&misnamed, ImageFormat::Jpeg)
            .unwrap();

        assert_eq!(probe_dimensions(&misnamed, "png"), Some((64, 48)));
        let res = generate_entry_thumbnail_and_palette(&misnamed, "png", &dir, "sniffkey", 320).unwrap();
        assert_eq!(res.width, 64);
        assert_eq!(res.height, 48);
        assert!(res.thumb_written);
        assert!(!res.palette.is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn affinity_thmb_png_extracts_from_synthetic_header() {
        let mut png_bytes = Vec::new();
        let mut rgb = image::RgbImage::new(16, 12);
        for px in rgb.pixels_mut() {
            *px = image::Rgb([40, 180, 220]);
        }
        DynamicImage::ImageRgb8(rgb)
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();

        let mut buf = vec![0u8; 72];
        buf[0..4].copy_from_slice(b"\x00\xffKA");
        buf[4..6].copy_from_slice(&12u16.to_le_bytes()); // v12 (Affinity 3)
        buf[6..8].copy_from_slice(&0u16.to_le_bytes());
        buf[8..12].copy_from_slice(b"nsrP");
        buf[12..16].copy_from_slice(b"#Inf");
        buf[24..32].copy_from_slice(&72u64.to_le_bytes()); // thumbnail_offset = 72
        buf[68..72].copy_from_slice(b"Prot");

        let mut rec = vec![0u8; 29];
        rec[0..8].copy_from_slice(b"\xff\xff\xff\xffThmb");
        rec[8..12].copy_from_slice(&1u32.to_le_bytes());
        rec[12..16].copy_from_slice(&(png_bytes.len() as u32 + 13).to_le_bytes());
        rec[16..20].copy_from_slice(&29u32.to_le_bytes());
        rec[24..28].copy_from_slice(&(png_bytes.len() as u32).to_le_bytes());
        rec[28] = 1;
        buf.extend_from_slice(&rec);
        buf.extend_from_slice(&png_bytes);

        let path = std::env::temp_dir().join(format!("vvault_aff_{}.af", std::process::id()));
        std::fs::write(&path, &buf).unwrap();
        let img = extract_affinity_thmb_png(&path).expect("should extract Affinity Thmb PNG");
        let _ = std::fs::remove_file(&path);
        assert_eq!((img.width(), img.height()), (16, 12));
    }

    #[test]
    fn zip_preview_image_extracts_from_synthetic_sketch() {
        use std::io::Write;
        let mut png_bytes = Vec::new();
        let rgb = image::RgbImage::from_pixel(24, 18, image::Rgb([20, 120, 240]));
        DynamicImage::ImageRgb8(rgb)
            .write_to(&mut std::io::Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();

        let path = std::env::temp_dir().join(format!("vvault_sketch_{}.sketch", std::process::id()));
        {
            let f = std::fs::File::create(&path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("previews/preview.png", opts).unwrap();
            zw.write_all(&png_bytes).unwrap();
            zw.finish().unwrap();
        }
        let img = extract_zip_preview_image(&path, &["previews/preview.png"], None)
            .expect("should extract Sketch preview PNG");
        let _ = std::fs::remove_file(&path);
        assert_eq!((img.width(), img.height()), (24, 18));
    }

    #[test]
    fn craft_psd_decodes_synthetic_rgb_psd() {
        let mut builder = craft_psd::PsdBuilder::new(8, 6);
        let pixels = vec![200u8; 8 * 6 * 4];
        builder.composite(craft_psd::PixelData::Rgba8(pixels));
        let bytes = builder.build().unwrap().to_bytes().unwrap();
        let path = std::env::temp_dir().join(format!("vvault_craft_{}.psd", std::process::id()));
        std::fs::write(&path, &bytes).unwrap();
        let img = decode_psd_with_craft(&path, 320).expect("craft-psd should decode synthetic PSD");
        let _ = std::fs::remove_file(&path);
        assert_eq!((img.width(), img.height()), (8, 6));
    }
}
