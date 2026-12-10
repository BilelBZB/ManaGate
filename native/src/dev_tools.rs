//! Developer-tool reducers, native twin of `reduceDeveloperTool` (`src/reducers/developer-tools.ts`)
//! and of its pieces: `compilerDiagnostics`, `porcelainEntries`, `compactGitStatus`
//! (`git-status.ts`), `foldTreeListing` (`git-tree.ts`), `gitExploration`/`compactDiff`
//! (`git-explore.ts`), `groupMatches`/`groupPaths` (`exploration.ts`), `compactPsql` (`psql.ts`) and
//! the declarative pipeline `filterStreams`/`filterStdout`/`applyFilter` (`filter-pipeline.ts`)
//! (R6, lot L2).
//!
//! This is the TypeScript renderer, the default (`MANA_RENDERER` other than `native`). The older
//! `dev-render` op of `developer.rs` is a different renderer and is not used by `mana run`.
//!
//! JavaScript semantics kept: every pattern goes through [`js_regex::translate`] (ASCII `\d`, `\w`,
//! `\b`, ECMAScript `\s` and `.`, `/i` without `u`), `trim`/`trimStart`/`trimEnd` use the
//! ECMAScript whitespace set, `length` counts UTF-16 code units where it decides an outcome,
//! `Number(...)` of long digit strings keeps double precision, `??` keeps an empty string, and
//! multiline anchors walk the ECMAScript line starts (`\n`, `\r`, U+2028, U+2029).
//!
//! Contract: `benchmarks/native/developer-tool-parity.mjs`, and the developer-tool steps of
//! `benchmarks/native/run-parity.mjs`.

use crate::exec_route::{Mode, Route};
use crate::filters::{Spec, POLICY};
use crate::js_json::{self, JsValue};
use crate::js_regex::{self, split_lines, trim_end, trim_start};
use crate::signals::strip_vt;
use regex::Regex;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

fn re(source: &str, ignore_case: bool) -> Regex {
    js_regex::compile(source, ignore_case).expect("developer-tool pattern")
}

macro_rules! js_re {
    ($name:ident, $src:expr, $i:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| re($src, $i));
    };
}

