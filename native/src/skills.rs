//! Reviewed skills bundled with the package, native twin of `findSkills`/`readSkill`
//! (`src/core/tools/skills.ts`) and `skillExcerpt` (`src/core/tools/skill-sections.ts`) (R6 L5).
//!
//! Commands answered: `mana skills search <query…>`, `mana skills show <id>`,
//! `mana skills sections <id>` and `mana skills show <id> --section <line> <sha256>`. Section
//! `skills select [--multi [--compact]]` (ECC ranker, `crate::ranking`) and local skills
//! (`discover`, `open-local`, `crate::local_skills`) are native too. Contract: `benchmarks/native/skills-parity.mjs`.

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

struct ComposePart {
    label: String,
    text: String,
    cost: usize,
}

/// Check whole replies in rank order, including all omission notices and the final LF.
/// The highest bit represents the best match. At most three selections give eight subsets.
fn fit_composition(parts: &[ComposePart], abstained: &[String], budget: usize) -> Option<String> {
    let list = |v: &[String]| {
        if v.is_empty() {
            "none".to_owned()
        } else {
            v.join(",")
        }
    };
    for mask in (0..(1usize << parts.len())).rev() {
        let (mut text, mut kept, mut omitted, mut used) =
            (String::new(), Vec::new(), Vec::new(), 0);
        for (i, part) in parts.iter().enumerate() {
            if mask & (1 << (parts.len() - 1 - i)) == 0 {
                omitted.push(part.label.clone());
                continue;
            }
            used += part.cost;
            kept.push(part.label.clone());
            // The compact header declares byte lengths. Keep even trailing whitespace intact.
            text.push_str(&part.text);
            while !text.ends_with("\n\n") {
                text.push('\n');
            }
        }
        let summary = format!(
            "skills={} omitted={} abstained={} tokens={used} budget={budget}",
            list(&kept),
            list(&omitted),
            list(abstained)
        );
        // o200k splits decimal numbers every three digits. Up to 20,000, the count's
        // own width can increase once. Always verify the actual string before returning.
        let mut delivered = 0;
        for _ in 0..3 {
            let reply = format!("{text}{summary} delivered={delivered}\n");
            let measured = crate::tokens(&reply);
            if measured > budget {
                break;
            }
            if measured == delivered {
                return Some(reply);
            }
            delivered = measured;
        }
    }
    None
}

/// Compose up to three complete compact selections. Return None if even the summary
/// cannot fit or a ranked skill could not be read and selected.
pub fn compose(package: &Path, goal: &str, budget: usize) -> Option<String> {
    let JsValue::Array(ranked) = find_skills(goal) else {
        return None;
    };
    let (mut parts, mut abstained) = (Vec::new(), Vec::new());
    for entry in ranked.iter().take(3) {
        let JsValue::String(id) = entry.get("id")? else {
            return None;
        };
        let body = read_skill(package, id)?;
        let selection = select_skill_sections(id, &body, goal)?;
        // A skill with no section for this goal abstains: named, not composed.
        if selection.get("mode") == Some(&JsValue::String("abstain".into())) {
            abstained.push(id.clone());
            continue;
        }
        let text = compact_skill_selection(&selection);
        let cost = crate::tokens(&text);
        parts.push(ComposePart {
            label: format!("{id}:{cost}"),
            text,
            cost,
        });
    }
    fit_composition(&parts, &abstained, budget)
}

