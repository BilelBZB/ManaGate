//! Reviewed skills bundled with the package, native twin of `findSkills`/`readSkill`
//! (`src/core/tools/skills.ts`) and `skillExcerpt` (`src/core/tools/skill-sections.ts`) (R6 L5).
//!
//! Commands answered: `mana skills search <query…>`, `mana skills show <id>`,
//! `mana skills sections <id>` and `mana skills show <id> --section <line> <sha256>`. Section
//! selection (`skills select`, the ECC ranker) and local skills (`discover`, `open-local`, YAML)
//! stay on TypeScript for now. Contract: `benchmarks/native/skills-parity.mjs`.

use crate::js_json::{self, JsValue};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::path::Path;
use std::sync::OnceLock;

const PROFILES: &str = include_str!("../../src/core/tools/skill-profiles.json");

struct Profile {
    id: String,
    tags: String,
    file: String,
}

fn profiles() -> &'static [Profile] {
    static CELL: OnceLock<Vec<Profile>> = OnceLock::new();
    CELL.get_or_init(|| match js_json::parse(PROFILES) {
        Ok(JsValue::Array(list)) => list
            .iter()
            .filter_map(|p| {
                let s = |k: &str| match p.get(k) {
                    Some(JsValue::String(v)) => Some(v.clone()),
                    _ => None,
                };
                Some(Profile {
                    id: s("id")?,
                    tags: s("tags")?,
                    file: s("file")?,
                })
            })
            .collect(),
        _ => vec![],
    })
}

fn compile(cell: &'static OnceLock<Regex>, source: &str, ic: bool) -> &'static Regex {
    cell.get_or_init(|| crate::js_regex::compile(source, ic).expect("static pattern"))
}

/// `findSkills(query)`: metadata ranked by inverse-frequency term matches.
pub fn find_skills(query: &str) -> JsValue {
    static TERMS: OnceLock<Regex> = OnceLock::new();
    let meta = profiles();
    let entry = |p: &Profile| {
        JsValue::Object(vec![
            ("id".into(), JsValue::String(p.id.clone())),
            ("tags".into(), JsValue::String(p.tags.clone())),
        ])
    };
    if js_json::js_trim(query).is_empty() {
        return JsValue::Array(meta.iter().map(entry).collect());
    }
    let lower = query.to_lowercase();
    let mut terms: Vec<&str> = Vec::new();
    for m in TERMS
        .get_or_init(|| Regex::new(r"[\p{L}0-9]+").expect("static pattern"))
        .find_iter(&lower)
    {
        if !terms.contains(&m.as_str()) {
            terms.push(m.as_str());
        }
    }
    let mut scores = vec![0.0f64; meta.len()];
    for term in terms {
        let long = term.encode_utf16().count() >= 4;
        let matched: Vec<usize> = meta
            .iter()
            .enumerate()
            .filter(|(_, p)| {
                format!("{} {}", p.id, p.tags)
                    .split([' ', '-'])
                    .any(|w| w == term || (long && w.starts_with(term)))
            })
            .map(|(i, _)| i)
            .collect();
        let weight = (meta.len() as f64 / matched.len().max(1) as f64).ln_1p();
        for i in matched {
            scores[i] += weight;
        }
    }
    let mut ranked: Vec<usize> = (0..meta.len()).filter(|i| scores[*i] > 0.0).collect();
    ranked.sort_by(|a, b| {
        scores[*b]
            .partial_cmp(&scores[*a])
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    JsValue::Array(ranked.into_iter().map(|i| entry(&meta[i])).collect())
}

/// `readSkill(id)` from the package's snapshots.
pub fn read_skill(package: &Path, id: &str) -> Option<String> {
    let p = profiles().iter().find(|p| p.id == id)?;
    let bytes = std::fs::read(package.join("references/upstream/snapshots").join(&p.file)).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

struct Section {
    line: usize,
    level: usize,
    title: String,
}

/// `outline(body)`: digest, lines (with their `\n`) and headings outside fences.
fn outline(body: &str) -> (String, Vec<&str>, Vec<Section>) {
    static CLOSE: OnceLock<Regex> = OnceLock::new();
    static OPEN: OnceLock<Regex> = OnceLock::new();
    static HEADING: OnceLock<Regex> = OnceLock::new();
    let digest = format!("{:x}", Sha256::digest(body.as_bytes()));
    let lines: Vec<&str> = body.split_inclusive('\n').collect();
    let mut sections = Vec::new();
    let mut fence = String::new();
    for (index, line) in lines.iter().enumerate() {
        if !fence.is_empty() {
            if let Some(c) = compile(&CLOSE, r"^ {0,3}(`{3,}|~{3,})\s*$", false).captures(line) {
                let mark = &c[1];
                if mark.as_bytes()[0] == fence.as_bytes()[0] && mark.len() >= fence.len() {
                    fence.clear();
                }
            }
            continue;
        }
        if let Some(o) = compile(&OPEN, r"^ {0,3}(`{3,}|~{3,})", false).captures(line) {
            fence = o[1].to_owned();
            continue;
        }
        let trimmed = crate::js_regex::trim_end(line);
        if let Some(m) =
            compile(&HEADING, r"^ {0,3}(#{1,6})[ \t]+(.+?)\s*$", false).captures(trimmed)
        {
            sections.push(Section {
                line: index + 1,
                level: m[1].len(),
                title: m[2].to_owned(),
            });
        }
    }
    (digest, lines, sections)
}

/// `skillExcerpt(body, operation, args)`; `None` when TypeScript throws.
pub fn skill_excerpt(body: &str, operation: &str, args: &[String]) -> Option<String> {
    let (digest, lines, sections) = outline(body);
    if operation == "sections" && args.is_empty() {
        let mut out = vec![digest];
        out.extend(sections.iter().map(|s| format!("{} {}", s.line, s.title)));
        return Some(out.join("\n") + "\n");
    }
    if operation != "show"
        || args.len() != 3
        || args[0] != "--section"
        || args[2] != digest
        || args[1].is_empty()
        || !args[1].bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let wanted = crate::delivery::js_number(&args[1]);
    let section = sections.iter().find(|s| s.line as f64 == wanted)?;
    let next = sections
        .iter()
        .find(|s| s.line > section.line && s.level <= section.level);
    let end = next.map_or(lines.len(), |n| n.line - 1);
    Some(lines[section.line - 1..end.max(section.line - 1)].concat())
}

/// `mana skills search|show|sections …`.
pub fn run_cli(args: &[String], package: &Path) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "skills" {
        return None;
    }
    let op = rest.first().map(String::as_str)?;
    let id = rest.get(1).filter(|s| !s.is_empty());
    let text = match op {
        "search" => format!(
            "{}\n",
            js_json::stringify(&find_skills(&rest[1..].join(" ")), "")
        ),
        "sections" if id.is_some() => skill_excerpt(&read_skill(package, id?)?, op, &rest[2..])?,
        "show" if id.is_some() && rest.len() > 2 => {
            skill_excerpt(&read_skill(package, id?)?, op, &rest[2..])?
        }
        "show" if id.is_some() => read_skill(package, id?)?,
        _ => return None,
    };
    crate::retrieval::emit_context(&text, "skill")
}