js_re!(
    COMPILER_PAREN,
    r"^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$",
    true
);
js_re!(
    COMPILER_COLON,
    r"^(.+?):(\d+):(\d+)\s+-\s+(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$",
    true
);
js_re!(
    COMPILER_GLOBAL,
    r"^(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$",
    true
);
js_re!(
    PSQL_FORMAT,
    r"^--(?:csv|html|no-align|tuples-only|field-separator|pset)|^-[a-zA-Z]*[AHtFPRz0]",
    false
);
js_re!(PORCELAIN_RECORD, r"^[ MADRCUT?!]{2} [\s\S]+$", false);
js_re!(
    NUMBERED,
    r"^[\t]([A-Za-z0-9._/-]*?)([0-9]{1,12})([A-Za-z._/-]*)$",
    false
);
js_re!(
    TREE_FLAG,
    r"^(-[rdt]+|--(?:name-only|name-status|full-tree|full-name|abbrev(?:=\d+)?))$",
    false
);
js_re!(
    DIFF_CRITICAL,
    r"\b(?:conflict|CONFLICT|warning|error|fatal|fixes|reverts|breaking change|sqlstate)\b",
    true
);
js_re!(HUNK, r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", false);
js_re!(LOG_HEAD, r"^commit [0-9a-f]{40,64}(?:[ (\r\n]|$)", false);
js_re!(STASH, r"^stash@\{(\d+)\}: (WIP on |On )", false);
js_re!(
    WORKTREE,
    r"^(.+?) {2,}([a-f0-9]{7,64} (?:\[.*\]|\(detached HEAD\)).*)$",
    false
);
js_re!(
    MATCH_DIAGNOSTIC,
    r"\b(?:error|fatal|warning|conflict|sqlstate|caused by|exception|failed)\b|\b(?:TS|NG)\d{3,}",
    true
);
js_re!(MATCH_MARK, r":(\d+):", false);
js_re!(MATCH_MARK_ANY, r":\d+:", false);
js_re!(PSQL_FOOTER, r"^\((\d+) rows?\)$", false);
js_re!(
    PSQL_PROBLEM,
    r"\b(?:ERROR|WARNING|FATAL|SQLSTATE|NOTICE|DETAIL|HINT|CONTEXT):",
    true
);
js_re!(PSQL_RECORD, r"^-\[ RECORD (\d+) \]-+$", false);
js_re!(PSQL_RULE, r"^-+(?:\+-+)+$", false);
js_re!(PSQL_DASHES, r"^\s*[-+]+\s*$", false);
js_re!(
    FILTER_CRITICAL,
    r"\b(?:ERROR|WARNING|FATAL|SQLSTATE|failed|denied|caused by)\b|\w+(?:Exception|Error)\b|\b(?:TS|NG|MD)\d{3,}",
    true
);
js_re!(
    FILTER_EMPTY_COUNT,
    r"^\s*(?:0 (?:errors?|warnings?)(?:\(s\))?[.!]?|\d+ (?:errors?|warnings?) generated\.)\s*$",
    true
);

/// `Number(digits)`: a decimal digit string as a JavaScript double.
fn number(digits: &str) -> f64 {
    digits.parse::<f64>().unwrap_or(f64::NAN)
}

fn num_text(value: f64) -> String {
    js_json::number_to_string(value)
}

/// One compiler diagnostic (`ManaResult["diagnostics"][number]`).
#[derive(Debug, Clone, PartialEq)]
pub struct Diagnostic {
    /// Source file, absent for a global diagnostic.
    pub file: Option<String>,
    /// 1-based line.
    pub line: Option<f64>,
    /// 1-based column.
    pub column: Option<f64>,
    /// `TS2304`, `NG8001`.
    pub id: String,
    /// `stdout` or `stderr`.
    pub stream: &'static str,
    /// 1-based line in the redacted stream.
    pub raw_line: usize,
}

impl Diagnostic {
    /// The object TypeScript builds; `undefined` members are omitted as `JSON.stringify` does.
    pub fn to_js(&self) -> JsValue {
        let mut members = Vec::new();
        if let Some(f) = &self.file {
            members.push(("file".to_owned(), JsValue::String(f.clone())));
        }
        if let Some(l) = self.line {
            members.push(("line".to_owned(), JsValue::Number(l)));
        }
        if let Some(c) = self.column {
            members.push(("column".to_owned(), JsValue::Number(c)));
        }
        members.push(("id".to_owned(), JsValue::String(self.id.clone())));
        members.push(("stream".to_owned(), JsValue::String(self.stream.to_owned())));
        members.push(("rawLine".to_owned(), JsValue::Number(self.raw_line as f64)));
        JsValue::Object(members)
    }
}

/// `compilerDiagnostics`: exact diagnostic IDs, compiler locations and redacted RAW line numbers.
pub fn compiler_diagnostics(raw: &str, stream: &'static str) -> Vec<Diagnostic> {
    let clean = strip_vt(raw);
    let mut out = Vec::new();
    for (index, line) in split_lines(&clean).into_iter().enumerate() {
        let located = [&*COMPILER_PAREN, &*COMPILER_COLON]
            .into_iter()
            .find_map(|format| format.captures(line));
        if let Some(m) = located {
            out.push(Diagnostic {
                file: Some(m[1].to_owned()),
                line: Some(number(&m[2])),
                column: Some(number(&m[3])),
                id: m[5].to_owned(),
                stream,
                raw_line: index + 1,
            });
        } else if let Some(g) = COMPILER_GLOBAL.captures(line) {
            out.push(Diagnostic {
                file: None,
                line: None,
                column: None,
                id: g[2].to_owned(),
                stream,
                raw_line: index + 1,
            });
        }
    }
    out
}

/// One `git status --porcelain=v1 -z` record.
#[derive(Debug, Clone, PartialEq)]
pub struct PorcelainEntry {
    /// Two status letters.
    pub xy: String,
    /// Path (destination for a rename or copy).
    pub path: String,
    /// Source path of a rename or copy.
    pub original: Option<String>,
}

impl PorcelainEntry {
    /// `{xy, path, original}`, `original` omitted when undefined.
    pub fn to_js(&self) -> JsValue {
        let mut members = vec![
            ("xy".to_owned(), JsValue::String(self.xy.clone())),
            ("path".to_owned(), JsValue::String(self.path.clone())),
        ];
        if let Some(o) = &self.original {
            members.push(("original".to_owned(), JsValue::String(o.clone())));
        }
        JsValue::Object(members)
    }
}

/// `porcelainEntries`: `None` when the stream is not a well-formed NUL-terminated listing.
pub fn porcelain_entries(raw: &str) -> Option<Vec<PorcelainEntry>> {
    let mut entries = Vec::new();
    if raw.is_empty() {
        return Some(entries);
    }
    let mut parts: Vec<&str> = raw.split('\0').collect();
    if parts.pop() != Some("") {
        return None;
    }
    let mut i = 0;
    while i < parts.len() {
        let record = parts[i];
        if !PORCELAIN_RECORD.is_match(record) {
            return None;
        }
        let xy = &record[..2];
        let renamed = xy.contains(['R', 'C']);
        let original = if renamed {
            i += 1;
            parts.get(i).map(|s| (*s).to_owned())
        } else {
            None
        };
        if renamed && original.as_deref().is_none_or(str::is_empty) {
            return None;
        }
        entries.push(PorcelainEntry {
            xy: xy.to_owned(),
            path: record[3..].to_owned(),
            original,
        });
        i += 1;
    }
    Some(entries)
}

fn compact_runs(raw: &str) -> String {
    let lines = split_lines(raw);
    let mut compact = Vec::new();
    let mut start = 0;
    while start < lines.len() {
        let mut end = start + 1;
        while end < lines.len() && lines[end] == lines[start] {
            end += 1;
        }
        compact.push(if end == start + 1 {
            lines[start].to_owned()
        } else {
            format!("{} [repeated {} times]", lines[start], end - start)
        });
        start = end;
    }
    compact.join("\n")
}

// ---------------------------------------------------------------------------------------------
// git status (human form)
// ---------------------------------------------------------------------------------------------

fn numbered_paths(names: &[&str]) -> Option<Vec<String>> {
    let part = |name: &str| {
        NUMBERED
            .captures(name)
            .map(|c| (c[1].to_owned(), c[2].to_owned(), c[3].to_owned()))
    };
    let mut rows = Vec::new();
    let mut folded = false;
    let mut i = 0;
    while i < names.len() {
        let first = part(names[i]);
        let mut end = i + 1;
        if let Some((prefix, digits, suffix)) = &first {
            while end < names.len() {
                let Some((p, d, s)) = part(names[end]) else {
                    break;
                };
                if p != *prefix
                    || s != *suffix
                    || d.len() != digits.len()
                    || number(&d) != number(digits) + (end - i) as f64
                {
                    break;
                }
                end += 1;
            }
        }
        if end - i >= 4 {
            rows.push(format!(
                "{} .. {} (step 1, {} paths)",
                names[i],
                trim_start(names[end - 1]),
                end - i
            ));
            folded = true;
        } else {
            rows.extend(names[i..end].iter().map(|s| (*s).to_owned()));
        }
        i = end;
    }
    folded.then_some(rows)
}

/// `compactGitStatus`: only the standard untracked section is folded.
pub fn compact_git_status(raw: &str) -> Option<String> {
    let lines = split_lines(raw);
    let start = lines.iter().position(|l| *l == "Untracked files:")?;
    let mut first = start + 1;
    while first < lines.len() && !lines[first].starts_with('\t') {
        if !js_json::js_trim(lines[first]).is_empty() && !trim_start(lines[first]).starts_with('(')
        {
            return None;
        }
        first += 1;
    }
    let mut end = first;
    while end < lines.len() && lines[end].starts_with('\t') {
        end += 1;
    }
    let count = end - first;
    if count < 4 {
        return None;
    }
    let mut out: Vec<String> = lines[..start].iter().map(|s| (*s).to_owned()).collect();
    match numbered_paths(&lines[first..end]) {
        Some(ranges) => {
            out.push(format!("Untracked files ({count}):"));
            out.extend(ranges);
        }
        None => {
            out.push(format!("Untracked files ({count}; first and last shown):"));
            out.push(lines[first].to_owned());
            out.push(lines[end - 1].to_owned());
        }
    }
    out.extend(lines[end..].iter().map(|s| (*s).to_owned()));
    Some(out.join("\n"))
}

// ---------------------------------------------------------------------------------------------
// git ls-tree
// ---------------------------------------------------------------------------------------------

/// `foldTreeListing`: plain, ordered LF path listings only.
pub fn fold_tree_listing(args: &[String], listing: &str) -> Option<String> {
    let end = args.iter().position(|a| a == "--").unwrap_or(args.len());
    let flags: Vec<&String> = args[..end].iter().filter(|a| a.starts_with('-')).collect();
    if !flags
        .iter()
        .any(|f| *f == "--name-only" || *f == "--name-status")
    {
        return None;
    }
    if flags.iter().any(|f| !TREE_FLAG.is_match(f)) {
        return None;
    }
    if !listing.ends_with('\n') || listing.contains(['\0', '\r', '\u{FFFD}']) {
        return None;
    }
    let paths: Vec<&str> = listing[..listing.len() - 1].split('\n').collect();
    if paths.len() < 2 {
        return None;
    }
    let mut groups: Vec<Vec<String>> = Vec::new();
    let mut run_open = false;
    for name in paths {
        if name.is_empty() || name.ends_with('/') {
            return None;
        }
        if name.starts_with('"') || name.contains(' ') {
            groups.push(vec![if name.starts_with('"') {
                name.to_owned()
            } else {
                format!("\"{name}\"")
            }]);
            run_open = false;
            continue;
        }
        let split = name.rfind('/').map_or(0, |p| p + 1);
        let directory = if split > 0 { &name[..split] } else { "./" };
        let reuse = run_open && groups.last().is_some_and(|g| g[0] == directory);
        if !reuse {
            groups.push(vec![directory.to_owned()]);
            run_open = true;
        }
        groups
            .last_mut()
            .expect("open run")
            .push(name[split..].to_owned());
    }
    let folded = groups
        .iter()
        .map(|g| g.join(" "))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    (folded.len() < listing.len()).then_some(folded)
}

// ---------------------------------------------------------------------------------------------
// git diff, log, stash, worktree, branch
// ---------------------------------------------------------------------------------------------

/// `compactDiff`: every changed line and header kept; long unchanged context spans numbered.
pub fn compact_diff(raw: &str) -> Option<String> {
    let lines: Vec<&str> = raw.split('\n').collect();
    let mut out: Vec<String> = Vec::new();
    let (mut old, mut next) = (0f64, 0f64);
    let mut in_hunk = false;
    let mut changed = false;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if let Some(h) = HUNK.captures(line) {
            old = number(&h[1]);
            next = number(&h[2]);
            in_hunk = true;
        } else if line.starts_with("diff ") || line.starts_with("@@@") {
            in_hunk = false;
        } else if in_hunk && line.starts_with(' ') {
            let mut end = i + 1;
            if !DIFF_CRITICAL.is_match(line) {
                while end < lines.len()
                    && lines[end].starts_with(' ')
                    && !DIFF_CRITICAL.is_match(lines[end])
                {
                    end += 1;
                }
            }
            let n = end - i;
            if n > 3 {
                out.push(line.to_owned());
                out.push(format!(
                    "[context {} lines old {} new {}; raw {}..{}]",
                    n - 2,
                    num_text(old + 1.0),
                    num_text(next + 1.0),
                    i + 2,
                    end - 1
                ));
                out.push(lines[end - 1].to_owned());
                changed = true;
            } else {
                out.extend(lines[i..end].iter().map(|s| (*s).to_owned()));
            }
            old += n as f64;
            next += n as f64;
            i = end;
            continue;
        } else if in_hunk && line.starts_with('+') {
            next += 1.0;
        } else if in_hunk && line.starts_with('-') {
            old += 1.0;
        }
        out.push(line.to_owned());
        i += 1;
    }
    changed.then(|| out.join("\n"))
}