#[test]
fn composition_requires_space_for_the_summary_even_with_no_matches() {
    assert!(fit_composition(&[], &[], 1).is_none());
    let names = ["long-skill-name".repeat(64)];
    assert!(fit_composition(&[], &names, 64).is_none());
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

/// The message `skillExcerpt` throws when [`skill_excerpt`] returns `None`.
fn excerpt_error(body: &str, operation: &str, args: &[String]) -> &'static str {
    let (digest, _, _) = outline(body);
    if operation != "show"
        || args.len() != 3
        || args[0] != "--section"
        || args[2] != digest
        || args[1].is_empty()
        || !args[1].bytes().all(|b| b.is_ascii_digit())
    {
        "Use skills sections for current line numbers and revision"
    } else {
        "Unknown skill section"
    }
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
    let Some(op) = rest.first().map(String::as_str) else {
        return Some(crate::usage_exit());
    };
    let id = rest.get(1).filter(|s| !s.is_empty());
    // `readSkill` throws before anything else reads the profile.
    let known = |id: &str| profiles().iter().any(|p| p.id == id);
    let reads = match op {
        "select" => id.is_some(),
        "sections" => id.is_some(),
        "show" => id.is_some(),
        _ => false,
    };
    if reads && !known(id.expect("checked")) {
        return Some(crate::error_exit("Unknown skill identifier"));
    }
    let excerpt = |id: &str| -> Result<String, Option<&'static str>> {
        let body = read_skill(package, id).ok_or(None)?;
        skill_excerpt(&body, op, &rest[2..])
            .ok_or_else(|| Some(excerpt_error(&body, op, &rest[2..])))
    };
    let text = match op {
        "select" if id.is_some() => {
            let goal_start = match (
                rest.get(2).map(String::as_str),
                rest.get(3).map(String::as_str),
            ) {
                (Some("--multi"), Some("--compact")) => 4,
                (Some("--multi"), _) => 3,
                _ => 2,
            };
            let goal = rest[goal_start.min(rest.len())..].join(" ");
            if js_json::js_trim(&goal).is_empty() || goal.encode_utf16().count() > 512 {
                return Some(crate::error_exit("Supply a goal of 1..512 characters"));
            }
            select_cli(package, rest)?
        }
        "discover" => format!(
            "{}\n",
            js_json::stringify(
                &crate::local_skills::discover(
                    &std::env::current_dir().ok()?,
                    &rest[1..].join(" ")
                )?,
                ""
            )
        ),
        "open-local" => match crate::local_skills::open(
            &std::env::current_dir().ok()?,
            rest.get(1).map_or("", String::as_str),
            rest.get(2).map_or("", String::as_str),
        ) {
            Ok(text) => format!("{text}\n"),
            Err(Some(message)) => return Some(crate::error_exit(message)),
            Err(None) => return None,
        },
        "search" => format!(
            "{}\n",
            js_json::stringify(&find_skills(&rest[1..].join(" ")), "")
        ),
        // Rust-only: composition of several skills for one goal, within a token budget.
        "compose" => {
            let (goal_words, budget) = match rest[1..].iter().position(|a| a == "--budget") {
                Some(i) => match rest.get(i + 2).and_then(|v| v.parse::<usize>().ok()) {
                    Some(b) if (64..=20_000).contains(&b) && i + 3 == rest.len() => {
                        (&rest[1..i + 1], b)
                    }
                    _ => return Some(crate::usage_exit()),
                },
                None => (&rest[1..], 1500),
            };
            let goal = goal_words.join(" ");
            if js_json::js_trim(&goal).is_empty() || goal.encode_utf16().count() > 512 {
                return Some(crate::error_exit("Supply a goal of 1..512 characters"));
            }
            let Some(reply) = compose(package, &goal, budget) else {
                return Some(crate::error_exit(
                    "Cannot compose the ranked skills and their summary within this budget",
                ));
            };
            reply
        }
        "sections" | "show" if id.is_some() && (op == "sections" || rest.len() > 2) => {
            match excerpt(id?) {
                Ok(text) => text,
                Err(Some(message)) => return Some(crate::error_exit(message)),
                Err(None) => return None,
            }
        }
        "show" if id.is_some() => read_skill(package, id?)?,
        _ => return Some(crate::usage_exit()),
    };
    crate::retrieval::emit_context(&text, "skill")
}

// ---------------------------------------------------------------------------------------------
// Section selection (`skills select`, `src/core/tools/skill-sections.ts`, `skill-envelope.ts`)

