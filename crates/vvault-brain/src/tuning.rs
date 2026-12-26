// [PRE-RC1 DEV TUNING LAB - REMOVE/COLLAPSE BEFORE RC1]
// All weights and thresholds exposed here are intentionally tunable during pre-RC1
// testing. Once optimal defaults are validated on real 10k+ libraries, collapse the
// dev-only tuning UI behind an advanced flag or hardcode final defaults before RC1.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BrainTuningConfig {
    /// When true, AutoQueryRouter selects optimal modality weights per query automatically.
    pub auto_router_enabled: bool,

    // Reciprocal Rank Fusion weights (higher = stronger pull in final ranking)
    pub w_exact: f32,
    pub w_fuzzy: f32,
    pub w_semantic: f32,
    pub w_ocr: f32,
    pub w_pdq: f32,
    pub w_tile_dhash: f32,
    pub w_color: f32,
    pub w_graph_boost: f32,

    /// RRF damping constant k in 1 / (k + rank). Standard IR default is 60.
    pub rrf_k: f32,

    // Fuzzy search thresholds
    pub max_edit_distance: usize,
    pub trigram_min_len: usize,

    // Reverse image search thresholds
    pub pdq_max_hamming: u32,
    pub tile_dhash_max_hamming: u32,

    // RaBitQ vector retrieval tuning
    pub oversample_k: usize,
    pub min_semantic_cosine: f32,

    // Idle heavy-image scheduler tuning
    pub idle_delay_secs: u64,
    pub min_free_ram_mb: u64,

    // Ephemeral inference worker tuning
    pub worker_idle_exit_secs: u64,
    pub ort_intra_threads: usize,

    // Sharp-resolution OCR tuning (runs on source images up to ocr_max_edge_px, never blurry thumbs)
    pub ocr_enabled: bool,
    /// "winrt" (zero-download Windows built-in) | "paddle_onnx" (optional downloadable pack)
    pub ocr_engine: String,
    pub ocr_max_edge_px: u32,
}

impl Default for BrainTuningConfig {
    fn default() -> Self {
        Self {
            auto_router_enabled: true,
            w_exact: 1.4,
            w_fuzzy: 0.9,
            w_semantic: 1.15,
            w_ocr: 0.95,
            w_pdq: 1.8,
            w_tile_dhash: 1.1,
            w_color: 0.65,
            w_graph_boost: 0.25,
            rrf_k: 60.0,
            max_edit_distance: 2,
            trigram_min_len: 3,
            pdq_max_hamming: 48,
            tile_dhash_max_hamming: 12,
            oversample_k: 200,
            min_semantic_cosine: 0.18,
            idle_delay_secs: 10,
            min_free_ram_mb: 1200,
            worker_idle_exit_secs: 30,
            ort_intra_threads: 2,
            ocr_enabled: true,
            ocr_engine: "winrt".to_string(),
            ocr_max_edge_px: 1800,
        }
    }
}

impl BrainTuningConfig {
    /// Clamps numeric fields into safe operational ranges so dev tuning cannot brick search.
    pub fn sanitized(mut self) -> Self {
        self.w_exact = self.w_exact.clamp(0.0, 5.0);
        self.w_fuzzy = self.w_fuzzy.clamp(0.0, 5.0);
        self.w_semantic = self.w_semantic.clamp(0.0, 5.0);
        self.w_ocr = self.w_ocr.clamp(0.0, 5.0);
        self.w_pdq = self.w_pdq.clamp(0.0, 5.0);
        self.w_tile_dhash = self.w_tile_dhash.clamp(0.0, 5.0);
        self.w_color = self.w_color.clamp(0.0, 5.0);
        self.w_graph_boost = self.w_graph_boost.clamp(0.0, 2.0);
        self.rrf_k = self.rrf_k.clamp(1.0, 200.0);
        self.max_edit_distance = self.max_edit_distance.clamp(1, 3);
        self.trigram_min_len = self.trigram_min_len.clamp(2, 6);
        self.pdq_max_hamming = self.pdq_max_hamming.clamp(4, 128);
        self.tile_dhash_max_hamming = self.tile_dhash_max_hamming.clamp(2, 32);
        self.oversample_k = self.oversample_k.clamp(20, 2000);
        self.min_semantic_cosine = self.min_semantic_cosine.clamp(-1.0, 0.95);
        self.idle_delay_secs = self.idle_delay_secs.clamp(2, 300);
        self.min_free_ram_mb = self.min_free_ram_mb.clamp(256, 8192);
        self.worker_idle_exit_secs = self.worker_idle_exit_secs.clamp(5, 600);
        self.ort_intra_threads = self.ort_intra_threads.clamp(1, 8);
        self.ocr_max_edge_px = self.ocr_max_edge_px.clamp(640, 3200);
        if self.ocr_engine != "winrt" && self.ocr_engine != "paddle_onnx" {
            self.ocr_engine = "winrt".to_string();
        }
        self
    }
}