fn compact_log(raw: &str) -> Option<String> {
    if !LOG_HEAD.is_match(raw) {
        return None;
    }
    let lines = split_lines(raw);
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if let Some(body) = line.strip_prefix("    ") {
            out.push(body.to_owned());
        } else if line.starts_with("Author: ")
            && lines.get(i + 1).is_some_and(|l| l.starts_with("Date:"))
        {
            i += 1;
            out.push(format!("{} | {}", &line[8..], trim_start(&lines[i][5..])));
        } else if !line.is_empty() {
            out.push(line.to_owned());
        }
        i += 1;
    }
    Some(out.join("\n"))
}

/// `raw.replace(/^stash@\{(\d+)\}: (WIP on |On )/gm, "stash@{$1} $2")`.
fn compact_stash(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut copied = 0;
    for start in js_regex::js_line_starts(raw) {
        if start < copied {
            continue;
        }
        if let Some(m) = STASH.captures(&raw[start..]) {
            out.push_str(&raw[copied..start]);
            out.push_str(&format!("stash@{{{}}} {}", &m[1], &m[2]));
            copied = start + m[0].len();
        }
    }
    out.push_str(&raw[copied..]);
    out
}

/// `raw.replace(/^(.+?) {2,}([a-f0-9]{7,64} (?:\[.*\]|\(detached HEAD\)).*)$/gm, "$1\t$2")`.
/// `.` cannot cross a line terminator, so each match lies within one ECMAScript line.
fn compact_worktree(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut copied = 0;
    for (start, end) in js_regex::js_line_segments(raw) {
        if let Some(m) = WORKTREE.captures(&raw[start..end]) {
            out.push_str(&raw[copied..start]);
            out.push_str(&m[1]);
            out.push('\t');
            out.push_str(&m[2]);
            copied = end;
        }
    }
    out.push_str(&raw[copied..]);
    out
}

