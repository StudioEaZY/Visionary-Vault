use std::collections::HashMap;

use crate::tuning::BrainTuningConfig;

/// Effective per-query fusion weights chosen by `AutoQueryRouter` (or user dev overrides).
#[derive(Debug, Clone)]
pub struct RoutingWeights {
    pub profile: &'static str,
    pub w_exact: f32,
    pub w_fuzzy: f32,
    pub w_semantic: f32,
    pub w_ocr: f32,
    pub w_pdq: f32,
    pub w_tile_dhash: f32,
    pub w_color: f32,
    pub w_graph_boost: f32,
}

#[derive(Debug, Clone, Default)]
pub struct QuerySignals<'a> {
    pub text: &'a str,
    pub has_image: bool,
    pub has_structured_syntax: bool,
    pub exact_hit_count: usize,
    pub semantic_available: bool,
    pub requested_mode: &'a str,
}

/// Intelligent automatic query router (enabled by default).
/// Chooses the best blend of Exact, Fuzzy, Semantic, OCR, Reverse Image, and Graph signals
/// without forcing users to babysit modes.
pub fn route_query(cfg: &BrainTuningConfig, signals: &QuerySignals<'_>) -> RoutingWeights {
    if signals.has_image {
        return RoutingWeights {
            profile: "visual",
            w_exact: 0.0,
            w_fuzzy: 0.0,
            w_semantic: if signals.semantic_available { cfg.w_semantic } else { 0.0 },
            w_ocr: 0.0,
            w_pdq: cfg.w_pdq,
            w_tile_dhash: cfg.w_tile_dhash,
            w_color: cfg.w_color,
            w_graph_boost: cfg.w_graph_boost * 0.5,
        };
    }

    match signals.requested_mode {
        "exact" => {
            return RoutingWeights {
                profile: "exact",
                w_exact: cfg.w_exact,
                w_fuzzy: 0.0,
                w_semantic: 0.0,
                w_ocr: cfg.w_ocr,
                w_pdq: 0.0,
                w_tile_dhash: 0.0,
                w_color: 0.0,
                w_graph_boost: 0.0,
            };
        }
        "fuzzy" => {
            return RoutingWeights {
                profile: "fuzzy",
                w_exact: cfg.w_exact * 0.9,
                w_fuzzy: cfg.w_fuzzy * 1.25,
                w_semantic: 0.0,
                w_ocr: cfg.w_ocr,
                w_pdq: 0.0,
                w_tile_dhash: 0.0,
                w_color: 0.0,
                w_graph_boost: cfg.w_graph_boost,
            };
        }
        "semantic" => {
            return RoutingWeights {
                profile: "semantic",
                w_exact: cfg.w_exact * 0.3,
                w_fuzzy: cfg.w_fuzzy * 0.25,
                w_semantic: if signals.semantic_available { cfg.w_semantic * 1.4 } else { 0.0 },
                w_ocr: cfg.w_ocr * 0.5,
                w_pdq: 0.0,
                w_tile_dhash: 0.0,
                w_color: 0.0,
                w_graph_boost: cfg.w_graph_boost,
            };
        }
        _ => {}
    }

    if !cfg.auto_router_enabled {
        return RoutingWeights {
            profile: "manual_hybrid",
            w_exact: cfg.w_exact,
            w_fuzzy: cfg.w_fuzzy,
            w_semantic: if signals.semantic_available { cfg.w_semantic } else { 0.0 },
            w_ocr: cfg.w_ocr,
            w_pdq: cfg.w_pdq,
            w_tile_dhash: cfg.w_tile_dhash,
            w_color: cfg.w_color,
            w_graph_boost: cfg.w_graph_boost,
        };
    }

    let trimmed = signals.text.trim();
    let word_count = trimmed.split_whitespace().count();
    let looks_like_filename_or_ext = trimmed.contains('.')
        || trimmed.contains('_')
        || signals.has_structured_syntax
        || trimmed.contains('"');

    if looks_like_filename_or_ext {
        return RoutingWeights {
            profile: "auto_exact_filename",
            w_exact: cfg.w_exact * 1.3,
            w_fuzzy: cfg.w_fuzzy * 0.45,
            w_semantic: if signals.semantic_available { cfg.w_semantic * 0.3 } else { 0.0 },
            w_ocr: cfg.w_ocr * 0.7,
            w_pdq: 0.0,
            w_tile_dhash: 0.0,
            w_color: 0.0,
            w_graph_boost: cfg.w_graph_boost * 0.5,
        };
    }

    if word_count >= 3 {
        // Natural-language descriptive phrase -> lean into semantic + OCR while keeping lexical anchor
        return RoutingWeights {
            profile: "auto_semantic_phrase",
            w_exact: cfg.w_exact * 0.85,
            w_fuzzy: cfg.w_fuzzy * 0.65,
            w_semantic: if signals.semantic_available { cfg.w_semantic * 1.35 } else { 0.0 },
            w_ocr: cfg.w_ocr * 1.1,
            w_pdq: 0.0,
            w_tile_dhash: 0.0,
            w_color: 0.0,
            w_graph_boost: cfg.w_graph_boost,
        };
    }

    if signals.exact_hit_count == 0 && !trimmed.is_empty() {
        // Zero exact matches -> boost fuzzy typo recovery + semantic conceptual fallback
        return RoutingWeights {
            profile: "auto_typo_semantic_rescue",
            w_exact: cfg.w_exact * 0.5,
            w_fuzzy: cfg.w_fuzzy * 1.4,
            w_semantic: if signals.semantic_available { cfg.w_semantic * 1.3 } else { 0.0 },
            w_ocr: cfg.w_ocr * 1.1,
            w_pdq: 0.0,
            w_tile_dhash: 0.0,
            w_color: 0.0,
            w_graph_boost: cfg.w_graph_boost,
        };
    }

    RoutingWeights {
        profile: "auto_balanced",
        w_exact: cfg.w_exact,
        w_fuzzy: cfg.w_fuzzy,
        w_semantic: if signals.semantic_available { cfg.w_semantic } else { 0.0 },
        w_ocr: cfg.w_ocr,
        w_pdq: 0.0,
        w_tile_dhash: 0.0,
        w_color: 0.0,
        w_graph_boost: cfg.w_graph_boost,
    }
}

