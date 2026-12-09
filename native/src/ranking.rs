//! Mana's lexical skill index. Fuzzy evidence orders discoveries but cannot authorize a section.
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Default)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub triggers: Vec<String>,
    pub owner_module_id: String,
    pub pack_id: String,
}

fn words(text: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut word = String::new();
    let mut previous = None::<char>;
    for ch in text.chars() {
        let boundary = !ch.is_alphanumeric()
            || ch.is_uppercase() && previous.is_some_and(|p| p.is_lowercase() || p.is_ascii_digit());
        if boundary && !word.is_empty() {
            result.push(std::mem::take(&mut word));
        }
        if ch.is_alphanumeric() {
            word.extend(ch.to_lowercase());
        }
        previous = Some(ch);
    }
    if !word.is_empty() {
        result.push(word);
    }
    result
}

fn content_term(word: &str) -> bool {
    word.chars().count() > 1
        && !matches!(
            word,
            "an" | "and" | "are" | "for" | "from" | "help" | "in" | "is" | "it"
                | "me" | "my" | "of" | "on" | "please" | "the" | "to" | "with"
        )
}

fn grams(word: &str) -> BTreeSet<[char; 3]> {
    word.chars().collect::<Vec<_>>().windows(3)
        .map(|w| [w[0], w[1], w[2]]).collect()
}

struct IndexedEntry {
    id: String,
    name: Vec<String>,
    terms: BTreeMap<String, bool>,
    variants: Vec<BTreeSet<[char; 3]>>,
}

pub struct Index(Vec<IndexedEntry>);

pub fn build(entries: Vec<Entry>) -> Index {
    Index(entries.into_iter().map(|entry| {
        let name = words(&entry.name);
        let mut terms = BTreeMap::new();
        for word in words(&entry.description).into_iter()
            .chain(words(&entry.owner_module_id)).chain(words(&entry.pack_id))
        {
            if content_term(&word) {
                terms.insert(word, false);
            }
        }
        for word in name.iter().cloned().chain(entry.triggers.iter().flat_map(|x| words(x))) {
            if content_term(&word) {
                terms.insert(word, true);
            }
        }
        let variants = terms.keys().map(|word| grams(word))
            .filter(|value| value.len() >= 2).collect();
        IndexedEntry { id: entry.id, name, terms, variants }
    }).collect())
}

#[derive(Debug, Clone)]
pub struct Hit {
    pub id: String,
    pub exact: bool,
    pub matched_terms: Vec<String>,
    pub anchor_terms: Vec<String>,
}

pub fn search(index: &Index, query: &str, limit: usize) -> Vec<Hit> {
    let query = words(query);
    let mut seen = BTreeSet::new();
    let query_terms: Vec<_> = query.iter()
        .filter(|word| content_term(word) && seen.insert(word.as_str()))
        .map(|word| (word, grams(word))).collect();
    if query.is_empty() || limit == 0 {
        return Vec::new();
    }
    let mut matches = Vec::new();
    for entry in &index.0 {
        let exact = !entry.name.is_empty() && query.windows(entry.name.len()).any(|part| part == entry.name);
        let mut hit = Hit {
            id: entry.id.clone(), exact, matched_terms: Vec::new(), anchor_terms: Vec::new(),
        };
        let mut score = if exact { 40 } else { 0 };
        for (word, query_grams) in &query_terms {
            if let Some(anchor) = entry.terms.get(*word) {
                score += 3;
                hit.matched_terms.push((*word).clone());
                if *anchor {
                    score += 4;
                    hit.anchor_terms.push((*word).clone());
                }
            } else if query_grams.len() >= 2 && entry.variants.iter().any(|candidate| {
                8 * candidate.intersection(query_grams).count() >= 3 * (candidate.len() + query_grams.len())
            }) {
                score += 1;
            }
        }
        if score > 0 {
            matches.push((score, hit));
        }
    }
    matches.sort_by(|(a, first), (b, second)| b.cmp(a).then_with(|| first.id.cmp(&second.id)));
    matches.into_iter().take(limit).map(|(_, hit)| hit).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn entry(id: &str, name: &str, description: &str) -> Entry {
        Entry { id: id.into(), name: name.into(), description: description.into(), ..Entry::default() }
    }

    #[test]
    fn exact_names_and_anchors_count_separately() {
        let index = build(vec![entry("a", "Graph", "workflow"), entry("z", "GraphImpact", "diagnostics")]);
        let result = search(&index, "inspect graph impact", 2);
        assert_eq!(result[0].id, "z");
        assert!(result[0].exact);
        assert_eq!(result[0].anchor_terms, ["graph", "impact"]);
        assert!(search(&index, "the and for", 2).is_empty());
    }

    #[test]
    fn fuzzy_discovery_is_not_selection_evidence() {
        let index = build(vec![entry("a", "deployment", "")]);
        let result = search(&index, "deployments", 2);
        assert_eq!(result[0].id, "a");
        assert!(!result[0].exact);
        assert!(result[0].matched_terms.is_empty());
        assert!(result[0].anchor_terms.is_empty());
    }
}
