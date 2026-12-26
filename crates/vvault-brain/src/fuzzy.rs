use std::collections::{HashMap, HashSet};

/// Compact SymSpell-inspired fuzzy dictionary for typo-tolerant search (<500 KB for 50k assets).
/// Generates delete-1 and delete-2 keys for fast candidate lookup, then verifies exact
/// Damerau-Levenshtein distance.
#[derive(Debug, Default, Clone)]
pub struct FuzzyVocab {
    /// Canonical lowercase terms -> frequency count.
    terms: HashMap<String, u32>,
    /// Deleted-character key -> indices into `term_list`.
    deletes: HashMap<String, Vec<u32>>,
    term_list: Vec<String>,
    max_edit_distance: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FuzzyMatch {
    pub term: String,
    pub distance: usize,
    pub frequency: u32,
}

impl FuzzyVocab {
    pub fn new(max_edit_distance: usize) -> Self {
        Self {
            max_edit_distance: max_edit_distance.clamp(1, 2),
            ..Default::default()
        }
    }

    pub fn from_terms<I, S>(terms: I, max_edit_distance: usize) -> Self
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut vocab = Self::new(max_edit_distance);
        for raw in terms {
            vocab.insert_text(raw.as_ref());
        }
        vocab
    }

    pub fn len(&self) -> usize {
        self.term_list.len()
    }

    pub fn is_empty(&self) -> bool {
        self.term_list.is_empty()
    }

    /// Tokenizes arbitrary text (titles, tags, folders, OCR snippets) into searchable words.
    pub fn insert_text(&mut self, text: &str) {
        for tok in text
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| t.chars().count() >= 3 && t.chars().count() <= 40)
        {
            self.insert_term(tok);
        }
    }

    pub fn insert_term(&mut self, raw: &str) {
        let term = raw.trim().to_ascii_lowercase();
        if term.chars().count() < 3 || term.chars().count() > 40 {
            return;
        }
        if let Some(freq) = self.terms.get_mut(&term) {
            *freq = freq.saturating_add(1);
            return;
        }
        let idx = self.term_list.len() as u32;
        self.term_list.push(term.clone());
        self.terms.insert(term.clone(), 1);

        let mut seen_deletes = HashSet::new();
        generate_deletes(&term, self.max_edit_distance, &mut seen_deletes);
        for del in seen_deletes {
            let bucket = self.deletes.entry(del).or_default();
            if bucket.len() < 48 {
                bucket.push(idx);
            }
        }
    }

    /// Finds closest matching terms within length-scaled Damerau-Levenshtein edits.
    /// Short words (<=3 chars) require exact match (preventing `cat` -> `Artboard`);
    /// 4-6 chars allow edit distance 1 (catching `syle` -> `style`); 7+ allow up to `max_dist`.
    pub fn lookup(&self, query: &str, max_dist: usize, limit: usize) -> Vec<FuzzyMatch> {
        let q = query.trim().to_ascii_lowercase();
        let q_len = q.chars().count();
        if q_len < 3 {
            return vec![];
        }
        let len_cap = if q_len <= 3 {
            0
        } else if q_len <= 6 {
            1
        } else {
            2
        };
        let cap_dist = max_dist.min(self.max_edit_distance).min(len_cap);
        let mut candidate_indices: HashSet<u32> = HashSet::new();

        // Direct exact check
        if self.terms.contains_key(&q) {
            let freq = self.terms.get(&q).copied().unwrap_or(1);
            let mut out = vec![FuzzyMatch {
                term: q.clone(),
                distance: 0,
                frequency: freq,
            }];
            if limit <= 1 || cap_dist == 0 {
                return out;
            }
            // Still gather close neighbors for query expansion
            if let Some(bucket) = self.deletes.get(&q) {
                candidate_indices.extend(bucket.iter().copied());
            }
            let mut q_dels = HashSet::new();
            generate_deletes(&q, cap_dist, &mut q_dels);
            for d in q_dels {
                if let Some(bucket) = self.deletes.get(&d) {
                    candidate_indices.extend(bucket.iter().copied());
                }
            }
            let mut extras = self.score_candidates(&q, candidate_indices, cap_dist);
            extras.retain(|m| m.term != q);
            out.extend(extras);
            out.truncate(limit);
            return out;
        }

        if cap_dist == 0 {
            return vec![];
        }

        if let Some(bucket) = self.deletes.get(&q) {
            candidate_indices.extend(bucket.iter().copied());
        }
        let mut q_dels = HashSet::new();
        generate_deletes(&q, cap_dist, &mut q_dels);
        for d in q_dels {
            if let Some(bucket) = self.deletes.get(&d) {
                candidate_indices.extend(bucket.iter().copied());
            }
        }

        let mut matches = self.score_candidates(&q, candidate_indices, cap_dist);
        if matches.is_empty() && q_len >= 4 {
            // Phonetic Soundex rescue when edit-distance misses a homophone/spelling variant.
            let q_sx = soundex(&q);
            let mut phonetic = Vec::new();
            for (idx, term) in self.term_list.iter().enumerate() {
                if term.chars().count() >= 4 && soundex(term) == q_sx {
                    let dist = damerau_levenshtein(&q, term);
                    if dist <= 3 {
                        phonetic.push(FuzzyMatch {
                            term: term.clone(),
                            distance: dist,
                            frequency: self.terms.get(term).copied().unwrap_or(1),
                        });
                    }
                }
                if idx > 20_000 {
                    break;
                }
            }
            phonetic.sort_by(|a, b| {
                a.distance
                    .cmp(&b.distance)
                    .then_with(|| b.frequency.cmp(&a.frequency))
            });
            matches = phonetic;
        }
        matches.truncate(limit);
        matches
    }

    fn score_candidates(
        &self,
        q: &str,
        candidate_indices: HashSet<u32>,
        cap_dist: usize,
    ) -> Vec<FuzzyMatch> {
        let mut matches = Vec::new();
        for idx in candidate_indices {
            let Some(term) = self.term_list.get(idx as usize) else {
                continue;
            };
            let dist = damerau_levenshtein(q, term);
            if dist <= cap_dist {
                let frequency = self.terms.get(term).copied().unwrap_or(1);
                matches.push(FuzzyMatch {
                    term: term.clone(),
                    distance: dist,
                    frequency,
                });
            }
        }
        matches.sort_by(|a, b| {
            a.distance
                .cmp(&b.distance)
                .then_with(|| b.frequency.cmp(&a.frequency))
                .then_with(|| a.term.cmp(&b.term))
        });
        matches
    }
}

