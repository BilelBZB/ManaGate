//! Hybrid skill retrieval, native port of the pinned ECC module
//! `references/upstream/snapshots/ecc/scripts/lib/context-retrieval.cjs` (ad53d08; MIT,
//! Copyright 2026 Affaan Mustafa): BM25F-style weighted fields fused by reciprocal rank fusion
//! with a hashed character n-gram leg (R6 L5). Used by `skills select` and local skill discovery.

use std::collections::HashMap;

const STOP_WORDS: [&str; 18] = [
    "a", "an", "and", "are", "for", "from", "help", "i", "in", "is", "it", "me", "my", "of", "on",
    "please", "the", "to",
];
const STOP_WITH: &str = "with";
const K1: f64 = 1.2;
const B: f64 = 0.75;
const RRF_K: f64 = 60.0;
const DENSE_DIM: usize = 2048;
const DENSE_ADMIT_COSINE: f64 = 0.35;
const FIELDS: [(&str, f64); 4] = [
    ("name", 3.0),
    ("triggers", 2.5),
    ("description", 2.0),
    ("module", 1.0),
];

/// A registry-shaped entry.
#[derive(Debug, Clone, Default)]
pub struct Entry {
    /// `skill:<name>`.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Free text.
    pub description: String,
    /// Trigger phrases.
    pub triggers: Vec<String>,
    /// Owning module.
    pub owner_module_id: String,
    /// Pack.
    pub pack_id: String,
}

/// Split camelCase before lower-casing (`/([a-z0-9])([A-Z])/g`), `_` to space.
fn split_case(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len() + 8);
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        out.push(c);
        if (c.is_ascii_lowercase() || c.is_ascii_digit())
            && chars.get(i + 1).is_some_and(|n| n.is_ascii_uppercase())
        {
            out.push(' ');
            out.push(chars[i + 1]);
            i += 2;
            continue;
        }
        i += 1;
    }
    out.replace('_', " ").to_lowercase()
}

/// `tokenize(text)`.
pub fn tokenize(text: &str) -> Vec<String> {
    split_case(text)
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|w| w.len() > 1 && !STOP_WORDS.contains(w) && *w != STOP_WITH)
        .map(str::to_owned)
        .collect()
}

/// `normalizedName(text)`.
fn normalized_name(text: &str) -> String {
    let lower = split_case(text);
    let mut out = String::new();
    let mut gap = false;
    for c in lower.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if gap {
                out.push(' ');
                gap = false;
            }
            out.push(c);
        } else {
            gap = true;
        }
    }
    if gap {
        out.push(' ');
    }
    crate::js_json::js_trim(&out).to_owned()
}

/// FNV-1a 32-bit over UTF-16 units.
fn hash32(text: &str) -> u32 {
    let mut hash: u32 = 0x811c9dc5;
    for unit in text.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x01000193);
    }
    hash
}

fn dense_vector(fields: &[&[String]]) -> Vec<f64> {
    let mut vector = vec![0.0; DENSE_DIM];
    for tokens in fields {
        let mut order: Vec<String> = Vec::new();
        let mut seen: HashMap<String, f64> = HashMap::new();
        let mut bump = |k: String, by: f64, order: &mut Vec<String>| {
            let e = seen.entry(k.clone()).or_insert_with(|| {
                order.push(k);
                0.0
            });
            *e += by;
        };
        for token in tokens.iter() {
            bump(token.clone(), 1.0, &mut order);
            let units: Vec<u16> = token.encode_utf16().collect();
            if units.len() >= 4 {
                for n in 3..=units.len().min(4) {
                    for i in 0..=units.len() - n {
                        let piece = String::from_utf16_lossy(&units[i..i + n]);
                        bump(format!("#{n}:{piece}"), 0.5, &mut order);
                    }
                }
            }
        }
        for feature in order {
            let count = seen[&feature];
            vector[hash32(&feature) as usize % DENSE_DIM] += 1.0 + count.ln();
        }
    }
    let mut norm = 0.0;
    for v in &vector {
        norm += v * v;
    }
    let norm = if norm.sqrt() == 0.0 { 1.0 } else { norm.sqrt() };
    vector.into_iter().map(|v| v / norm).collect()
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut total = 0.0;
    for i in 0..a.len() {
        total += a[i] * b[i];
    }
    total
}