/// `raw.replace(/^  ([^\r\n]+)$/gm, "$1")`: from a line start, two spaces then everything up to the
/// next `\r`, `\n` or the end (U+2028 and U+2029 start a line but do not stop the class).
fn compact_branch(raw: &str) -> String {
    let starts = js_regex::js_line_starts(raw);
    let mut out = String::with_capacity(raw.len());
    let mut copied = 0;
    for start in starts {
        if start < copied {
            continue;
        }
        let rest = &raw[start..];
        let Some(body) = rest.strip_prefix("  ") else {
            continue;
        };
        let len = body.find(['\r', '\n']).unwrap_or(body.len());
        if len == 0 {
            continue;
        }
        out.push_str(&raw[copied..start]);
        out.push_str(&body[..len]);
        copied = start + 2 + len;
    }
    out.push_str(&raw[copied..]);
    out
}

/// `gitExploration`.
pub fn git_exploration(sub: &str, raw: &str) -> Option<String> {
    match sub {
        "diff" => compact_diff(raw),
        "log" => compact_log(raw),
        "stash" => Some(compact_stash(raw)),
        "worktree" => Some(compact_worktree(raw)),
        "branch" => Some(compact_branch(raw)),
        _ => None,
    }
}

// ---------------------------------------------------------------------------------------------
// rg, find, ls
// ---------------------------------------------------------------------------------------------

/// `groupMatches`: consecutive `rg` matches grouped per file.
pub fn group_matches(raw: &str) -> Option<String> {
    struct Hit<'a> {
        number: &'a str,
        text: &'a str,
        raw_line: usize,
    }
    let lines = split_lines(js_regex::strip_final_newline(raw));
    let mut out: Vec<String> = Vec::new();
    let mut current = "";
    let mut matches: Vec<Hit> = Vec::new();
    let flush = |current: &str, matches: &mut Vec<Hit>, out: &mut Vec<String>| {
        if matches.is_empty() {
            return;
        }
        out.push(current.to_owned());
        let mut hidden = 0usize;
        let n = matches.len();
        for (i, m) in matches.iter().enumerate() {
            if n > 16 && i >= 6 && i < n - 3 && !MATCH_DIAGNOSTIC.is_match(m.text) {
                hidden += 1;
                continue;
            }
            if hidden > 0 {
                out.push(format!(
                    "[{hidden} matches: recall --lines stdout {} {}]",
                    m.raw_line - hidden,
                    hidden.min(200)
                ));
                hidden = 0;
            }
            out.push(format!("{}:{}", m.number, m.text));
        }
        matches.clear();
    };
    for (i, line) in lines.iter().enumerate() {
        let mark = MATCH_MARK.captures(line)?;
        let whole = mark.get(0).expect("match");
        if whole.start() == 0 || MATCH_MARK_ANY.is_match(&line[whole.end() - 1..]) {
            return None;
        }
        let name = &line[..whole.start()];
        if name != current {
            flush(current, &mut matches, &mut out);
            current = name;
        }
        matches.push(Hit {
            number: mark.get(1).expect("digits").as_str(),
            text: &line[whole.end()..],
            raw_line: i + 1,
        });
    }
    flush(current, &mut matches, &mut out);
    Some(out.join("\n"))
}

