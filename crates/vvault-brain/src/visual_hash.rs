use image::{imageops::FilterType, DynamicImage, GenericImageView};
use std::f64::consts::PI;

/// 256-bit PDQ-style DCT perceptual hash (32 bytes).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PdqHash(pub [u8; 32]);

/// Combined compact visual fingerprint: 32 B PDQ + 40 B (5-tile dHash) = 72 bytes/image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VisualFingerprint {
    pub pdq: PdqHash,
    pub quality: u8,
    /// 5 tiles: [top-left, top-right, bottom-left, bottom-right, center 50% crop].
    pub tile_dhashes: [u64; 5],
}

impl VisualFingerprint {
    pub fn tile_bytes(&self) -> [u8; 40] {
        let mut out = [0u8; 40];
        for (i, &h) in self.tile_dhashes.iter().enumerate() {
            out[i * 8..(i + 1) * 8].copy_from_slice(&h.to_le_bytes());
        }
        out
    }

    pub fn tiles_from_bytes(bytes: &[u8]) -> Option<[u64; 5]> {
        if bytes.len() != 40 {
            return None;
        }
        let mut out = [0u64; 5];
        for i in 0..5 {
            out[i] = u64::from_le_bytes(bytes[i * 8..(i + 1) * 8].try_into().ok()?);
        }
        Some(out)
    }
}