fn generate_deletes(word: &str, max_depth: usize, out: &mut HashSet<String>) {
    let chars: Vec<char> = word.chars().collect();
    if chars.len() <= 2 {
        return;
    }
    let mut frontier = vec![chars];
    for _depth in 0..max_depth {
        let mut next = Vec::new();
        for cur in frontier {
            if cur.len() <= 2 {
                continue;
            }
            for i in 0..cur.len() {
                let mut shortened = Vec::with_capacity(cur.len() - 1);
                shortened.extend_from_slice(&cur[..i]);
                shortened.extend_from_slice(&cur[i + 1..]);
                let s: String = shortened.iter().collect();
                if out.insert(s) && next.len() < 128 {
                    next.push(shortened);
                }
            }
        }
        frontier = next;
    }
}

/// Optimal String Alignment (restricted Damerau-Levenshtein) edit distance supporting
/// insertions, deletions, substitutions, and adjacent transpositions.
pub fn damerau_levenshtein(a: &str, b: &str) -> usize {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let n = ac.len();
    let m = bc.len();
    if n == 0 {
        return m;
    }
    if m == 0 {
        return n;
    }
    let mut prev2 = vec![0usize; m + 1];
    let mut prev = (0..=m).collect::<Vec<usize>>();
    let mut cur = vec![0usize; m + 1];

    for i in 1..=n {
        cur[0] = i;
        for j in 1..=m {
            let cost = usize::from(ac[i - 1] != bc[j - 1]);
            let mut val = (prev[j] + 1)
                .min(cur[j - 1] + 1)
                .min(prev[j - 1] + cost);
            if i > 1 && j > 1 && ac[i - 1] == bc[j - 2] && ac[i - 2] == bc[j - 1] {
                val = val.min(prev2[j - 2] + 1);
            }
            cur[j] = val;
        }
        prev2.clone_from(&prev);
        prev.clone_from(&cur);
    }
    prev[m]
}

