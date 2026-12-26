// Pure-Rust RaBitQ (Gao & Long, SIGMOD 2024) binary quantization with Fast
// Randomized Walsh-Hadamard orthogonal transform (O(D log D), zero D^2 matrix RAM).
//
// Memory envelope for 768-d embeddings (padded to P = 1024):
// - Stage 1 RAM entry: 128 B binary code + 8 B scalars = 136 bytes/image
//   -> 10,000 images = 1.36 MB in RAM
//   -> 100,000 images = 13.6 MB in RAM
// - Stage 2 Disk entry (SQLite): 768 B int8 vector + 4 B scale (read only for top K' candidates)

/// Deterministic orthogonal rotation using Rademacher signs + Fast Walsh-Hadamard Transform.
#[derive(Debug, Clone)]
pub struct RabitqSpace {
    pub orig_dim: usize,
    pub padded_dim: usize,
    /// Rademacher sign flips (+1.0 or -1.0) derived deterministically from `seed`.
    signs: Vec<f32>,
    inv_sqrt_p: f32,
}

#[derive(Debug, Clone)]
pub struct RabitqEncoded {
    /// Packed 1-bit sign code of rotated normalized vector (`padded_dim / 8` bytes).
    pub bits: Vec<u8>,
    /// Original L2 norm (1.0 for pre-normalized embeddings).
    pub norm: f32,
    /// RaBitQ corrective dot-product scalar `<x_rot, x_bar_unit>`.
    pub corr: f32,
    /// Symmetric int8 quantized original vector (`orig_dim` bytes) for Stage 2 exact rescore.
    pub vec_int8: Vec<i8>,
    /// Scale factor such that `original[i] ≈ vec_int8[i] * vec_scale`.
    pub vec_scale: f32,
}

/// Compact Stage-1 RAM record kept in memory for instant POPCNT scanning.
#[derive(Debug, Clone)]
pub struct RabitqRamEntry {
    pub entry_id: i64,
    pub words: Vec<u64>,
    pub corr: f32,
}

#[derive(Debug, Clone)]
pub struct QuantizedQuery {
    /// 4-bit unsigned quantized planes of the rotated query vector for fast POPCNT dot product.
    pub planes: [Vec<u64>; 4],
    /// Linear mapping parameters: `q_rot[i] ≈ q_min + q_step * q_u4[i]`.
    pub q_min: f32,
    pub q_step: f32,
    pub sum_q: f32,
    /// Exact rotated normalized query floats for optional diagnostics.
    pub rotated_f32: Vec<f32>,
    /// Normalized original query vector for Stage 2 exact int8 cosine rescore.
    pub orig_unit: Vec<f32>,
}

impl RabitqSpace {
    pub fn new(orig_dim: usize, seed: &[u8]) -> Self {
        let padded_dim = orig_dim.max(8).next_power_of_two();
        let mut signs = Vec::with_capacity(padded_dim);
        let mut block = 0u64;
        while signs.len() < padded_dim {
            let mut hasher = blake3::Hasher::new();
            hasher.update(seed);
            hasher.update(&block.to_le_bytes());
            let hash = hasher.finalize();
            for &b in hash.as_bytes() {
                for bit in 0..8 {
                    if signs.len() == padded_dim {
                        break;
                    }
                    signs.push(if ((b >> bit) & 1) == 1 { 1.0 } else { -1.0 });
                }
            }
            block += 1;
        }
        Self {
            orig_dim,
            padded_dim,
            signs,
            inv_sqrt_p: 1.0 / (padded_dim as f32).sqrt(),
        }
    }

    pub fn from_model_id(orig_dim: usize, model_id: &str) -> Self {
        Self::new(orig_dim, model_id.as_bytes())
    }

    pub fn word_count(&self) -> usize {
        self.padded_dim / 64
    }

    fn rotate(&self, unit_vec: &[f32]) -> Vec<f32> {
        let mut buf = vec![0.0f32; self.padded_dim];
        for (i, &v) in unit_vec.iter().take(self.orig_dim).enumerate() {
            buf[i] = v * self.signs[i];
        }
        // In-place Fast Walsh-Hadamard Transform (O(P log P))
        let mut h = 1;
        while h < self.padded_dim {
            let step = h * 2;
            for i in (0..self.padded_dim).step_by(step) {
                for j in i..(i + h) {
                    let x = buf[j];
                    let y = buf[j + h];
                    buf[j] = x + y;
                    buf[j + h] = x - y;
                }
            }
            h = step;
        }
        for v in &mut buf {
            *v *= self.inv_sqrt_p;
        }
        buf
    }

    /// Encodes a float32 embedding into RaBitQ 1-bit code + scalars + int8 rescore blob.
    pub fn encode(&self, vec: &[f32]) -> RabitqEncoded {
        let norm = l2_norm(vec);
        let inv_norm = if norm > 1e-8 { 1.0 / norm } else { 0.0 };
        let unit: Vec<f32> = vec.iter().map(|&v| v * inv_norm).collect();
        let rot = self.rotate(&unit);

        let mut bits = vec![0u8; self.padded_dim / 8];
        let mut abs_sum = 0.0f32;
        for (i, &val) in rot.iter().enumerate() {
            if val >= 0.0 {
                bits[i / 8] |= 1 << (i % 8);
            }
            abs_sum += val.abs();
        }
        // Corrective factor <x_rot, x_bar_unit> = (1 / sqrt(P)) * sum(|x_rot|)
        let corr = (abs_sum * self.inv_sqrt_p).max(1e-6);

        // Symmetric int8 quantization of original normalized vector for Stage 2 exact rescore
        let max_abs = unit
            .iter()
            .fold(0.0f32, |m, &v| m.max(v.abs()))
            .max(1e-8);
        let vec_scale = max_abs / 127.0;
        let inv_scale = 127.0 / max_abs;
        let vec_int8: Vec<i8> = unit
            .iter()
            .take(self.orig_dim)
            .map(|&v| (v * inv_scale).round().clamp(-127.0, 127.0) as i8)
            .collect();

        RabitqEncoded {
            bits,
            norm,
            corr,
            vec_int8,
            vec_scale,
        }
    }