/// `groupPaths`: consecutive directory runs, basenames on their own lines.
pub fn group_paths(raw: &str) -> Option<String> {
    let paths = split_lines(js_regex::strip_final_newline(raw));
    if paths
        .iter()
        .any(|s| s.is_empty() || s.contains(['\0', '\t', '\r', '"']))
    {
        return None;
    }
    let mut prefix = "";
    let mut saved = false;
    let mut rows: Vec<&str> = Vec::new();
    for p in paths {
        let at = p.rfind(['/', '\\']).map_or(0, |i| i + 1);
        let dir = &p[..at];
        if dir != prefix {
            rows.push(if dir.is_empty() { "./" } else { dir });
            prefix = dir;
        } else if !dir.is_empty() {
            saved = true;
        }
        rows.push(&p[at..]);
    }
    saved.then(|| rows.join("\n"))
}

// ---------------------------------------------------------------------------------------------
// psql
// ---------------------------------------------------------------------------------------------

fn psql_result(mut lines: Vec<&str>) -> Option<String> {
    let last = lines
        .last()
        .and_then(|l| PSQL_FOOTER.captures(js_json::js_trim(l)))
        .map(|c| number(&c[1]));
    if last.is_some() {
        lines.pop();
    }
    if lines.is_empty() || lines.iter().any(|l| PSQL_PROBLEM.is_match(l)) {
        return None;
    }
    if PSQL_RECORD.is_match(js_json::js_trim(lines[0])) {
        let mut output: Vec<String> = Vec::new();
        let mut fields: Vec<String> = Vec::new();
        let mut current: Option<String> = None;
        for entry in &lines {
            let line = js_json::js_trim(entry);
            if let Some(h) = PSQL_RECORD.captures(line) {
                if let Some(n) = &current {
                    if fields.is_empty() {
                        return None;
                    }
                    output.push(format!("[{n}] {}", fields.join(" ")));
                }
                current = Some(h[1].to_owned());
                fields.clear();
                continue;
            }
            if line.is_empty() {
                continue;
            }
            let at = line.find('|');
            match (at, &current) {
                (Some(at), Some(_)) if at > 0 => fields.push(format!(
                    "{}={}",
                    js_json::js_trim(&line[..at]),
                    js_json::js_trim(&line[at + 1..])
                )),
                _ => return None,
            }
        }
        let n = current?;
        if fields.is_empty() {
            return None;
        }
        output.push(format!("[{n}] {}", fields.join(" ")));
        if last.is_some_and(|l| l != output.len() as f64) {
            return None;
        }
        return Some(output.join("\n"));
    }
    if lines.len() < 2 || !PSQL_RULE.is_match(js_json::js_trim(lines[1])) {
        return None;
    }
    let columns = js_json::js_trim(lines[1]).split('+').count();
    let mut output: Vec<String> = Vec::new();
    for (index, line) in lines.iter().enumerate() {
        if index == 1 {
            continue;
        }
        let values: Vec<&str> = line.split('|').collect();
        if values.len() != columns || line.contains('\t') || PSQL_DASHES.is_match(line) {
            return None;
        }
        output.push(
            values
                .iter()
                .map(|c| js_json::js_trim(c))
                .collect::<Vec<_>>()
                .join("\t"),
        );
    }
    if last.is_some_and(|l| l != (output.len() as f64) - 1.0) {
        return None;
    }
    Some(output.join("\n"))
}

/// `compactPsql`: each explicitly terminated result converted; other segments verbatim.
pub fn compact_psql(raw: &str) -> Option<String> {
    let lines = split_lines(trim_end(raw));
    let mut sections: Vec<String> = Vec::new();
    let mut first = 0;
    let mut converted = false;
    for i in 0..lines.len() {
        if !PSQL_FOOTER.is_match(js_json::js_trim(lines[i])) && i + 1 < lines.len() {
            continue;
        }
        let group = &lines[first..=i];
        first = i + 1;
        let start = group.iter().position(|l| !js_json::js_trim(l).is_empty());
        let compact = start.and_then(|s| psql_result(group[s..].to_vec()));
        converted |= compact.is_some();
        sections.push(compact.unwrap_or_else(|| group.join("\n")));
    }
    converted.then(|| sections.join("\n"))
}

// ---------------------------------------------------------------------------------------------
// Declarative profiles (`filter-pipeline.ts`)
// ---------------------------------------------------------------------------------------------

/// A profile compiled with JavaScript semantics.
struct Compiled {
    strip: Vec<Regex>,
    keep: Vec<Regex>,
    matches: Vec<(Regex, Option<Regex>, String)>,
    replace: Vec<(Regex, String)>,
}

/// `regex(pattern)` of `filter-pipeline.ts`: the first `(?i:spring)` becomes an explicit class and
/// Python named groups become ECMAScript ones, then the JavaScript source is translated.
fn profile_regex(pattern: &str) -> Result<Regex, regex::Error> {
    let source = pattern
        .replacen("(?i:spring)", "[sS][pP][rR][iI][nN][gG]", 1)
        .replace("(?P<", "(?<");
    js_regex::compile(&source, false)
}

fn compile_profile(spec: &Spec) -> Result<Compiled, regex::Error> {
    let list = |v: &[String]| {
        v.iter()
            .map(|p| profile_regex(p))
            .collect::<Result<Vec<_>, _>>()
    };
    Ok(Compiled {
        strip: list(&spec.strip)?,
        keep: list(&spec.keep)?,
        matches: spec
            .matches
            .iter()
            .map(|m| {
                Ok((
                    profile_regex(&m.pattern)?,
                    m.unless.as_deref().map(profile_regex).transpose()?,
                    m.message.clone(),
                ))
            })
            .collect::<Result<_, regex::Error>>()?,
        replace: spec
            .replace
            .iter()
            .map(|r| Ok((profile_regex(&r.pattern)?, r.replacement.clone())))
            .collect::<Result<_, regex::Error>>()?,
    })
}