fn utf16_prefix(s: &str, units: usize) -> String {
    let v: Vec<u16> = s.encode_utf16().take(units).collect();
    String::from_utf16_lossy(&v)
}

/// Lines of `body` starting with a requirement marker (`notices`).
fn notices(lines: &[&str]) -> Vec<usize> {
    static NOTICE: OnceLock<Regex> = OnceLock::new();
    static CLOSE: OnceLock<Regex> = OnceLock::new();
    static OPEN: OnceLock<Regex> = OnceLock::new();
    let mut out = Vec::new();
    let mut fence = String::new();
    for (index, line) in lines.iter().enumerate() {
        if !fence.is_empty() {
            if let Some(c) = compile(&CLOSE, r"^ {0,3}(`{3,}|~{3,})\s*$", false).captures(line) {
                if c[1].as_bytes()[0] == fence.as_bytes()[0] && c[1].len() >= fence.len() {
                    fence.clear();
                }
            }
            continue;
        }
        if let Some(o) = compile(&OPEN, r"^ {0,3}(`{3,}|~{3,})", false).captures(line) {
            fence = o[1].to_owned();
            continue;
        }
        if compile(
            &NOTICE,
            r"^\s*(?:>\s*)?(?:\*\*)?(?:warning|important|remember|prerequisites?|restrictions?|dependencies)(?:\*\*)?\s*:",
            true,
        )
        .is_match(line)
        {
            out.push(index + 1);
        }
    }
    out
}

/// One selected section.
#[derive(Clone)]
struct Picked {
    title: String,
    start: usize,
    end: usize,
    headings: Vec<(usize, String)>,
    text: String,
}

impl Picked {
    fn to_js(&self) -> JsValue {
        JsValue::Object(vec![
            ("title".into(), JsValue::String(self.title.clone())),
            ("start".into(), JsValue::Number(self.start as f64)),
            ("end".into(), JsValue::Number(self.end as f64)),
            (
                "headings".into(),
                JsValue::Array(
                    self.headings
                        .iter()
                        .map(|(l, t)| {
                            JsValue::Object(vec![
                                ("line".into(), JsValue::Number(*l as f64)),
                                ("title".into(), JsValue::String(t.clone())),
                            ])
                        })
                        .collect(),
                ),
            ),
            ("text".into(), JsValue::String(self.text.clone())),
        ])
    }
}

const SKIP: &str = "a an and are as at by can could do does for from how i in into is it my of on or that the this to what when where which with would le la les des de du en un une pour est je qui que quel quelle dans sur";

struct Selector<'a> {
    lines: Vec<&'a str>,
    sections: Vec<Section>,
    index: crate::ranking::Index,
}

