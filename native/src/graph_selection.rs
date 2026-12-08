//! Source-backed passage selection, native port of src/core/graph/selection.ts.
//! Files are reopened and checked against the indexed SHA-256; no stale or sensitive
//! source excerpt is presented. Ranking and token accounting reuse the existing engines.
use crate::graph_core::{array, field, ranking::ranked_files};
use crate::graph_workspace::{source_snapshot, visible_sources, workspace_graph};
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io;
use std::path::Path;
use std::sync::{Arc, LazyLock};

const RELATIONS: &[&str] = &[
    "calls",
    "injects",
    "bean_product",
    "tests_type",
    "implements",
    "extends",
];

#[derive(Clone, Debug)]
pub struct Passage {
    pub file: String,
    pub start: usize,
    pub end: usize,
}
#[derive(Clone, Debug)]
pub struct Selection {
    pub text: String,
    pub passages: Vec<Passage>,
    pub files: Vec<String>,
}

struct Candidate {
    file: String,
    start: usize,
    end: usize,
    lines: Arc<Vec<String>>,
    hash: String,
    score: f64,
    node: usize,
    rank: usize,
}

fn ioerr(e: impl std::fmt::Display) -> io::Error {
    io::Error::other(e.to_string())
}
fn java(n: &Value) -> &Value {
    n.get("java").unwrap_or(&Value::Null)
}
fn overlap(text: &str, words: &[String]) -> usize {
    let low = text.to_lowercase();
    words.iter().filter(|w| low.contains(w.as_str())).count()
}
fn line(v: &Value, k: &str) -> Option<usize> {
    v.get(k)
        .and_then(Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| *n > 0)
}
fn quote(s: &str) -> String {
    crate::js_json::stringify(&crate::js_json::JsValue::String(s.into()), "")
}
fn fits(s: &str, budget: usize) -> io::Result<bool> {
    if s.contains('\u{feff}') {
        return Err(ioerr("Tokenizer BOM parity pending"));
    }
    Ok(crate::tokens(s) <= budget)
}
fn unique_push<T: PartialEq>(v: &mut Vec<T>, x: T) {
    if !v.contains(&x) {
        v.push(x);
    }
}

