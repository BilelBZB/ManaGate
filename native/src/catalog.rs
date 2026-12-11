//! API catalog, native twin of `parseCatalog`/`searchCatalog` (`src/core/tools/catalog.ts`) and of
//! `mana tools search <query> [catalog] [limit]` (R6 L5).
//!
//! Metadata only: the parser never resolves or calls an API. URLs are normalised by the `url`
//! crate (WHATWG URL Standard, like `new URL(...).href`). Contract:
//! `benchmarks/native/catalog-parity.mjs`.

use crate::js_json::{self, JsValue};
use regex::Regex;
use std::sync::OnceLock;

/// One catalog row.
#[derive(Debug, Clone)]
pub struct ApiEntry {
    name: String,
    url: String,
    description: String,
    category: String,
    auth: String,
    https: String,
    cors: String,
    source_line: usize,
}

/// `ApiCatalog`.
pub struct ApiCatalog {
    entries: Vec<ApiEntry>,
    malformed: usize,
}

fn compile(cell: &'static OnceLock<Regex>, source: &str, ic: bool) -> &'static Regex {
    cell.get_or_init(|| crate::js_regex::compile(source, ic).expect("static pattern"))
}

/// `line.slice(1,-1).split(/(?<!\\)\|/)`.
fn split_cells(inner: &str) -> Vec<String> {
    let mut cells = vec![String::new()];
    let mut previous: Option<char> = None;
    for c in inner.chars() {
        if c == '|' && previous != Some('\\') {
            cells.push(String::new());
        } else {
            cells.last_mut().unwrap().push(c);
        }
        previous = Some(c);
    }
    cells
}

/// `parseCatalog(markdown)`.
pub fn parse_catalog(markdown: &str) -> ApiCatalog {
    static HEADING: OnceLock<Regex> = OnceLock::new();
    static HEADER: OnceLock<Regex> = OnceLock::new();
    static RULE: OnceLock<Regex> = OnceLock::new();
    static LINK: OnceLock<Regex> = OnceLock::new();
    let mut category = String::new();
    let mut malformed = 0;
    let mut entries = Vec::new();
    let mut seen: Vec<(String, String, String)> = Vec::new();
    for (index, raw) in crate::js_regex::split_lines(markdown)
        .into_iter()
        .enumerate()
    {
        let line = js_json::js_trim(raw);
        if let Some(h) = compile(&HEADING, r"^###\s+(.+)$", false).captures(line) {
            category = js_json::js_trim(&h[1]).to_owned();
            continue;
        }
        if category.is_empty() || !line.starts_with('|') || !line.ends_with('|') {
            continue;
        }
        let inner = if line.len() >= 2 {
            &line[1..line.len() - 1]
        } else {
            ""
        };
        let cells: Vec<String> = split_cells(inner)
            .iter()
            .map(|c| js_json::js_trim(c).replace("\\|", "|"))
            .collect();
        if compile(&HEADER, r"^(?:API|Name)$", true).is_match(&cells[0])
            || cells
                .iter()
                .all(|c| compile(&RULE, r"^:?-+:?$", false).is_match(c))
        {
            continue;
        }
        if cells.len() != 5 {
            malformed += 1;
            continue;
        }
        let Some(link) =
            compile(&LINK, r"^\[(.+)\]\((https?://[^\s]+)\)$", false).captures(&cells[0])
        else {
            malformed += 1;
            continue;
        };
        if cells[1].is_empty() {
            malformed += 1;
            continue;
        }
        let href = match url::Url::parse(&link[2]) {
            Ok(u) if u.username().is_empty() && u.password().is_none() => u.as_str().to_owned(),
            _ => {
                malformed += 1;
                continue;
            }
        };
        let name = link[1].to_owned();
        let key = (category.clone(), name.clone(), href.clone());
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        entries.push(ApiEntry {
            name,
            url: href,
            description: cells[1].clone(),
            category: category.clone(),
            auth: cells[2].replace('`', ""),
            https: cells[3].clone(),
            cors: cells[4].clone(),
            source_line: index + 1,
        });
    }
    ApiCatalog { entries, malformed }
}

/// `searchCatalog(catalog, query, limit)`; `None` when TypeScript throws.
pub fn search_catalog(catalog: &ApiCatalog, query: &str, limit: f64) -> Option<JsValue> {
    static SPACES: OnceLock<Regex> = OnceLock::new();
    let lower = query.to_lowercase();
    let terms: Vec<&str> = compile(&SPACES, r"\s+", false)
        .split(js_json::js_trim(&lower))
        .filter(|t| !t.is_empty())
        .collect();
    if terms.is_empty() || !(limit.fract() == 0.0 && (1.0..=50.0).contains(&limit)) {
        return None;
    }
    let mut matches: Vec<(usize, &ApiEntry)> = catalog
        .entries
        .iter()
        .filter_map(|e| {
            let title = format!("{} {}", e.name, e.category).to_lowercase();
            let text = format!("{title} {} {} {}", e.description, e.auth, e.url).to_lowercase();
            if !terms.iter().all(|t| text.contains(t)) {
                return None;
            }
            Some((
                terms
                    .iter()
                    .map(|t| if title.contains(t) { 3 } else { 1 })
                    .sum(),
                e,
            ))
        })
        .collect();
    matches.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.source_line.cmp(&b.1.source_line)));
    let limit = limit as usize;
    let n = |x: usize| JsValue::Number(x as f64);
    let s = |x: &str| JsValue::String(x.to_owned());
    Some(JsValue::Object(vec![
        ("catalogEntries".into(), n(catalog.entries.len())),
        ("malformedRows".into(), n(catalog.malformed)),
        ("totalMatches".into(), n(matches.len())),
        (
            "omittedMatches".into(),
            n(matches.len().saturating_sub(limit)),
        ),
        (
            "entries".into(),
            JsValue::Array(
                matches
                    .iter()
                    .take(limit)
                    .map(|(_, e)| {
                        JsValue::Object(vec![
                            ("name".into(), s(&e.name)),
                            ("url".into(), s(&e.url)),
                            ("description".into(), s(&e.description)),
                            ("category".into(), s(&e.category)),
                            ("auth".into(), s(&e.auth)),
                            ("https".into(), s(&e.https)),
                            ("cors".into(), s(&e.cors)),
                            ("sourceLine".into(), n(e.source_line)),
                        ])
                    })
                    .collect(),
            ),
        ),
    ]))
}