impl<'a> Selector<'a> {
    fn new(body: &'a str) -> (String, Self) {
        let (digest, lines, sections) = outline(body);
        let entries = sections
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let stop = sections.get(i + 1).map_or(lines.len() + 1, |n| n.line) - 1;
                crate::ranking::Entry {
                    id: format!("skill:{}", s.line),
                    name: s.title.clone(),
                    description: utf16_prefix(&lines[s.line.min(stop)..stop].concat(), 4096),
                    ..Default::default()
                }
            })
            .collect();
        let index = crate::ranking::build(entries);
        (
            digest,
            Self {
                lines,
                sections,
                index,
            },
        )
    }

    fn select(&self, goal: &str) -> Option<Picked> {
        static WORDS: OnceLock<Regex> = OnceLock::new();
        let lower = goal.to_lowercase();
        let skip: Vec<&str> = SKIP.split(' ').collect();
        let query: Vec<&str> = WORDS
            .get_or_init(|| Regex::new(r"[\p{L}\p{N}]+").expect("static pattern"))
            .find_iter(&lower)
            .map(|m| m.as_str())
            .filter(|t| !skip.contains(t))
            .collect();
        if query.is_empty() {
            return None;
        }
        // Twin of `selectSkillSections` in skill-sections.ts: ranking first; among the three best
        // sections a lower one wins only when its title names at least two query terms and more
        // than the first; when the lexical thresholds refuse every candidate, the section whose
        // title names the most query terms (ranked ones first, then every title in document
        // order) is admitted; otherwise the clause has no section.
        let words = |text: &str| -> Vec<String> {
            let lower = text.to_lowercase();
            WORDS
                .get_or_init(|| Regex::new(r"[\p{L}\p{N}]+").expect("static pattern"))
                .find_iter(&lower)
                .map(|m| m.as_str().to_owned())
                .filter(|t| !skip.contains(&t.as_str()))
                .collect()
        };
        let overlap = |title: &str| -> usize {
            let title = words(title);
            query
                .iter()
                .enumerate()
                .filter(|(i, t)| {
                    query.iter().position(|q| q == *t) == Some(*i) && title.iter().any(|w| w == **t)
                })
                .count()
        };
        struct Scored {
            index: usize,
            order: usize,
            overlap: usize,
            lexical: bool,
        }
        let scored: Vec<Scored> = crate::ranking::search(&self.index, &query.join(" "), 3)
            .into_iter()
            .enumerate()
            .filter_map(|(order, hit)| {
                let index = self
                    .sections
                    .iter()
                    .position(|s| hit.id == format!("skill:{}", s.line))?;
                Some(Scored {
                    index,
                    order,
                    overlap: overlap(&self.sections[index].title),
                    lexical: hit.exact
                        || !hit.anchor_terms.is_empty()
                        || hit.matched_terms.len() >= 2,
                })
            })
            .collect();
        let lexical: Vec<&Scored> = scored.iter().filter(|c| c.lexical).collect();
        let best_titled = |items: Vec<(usize, usize, usize)>| {
            items
                .into_iter()
                .filter(|(_, _, o)| *o > 0)
                .min_by(|a, b| b.2.cmp(&a.2).then(a.1.cmp(&b.1)))
                .map(|(index, _, _)| index)
        };
        let index = match lexical.first() {
            Some(first) => {
                lexical
                    .iter()
                    .find(|c| c.overlap >= 2 && c.overlap > first.overlap)
                    .unwrap_or(first)
                    .index
            }
            None => best_titled(
                scored
                    .iter()
                    .map(|c| (c.index, c.order, c.overlap))
                    .collect(),
            )
            .or_else(|| {
                best_titled(
                    self.sections
                        .iter()
                        .enumerate()
                        .map(|(i, s)| (i, i, overlap(&s.title)))
                        .collect(),
                )
            })?,
        };
        let selected = &self.sections[index];
        let mut parents: Vec<&Section> = Vec::new();
        for s in &self.sections[..=index] {
            while parents.last().is_some_and(|p| p.level >= s.level) {
                parents.pop();
            }
            parents.push(s);
        }
        let end = self.sections[index + 1..]
            .iter()
            .find(|s| s.level <= selected.level)
            .map_or(self.lines.len() + 1, |s| s.line)
            - 1;
        Some(Picked {
            title: selected.title.clone(),
            start: selected.line,
            end,
            headings: parents.iter().map(|p| (p.line, p.title.clone())).collect(),
            text: self.lines[selected.line - 1..end.max(selected.line - 1)].concat(),
        })
    }
}

fn valid_goal(goal: &str) -> bool {
    !js_json::js_trim(goal).is_empty() && goal.encode_utf16().count() <= 512
}

fn meta(id: &str, digest: &str) -> Vec<(String, JsValue)> {
    vec![
        ("skill".into(), JsValue::String(id.into())),
        ("sha256".into(), JsValue::String(digest.into())),
        (
            "fullCommand".into(),
            JsValue::String(format!("mana skills show {id}")),
        ),
    ]
}