static COMPILED: LazyLock<Mutex<HashMap<String, std::sync::Arc<Compiled>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn compiled(name: &str) -> Option<(&'static Spec, std::sync::Arc<Compiled>)> {
    let spec = POLICY.profiles.get(name)?;
    let mut cache = COMPILED.lock().ok()?;
    if let Some(c) = cache.get(name) {
        return Some((spec, c.clone()));
    }
    let c = std::sync::Arc::new(compile_profile(spec).ok()?);
    cache.insert(name.to_owned(), c.clone());
    Some((spec, c))
}

/// Whether every pattern of a profile compiles natively (else the run is delegated).
pub fn profile_supported(name: &str) -> bool {
    compiled(name).is_some()
}

static TEMPLATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\$\$|\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)").expect("template")
});

/// `substitute`: `line.replace(rule.re, callback)` with `$$`, `$n`, `${n}`, `$name`, `${name}`;
/// an unknown or unmatched reference is empty.
fn substitute(line: &str, rule: &Regex, replacement: &str) -> String {
    let names: Vec<Option<&str>> = rule.capture_names().collect();
    let named = names.iter().any(Option::is_some);
    let mut out = String::new();
    let mut last = 0;
    for caps in rule.captures_iter(line) {
        let whole = caps.get(0).expect("match");
        out.push_str(&line[last..whole.start()]);
        let expanded = TEMPLATE.replace_all(replacement, |t: &regex::Captures| {
            let key = t.get(1).or_else(|| t.get(2)).map(|m| m.as_str());
            let Some(key) = key else {
                return "$".to_owned();
            };
            if key.bytes().all(|b| b.is_ascii_digit()) {
                let index = key.parse::<usize>().unwrap_or(usize::MAX);
                return caps
                    .get(index)
                    .map(|m| m.as_str().to_owned())
                    .unwrap_or_default();
            }
            if !named {
                return String::new();
            }
            caps.name(key)
                .map(|m| m.as_str().to_owned())
                .unwrap_or_default()
        });
        out.push_str(&expanded);
        last = whole.end();
        // An empty match advances by one character, as String.prototype.replace does.
    }
    out.push_str(&line[last..]);
    out
}

/// `applyFilter`.
fn apply_filter(raw: &str, spec: &Spec, p: &Compiled) -> String {
    let text = if spec.ansi {
        strip_vt(raw)
    } else {
        raw.to_owned()
    };
    let mut lines: Vec<String> = split_lines(&text).into_iter().map(str::to_owned).collect();
    if lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    if !p.replace.is_empty() {
        for line in &mut lines {
            for (re, replacement) in &p.replace {
                *line = substitute(line, re, replacement);
            }
        }
    }
    if !p.matches.is_empty() {
        let joined = lines.join("\n");
        for (re, unless, message) in &p.matches {
            if re.is_match(&joined) && !unless.as_ref().is_some_and(|u| u.is_match(&joined)) {
                return message.clone();
            }
        }
    }
    lines.retain(|l| {
        !p.strip.iter().any(|r| r.is_match(l))
            && (p.keep.is_empty() || p.keep.iter().any(|r| r.is_match(l)))
    });
    if spec.width > 0 {
        for line in &mut lines {
            if js_json::utf16_len(line) <= spec.width {
                continue;
            }
            if line.chars().count() > spec.width {
                *line = line
                    .chars()
                    .take(spec.width.saturating_sub(3))
                    .collect::<String>()
                    + "...";
            }
        }
    }
    let n = lines.len();
    let (head, tail) = (spec.head, spec.tail);
    if head > 0 && tail > 0 && n > head + tail {
        lines.splice(
            head..n - tail,
            [format!("... ({} lines omitted)", n - head - tail)],
        );
    } else if tail == 0 && head > 0 && n > head {
        lines.truncate(head);
        lines.push(format!("... ({} lines omitted)", n - head));
    } else if head == 0 && tail > 0 && n > tail {
        lines.drain(..n - tail);
        lines.insert(0, format!("... ({} lines omitted)", n - tail));
    }
    if spec.max > 0 && lines.len() > spec.max {
        let over = lines.len() - spec.max;
        lines.truncate(spec.max);
        lines.push(format!("... ({over} lines truncated)"));
    }
    let text = lines.join("\n");
    if js_json::js_trim(&text).is_empty() && !spec.empty.is_empty() {
        spec.empty.clone()
    } else {
        text
    }
}

/// `filterStdout`: the declarative body plus every diagnostic line it elided.
fn filter_stdout(raw: &str, spec: &Spec, p: &Compiled) -> String {
    let reduced = apply_filter(raw, spec, p);
    let known: std::collections::HashSet<&str> =
        reduced.split('\n').map(js_json::js_trim).collect();
    let clean = strip_vt(raw);
    let mut missed: Vec<&str> = Vec::new();
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for line in split_lines(&clean) {
        if FILTER_CRITICAL.is_match(line)
            && !FILTER_EMPTY_COUNT.is_match(line)
            && !known.contains(js_json::js_trim(line))
            && seen.insert(line)
        {
            missed.push(line);
        }
    }
    if missed.is_empty() {
        reduced
    } else {
        std::iter::once(reduced.as_str())
            .chain(missed)
            .collect::<Vec<_>>()
            .join("\n")
    }
}

