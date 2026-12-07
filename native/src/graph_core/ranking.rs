//! Personalized file PageRank and bounded rendering. Port of src/core/graph/map.ts at 770eca58.
use super::{array, field, query_graph, trim_js, utf16_len};
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

static CAMEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"([\p{Ll}0-9])(\p{Lu})").expect("camel split"));
static TERM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}0-9]{2,}").expect("term"));
fn terms(s: &str) -> Vec<String> {
    let split = CAMEL.replace_all(s, "$1 $2").to_lowercase();
    let mut seen = HashSet::new();
    TERM.find_iter(&split)
        .filter_map(|m| {
            let v = m.as_str().to_owned();
            if seen.insert(v.clone()) {
                Some(v)
            } else {
                None
            }
        })
        .collect()
}
fn overlap(label: &str, goal: &HashSet<String>) -> usize {
    terms(label).iter().filter(|w| goal.contains(*w)).count()
}
#[derive(Debug)]
struct Symbol {
    label: String,
    line: f64,
    affinity: usize,
}
#[derive(Debug)]
struct Entry {
    file: String,
    affinity: f64,
    matches: Vec<String>,
    symbols: Vec<Symbol>,
    outgoing: Vec<(String, f64)>,
}
fn add_match(entry: &mut Entry, term: String) {
    if !entry.matches.contains(&term) {
        entry.matches.push(term);
    }
}
fn rank(graph: &Value, query: &str, java_relations: bool) -> Result<Vec<(Entry, f64)>, String> {
    if trim_js(query).is_empty() || utf16_len(query) > 256 {
        return Err("Supply 1..256 characters for the map".into());
    }
    let goal: HashSet<String> = terms(query).into_iter().collect();
    let nodes = array(graph, "nodes");
    let by_id: HashMap<&str, &Value> = nodes.iter().map(|n| (field(n, "id"), n)).collect();
    let mut files = Vec::<Entry>::new();
    let mut file_index = HashMap::<String, usize>::new();
    for n in nodes {
        let f = field(n, "source_file");
        if !file_index.contains_key(f) {
            file_index.insert(f.into(), files.len());
            files.push(Entry {
                file: f.into(),
                affinity: 0.0,
                matches: terms(f).into_iter().filter(|w| goal.contains(w)).collect(),
                symbols: vec![],
                outgoing: vec![],
            });
        }
    }
    for e in array(graph, "edges") {
        let (Some(source), Some(target)) =
            (by_id.get(field(e, "source")), by_id.get(field(e, "target")))
        else {
            continue;
        };
        let source_file = field(source, "source_file");
        let target_file = field(target, "source_file");
        let owner = &mut files[file_index[source_file]];
        if source_file != target_file {
            if !java_relations && !field(e, "site").is_empty() && source_file.ends_with(".java") {
                continue;
            }
            let weight = match field(e, "confidence") {
                "EXTRACTED" | "RESOLVED" => 1.0,
                "INFERRED" => 0.65,
                _ => 0.15,
            };
            if let Some((_, w)) = owner.outgoing.iter_mut().find(|(f, _)| f == target_file) {
                *w += weight;
            } else {
                owner.outgoing.push((target_file.into(), weight));
            }
        } else if matches!(
            field(e, "relation"),
            "declares" | "declares_table" | "declares_view" | "handles_http" | "uses_http"
        ) {
            let affinity = overlap(field(target, "label"), &goal);
            if affinity > 0 {
                for term in terms(field(target, "label")) {
                    if goal.contains(&term) {
                        add_match(owner, term);
                    }
                }
            }
            if let Some(line) = target.get("source_location").and_then(Value::as_f64) {
                owner.symbols.push(Symbol {
                    label: field(target, "label").into(),
                    line,
                    affinity,
                });
            }
        }
    }
    // JS '<' orders strings by UTF-16 code units, not UTF-8 bytes.
    files.sort_by(|a, b| a.file.encode_utf16().cmp(b.file.encode_utf16()));
    let mut frequency = HashMap::<String, usize>::new();
    for f in &files {
        for t in &f.matches {
            *frequency.entry(t.clone()).or_default() += 1;
        }
    }
    let count = files.len();
    for f in &mut files {
        for t in &f.matches {
            f.affinity += (count as f64 / frequency[t] as f64).ln_1p();
        }
    }
    let sum: f64 = files.iter().map(|f| f.affinity).sum();
    if sum == 0.0 {
        return Ok(vec![]);
    }
    let seeds: Vec<f64> = files.iter().map(|f| f.affinity / sum).collect();
    let indices: HashMap<&str, usize> = files
        .iter()
        .enumerate()
        .map(|(i, f)| (f.file.as_str(), i))
        .collect();
    let links: Vec<Vec<(usize, f64)>> = files
        .iter()
        .map(|f| {
            let total: f64 = f.outgoing.iter().map(|(_, w)| *w).sum();
            f.outgoing
                .iter()
                .map(|(to, w)| (indices[to.as_str()], w / total))
                .collect()
        })
        .collect();
    let mut ranks = seeds.clone();
    for _ in 0..48 {
        let mut dangling = 0.0;
        let mut incoming = vec![0.0; count];
        for (i, row) in links.iter().enumerate() {
            if row.is_empty() {
                dangling += ranks[i];
            }
            for &(to, w) in row {
                incoming[to] += ranks[i] * w;
            }
        }
        let next: Vec<f64> = seeds
            .iter()
            .enumerate()
            .map(|(i, &seed)| 0.15 * seed + 0.85 * (incoming[i] + dangling * seed))
            .collect();
        let distance: f64 = next.iter().zip(&ranks).map(|(a, b)| (a - b).abs()).sum();
        ranks = next;
        if distance < 1e-8 {
            break;
        }
    }
    let mut ranked: Vec<_> = files
        .into_iter()
        .zip(ranks)
        .filter(|(_, r)| *r > 0.0)
        .collect();
    // Stable sort is important for ties (TypeScript Array.sort is stable).
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    Ok(ranked)
}