/// `selectSkillSection(id, body, goal)`.
pub fn select_skill_section(id: &str, body: &str, goal: &str) -> Option<JsValue> {
    if !valid_goal(goal) {
        return None;
    }
    let (digest, selector) = Selector::new(body);
    let mut m = meta(id, &digest);
    m.push((
        "section".into(),
        selector.select(goal).map_or(JsValue::Null, |p| p.to_js()),
    ));
    Some(JsValue::Object(m))
}

fn ascii_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `goal.split(/[?;\n]+|\b(?:and|et)\s+(?=(?:how|which|where|why|what|comment|quel\w*|où)\b)/iu)`.
fn clauses(goal: &str) -> Vec<String> {
    let chars: Vec<char> = goal.chars().collect();
    let lower: Vec<char> = goal
        .chars()
        .map(|c| c.to_lowercase().next().unwrap_or(c))
        .collect();
    let mut out = Vec::new();
    let mut current = String::new();
    let mut i = 0;
    let starts = |at: usize, word: &str| {
        let w: Vec<char> = word.chars().collect();
        at + w.len() <= lower.len() && lower[at..at + w.len()] == w[..]
    };
    while i < chars.len() {
        if matches!(chars[i], '?' | ';' | '\n') {
            out.push(std::mem::take(&mut current));
            while i < chars.len() && matches!(chars[i], '?' | ';' | '\n') {
                i += 1;
            }
            continue;
        }
        let boundary_before = !ascii_word(i.checked_sub(1).map(|p| chars[p]));
        let mut matched = None;
        for w in ["and", "et"] {
            if boundary_before && starts(i, w) {
                let mut j = i + w.len();
                let spaces = j;
                while j < chars.len() && crate::js_json::is_js_space(chars[j]) {
                    j += 1;
                }
                if j == spaces {
                    continue;
                }
                let ahead = ["how", "which", "where", "why", "what", "comment", "où"]
                    .iter()
                    .any(|q| {
                        let n = q.chars().count();
                        starts(j, q)
                            && ascii_word(chars.get(j + n - 1).copied())
                                != ascii_word(chars.get(j + n).copied())
                    })
                    || (starts(j, "quel") && {
                        let mut k = j + 4;
                        while ascii_word(chars.get(k).copied()) {
                            k += 1;
                        }
                        ascii_word(chars.get(k - 1).copied()) != ascii_word(chars.get(k).copied())
                    });
                if ahead {
                    matched = Some(j);
                    break;
                }
            }
        }
        if let Some(j) = matched {
            out.push(std::mem::take(&mut current));
            i = j;
            continue;
        }
        current.push(chars[i]);
        i += 1;
    }
    out.push(current);
    out.into_iter()
        .map(|c| js_json::js_trim(&c).to_owned())
        .filter(|c| !c.is_empty())
        .collect()
}

fn required_title(title: &str) -> bool {
    let lower: Vec<char> = title
        .chars()
        .map(|c| c.to_lowercase().next().unwrap_or(c))
        .collect();
    let words = [
        "prerequisites",
        "prerequisite",
        "requirements",
        "requirement",
        "restrictions",
        "restriction",
        "dependencies",
        "safety",
        "warnings",
        "warning",
        "préconditions",
        "précondition",
        "prérequis",
    ];
    words.iter().any(|w| {
        let w: Vec<char> = w.chars().collect();
        lower.len() >= w.len()
            && lower[..w.len()] == w[..]
            && ascii_word(lower.get(w.len() - 1).copied())
                != ascii_word(lower.get(w.len()).copied())
    })
}