/// `filterStreams`.
pub fn filter_streams(stdout: &str, stderr: &str, name: &str, success: bool) -> (String, String) {
    if !success {
        return (stdout.to_owned(), stderr.to_owned());
    }
    let Some((spec, p)) = compiled(name) else {
        return (stdout.to_owned(), stderr.to_owned());
    };
    if !spec.stderr {
        return (filter_stdout(stdout, spec, &p), stderr.to_owned());
    }
    let mut merged = stdout.to_owned();
    if !stdout.is_empty() && !stderr.is_empty() && !stdout.ends_with('\n') {
        merged.push('\n');
    }
    merged.push_str(stderr);
    (filter_stdout(&merged, spec, &p), String::new())
}

// ---------------------------------------------------------------------------------------------
// reduceDeveloperTool
// ---------------------------------------------------------------------------------------------

/// Output of [`reduce_developer_tool`]: the `ManaResult` fields the reducer sets.
#[derive(Debug, Clone)]
pub struct DevReduced {
    /// Tool family.
    pub kind: String,
    /// `PASS`, `FAIL`, `UNKNOWN`.
    pub status: &'static str,
    /// Delivered text.
    pub text: String,
    /// Tokens of the raw streams.
    pub raw_tokens: usize,
    /// Tokens of `text`.
    pub returned_tokens: usize,
    /// The compact form was chosen.
    pub lossy: bool,
    /// Compiler diagnostics (`tsc`, `ng`).
    pub diagnostics: Option<Vec<Diagnostic>>,
    /// `parsed` or `raw`.
    pub parse_status: &'static str,
    /// `git status -z` records.
    pub git_entries: Option<Vec<PorcelainEntry>>,
}

impl DevReduced {
    /// The object `reduceDeveloperTool` returns, in its key order.
    pub fn to_js(&self, id: &str, session: &str) -> JsValue {
        let s = |v: &str| JsValue::String(v.to_owned());
        let mut members = vec![
            ("kind".to_owned(), s(&self.kind)),
            ("status".to_owned(), s(self.status)),
            ("resultId".to_owned(), s(id)),
            ("sessionId".to_owned(), s(session)),
            ("text".to_owned(), s(&self.text)),
            (
                "rawTokenEstimate".to_owned(),
                JsValue::Number(self.raw_tokens as f64),
            ),
            (
                "returnedTokenEstimate".to_owned(),
                JsValue::Number(self.returned_tokens as f64),
            ),
            ("lossy".to_owned(), JsValue::Bool(self.lossy)),
            ("retrievable".to_owned(), JsValue::Bool(true)),
        ];
        if let Some(d) = &self.diagnostics {
            members.push((
                "diagnostics".to_owned(),
                JsValue::Array(d.iter().map(Diagnostic::to_js).collect()),
            ));
        }
        members.push(("parseStatus".to_owned(), s(self.parse_status)));
        if let Some(e) = &self.git_entries {
            members.push((
                "gitEntries".to_owned(),
                JsValue::Array(e.iter().map(PorcelainEntry::to_js).collect()),
            ));
        }
        JsValue::Object(members)
    }
}

/// Inputs of one reduction.
pub struct DevInput<'a> {
    /// Redacted stdout.
    pub stdout: &'a str,
    /// Redacted stderr.
    pub stderr: &'a str,
    /// Exit code, `None` when unknown.
    pub exit_code: Option<i64>,
    /// The deadline stopped the command.
    pub timed_out: bool,
    /// Result ID.
    pub id: &'a str,
    /// Redacted arguments of the execution record.
    pub args: &'a [String],
}

/// Whether a `psql` argv asks for a machine format.
pub fn psql_machine_format(args: &[String]) -> bool {
    args.iter().any(|a| PSQL_FORMAT.is_match(a))
}