/// The catalog shipped with the package.
pub fn default_catalog(package: &std::path::Path) -> std::path::PathBuf {
    package.join("references/upstream/snapshots/public-apis/README.md")
}

/// `mana tools search <query> [catalog] [limit]`: printed and charged as a `catalog` recall.
pub fn tools_cli(args: &[String], package: &std::path::Path) -> Option<i32> {
    let [tools, search, rest @ ..] = args else {
        return None;
    };
    if tools != "tools" || search != "search" {
        return None;
    }
    let Some(query) = rest.first().filter(|q| !q.is_empty()) else {
        return Some(crate::usage_exit());
    };
    let file = match rest
        .get(1)
        .cloned()
        .or_else(|| std::env::var("MANA_API_CATALOG").ok())
    {
        Some(p) => crate::runtime::resolve(std::path::Path::new(&p)),
        None => default_catalog(package),
    };
    let Some(text) = crate::codec::read_local_text(&file.to_string_lossy(), 16 * 1024 * 1024)
    else {
        // Without TypeScript to delegate to, the reason is the answer.
        if crate::runtime::current_hybrid_entry().is_none() {
            return Some(crate::error_exit(&format!(
                "Cannot read the API catalog {} (missing, unreadable or over 16 MiB); pass a catalog file or set MANA_API_CATALOG",
                file.display()
            )));
        }
        return None;
    };
    let catalog = parse_catalog(&text);
    if catalog.entries.is_empty() {
        return Some(crate::error_exit(
            "No API metadata parsed; check the catalog format and source",
        ));
    }
    let limit = rest.get(2).map_or(10.0, |l| crate::delivery::js_number(l));
    let Some(found) = search_catalog(&catalog, query, limit) else {
        // `searchCatalog` checks the terms before the limit.
        static SPACES: OnceLock<Regex> = OnceLock::new();
        let lower = query.to_lowercase();
        let empty = compile(&SPACES, r"\s+", false)
            .split(js_json::js_trim(&lower))
            .all(|t| t.is_empty());
        return Some(crate::error_exit(if empty {
            "Catalog query cannot be empty"
        } else {
            "Limit must be 1..50"
        }));
    };
    let text = format!("{}\n", js_json::stringify(&found, ""));
    crate::retrieval::emit_context(&text, "catalog")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows() {
        let md = "### Animals\n| API | Description | Auth | HTTPS | CORS |\n|---|---|---|---|---|\n| [Cat Facts](https://Cat.Example.com) | Daily \\| facts | `apiKey` | Yes | No |\n| bad | row |\n";
        let c = parse_catalog(md);
        assert_eq!(c.entries.len(), 1);
        assert_eq!(c.entries[0].url, "https://cat.example.com/");
        assert_eq!(c.entries[0].description, "Daily | facts");
        assert_eq!(c.malformed, 1);
    }
}