/// Ordered file identities for later source selection. `limit` is already validated by caller.
pub fn ranked_files(graph: &Value, query: &str, limit: usize) -> Result<Vec<String>, String> {
    Ok(rank(graph, query, true)?
        .into_iter()
        .take(limit)
        .map(|(e, _)| e.file)
        .collect())
}

/// Render a map within an exact token budget. The caller supplies Mana's existing tokenizer.
pub fn repo_map(
    graph: &Value,
    query: &str,
    budget: usize,
    java_relations: bool,
    count: impl Fn(&str) -> usize,
) -> Result<String, String> {
    if !(1..=4096).contains(&budget) {
        return Err("Map budget must be 1..4096 tokens".into());
    }
    let mut result = String::new();
    for (mut entry, _) in rank(graph, query, java_relations)?.into_iter().take(128) {
        let file = serde_json::to_string(&entry.file).expect("string");
        entry.symbols.sort_by(|a, b| {
            b.affinity
                .cmp(&a.affinity)
                .then_with(|| a.line.total_cmp(&b.line))
        });
        let alternatives: Vec<String> = entry
            .symbols
            .iter()
            .take(3)
            .map(|s| {
                format!(
                    " {} {}",
                    crate::js_json::number_to_string(s.line),
                    serde_json::to_string(&s.label).expect("string")
                )
            })
            .collect();
        for n in (0..=alternatives.len()).rev() {
            let candidate = format!("{result}{file}{}\n", alternatives[..n].concat());
            if count(&candidate) <= budget {
                result = candidate;
                break;
            }
        }
        if !result.is_empty() && count(&result) >= budget - 1 {
            break;
        }
    }
    Ok(result)
}

/// Exact query first; only use ranking for a multi-term miss.
pub fn mission_graph(
    graph: &Value,
    query: &str,
    limit: f64,
    count: impl Fn(&str) -> usize,
) -> Result<Value, String> {
    let mut direct = query_graph(graph, query, limit)?;
    if direct["totalMatches"].as_u64().unwrap_or(0) > 0
        || trim_js(query).to_lowercase().starts_with("symbol:")
        || terms(query).len() < 2
        || utf16_len(query) > 256
    {
        return Ok(direct);
    }
    let map = repo_map(graph, query, 256, false, count)?;
    if !map.is_empty() {
        direct["rankedFiles"] = Value::String(map);
    }
    Ok(direct)
}