/// `selectSkillSections(id, body, goal)`.
pub fn select_skill_sections(id: &str, body: &str, goal: &str) -> Option<JsValue> {
    if !valid_goal(goal) {
        return None;
    }
    let (digest, selector) = Selector::new(body);
    let lines = &selector.lines;
    let sections = &selector.sections;
    let base = meta(id, &digest);
    let full = || {
        let mut m = base.clone();
        m.push(("mode".into(), JsValue::String("full".into())));
        m.push(("start".into(), JsValue::Number(1.0)));
        m.push(("end".into(), JsValue::Number(lines.len() as f64)));
        m.push(("text".into(), JsValue::String(body.into())));
        JsValue::Object(m)
    };
    let parts = clauses(goal);
    if parts.len() > 4 {
        return Some(full());
    }
    let hits: Vec<Option<Picked>> = parts.iter().map(|q| selector.select(q)).collect();
    let mut matches: Vec<Picked> = hits.iter().flatten().cloned().collect();
    matches.sort_by(|a, b| a.start.cmp(&b.start).then(b.end.cmp(&a.end)));
    if matches.is_empty() {
        let mut m = base;
        m.push(("mode".into(), JsValue::String("abstain".into())));
        return Some(JsValue::Object(m));
    }
    if matches.len() < hits.len() {
        return Some(full());
    }
    let passages: Vec<Picked> = matches
        .iter()
        .enumerate()
        .filter(|(i, s)| {
            !matches[..*i]
                .iter()
                .any(|p| s.start >= p.start && s.end <= p.end)
        })
        .map(|(_, s)| s.clone())
        .collect();
    let mut required: Vec<(usize, usize)> = Vec::new();
    for s in sections {
        if required_title(&s.title) {
            let end = sections
                .iter()
                .find(|n| n.line > s.line && n.level <= s.level)
                .map_or(lines.len() + 1, |n| n.line)
                - 1;
            required.push((s.line, end));
        }
    }
    for start in notices(lines) {
        let mut end = start;
        while end < lines.len()
            && !js_json::js_trim(lines[end]).is_empty()
            && !sections.iter().any(|s| s.line == end + 1)
        {
            end += 1;
        }
        required.push((start, end));
    }
    required.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
    let constraints: Vec<JsValue> = required
        .iter()
        .enumerate()
        .filter(|(i, r)| {
            !passages
                .iter()
                .map(|p| (p.start, p.end))
                .chain(required[..*i].iter().copied())
                .any(|p| r.0 >= p.0 && r.1 <= p.1)
        })
        .map(|(_, r)| {
            JsValue::Object(vec![
                ("start".into(), JsValue::Number(r.0 as f64)),
                ("end".into(), JsValue::Number(r.1 as f64)),
                (
                    "text".into(),
                    JsValue::String(lines[r.0 - 1..r.1.max(r.0 - 1)].concat()),
                ),
            ])
        })
        .collect();
    let mut m = base.clone();
    m.push(("mode".into(), JsValue::String("sections".into())));
    m.push((
        "passages".into(),
        JsValue::Array(passages.iter().map(Picked::to_js).collect()),
    ));
    m.push(("constraints".into(), JsValue::Array(constraints)));
    let answer = JsValue::Object(m);
    let json = js_json::stringify(&answer, "");
    Some(if crate::tokens(&json) >= crate::tokens(body) {
        full()
    } else {
        answer
    })
}

