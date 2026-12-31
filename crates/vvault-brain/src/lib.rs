pub mod concepts;
pub mod fuzzy;
pub mod rabitq;
pub mod rrf;
pub mod tuning;
pub mod visual_hash;

pub use concepts::{expand_conceptual_terms, ConceptExpansion};
pub use fuzzy::{damerau_levenshtein, expand_synonyms, soundex, FuzzyMatch, FuzzyVocab};
pub use rabitq::{bytes_to_int8, int8_to_bytes, QuantizedQuery, RabitqEncoded, RabitqRamEntry, RabitqSpace};
pub use rrf::{apply_graph_boost, fuse_rrf, route_query, QuerySignals, RoutingWeights};
pub use tuning::BrainTuningConfig;
pub use visual_hash::{
    best_tile_hamming, compute_dhash64, compute_pdq_dihedral, compute_pdq_hash,
    compute_visual_fingerprint, min_dihedral_hamming, PdqHash, VisualFingerprint,
};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum BrainError {
    #[error("embedding error: {0}")]
    Embed(String),
    #[error("ocr error: {0}")]
    Ocr(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
}

/// Portable vision/text embedding trait so any host app can swap SigLIP 2 ONNX, cloud APIs, or mocks.
pub trait Embedder: Send + Sync {
    fn model_id(&self) -> &str;
    fn dim(&self) -> usize;
    fn embed_text(&self, text: &str) -> Result<Vec<f32>, BrainError>;
    fn embed_image_path(&self, path: &std::path::Path) -> Result<Vec<f32>, BrainError>;
}

/// Portable sharp-resolution OCR trait (WinRT OCR on Windows, optional PaddleOCR ONNX pack).
pub trait OcrEngine: Send + Sync {
    fn engine_id(&self) -> &str;
    fn extract_text(&self, path: &std::path::Path, max_edge_px: u32) -> Result<String, BrainError>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, Rgb, RgbImage};
    use std::collections::HashSet;

    fn make_synthetic_image() -> DynamicImage {
        let mut img = RgbImage::new(128, 128);
        for y in 0..128 {
            for x in 0..128 {
                let r = if x < 64 && y < 64 { 230 } else { (x * 2) as u8 };
                let g = if x > 80 { 40 } else { (y * 2) as u8 };
                let b = ((x ^ y) * 2) as u8;
                img.put_pixel(x, y, Rgb([r, g, b]));
            }
        }
        DynamicImage::ImageRgb8(img)
    }

    #[test]
    fn symspell_fuzzy_vocab_corrects_typos() {
        let vocab = FuzzyVocab::from_terms(
            ["onboarding", "photoshop", "character", "illustration", "mockup"],
            2,
        );
        let hits = vocab.lookup("onbordng", 2, 3);
        assert_eq!(hits.first().map(|m| m.term.as_str()), Some("onboarding"));
        let hits2 = vocab.lookup("phtoshop", 2, 3);
        assert_eq!(hits2.first().map(|m| m.term.as_str()), Some("photoshop"));
        let hits3 = vocab.lookup("charcter", 2, 3);
        assert_eq!(hits3.first().map(|m| m.term.as_str()), Some("character"));
    }

    #[test]
    fn pdq_dihedral_matches_rotated_and_flipped_images() {
        let orig = make_synthetic_image();
        let fp = compute_visual_fingerprint(&orig);
        let rot90 = orig.rotate90();
        let flip_h = orig.fliph();

        let (rot_variants, _) = compute_pdq_dihedral(&rot90);
        let (flip_variants, _) = compute_pdq_dihedral(&flip_h);

        assert!(
            min_dihedral_hamming(&rot_variants, &fp.pdq) <= 24,
            "90-deg rotation should match via dihedral PDQ"
        );
        assert!(
            min_dihedral_hamming(&flip_variants, &fp.pdq) <= 24,
            "horizontal flip should match via dihedral PDQ"
        );
    }

    #[test]
    fn five_tile_dhash_matches_cropped_quadrant() {
        let orig = make_synthetic_image();
        let fp_orig = compute_visual_fingerprint(&orig);
        let tl_crop = orig.crop_imm(0, 0, 64, 64);
        let crop_dhash = compute_dhash64(&tl_crop);
        let dist = (fp_orig.tile_dhashes[0] ^ crop_dhash).count_ones();
        assert!(dist <= 8, "top-left tile should match cropped quadrant (dist={dist})");
    }

    #[test]
    fn rabitq_10k_768d_high_recall_and_low_ram() {
        let dim = 768usize;
        let count = 10_000usize;
        let space = RabitqSpace::from_model_id(dim, "siglip2-base-p16-224-test");

        // Simple deterministic xorshift PRNG
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut next_f32 = || -> f32 {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            ((seed as f64 / u64::MAX as f64) * 2.0 - 1.0) as f32
        };

        // Create clustered query + vectors so Recall@10 is meaningful (not pure noise)
        let mut query = vec![0.0f32; dim];
        for v in &mut query {
            *v = next_f32();
        }
        let q_norm: f32 = query.iter().map(|x| x * x).sum::<f32>().sqrt();
        for v in &mut query {
            *v /= q_norm;
        }

        let mut ram_entries = Vec::with_capacity(count);
        let mut int8_blobs = Vec::with_capacity(count);
        let mut exact_scores = Vec::with_capacity(count);

        for i in 0..count {
            let mut vec = vec![0.0f32; dim];
            let signal = if i < 25 { 0.85 - (i as f32) * 0.02 } else { 0.0 };
            for (d, v) in vec.iter_mut().enumerate() {
                *v = signal * query[d] + next_f32() * 0.25;
            }
            let norm: f32 = vec.iter().map(|x| x * x).sum::<f32>().sqrt();
            for v in &mut vec {
                *v /= norm;
            }
            let dot: f32 = vec.iter().zip(&query).map(|(a, b)| a * b).sum();
            exact_scores.push((i as i64, dot));

            let enc = space.encode(&vec);
            ram_entries.push(space.pack_ram_entry(i as i64, &enc.bits, enc.corr));
            int8_blobs.push((enc.vec_int8, enc.vec_scale));
        }

        exact_scores.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        let truth_top10: HashSet<i64> = exact_scores.iter().take(10).map(|x| x.0).collect();

        let pq = space.prepare_query(&query);
        let stage1 = space.stage1_top_k(&pq, &ram_entries, 200);
        let mut rescored: Vec<(i64, f32)> = stage1
            .into_iter()
            .map(|(id, _)| {
                let (ref v8, scale) = int8_blobs[id as usize];
                (id, space.stage2_rescore_int8(&pq.orig_unit, v8, scale))
            })
            .collect();
        rescored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
        let got_top10: HashSet<i64> = rescored.iter().take(10).map(|x| x.0).collect();
        let hits = truth_top10.intersection(&got_top10).count();
        assert!(hits >= 9, "expected >=9/10 Recall@10, got {hits}/10");

        let bytes_per_item = ram_entries[0].words.len() * 8 + 8;
        assert_eq!(bytes_per_item, 136);
    }

    #[test]
    fn auto_router_selects_expected_profiles() {
        let cfg = BrainTuningConfig::default();
        assert_eq!(
            route_query(
                &cfg,
                &QuerySignals {
                    text: "hero_v2.psd",
                    semantic_available: true,
                    requested_mode: "auto",
                    ..Default::default()
                }
            )
            .profile,
            "auto_exact_filename"
        );
        assert_eq!(
            route_query(
                &cfg,
                &QuerySignals {
                    text: "dark blue login modal",
                    semantic_available: true,
                    requested_mode: "auto",
                    ..Default::default()
                }
            )
            .profile,
            "auto_semantic_phrase"
        );
        assert_eq!(
            route_query(
                &cfg,
                &QuerySignals {
                    text: "onbordng",
                    exact_hit_count: 0,
                    semantic_available: true,
                    requested_mode: "auto",
                    ..Default::default()
                }
            )
            .profile,
            "auto_typo_semantic_rescue"
        );
        assert_eq!(
            route_query(
                &cfg,
                &QuerySignals {
                    has_image: true,
                    semantic_available: true,
                    requested_mode: "auto",
                    ..Default::default()
                }
            )
            .profile,
            "visual"
        );
    }
}