struct Document {
    entry: Entry,
    fields: HashMap<&'static str, Vec<String>>,
    weighted: Vec<(String, f64)>,
    doc_length: f64,
    dense: Vec<f64>,
    aliases: Vec<String>,
}

impl Document {
    fn weight(&self, term: &str) -> Option<f64> {
        self.weighted
            .iter()
            .find(|(t, _)| t == term)
            .map(|(_, w)| *w)
    }
}

fn field_tokens(entry: &Entry, field: &str) -> Vec<String> {
    match field {
        "name" => tokenize(&format!(
            "{} {}",
            entry.id.strip_prefix("skill:").unwrap_or(&entry.id),
            entry.name
        )),
        "triggers" => tokenize(&entry.triggers.join(" ")),
        "description" => tokenize(&entry.description),
        _ => tokenize(&format!("{} {}", entry.owner_module_id, entry.pack_id)),
    }
}

/// `buildRetrievalIndex(entries)`.
pub struct Index {
    documents: Vec<Document>,
    frequency: HashMap<String, f64>,
    average: f64,
}

/// Build the index.
pub fn build(entries: Vec<Entry>) -> Index {
    let documents: Vec<Document> = entries
        .into_iter()
        .map(|entry| {
            let mut fields = HashMap::new();
            let mut weighted: Vec<(String, f64)> = Vec::new();
            let mut doc_length = 0.0;
            for (field, w) in FIELDS {
                let tokens = field_tokens(&entry, field);
                for t in &tokens {
                    match weighted.iter_mut().find(|(k, _)| k == t) {
                        Some(slot) => slot.1 += w,
                        None => weighted.push((t.clone(), w)),
                    }
                    doc_length += w;
                }
                fields.insert(field, tokens);
            }
            let dense = dense_vector(&[&fields["name"], &fields["description"]]);
            let mut aliases: Vec<String> = Vec::new();
            for a in [
                entry.id.strip_prefix("skill:").unwrap_or(&entry.id),
                entry.name.as_str(),
            ] {
                if a.is_empty() {
                    continue;
                }
                let n = normalized_name(a);
                if !aliases.contains(&n) {
                    aliases.push(n);
                }
            }
            Document {
                entry,
                fields,
                weighted,
                doc_length,
                dense,
                aliases,
            }
        })
        .collect();
    let mut frequency: HashMap<String, f64> = HashMap::new();
    for d in &documents {
        for (t, _) in &d.weighted {
            *frequency.entry(t.clone()).or_insert(0.0) += 1.0;
        }
    }
    let total: f64 = documents.iter().fold(0.0, |s, d| s + d.doc_length);
    let average = total / (documents.len().max(1)) as f64;
    Index {
        documents,
        frequency,
        average: if average == 0.0 { 1.0 } else { average },
    }
}

/// One ranked candidate.
#[derive(Debug, Clone)]
pub struct Hit {
    /// Entry ID.
    pub id: String,
    /// A full name appears in the query.
    pub exact: bool,
    /// Query terms present in the entry.
    pub matched_terms: Vec<String>,
    /// Matched terms in the name or triggers.
    pub anchor_terms: Vec<String>,
}

fn by_score_then_id(a: (f64, &str), b: (f64, &str)) -> std::cmp::Ordering {
    let d = b.0 - a.0;
    if d > 0.0 {
        std::cmp::Ordering::Greater
    } else if d < 0.0 {
        std::cmp::Ordering::Less
    } else if a.1 < b.1 {
        std::cmp::Ordering::Less
    } else {
        std::cmp::Ordering::Greater
    }
}

