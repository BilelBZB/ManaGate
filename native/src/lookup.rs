//! Native MCP lookup. Each operation stays within the configured workspace and session.
//! Port of src/core/tools/lookup.ts. No child Node process and no implicit indexing.
use crate::js_json::{self, JsValue};
use crate::retrieval::Store;
use crate::search::{self, Mode, SearchError};
use std::path::Path;

fn search_error(e: SearchError) -> String {
    match e {
        SearchError::Expired(s) | SearchError::Fatal(s) => s,
    }
}

pub fn lookup(
    kind: &str,
    query: &str,
    root: &Path,
    store: &Store,
    reference: Option<&str>,
) -> Result<String, String> {
    if kind == "evidence" {
        // Advisory extensions under the same tool and schema: `repeats:` and `reuse: <command>`.
        if reference.is_none_or(str::is_empty) {
            if let Some(text) = crate::reuse::lookup(query, root, &store.home, &store.session) {
                store.record(Some(""), "evidence", "mcp", Some(&text), None)?;
                return Ok(text);
            }
        }
        let v = match reference.filter(|s| !s.is_empty()) {
            None => search::find_evidence(store, query, "mcp"),
            Some(id) => {
                let mode = match std::env::var("MANA_RETRIEVAL_MODE").as_deref() {
                    Err(_) | Ok("line") => Mode::Line,
                    Ok("auto") => Mode::Auto,
                    Ok("passage") => Mode::Passage,
                    Ok("hybrid") => Mode::Hybrid,
                    Ok(_) => return Err("Unknown MANA_RETRIEVAL_MODE".into()),
                };
                search::search_evidence(store, id, query, 6, "mcp", mode)
            }
        }
        .map_err(search_error)?;
        return Ok(js_json::stringify(&v, ""));
    }
    let payload = match kind {
        "graph" => {
            if let Some(q) = query.strip_prefix("select:") {
                let plan = crate::graph_selection::select_code(
                    root,
                    &store.home,
                    js_json::js_trim(q),
                    1500,
                )
                .map_err(|e| e.to_string())?;
                store.record(Some(""), "graph", "mcp", Some(&plan.text), None)?;
                return Ok(plan.text);
            }
            let mut matches = crate::graph_workspace::mission_query(root, &store.home, query, 6.0)
                .map_err(|e| e.to_string())?;
            if std::env::var("MANA_P3_DISCOVERY").as_deref() == Ok("contextual")
                && matches!(matches.get("totalMatches"),Some(JsValue::Number(n)) if *n>1.0)
            {
                matches.set("readNext",JsValue::String("For source passages, use this graph lookup with select: followed by the task.".into()));
            }
            matches
        }
        "skill" => {
            if let Some(q) = query.strip_prefix("discover:") {
                crate::local_skills::discover(root, js_json::js_trim(q))
                    .ok_or_else(|| "Skill discovery unavailable".to_owned())?
            } else {
                crate::skills::find_skills(query)
            }
        }
        "catalog" => {
            let executable = std::env::current_exe().map_err(|e| e.to_string())?;
            let package = executable.parent().ok_or("Mana package unavailable")?;
            let path = crate::catalog::default_catalog(package);
            let markdown = crate::codec::read_local_text(
                path.to_str().ok_or("Non-Unicode catalog path")?,
                16 * 1024 * 1024,
            )
            .ok_or("API catalog unavailable")?;
            crate::catalog::search_catalog(&crate::catalog::parse_catalog(&markdown), query, 6.0)
                .ok_or("Supply search terms and a limit of 1..50")?
        }
        _ => return Err("Unknown lookup kind".into()),
    };
    let text = js_json::stringify(&payload, "");
    store.record(Some(""), kind, "mcp", Some(&text), None)?;
    Ok(text)
}