/// Fuses multiple ranked lists `(weight, ranked_entry_ids)` via Reciprocal Rank Fusion
/// (Cormack et al., SIGIR 2009): `score(d) = sum(w_i / (k + rank_i))`.
pub fn fuse_rrf(lists: &[(f32, Vec<i64>)], rrf_k: f32) -> Vec<(i64, f32)> {
    let mut scores: HashMap<i64, f32> = HashMap::new();
    let k = rrf_k.max(1.0);
    for (weight, ids) in lists {
        if *weight <= 0.0 || ids.is_empty() {
            continue;
        }
        for (rank, &eid) in ids.iter().enumerate() {
            *scores.entry(eid).or_insert(0.0) += *weight / (k + (rank as f32) + 1.0);
        }
    }
    let mut out: Vec<(i64, f32)> = scores.into_iter().collect();
    out.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });
    out
}

/// Lightly boosts entries directly connected in the relationship graph to top-ranked hits.
pub fn apply_graph_boost(
    ranked: &mut Vec<(i64, f32)>,
    neighbors: &HashMap<i64, Vec<i64>>,
    boost_weight: f32,
    rrf_k: f32,
) {
    if boost_weight <= 0.0 || ranked.is_empty() || neighbors.is_empty() {
        return;
    }
    let seeds: Vec<(i64, f32)> = ranked.iter().take(12).copied().collect();
    let mut bonus: HashMap<i64, f32> = HashMap::new();
    for (rank, (seed_id, _)) in seeds.iter().enumerate() {
        if let Some(adj) = neighbors.get(seed_id) {
            let add = boost_weight / (rrf_k.max(1.0) + rank as f32 + 1.0);
            for &nid in adj {
                *bonus.entry(nid).or_insert(0.0) += add;
            }
        }
    }
    if bonus.is_empty() {
        return;
    }
    let mut score_map: HashMap<i64, f32> = ranked.iter().copied().collect();
    for (nid, add) in bonus {
        *score_map.entry(nid).or_insert(0.0) += add;
    }
    *ranked = score_map.into_iter().collect();
    ranked.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });
}
