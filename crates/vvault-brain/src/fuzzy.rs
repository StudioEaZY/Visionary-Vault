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

    /// Finds closest matching terms within `max_dist` Damerau-Levenshtein edits.
    pub fn lookup(&self, query: &str, max_dist: usize, limit: usize) -> Vec<FuzzyMatch> {
        let q = query.trim().to_ascii_lowercase();
        let q_len = q.chars().count();
        if q_len < 3 {
            return vec![];
        }
        let cap_dist = max_dist.min(self.max_edit_distance).max(1);
        let mut candidate_indices: HashSet<u32> = HashSet::new();

        // Direct exact check
        if self.terms.contains_key(&q) {
            let freq = self.terms.get(&q).copied().unwrap_or(1);
            let mut out = vec![FuzzyMatch {
                term: q.clone(),
                distance: 0,
                frequency: freq,
            }];
            if limit <= 1 {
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