/// Lightweight American Soundex phonetic code (4 chars) for spelling-variant recall.
pub fn soundex(word: &str) -> [u8; 4] {
    let mut out = [b'0'; 4];
    let bytes: Vec<u8> = word
        .bytes()
        .filter(|b| b.is_ascii_alphabetic())
        .map(|b| b.to_ascii_uppercase())
        .collect();
    let Some(&first) = bytes.first() else {
        return out;
    };
    out[0] = first;
    let code = |b: u8| -> u8 {
        match b {
            b'B' | b'F' | b'P' | b'V' => b'1',
            b'C' | b'G' | b'J' | b'K' | b'Q' | b'S' | b'X' | b'Z' => b'2',
            b'D' | b'T' => b'3',
            b'L' => b'4',
            b'M' | b'N' => b'5',
            b'R' => b'6',
            _ => 0,
        }
    };
    let mut prev = code(first);
    let mut pos = 1;
    for &b in &bytes[1..] {
        let c = code(b);
        if c != 0 && c != prev {
            out[pos] = c;
            pos += 1;
            if pos == 4 {
                break;
            }
        }
        if !matches!(b, b'H' | b'W') {
            prev = c;
        }
    }
    out
}

const SYNONYM_GROUPS: &[&[&str]] = &[
    &["stag", "deer", "buck", "elk", "antler", "doe"],
    &["drawing", "painting", "illustration", "sketch", "artwork", "art"],
    &["cat", "kitten", "feline", "kitty", "tabby"],
    &["dog", "puppy", "canine", "hound"],
    &["wolf", "wolves", "lupine"],
    &["car", "vehicle", "auto", "automobile", "sedan"],
    &["ui", "interface", "wireframe", "mockup", "screen", "layout"],
    &["dark", "night", "noir", "moody", "shadow"],
    &["light", "bright", "sunny", "daylight"],
    &["portrait", "headshot", "face", "character"],
    &["landscape", "scenery", "vista", "mountain", "horizon"],
    &["logo", "brand", "emblem", "badge", "icon", "mark"],
    &["font", "typeface", "typography", "lettering"],
    &["photo", "photograph", "picture", "snapshot"],
    &["video", "clip", "film", "movie", "footage", "animation"],
    &["dragon", "wyvern", "drake"],
    &["forest", "woods", "trees", "jungle"],
    &["ocean", "sea", "water", "waves", "beach"],
    &["retro", "vintage", "classic", "nostalgic"],
    &["minimal", "minimalist", "clean", "simple"],
];

/// Returns related conceptual synonyms for a lowercase token (excluding the token itself).
pub fn expand_synonyms(token: &str) -> Vec<&'static str> {
    let q = token.trim().to_ascii_lowercase();
    let mut out = Vec::new();
    for group in SYNONYM_GROUPS {
        if group.iter().any(|&w| w == q) {
            for &w in *group {
                if w != q && !out.contains(&w) {
                    out.push(w);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_scaled_fuzzy_rejects_short_false_positives_and_matches_typos() {
        let mut vocab = FuzzyVocab::new(2);
        vocab.insert_term("Artboard");
        vocab.insert_term("style");
        vocab.insert_term("illustration");

        let cat_hits = vocab.lookup("cat", 2, 10);
        assert!(
            cat_hits.iter().all(|m| m.term != "artboard"),
            "short query 'cat' must not fuzzy-match 'artboard', got {cat_hits:?}"
        );

        let syle_hits = vocab.lookup("syle", 2, 10);
        assert!(
            syle_hits.iter().any(|m| m.term == "style"),
            "typo 'syle' must fuzzy-match 'style', got {syle_hits:?}"
        );
    }

    #[test]
    fn synonym_expansion_includes_conceptual_matches() {
        let stag = expand_synonyms("stag");
        assert!(stag.contains(&"deer"));
        let draw = expand_synonyms("drawing");
        assert!(draw.contains(&"illustration"));
    }
}