/// `reduceDeveloperTool(execution, kind, route)` on the TypeScript renderer path.
pub fn reduce_developer_tool(
    input: &DevInput,
    kind: &str,
    route: &Route,
    count: impl Fn(&str) -> usize,
) -> DevReduced {
    let DevInput {
        stdout,
        stderr,
        exit_code,
        timed_out,
        id,
        args,
    } = *input;
    let status = if timed_out || exit_code.is_none() {
        "UNKNOWN"
    } else if exit_code != Some(0) {
        "FAIL"
    } else {
        "PASS"
    };
    let pass = status == "PASS";
    let compiler = kind == "TYPESCRIPT" || kind == "ANGULAR";
    let diagnostics = compiler.then(|| {
        let mut d = compiler_diagnostics(stdout, "stdout");
        d.extend(compiler_diagnostics(stderr, "stderr"));
        d
    });
    let porcelain = kind == "GIT"
        && args.first().map(String::as_str) == Some("status")
        && args.iter().any(|a| a == "-z")
        && !args.iter().any(|a| a.starts_with("--porcelain=v2"));
    let entries = if porcelain {
        porcelain_entries(stdout)
    } else {
        None
    };
    let exit_text = exit_code.map_or_else(|| "unknown".to_owned(), |c| c.to_string());
    let framed = |out: &str, err: &str| {
        // PASS means exit code 0 without timeout, so both fields would only repeat it.
        let mut parts = vec![if pass {
            format!("[{kind}] process_status=PASS")
        } else {
            format!("[{kind}] process_status={status} exit_code={exit_text} timed_out={timed_out}")
        }];
        if !out.is_empty() {
            parts.push(out.to_owned());
        }
        if !err.is_empty() {
            parts.push(format!("stderr:\n{err}"));
        }
        parts.push(format!("result={id}"));
        parts.join("\n")
    };
    let printable = if porcelain {
        let mut q = String::new();
        js_json::quote(stdout, &mut q);
        q
    } else {
        stdout.to_owned()
    };
    let full = framed(&printable, stderr);
    let sub = route.args.first().map(String::as_str);
    let git_status = (kind == "GIT" && sub == Some("status") && pass)
        .then(|| compact_git_status(stdout))
        .flatten();
    let tree = (kind == "GIT" && sub == Some("ls-tree") && pass && stderr.is_empty())
        .then(|| fold_tree_listing(&route.args[1..], stdout))
        .flatten();
    let psql = (kind == "POSTGRESQL" && pass && stderr.is_empty() && !psql_machine_format(args))
        .then(|| compact_psql(stdout))
        .flatten();
    let (filtered_stdout, filtered_stderr) = match &route.profile {
        Some(profile) => filter_streams(&printable, stderr, profile, pass),
        None => (printable.clone(), stderr.to_owned()),
    };
    let extra = if pass && route.mode == Mode::Specialized {
        if kind == "GIT" {
            git_exploration(sub.unwrap_or(""), stdout)
        } else if route.reason == "matches" {
            group_matches(stdout)
        } else if matches!(
            route.reason.as_str(),
            "paths" | "find-listing" | "ls-format"
        ) {
            group_paths(stdout)
        } else {
            None
        }
    } else {
        None
    };
    let filtered = psql
        .or(tree)
        .or(git_status)
        .or(extra)
        .unwrap_or(filtered_stdout);
    let body = match &entries {
        Some(e) => e
            .iter()
            .map(|e| js_json::stringify(&e.to_js(), ""))
            .collect::<Vec<_>>()
            .join("\n"),
        None if route.profile.is_some() && !pass => printable.clone(),
        None => compact_runs(&filtered),
    };
    let compact = framed(&body, &filtered_stderr);
    let full_tokens = count(&full);
    let compact_tokens = if full == compact {
        full_tokens
    } else {
        count(&compact)
    };
    let joiner = if !stdout.is_empty() && !stderr.is_empty() && !stdout.ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let raw_tokens = count(&format!("{stdout}{joiner}{stderr}"));
    let use_compact = compact_tokens < full_tokens;
    let parsed = entries.is_some() || diagnostics.as_ref().is_some_and(|d| !d.is_empty());
    DevReduced {
        kind: kind.to_owned(),
        status,
        text: if use_compact { compact } else { full },
        raw_tokens,
        returned_tokens: if use_compact {
            compact_tokens
        } else {
            full_tokens
        },
        lossy: use_compact,
        diagnostics,
        parse_status: if parsed { "parsed" } else { "raw" },
        git_entries: entries,
    }
}

/// `mana internal dev-reduce`: one `{executable, args, stdout, stderr, exitCode, timedOut, id}`
/// per line; the route is computed natively from the (already redacted) argv and `MANA_FILTERS`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let filters = std::env::var("MANA_FILTERS").ok();
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let v = js_json::parse(&line).map_err(|e| format!("{e:?}"))?;
        let text = |k: &str| match v.get(k) {
            Some(JsValue::String(s)) => s.clone(),
            _ => String::new(),
        };
        let args: Vec<String> = match v.get("args") {
            Some(JsValue::Array(a)) => a
                .iter()
                .map(|x| match x {
                    JsValue::String(s) => s.clone(),
                    _ => String::new(),
                })
                .collect(),
            _ => Vec::new(),
        };
        let exit_code = match v.get("exitCode") {
            Some(JsValue::Number(n)) => Some(*n as i64),
            _ => None,
        };
        let executable = text("executable");
        let route =
            crate::exec_route::command_route(&executable, &args, cfg!(windows), filters.as_deref());
        let (stdout, stderr, id) = (text("stdout"), text("stderr"), text("id"));
        let reduced = reduce_developer_tool(
            &DevInput {
                stdout: &stdout,
                stderr: &stderr,
                exit_code,
                timed_out: matches!(v.get("timedOut"), Some(JsValue::Bool(true))),
                id: &id,
                args: &args,
            },
            &route.family,
            &route,
            crate::tokens,
        );
        let js = reduced.to_js(&id, "S");
        writeln!(out, "{}", js_json::stringify(&js, ""))?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branch_and_stash() {
        assert_eq!(
            compact_branch("* main\n  dev\n  x\r\n"),
            "* main\ndev\nx\r\n"
        );
        assert_eq!(
            compact_stash("stash@{0}: WIP on main: x\nstash@{1}: On dev: y"),
            "stash@{0} WIP on main: x\nstash@{1} On dev: y"
        );
    }

    #[test]
    fn porcelain() {
        let e = porcelain_entries("R  new\0old\0?? a b\0").unwrap();
        assert_eq!(e.len(), 2);
        assert_eq!(e[0].original.as_deref(), Some("old"));
        assert!(porcelain_entries("R  new\0").is_none());
    }

    #[test]
    fn paths_grouping() {
        assert_eq!(
            group_paths("src/a\nsrc/b\nc\n").as_deref(),
            Some("src/\na\nb\n./\nc")
        );
    }
}