/// `searchRetrieval(index, query, {limit})`.
pub fn search(index: &Index, query: &str, limit: usize) -> Vec<Hit> {
    let tokens = tokenize(query);
    let normalized_query = format!(" {} ", normalized_name(query));
    if tokens.is_empty() {
        return vec![];
    }
    let mut unique: Vec<String> = Vec::new();
    for t in &tokens {
        if !unique.contains(t) {
            unique.push(t.clone());
        }
    }
    let query_dense = dense_vector(&[&tokens]);
    let n = index.documents.len() as f64;
    let idf = |t: &str| {
        let df = index.frequency.get(t).copied().unwrap_or(f64::NAN);
        (1.0 + (n - df + 0.5) / (df + 0.5)).ln()
    };
    let mut bm25: Vec<(usize, f64)> = Vec::new();
    let mut dense: Vec<(usize, f64)> = Vec::new();
    for (i, d) in index.documents.iter().enumerate() {
        let mut score = 0.0;
        for term in &unique {
            let Some(tf) = d.weight(term) else { continue };
            if tf == 0.0 {
                continue;
            }
            let denominator = tf + K1 * (1.0 - B + B * d.doc_length / index.average);
            score += idf(term) * (tf * (K1 + 1.0)) / denominator;
        }
        if score > 0.0 {
            bm25.push((i, score));
        }
        let cosine = dot(&query_dense, &d.dense);
        if cosine >= DENSE_ADMIT_COSINE {
            dense.push((i, cosine));
        }
    }
    let id = |i: usize| index.documents[i].entry.id.as_str();
    bm25.sort_by(|a, b| by_score_then_id((a.1, id(a.0)), (b.1, id(b.0))));
    dense.sort_by(|a, b| by_score_then_id((a.1, id(a.0)), (b.1, id(b.0))));
    let minimum = unique.len().min(2);
    let mut eligible: Vec<usize> = Vec::new();
    for (i, _) in &bm25 {
        let matched = unique
            .iter()
            .filter(|t| index.documents[*i].weight(t).is_some())
            .count();
        if (matched >= minimum || (matched >= 1 && unique.len() >= 4)) && !eligible.contains(i) {
            eligible.push(*i);
        }
    }
    for (i, _) in &dense {
        if !eligible.contains(i) {
            eligible.push(*i);
        }
    }
    let mut fused: Vec<(usize, f64)> = Vec::new();
    let mut add = |i: usize, by: f64| match fused.iter_mut().find(|(d, _)| *d == i) {
        Some(slot) => slot.1 += by,
        None => fused.push((i, by)),
    };
    for (rank, (i, _)) in bm25.iter().enumerate() {
        if eligible.contains(i) {
            add(*i, 1.0 / (RRF_K + rank as f64 + 1.0));
        }
    }
    for (rank, (i, _)) in dense.iter().enumerate() {
        if eligible.contains(i) {
            add(*i, 0.8 / (RRF_K + rank as f64 + 1.0));
        }
    }
    let mut anchored: Vec<usize> = Vec::new();
    for (i, d) in index.documents.iter().enumerate() {
        if d.aliases
            .iter()
            .any(|a| !a.is_empty() && normalized_query.contains(&format!(" {a} ")))
        {
            anchored.push(i);
            add(i, 1.0);
        }
    }
    if fused.is_empty() {
        return vec![];
    }
    fused.sort_by(|a, b| by_score_then_id((a.1, id(a.0)), (b.1, id(b.0))));
    fused
        .into_iter()
        .take(limit)
        .map(|(i, _)| {
            let d = &index.documents[i];
            let matched: Vec<String> = unique
                .iter()
                .filter(|t| d.weight(t).is_some())
                .cloned()
                .collect();
            let anchor_terms = matched
                .iter()
                .filter(|t| d.fields["name"].contains(t) || d.fields["triggers"].contains(t))
                .cloned()
                .collect();
            Hit {
                id: d.entry.id.clone(),
                exact: anchored.contains(&i),
                matched_terms: matched,
                anchor_terms,
            }
        })
        .collect()
}