impl PdqHash {
    pub fn from_slice(bytes: &[u8]) -> Option<Self> {
        if bytes.len() != 32 {
            return None;
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(bytes);
        Some(Self(arr))
    }

    pub fn hamming_distance(&self, other: &Self) -> u32 {
        let mut total = 0u32;
        for i in 0..4 {
            let a = u64::from_le_bytes(self.0[i * 8..(i + 1) * 8].try_into().unwrap());
            let b = u64::from_le_bytes(other.0[i * 8..(i + 1) * 8].try_into().unwrap());
            total += (a ^ b).count_ones();
        }
        total
    }
}

/// Computes the 256-bit PDQ-style DCT hash + 5-tile multi-scale dHash in a single pass.
/// Works directly on a 320px thumbnail (<0.5 ms per image).
pub fn compute_visual_fingerprint(img: &DynamicImage) -> VisualFingerprint {
    let (pdq, quality) = compute_pdq_hash(img);
    let tile_dhashes = compute_five_tile_dhash(img);
    VisualFingerprint {
        pdq,
        quality,
        tile_dhashes,
    }
}

/// Computes all 8 dihedral (rotations & flips) PDQ variants from a single 16x16 DCT pass.
pub fn compute_pdq_dihedral(img: &DynamicImage) -> ([PdqHash; 8], u8) {
    let (dct, quality) = compute_pdq_dct(img);
    let mut variants = [PdqHash([0u8; 32]); 8];

    // 8 symmetries of the square mapped directly in 16x16 DCT frequency space:
    // Flip horizontal negates odd column frequencies v; flip vertical negates odd row u;
    // transpose swaps (u, v).
    for (idx, &(swap, flip_u, flip_v)) in [
        (false, false, false), // identity
        (false, false, true),  // flip horizontal
        (false, true, false),  // flip vertical
        (false, true, true),   // rotate 180
        (true, false, false),  // transpose
        (true, false, true),   // rotate 90
        (true, true, false),   // rotate 270
        (true, true, true),    // anti-transpose
    ]
    .iter()
    .enumerate()
    {
        let mut coeffs = [0.0f64; 256];
        for u in 0..16 {
            for v in 0..16 {
                let (su, sv) = if swap { (v, u) } else { (u, v) };
                let mut c = dct[su * 16 + sv];
                if flip_u && ((u + 1) & 1) == 1 {
                    c = -c;
                }
                if flip_v && ((v + 1) & 1) == 1 {
                    c = -c;
                }
                coeffs[u * 16 + v] = c;
            }
        }
        variants[idx] = quantize_dct_to_pdq(&coeffs);
    }
    (variants, quality)
}

pub fn compute_pdq_hash(img: &DynamicImage) -> (PdqHash, u8) {
    let (dct, quality) = compute_pdq_dct(img);
    (quantize_dct_to_pdq(&dct), quality)
}

/// Returns the minimum Hamming distance between any of the 8 query dihedral hashes and a stored hash.
pub fn min_dihedral_hamming(query_variants: &[PdqHash; 8], stored: &PdqHash) -> u32 {
    query_variants
        .iter()
        .map(|v| v.hamming_distance(stored))
        .min()
        .unwrap_or(256)
}

/// Computes the best (minimum) 64-bit Hamming distance across non-flat tiles between two images.
/// Flat/empty quadrant tiles (dHash == 0 or all-1s) are skipped so white-background illustrations
/// never falsely match sparse icons.
pub fn best_tile_hamming(query_tiles: &[u64; 5], stored_tiles: &[u64; 5]) -> u32 {
    let mut best = 64u32;
    for &qt in query_tiles {
        if is_degenerate_tile(qt) {
            continue;
        }
        for &st in stored_tiles {
            if is_degenerate_tile(st) {
                continue;
            }
            let d = (qt ^ st).count_ones();
            if d < best {
                best = d;
            }
        }
    }
    best
}

#[inline]
fn is_degenerate_tile(h: u64) -> bool {
    let ones = h.count_ones();
    ones <= 4 || ones >= 60
}

fn compute_pdq_dct(img: &DynamicImage) -> ([f64; 256], u8) {
    const N: usize = 64;
    let gray = img.resize_exact(N as u32, N as u32, FilterType::Triangle).to_luma8();
    let mut luma = [0.0f64; N * N];
    let mut sum = 0.0f64;
    for y in 0..N {
        for x in 0..N {
            let v = gray.get_pixel(x as u32, y as u32).0[0] as f64;
            luma[y * N + x] = v;
            sum += v;
        }
    }
    let mean = sum / (N * N) as f64;
    let mut grad_sum = 0.0f64;
    for y in 0..N {
        for x in 0..(N - 1) {
            grad_sum += (luma[y * N + x + 1] - luma[y * N + x]).abs();
        }
    }
    for y in 0..(N - 1) {
        for x in 0..N {
            grad_sum += (luma[(y + 1) * N + x] - luma[y * N + x]).abs();
        }
    }
    // Quality heuristic (0..=100) mirroring PDQ's low-contrast flat image detection
    let quality = ((grad_sum / 8000.0).min(1.0) * 100.0).round() as u8;

    // Separable 2D DCT-II for frequencies u, v in 1..=16 (skipping DC component)
    let mut row_dct = [0.0f64; N * 16];
    let mut cos_table = [0.0f64; 16 * N];
    for k in 0..16 {
        let freq = (k + 1) as f64;
        for n in 0..N {
            cos_table[k * N + n] = ((PI * (n as f64 + 0.5) * freq) / N as f64).cos();
        }
    }

    for y in 0..N {
        let row = &luma[y * N..(y + 1) * N];
        for v in 0..16 {
            let c_row = &cos_table[v * N..(v + 1) * N];
            let mut acc = 0.0f64;
            for x in 0..N {
                acc += (row[x] - mean) * c_row[x];
            }
            row_dct[y * 16 + v] = acc;
        }
    }

    let mut out = [0.0f64; 256];
    for u in 0..16 {
        let c_col = &cos_table[u * N..(u + 1) * N];
        for v in 0..16 {
            let mut acc = 0.0f64;
            for y in 0..N {
                acc += row_dct[y * 16 + v] * c_col[y];
            }
            out[u * 16 + v] = acc;
        }
    }
    (out, quality)
}

fn quantize_dct_to_pdq(coeffs: &[f64; 256]) -> PdqHash {
    let mut sorted = *coeffs;
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let median = 0.5 * (sorted[127] + sorted[128]);
    let mut bits = [0u8; 32];
    for (i, &c) in coeffs.iter().enumerate() {
        if c >= median {
            bits[i / 8] |= 1 << (i % 8);
        }
    }
    PdqHash(bits)
}

fn compute_five_tile_dhash(img: &DynamicImage) -> [u64; 5] {
    let (w, h) = img.dimensions();
    if w < 4 || h < 4 {
        let single = compute_dhash64(img);
        return [single; 5];
    }
    let hw = (w / 2).max(2);
    let hh = (h / 2).max(2);
    let q_w = (w / 4).min(w.saturating_sub(2));
    let q_h = (h / 4).min(h.saturating_sub(2));

    [
        compute_dhash64(&img.crop_imm(0, 0, hw, hh)),
        compute_dhash64(&img.crop_imm(w - hw, 0, hw, hh)),
        compute_dhash64(&img.crop_imm(0, h - hh, hw, hh)),
        compute_dhash64(&img.crop_imm(w - hw, h - hh, hw, hh)),
        compute_dhash64(&img.crop_imm(q_w, q_h, hw, hh)),
    ]
}

pub fn compute_dhash64(img: &DynamicImage) -> u64 {
    let small = img.resize_exact(9, 8, FilterType::Triangle).to_luma8();
    // Skip low-contrast/flat tiles (e.g. blank white/transparent corners) by returning 0.
    let mut min_v = 255u8;
    let mut max_v = 0u8;
    for p in small.pixels() {
        let v = p.0[0];
        if v < min_v {
            min_v = v;
        }
        if v > max_v {
            max_v = v;
        }
    }
    if max_v.saturating_sub(min_v) < 18 {
        return 0;
    }
    let mut hash = 0u64;
    let mut bit = 0u32;
    for y in 0..8 {
        for x in 0..8 {
            let left = small.get_pixel(x, y).0[0];
            let right = small.get_pixel(x + 1, y).0[0];
            if left > right {
                hash |= 1u64 << bit;
            }
            bit += 1;
        }
    }
    hash
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgba, RgbaImage};

    #[test]
    fn flat_solid_tile_returns_zero_hash() {
        let flat = DynamicImage::ImageRgba8(RgbaImage::from_pixel(64, 64, Rgba([240, 240, 240, 255])));
        assert_eq!(compute_dhash64(&flat), 0);
        assert!(is_degenerate_tile(0));
    }
}
