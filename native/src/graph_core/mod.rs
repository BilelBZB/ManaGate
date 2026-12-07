//! R6/L7: graph operations over already extracted evidence. No filesystem or subprocess access.
//! Port of src/core/graph/{validate,name-path,map,sql,java-resolve,spring}.ts, base 770eca58.
//! Validation derives from Graphify graphify/validate.py (262459d), copyright 2026 Safi Shamsi
//! and contributors; Apache-2.0 / MIT notices at references/upstream/snapshots/graphify/.
//! The original TypeScript remains the differential oracle. Integrate only after qualification.
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

pub mod java;
pub mod ranking;
pub mod sql;

pub(crate) fn field<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}
pub(crate) fn array<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
pub(crate) fn str_array(v: &Value, key: &str) -> Vec<String> {
    array(v, key)
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}
pub(crate) fn js_space(c: char) -> bool {
    matches!(c, '\u{0009}'..='\u{000d}' | ' ' | '\u{00a0}' | '\u{1680}' |
        '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' |
        '\u{205f}' | '\u{3000}' | '\u{feff}')
}
pub(crate) fn trim_js(s: &str) -> &str {
    s.trim_matches(js_space)
}
pub(crate) fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}
fn nonblank(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str)
        .is_some_and(|s| !trim_js(s).is_empty())
}
fn safe_integer(v: &Value) -> bool {
    v.as_f64()
        .is_some_and(|n| n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0)
}

/// The exact validation errors and ordering of validateExtraction; never reads source files.
pub fn validate_extraction(data: &Value) -> Vec<String> {
    let Some(raw) = data.as_object() else {
        return vec!["Extraction must be a JSON object".into()];
    };
    let mut errors = Vec::new();
    let mut ids = HashSet::new();
    if let Some(nodes) = raw.get("nodes").and_then(Value::as_array) {
        for (i, n) in nodes.iter().enumerate() {
            if !n.is_object() {
                errors.push(format!("Node {i} must be an object"));
                continue;
            }
            for k in ["id", "label", "source_file"] {
                if !nonblank(n.get(k)) {
                    errors.push(format!("Node {i} invalid {k}"));
                }
            }
            if nonblank(n.get("id")) {
                let id = field(n, "id");
                if !ids.insert(id) {
                    errors.push(format!("Node {i} duplicate id {id}"));
                }
            }
            if !matches!(
                field(n, "file_type"),
                "code" | "document" | "paper" | "image" | "rationale" | "concept"
            ) {
                errors.push(format!("Node {i} invalid file_type"));
            }
        }
    } else {
        errors.push("nodes must be an array".into());
    }
    let edges = if raw.contains_key("edges") {
        raw.get("edges")
    } else {
        raw.get("links")
    };
    if let Some(edges) = edges.and_then(Value::as_array) {
        for (i, e) in edges.iter().enumerate() {
            if !e.is_object() {
                errors.push(format!("Edge {i} must be an object"));
                continue;
            }
            for k in ["source", "target"] {
                if !nonblank(e.get(k)) || !ids.contains(field(e, k)) {
                    errors.push(format!("Edge {i} invalid or unknown {k}"));
                }
            }
            for k in ["relation", "source_file"] {
                if !nonblank(e.get(k)) {
                    errors.push(format!("Edge {i} invalid {k}"));
                }
            }
            if !matches!(
                field(e, "confidence"),
                "EXTRACTED" | "INFERRED" | "AMBIGUOUS" | "RESOLVED" | "UNRESOLVED"
            ) {
                errors.push(format!("Edge {i} invalid confidence"));
            }
        }
    } else {
        errors.push("edges must be an array".into());
    }
    errors
}

/// Accept NetworkX links, retain graph extensions, derive status from confidence.
pub fn parse_graph(data: &Value) -> Result<Value, String> {
    let errors = validate_extraction(data);
    if !errors.is_empty() {
        return Err(format!(
            "Invalid graph: {} ({} errors)",
            errors
                .iter()
                .take(10)
                .cloned()
                .collect::<Vec<_>>()
                .join("; "),
            errors.len()
        ));
    }
    let raw = data.as_object().expect("validated graph");
    let mut edges = raw
        .get("edges")
        .or_else(|| raw.get("links"))
        .and_then(Value::as_array)
        .expect("validated edges")
        .clone();
    for e in &mut edges {
        let status = field(e, "confidence").to_ascii_lowercase();
        e.as_object_mut()
            .expect("validated edge")
            .insert("status".into(), Value::String(status));
    }
    Ok(json!({"nodes":raw.get("nodes").expect("validated nodes"),"edges":edges}))
}

static PART: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([^\[\]/]+?)(?:\[([0-9]+)\])?$").expect("name path syntax"));