pub fn select_code(
    workspace: &Path,
    home: &Path,
    query: &str,
    budget: usize,
) -> io::Result<Selection> {
    if !(1..=8192).contains(&budget) {
        return Err(ioerr("Select budget must be 1..8192 tokens"));
    }
    let root = crate::runtime::realpath(workspace)?;
    let graph = workspace_graph(&root, home)?;
    let nodes = array(&graph, "nodes");
    let edges = array(&graph, "edges");
    let initial = ranked_files(&graph, query, 20).map_err(ioerr)?;
    static CAMEL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"([a-z0-9])([A-Z])").expect("camel"));
    let words = crate::signals::goal_terms(&CAMEL.replace_all(query, "$1 $2"));
    let visible: HashSet<String> = visible_sources(&root)?.into_iter().collect();
    let mut by_file: HashMap<&str, Vec<usize>> = HashMap::new();
    let by_id: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (field(n, "id"), i))
        .collect();
    for (i, n) in nodes.iter().enumerate() {
        by_file.entry(field(n, "source_file")).or_default().push(i);
    }
    let seeded: HashSet<&str> = initial.iter().take(6).map(String::as_str).collect();
    let mut neighbor_ids = HashSet::new();
    let mut neighbors = Vec::new();
    for e in edges {
        if !RELATIONS.contains(&field(e, "relation"))
            || !["inferred", "resolved"].contains(&field(e, "status"))
        {
            continue;
        }
        let (Some(&a), Some(&b)) = (by_id.get(field(e, "source")), by_id.get(field(e, "target")))
        else {
            continue;
        };
        let af = field(&nodes[a], "source_file");
        let bf = field(&nodes[b], "source_file");
        if af == bf {
            continue;
        }
        for (from, to) in [(af, b), (bf, a)] {
            if seeded.contains(from) {
                neighbor_ids.insert(to);
                unique_push(&mut neighbors, field(&nodes[to], "source_file").to_owned());
            }
        }
    }
    let mut ranked = Vec::new();
    for f in initial
        .iter()
        .take(12)
        .chain(neighbors.iter().take(8))
        .chain(initial.iter())
    {
        unique_push(&mut ranked, f.clone());
    }
    ranked.truncate(20);
    let mut candidates = Vec::new();
    let mut verified = HashSet::<String>::new();
    let mut withheld = 0usize;
    for (rank, file) in ranked.iter().enumerate() {
        let root_id = format!("file:{file}");
        let Some(&unit) = by_id.get(root_id.as_str()) else {
            withheld += 1;
            continue;
        };
        let hash = field(&nodes[unit], "sha256");
        if hash.is_empty() || !visible.contains(file) {
            withheld += 1;
            continue;
        }
        let Some((source, actual)) = source_snapshot(&root, file)? else {
            withheld += 1;
            continue;
        };
        if actual != hash {
            withheld += 1;
            continue;
        }
        let lines = Arc::new(
            source
                .split('\n')
                .map(|l| l.strip_suffix('\r').unwrap_or(l).to_owned())
                .collect::<Vec<_>>(),
        );
        verified.insert(file.clone());
        let mut add = |idx: usize, start: usize, end: usize| {
            if start == 0 || end < start || end > lines.len() {
                return;
            }
            let n = &nodes[idx];
            let body = lines[start - 1..end].join("\n");
            if crate::js_json::utf16_len(&body) > 32000 {
                return;
            }
            let hits = overlap(&body, &words);
            let symbol_hits = overlap(
                &format!("{} {}", field(n, "label"), field(java(n), "signature")),
                &words,
            );
            let file_hits = overlap(file.rsplit('/').next().unwrap_or(file), &words);
            let linked = neighbor_ids.contains(&idx);
            if hits == 0 && symbol_hits == 0 && file_hits == 0 && !linked {
                return;
            }
            let score = (2 * hits + 3 * symbol_hits + file_hits + (if linked { 1 } else { 0 }))
                as f64
                + 2.0 / (rank + 1) as f64;
            candidates.push(Candidate {
                file: file.clone(),
                start,
                end,
                lines: Arc::clone(&lines),
                hash: hash.to_owned(),
                score,
                node: idx,
                rank,
            });
        };
        if lines.len() <= 18 {
            add(unit, 1, lines.len());
            continue;
        }
        for &idx in by_file.get(file.as_str()).into_iter().flatten() {
            let n = &nodes[idx];
            let j = java(n);
            if matches!(field(j, "kind"), "method" | "constructor") {
                if let (Some(start), Some(end)) = (line(n, "startLine"), line(n, "endLine")) {
                    add(idx, start, end);
                }
            }
            if matches!(field(j, "kind"), "class" | "record" | "interface" | "enum") {
                if let (Some(start), Some(loc)) = (line(n, "startLine"), line(n, "source_location"))
                {
                    add(idx, start, line(j, "headerEndLine").unwrap_or(loc));
                }
            }
        }
    }
    candidates.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then(a.rank.cmp(&b.rank))
            .then(a.start.cmp(&b.start))
    });
    let mut passages: Vec<Passage> = Vec::new();
    let mut files = Vec::<String>::new();
    let mut used = HashMap::<String, usize>::new();
    let mut selected = HashSet::<usize>::new();
    let mut text = String::new();
    let threshold = (candidates.first().map_or(0.0, |x| x.score) * 0.45).max(2.0);
    for round in [1, 2] {
        for c in &candidates {
            if passages.len() >= 6 || c.score < threshold {
                break;
            }
            if !used.contains_key(&c.file) && files.len() >= 3 {
                continue;
            }
            if used.get(&c.file).copied().unwrap_or(0) >= round
                || passages
                    .iter()
                    .any(|p| p.file == c.file && p.start <= c.end && c.start <= p.end)
            {
                continue;
            }
            let j = java(&nodes[c.node]);
            let symbol = if !field(j, "signature").is_empty() {
                field(j, "signature")
            } else {
                field(j, "qualified")
            };
            let suffix = if used.contains_key(&c.file) {
                String::new()
            } else {
                format!(" sha256={}", c.hash)
            };
            let sym = if symbol.is_empty() {
                String::new()
            } else {
                format!(" {symbol}")
            };
            let next = format!(
                "{text}{} L{}-{}{}{}\n{}\n",
                quote(&c.file),
                c.start,
                c.end,
                sym,
                suffix,
                c.lines[c.start - 1..c.end].join("\n")
            );
            if !fits(&next, budget)? {
                continue;
            }
            text = next;
            selected.insert(c.node);
            if field(&nodes[c.node], "id") == format!("file:{}", c.file) {
                if let Some(list) = by_file.get(c.file.as_str()) {
                    selected.extend(list.iter().copied());
                }
            }
            if !used.contains_key(&c.file) {
                files.push(c.file.clone());
            }
            *used.entry(c.file.clone()).or_default() += 1;
            passages.push(Passage {
                file: c.file.clone(),
                start: c.start,
                end: c.end,
            });
        }
    }
    for file in &files {
        let Some(c) = candidates.iter().find(|c| &c.file == file) else {
            continue;
        };
        for &idx in by_file.get(file.as_str()).into_iter().flatten() {
            let n = &nodes[idx];
            if !field(n, "id").contains("#imports:") {
                continue;
            }
            let (Some(start), Some(end)) = (line(n, "startLine"), line(n, "endLine")) else {
                continue;
            };
            if end < start
                || end > c.lines.len()
                || passages
                    .iter()
                    .any(|p| p.file == *file && p.start <= start && p.end >= end)
            {
                continue;
            }
            let name = field(n, "label").rsplit('.').next().unwrap_or("");
            if !passages
                .iter()
                .filter(|p| p.file == *file)
                .any(|p| c.lines[p.start - 1..p.end].iter().any(|l| l.contains(name)))
            {
                continue;
            }
            let next = format!(
                "{text}{} L{start}-{end} import\n{}\n",
                quote(file),
                c.lines[start - 1..end].join("\n")
            );
            if fits(&next, budget)? {
                text = next;
                passages.push(Passage {
                    file: file.clone(),
                    start,
                    end,
                });
            }
        }
    }
    let mut relations = HashSet::new();
    for e in edges {
        if !RELATIONS.contains(&field(e, "relation")) {
            continue;
        }
        let (Some(&a), Some(&b)) = (by_id.get(field(e, "source")), by_id.get(field(e, "target")))
        else {
            continue;
        };
        if !selected.contains(&a) && !selected.contains(&b) {
            continue;
        }
        if !verified.contains(field(&nodes[a], "source_file"))
            || !verified.contains(field(&nodes[b], "source_file"))
        {
            continue;
        }
        let name = |n: &Value| {
            let q = field(java(n), "qualified");
            if q.is_empty() {
                field(n, "label").to_owned()
            } else {
                q.to_owned()
            }
        };
        let loc = e.get("source_location").map_or("undefined".into(), |v| {
            if let Some(s) = v.as_str() {
                s.to_owned()
            } else {
                v.to_string()
            }
        });
        let row = format!(
            "{} {} {} [{}] @ {}:{}\n",
            name(&nodes[a]),
            field(e, "relation"),
            name(&nodes[b]),
            field(e, "status"),
            quote(field(e, "source_file")),
            loc
        );
        if !relations.insert(row.clone()) {
            continue;
        }
        let next = format!("{text}{row}");
        if fits(&next, budget)? {
            text = next;
        }
        if relations.len() >= 4 {
            break;
        }
    }
    let extra: Vec<_> = ranked
        .iter()
        .filter(|f| verified.contains(*f) && !files.contains(*f))
        .take(2)
        .cloned()
        .collect();
    for file in extra {
        let key = format!("file:{file}");
        let Some(&idx) = by_id.get(key.as_str()) else {
            continue;
        };
        let next = format!(
            "{text}Also inspect {} sha256={}\n",
            quote(&file),
            field(&nodes[idx], "sha256")
        );
        if fits(&next, budget)? {
            text = next;
            files.push(file);
        }
    }
    let note = if withheld > 0 {
        format!("{withheld} candidate file(s) unavailable or changed; reindex before using them.\n")
    } else if text.is_empty() {
        "No verified passage fits this query and budget.\n".into()
    } else {
        String::new()
    };
    if !note.is_empty() {
        let next = format!("{text}{note}");
        if fits(&next, budget)? {
            text = next;
        }
    }
    Ok(Selection {
        text,
        passages,
        files,
    })
}