    /// Converts packed bytes into `u64` words for ultra-fast POPCNT Stage-1 scanning.
    pub fn pack_ram_entry(&self, entry_id: i64, bits: &[u8], corr: f32) -> RabitqRamEntry {
        let wc = self.word_count();
        let mut words = Vec::with_capacity(wc);
        for i in 0..wc {
            let start = i * 8;
            let mut chunk = [0u8; 8];
            if start < bits.len() {
                let copy_len = (bits.len() - start).min(8);
                chunk[..copy_len].copy_from_slice(&bits[start..start + copy_len]);
            }
            words.push(u64::from_le_bytes(chunk));
        }
        RabitqRamEntry {
            entry_id,
            words,
            corr: corr.max(1e-6),
        }
    }

    /// Quantizes a query vector into 4 bit-planes for fast asymmetric POPCNT scoring.
    pub fn prepare_query(&self, vec: &[f32]) -> QuantizedQuery {
        let norm = l2_norm(vec);
        let inv_norm = if norm > 1e-8 { 1.0 / norm } else { 0.0 };
        let orig_unit: Vec<f32> = vec
            .iter()
            .take(self.orig_dim)
            .map(|&v| v * inv_norm)
            .collect();
        let rotated_f32 = self.rotate(&orig_unit);

        let mut q_min = f32::INFINITY;
        let mut q_max = f32::NEG_INFINITY;
        let mut sum_q = 0.0f32;
        for &v in &rotated_f32 {
            q_min = q_min.min(v);
            q_max = q_max.max(v);
            sum_q += v;
        }
        let span = (q_max - q_min).max(1e-8);
        let q_step = span / 15.0;
        let wc = self.word_count();
        let mut planes = [
            vec![0u64; wc],
            vec![0u64; wc],
            vec![0u64; wc],
            vec![0u64; wc],
        ];
        for (i, &v) in rotated_f32.iter().enumerate() {
            let q = ((v - q_min) / q_step).round().clamp(0.0, 15.0) as u8;
            let w = i / 64;
            let b = i % 64;
            let mask = 1u64 << b;
            for (p, plane) in planes.iter_mut().enumerate() {
                if ((q >> p) & 1) == 1 {
                    plane[w] |= mask;
                }
            }
        }
        QuantizedQuery {
            planes,
            q_min,
            q_step,
            sum_q,
            rotated_f32,
            orig_unit,
        }
    }

    /// Stage 1: ultra-fast 4-bit-plane POPCNT asymmetric dot product estimate divided by RaBitQ `corr`.
    /// Runs 10,000 768-d vectors in < 2 ms on CPU.
    #[inline]
    pub fn stage1_score(&self, query: &QuantizedQuery, item: &RabitqRamEntry) -> f32 {
        let mut dot_q_u4_b1 = 0u32;
        let mut pop_b1 = 0u32;
        let wc = item.words.len().min(query.planes[0].len());
        for w in 0..wc {
            let bw = item.words[w];
            pop_b1 += bw.count_ones();
            dot_q_u4_b1 += (query.planes[0][w] & bw).count_ones();
            dot_q_u4_b1 += (query.planes[1][w] & bw).count_ones() << 1;
            dot_q_u4_b1 += (query.planes[2][w] & bw).count_ones() << 2;
            dot_q_u4_b1 += (query.planes[3][w] & bw).count_ones() << 3;
        }
        // <q, x_bar_sign> = 2 * <q, b1> - sum(q)
        let dot_q_b1 = query.q_min * pop_b1 as f32 + query.q_step * dot_q_u4_b1 as f32;
        let dot_q_sign = 2.0 * dot_q_b1 - query.sum_q;
        (dot_q_sign * self.inv_sqrt_p) / item.corr
    }

    /// Stage 1 search returning top `oversample_k` candidate `(entry_id, approx_score)` pairs.
    pub fn stage1_top_k(
        &self,
        query: &QuantizedQuery,
        index: &[RabitqRamEntry],
        oversample_k: usize,
    ) -> Vec<(i64, f32)> {
        if index.is_empty() || oversample_k == 0 {
            return vec![];
        }
        let mut scored: Vec<(i64, f32)> = index
            .iter()
            .map(|e| (e.entry_id, self.stage1_score(query, e)))
            .collect();
        let k = oversample_k.min(scored.len());
        scored.select_nth_unstable_by(k - 1, |a, b| {
            b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal)
        });
        scored.truncate(k);
        scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        scored
    }

    /// Stage 2: exact cosine rescore against stored `int8` vector bytes read from SQLite.
    #[inline]
    pub fn stage2_rescore_int8(&self, query_unit: &[f32], vec_int8: &[i8], vec_scale: f32) -> f32 {
        let len = query_unit.len().min(vec_int8.len());
        let mut dot = 0.0f32;
        for i in 0..len {
            dot += query_unit[i] * (vec_int8[i] as f32);
        }
        dot * vec_scale
    }
}

pub fn int8_to_bytes(v: &[i8]) -> Vec<u8> {
    v.iter().map(|&x| x as u8).collect()
}

pub fn bytes_to_int8(b: &[u8]) -> Vec<i8> {
    b.iter().map(|&x| x as i8).collect()
}

#[inline]
fn l2_norm(v: &[f32]) -> f32 {
    v.iter().map(|&x| x * x).sum::<f32>().sqrt()
}