/// Resolve declared AST ownership and overload indices, in graph insertion order.
/// `graph` must have been validated by parse_graph.
pub fn name_path_matches(graph: &Value, expression: &str) -> Result<Vec<usize>, String> {
    if expression.is_empty() || utf16_len(expression) > 256 {
        return Err("Supply a symbol path of 1..256 characters".into());
    }
    let absolute = expression.starts_with('/');
    let path = expression.strip_prefix('/').unwrap_or(expression);
    let path = path.strip_suffix('/').unwrap_or(path);
    let mut parts = Vec::new();
    for piece in path.split('/') {
        let Some(m) = PART.captures(piece) else {
            return Err("Invalid symbol path".into());
        };
        let name = m.get(1).expect("capture").as_str();
        let index = m
            .get(2)
            .map(|s| s.as_str().parse::<f64>().unwrap_or(f64::INFINITY));
        parts.push((name, index));
    }
    let nodes = array(graph, "nodes");
    let by_id: HashMap<&str, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (field(n, "id"), i))
        .collect();
    let mut parents: HashMap<usize, usize> = HashMap::new();
    let mut groups: HashMap<(usize, &str), Vec<usize>> = HashMap::new();
    for e in array(graph, "edges") {
        if field(e, "relation") != "declares" || field(e, "confidence") != "EXTRACTED" {
            continue;
        }
        let (Some(&child), Some(&owner)) =
            (by_id.get(field(e, "target")), by_id.get(field(e, "source")))
        else {
            continue;
        };
        if field(&nodes[child], "source_file") != field(&nodes[owner], "source_file")
            || parents.contains_key(&child)
        {
            continue;
        }
        parents.insert(child, owner);
        groups
            .entry((owner, field(&nodes[child], "label")))
            .or_default()
            .push(child);
    }
    let overload: HashMap<usize, usize> = groups
        .values()
        .filter(|v| v.len() > 1)
        .flat_map(|v| v.iter().enumerate().map(|(i, &n)| (n, i)))
        .collect();
    let mut matches = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        if field(n, "label") != parts.last().expect("nonempty parts").0 {
            continue;
        }
        let mut id = i;
        let mut ok = true;
        for (name, index) in parts.iter().rev() {
            let Some(&parent) = parents.get(&id) else {
                ok = false;
                break;
            };
            if field(&nodes[id], "label") != *name
                || index.is_some_and(|wanted| overload.get(&id).map(|v| *v as f64) != Some(wanted))
            {
                ok = false;
                break;
            }
            id = parent;
        }
        if ok
            && (!absolute || field(&nodes[id], "id") == format!("file:{}", field(n, "source_file")))
        {
            matches.push(i);
        }
    }
    Ok(matches)
}

fn copy_fields(from: &Value, keys: &[&str]) -> Map<String, Value> {
    let mut out = Map::new();
    for &k in keys {
        if let Some(v) = from.get(k) {
            out.insert(k.into(), v.clone());
        }
    }
    out
}
fn add_location(from: &Value, to: &mut Map<String, Value>) {
    if let Some(v) = from.get("source_location") {
        if v.as_str().is_some_and(|s| utf16_len(s) <= 160) || safe_integer(v) {
            to.insert("source_location".into(), v.clone());
        }
    }
}
fn project_node(n: &Value) -> Value {
    let mut out = copy_fields(n, &["id", "label", "file_type", "source_file"]);
    add_location(n, &mut out);
    if let Some(j) = n.get("java") {
        for k in ["qualified", "signature"] {
            if let Some(v) = j.get(k).filter(|v| v.is_string()) {
                out.insert(k.into(), v.clone());
            }
        }
    }
    if n.get("startLine").is_some_and(safe_integer) && n.get("endLine").is_some_and(safe_integer) {
        out.insert("startLine".into(), n["startLine"].clone());
        out.insert("endLine".into(), n["endLine"].clone());
    }
    Value::Object(out)
}
fn project_edge(e: &Value) -> Value {
    let mut out = copy_fields(
        e,
        &["source", "target", "relation", "confidence", "source_file"],
    );
    out.insert(
        "status".into(),
        Value::String(field(e, "confidence").to_ascii_lowercase()),
    );
    add_location(e, &mut out);
    Value::Object(out)
}

/// Bounded one-hop query. Never echoes arbitrary graph extension fields in its answer.
/// The caller supplies a graph returned by parse_graph.
pub fn query_graph(graph: &Value, query: &str, limit: f64) -> Result<Value, String> {
    let query = trim_js(query);
    let term = query.to_lowercase();
    if term.is_empty() {
        return Err("Graph query cannot be empty".into());
    }
    if !limit.is_finite() || limit.fract() != 0.0 || !(1.0..=100.0).contains(&limit) {
        return Err("Limit must be 1..100".into());
    }
    let limit = limit as usize;
    let nodes = array(graph, "nodes");
    let hits = if term.starts_with("symbol:") {
        name_path_matches(graph, &query[7..])?
    } else {
        nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| {
                field(n, "id").to_lowercase().contains(term.as_str())
                    || field(n, "label").to_lowercase().contains(term.as_str())
                    || n.get("java")
                        .and_then(|j| j.get("qualified"))
                        .and_then(Value::as_str)
                        .is_some_and(|s| s.to_lowercase().contains(term.as_str()))
            })
            .map(|(i, _)| i)
            .collect::<Vec<_>>()
    };
    let selected = hits
        .iter()
        .take(limit)
        .map(|&i| &nodes[i])
        .collect::<Vec<_>>();
    let ids: HashSet<&str> = selected.iter().map(|n| field(n, "id")).collect();
    let edges = array(graph, "edges")
        .iter()
        .filter(|e| ids.contains(field(e, "source")) || ids.contains(field(e, "target")))
        .collect::<Vec<_>>();
    let selected_edges = edges.iter().take(limit).copied().collect::<Vec<_>>();
    let neighbor_ids: HashSet<&str> = selected_edges
        .iter()
        .flat_map(|e| [field(e, "source"), field(e, "target")])
        .collect();
    Ok(
        json!({"totalMatches":hits.len(),"omittedMatches":hits.len()-selected.len(),"omittedEdges":edges.len()-selected_edges.len(),
        "nodes":selected.into_iter().map(project_node).collect::<Vec<_>>(),
        "edges":selected_edges.into_iter().map(project_edge).collect::<Vec<_>>(),
        "neighbors":nodes.iter().filter(|n|neighbor_ids.contains(field(n,"id"))&&!ids.contains(field(n,"id"))).map(project_node).collect::<Vec<_>>() }),
    )
}