/// `compactSkillSelection(result)`: `mana.skill.v2`, whose `sha256_16` is the first 16 hex
/// characters of the skill body's SHA-256, for the reader only; `fullCommand` omitted when it is
/// `mana skills show <skill>`, outside abstention. The full digest is printed by
/// `skills sections` and is the only one `skills show --section` accepts.
pub fn compact_skill_selection(result: &JsValue) -> String {
    let field = |k: &str| result.get(k).cloned().unwrap_or(JsValue::Null);
    let short = match result.get("sha256") {
        Some(JsValue::String(s)) => JsValue::String(s.chars().take(16).collect()),
        other => other.cloned().unwrap_or(JsValue::Null),
    };
    let mut identity: Vec<(String, JsValue)> = vec![
        ("format".into(), JsValue::String("mana.skill.v2".into())),
        ("skill".into(), field("skill")),
        ("sha256_16".into(), short),
        ("mode".into(), field("mode")),
    ];
    // `fullCommand` is omitted when it is exactly `mana skills show <skill>`, except on
    // abstention, where it stays as the explicit way to the full document.
    let implied = match (
        result.get("fullCommand"),
        result.get("skill"),
        result.get("mode"),
    ) {
        (Some(JsValue::String(c)), Some(JsValue::String(s)), Some(JsValue::String(m))) => {
            *c == format!("mana skills show {s}") && m != "abstain"
        }
        _ => false,
    };
    if !implied {
        identity.push(("fullCommand".into(), field("fullCommand")));
    }
    let num = |v: JsValue| v;
    match result.get("mode") {
        Some(JsValue::String(m)) if m == "abstain" => {
            format!("{}\n", js_json::stringify(&JsValue::Object(identity), ""))
        }
        Some(JsValue::String(m)) if m == "full" => {
            identity.push((
                "lines".into(),
                JsValue::Array(vec![num(field("start")), num(field("end"))]),
            ));
            let text = match field("text") {
                JsValue::String(t) => t,
                _ => String::new(),
            };
            format!(
                "{}\n{text}",
                js_json::stringify(&JsValue::Object(identity), "")
            )
        }
        _ => {
            let list = |k: &str| match result.get(k) {
                Some(JsValue::Array(a)) => a.clone(),
                _ => vec![],
            };
            let text_of = |p: &JsValue| match p.get("text") {
                Some(JsValue::String(t)) => t.clone(),
                _ => String::new(),
            };
            let coords = |p: &JsValue| {
                vec![
                    (
                        "lines".to_owned(),
                        JsValue::Array(vec![
                            p.get("start").cloned().unwrap_or(JsValue::Null),
                            p.get("end").cloned().unwrap_or(JsValue::Null),
                        ]),
                    ),
                    ("bytes".to_owned(), JsValue::Number(text_of(p).len() as f64)),
                ]
            };
            let passages: Vec<JsValue> = list("passages")
                .iter()
                .map(|p| {
                    let mut c = coords(p);
                    let headings = match p.get("headings") {
                        Some(JsValue::Array(h)) => h
                            .iter()
                            .map(|h| {
                                JsValue::Array(vec![
                                    h.get("line").cloned().unwrap_or(JsValue::Null),
                                    h.get("title").cloned().unwrap_or(JsValue::Null),
                                ])
                            })
                            .collect(),
                        _ => vec![],
                    };
                    c.push(("headings".into(), JsValue::Array(headings)));
                    JsValue::Object(c)
                })
                .collect();
            identity.push(("passages".into(), JsValue::Array(passages)));
            identity.push((
                "constraints".into(),
                JsValue::Array(
                    list("constraints")
                        .iter()
                        .map(|p| JsValue::Object(coords(p)))
                        .collect(),
                ),
            ));
            let mut out = format!("{}\n", js_json::stringify(&JsValue::Object(identity), ""));
            for p in list("passages").iter().chain(list("constraints").iter()) {
                out.push_str(&text_of(p));
            }
            out
        }
    }
}

/// `mana skills select <id> [--multi [--compact]] <goal…>`.
fn select_cli(package: &Path, rest: &[String]) -> Option<String> {
    let id = rest.get(1).filter(|s| !s.is_empty())?;
    let multi = rest.get(2).map(String::as_str) == Some("--multi");
    let compact = multi && rest.get(3).map(String::as_str) == Some("--compact");
    let goal = rest[if compact {
        4
    } else if multi {
        3
    } else {
        2
    }
    .min(rest.len())..]
        .join(" ");
    let body = read_skill(package, id)?;
    if compact {
        return Some(compact_skill_selection(&select_skill_sections(
            id, &body, &goal,
        )?));
    }
    let result = if multi {
        select_skill_sections(id, &body, &goal)?
    } else {
        select_skill_section(id, &body, &goal)?
    };
    Some(format!("{}\n", js_json::stringify(&result, "")))
}
