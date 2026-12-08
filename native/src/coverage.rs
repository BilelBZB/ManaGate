//! Transcript coverage, native twin of `analyzeCoverage` (`src/core/coverage/analyzer.ts`) and of
//! the parts of `ExecCoverage` (`src/core/metrics/exec-usage.ts`) and `classifyInvocation`
//! (`src/core/execution/registry.ts`) that reach the `mana coverage codex|claude <path>` report
//! (R6 L4).
//!
//! `mana coverage` prints six figures (provider, transcript files, Mana calls, direct shell calls,
//! their total, the percentage); `mana discover|session <client> <transcript>` prints the whole
//! analysis as JSON, route breakdown, missed opportunities and `ExecCoverage` included. Anything
//! TypeScript would throw on (unreadable input, invalid JSON on a line or in string arguments, a
//! non-string Codex command, a tool name that `String()` could coerce into a match) makes the
//! native side delegate. Contract: `benchmarks/native/coverage-parity.mjs`.

use crate::js_json::{self, JsValue};
use regex::Regex;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Transcript files under `input`: the file itself, or `.jsonl` files found recursively
/// (`readdir` order; links are neither followed nor counted).
/// Why `analyzeCoverage` throws, when the native scan can say it exactly.
#[derive(Debug)]
pub enum Fail {
    /// Not reproduced: TypeScript answers.
    Delegate,
    /// An `Error` whose message is printed as `Error: <message>`.
    Error(String),
    /// Another built-in error, printed as `<Name>: <message>`.
    Raw(String),
}

/// `transcriptFiles(input)`: files with the path string TypeScript yields (`input` itself, or
/// `path.join(dir, name)` below it), `None` when that string is not valid Unicode.
fn transcript_files(
    input: &Path,
    shown: Option<String>,
    out: &mut Vec<(PathBuf, Option<String>)>,
) -> Result<(), Fail> {
    let meta = fs::symlink_metadata(input).map_err(|e| {
        match (
            shown.as_deref(),
            crate::codec::node_fs_error(&e, "lstat", &shown.clone().unwrap_or_default()),
        ) {
            (Some(_), Some(message)) => Fail::Error(message),
            _ => Fail::Delegate,
        }
    })?;
    if meta.is_file() {
        out.push((input.to_owned(), shown));
    } else if meta.is_dir() {
        for entry in crate::runtime::node_readdir(input).map_err(|_| Fail::Delegate)? {
            let kind = entry.file_type().map_err(|_| Fail::Delegate)?;
            let child = input.join(entry.file_name());
            let child_shown = match (&shown, entry.file_name().to_str()) {
                (Some(dir), Some(name)) => Some(crate::execute::node_join(dir, &[name])),
                _ => None,
            };
            if kind.is_dir() {
                transcript_files(&child, child_shown, out)?;
            } else if kind.is_file() && entry.file_name().to_string_lossy().ends_with(".jsonl") {
                out.push((child, child_shown));
            }
        }
    }
    Ok(())
}

/// `object(value)`: a truthy object (arrays included) or `{}`.
fn object(v: Option<&JsValue>) -> JsValue {
    match v {
        Some(o @ (JsValue::Object(_) | JsValue::Array(_))) => o.clone(),
        _ => JsValue::Object(vec![]),
    }
}

fn prop<'a>(v: &'a JsValue, key: &str) -> Option<&'a JsValue> {
    match v {
        JsValue::Object(_) => v.get(key),
        _ => None,
    }
}

fn is_str(v: Option<&JsValue>, s: &str) -> bool {
    matches!(v, Some(JsValue::String(x)) if x == s)
}

/// `executableName(value)`.
fn executable_name(value: &str) -> String {
    let last = value
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_lowercase();
    for ext in [".exe", ".cmd", ".bat"] {
        if let Some(stem) = last.strip_suffix(ext) {
            return stem.to_owned();
        }
    }
    last
}

/// `classifyInvocation(command)`: whether Mana runs it, whether it is a recall, and the route of
/// the command Mana (or the shell) would run. `None` when TypeScript returns `undefined`.
struct Classified {
    used: bool,
    recall: bool,
    route: Option<crate::exec_route::Route>,
}

/// `classifyWords(words)`.
fn classify_words(words: &[String]) -> Option<Classified> {
    let first = words.first()?;
    let mana = executable_name(first) == "mana";
    let second = words.get(1).map(String::as_str);
    if mana && second == Some("recall") {
        return Some(Classified {
            used: false,
            recall: true,
            route: None,
        });
    }
    let used = mana && matches!(second, Some("run" | "reduce"));
    let flags_end = if used && words.get(2).map(String::as_str) == Some("--memory") {
        3
    } else {
        2
    };
    let start = if used {
        if words.get(flags_end).map(String::as_str) == Some("--") {
            flags_end + 1
        } else {
            flags_end
        }
    } else {
        0
    };
    let executable = words.get(start).filter(|w| !w.is_empty())?;
    let filters = std::env::var("MANA_FILTERS").ok();
    let route = crate::exec_route::command_route(
        executable,
        &words[start + 1..],
        cfg!(windows),
        filters.as_deref(),
    );
    Some(Classified {
        used,
        recall: false,
        route: Some(route),
    })
}

fn wrapper() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    CELL.get_or_init(|| {
        crate::js_regex::compile(
            r#"^(?:"[^"]*(?:powershell|pwsh)\.exe"|[^\s"]*(?:powershell|pwsh)(?:\.exe)?)\s+-(?:NoProfile\s+-)?Command\s+(?:"([^"]*)"|'([^']*)')$"#,
            true,
        )
        .expect("static pattern")
    })
}

fn tokens_re() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    CELL.get_or_init(|| {
        crate::js_regex::compile(r#""[^"]*"|'[^']*'|[^\s'"]+"#, false).expect("static pattern")
    })
}

fn spaces_re() -> &'static Regex {
    static CELL: OnceLock<Regex> = OnceLock::new();
    CELL.get_or_init(|| crate::js_regex::compile(r"\s+", false).expect("static pattern"))
}

/// `classifyInvocation(command)`.
fn classify(command: Option<&JsValue>) -> Option<Classified> {
    match command {
        Some(JsValue::Array(items)) => {
            let words: Option<Vec<String>> = items
                .iter()
                .map(|w| match w {
                    JsValue::String(s) => Some(s.clone()),
                    _ => None,
                })
                .collect();
            classify_words(&words?)
        }
        Some(JsValue::String(command)) => {
            let mut text = js_json::js_trim(command).to_owned();
            if let Some(c) = wrapper().captures(&text) {
                text = c
                    .get(1)
                    .or_else(|| c.get(2))
                    .map_or(String::new(), |m| m.as_str().to_owned());
            }
            if text.is_empty() || text.chars().any(|c| ";&|<>$`\r\n()^%!*?{}[]#~".contains(c)) {
                return None;
            }
            let tokens: Vec<&str> = tokens_re().find_iter(&text).map(|m| m.as_str()).collect();
            let collapsed = spaces_re().replace_all(&text, " ");
            if tokens.is_empty() || tokens.join(" ") != js_json::js_trim(&collapsed) {
                return None;
            }
            let words: Vec<String> = tokens
                .iter()
                .map(|t| {
                    if t.starts_with('"') || t.starts_with('\'') {
                        t[1..t.len() - 1].to_owned()
                    } else {
                        (*t).to_owned()
                    }
                })
                .collect();
            classify_words(&words)
        }
        _ => None,
    }
}

/// `classifyInvocation(command)?.used`.
pub fn invocation_used(command: Option<&JsValue>) -> bool {
    classify(command).is_some_and(|c| c.used)
}

/// `JSON.parse` of a whole value, `None` when it would throw.
fn parse(text: &str) -> Option<JsValue> {
    js_json::parse(text).ok()
}

/// `callKind(name, args)`; `Err` when TypeScript would throw or coerce.
fn call_kind(name: Option<&JsValue>, args: Option<&JsValue>) -> Result<Option<&'static str>, ()> {
    let name = match name {
        Some(JsValue::String(s)) => s.as_str(),
        Some(JsValue::Array(_)) => return Err(()),
        _ => return Ok(None),
    };
    if name == "mcp__mana__mana_run" || name == "mana_run" {
        return Ok(Some("mana"));
    }
    if !["Bash", "exec_command", "shell_command", "shell"].contains(&name) {
        return Ok(None);
    }
    let params = call_params(args)?;
    let command = match prop(&params, "cmd") {
        None | Some(JsValue::Null) => prop(&params, "command"),
        v => v,
    };
    Ok(Some(if invocation_used(command) {
        "mana"
    } else {
        "shell"
    }))
}

fn call_params(args: Option<&JsValue>) -> Result<JsValue, ()> {
    Ok(match args {
        Some(JsValue::String(s)) => object(Some(&parse(s).ok_or(())?)),
        other => object(other),
    })
}

/// `ExecCoverage`: Codex `exec --json` items, by shell category.
#[derive(Default)]
struct Exec {
    categories: Vec<(String, usize)>,
    output_tokens: Vec<(String, usize)>,
    seen: std::collections::HashSet<String>,
    shell: usize,
    mcp: usize,
    failed_shell: usize,
    failed_mcp: usize,
    repeats: usize,
    edits: usize,
}

fn bump(map: &mut Vec<(String, usize)>, key: &str, by: usize) {
    match map.iter_mut().find(|(k, _)| k == key) {
        Some(slot) => slot.1 += by,
        None => map.push((key.to_owned(), by)),
    }
}

fn counts_js(map: &[(String, usize)]) -> JsValue {
    JsValue::Object(
        map.iter()
            .map(|(k, v)| (k.clone(), JsValue::Number(*v as f64)))
            .collect(),
    )
}

/// `shellCategory(command)`.
fn shell_category(command: &str) -> &'static str {
    static RE: OnceLock<[Regex; 6]> = OnceLock::new();
    let [wrapper, compound, check, read, search, git] = RE.get_or_init(|| {
        let c = |p: &str, i: bool| crate::js_regex::compile(p, i).expect("static pattern");
        [
            c(
                r#"^.*?(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)["']?\s+-Command\s+"#,
                true,
            ),
            c(r"[;|&\r\n]", false),
            c(r"\bnode\s+check\.mjs\s+(spring|sql|angular)\b", true),
            c(r"\b(?:Get-Content|cat|type)\b", true),
            c(r"\b(?:rg|Get-ChildItem)\b", true),
            c(r"\bgit\b", true),
        ]
    });
    let stripped = wrapper.replacen(command, 1, "");
    let mut cmd: &str = &stripped;
    if cmd.starts_with(['"', '\'']) {
        cmd = &cmd[1..];
    }
    if cmd.ends_with(['"', '\'']) {
        cmd = &cmd[..cmd.len() - 1];
    }
    let cmd = js_json::js_trim(cmd);
    if compound.is_match(cmd) {
        "compound"
    } else if check.is_match(cmd) {
        "benchmark-check"
    } else if read.is_match(cmd) {
        "read"
    } else if search.is_match(cmd) {
        "search"
    } else if git.is_match(cmd) {
        "git"
    } else {
        "other"
    }
}

impl Exec {
    /// `observe(item)`; `None` where TypeScript would throw (a non-string command).
    fn observe(&mut self, item: &JsValue) -> Option<()> {
        let kind = prop(item, "type");
        if is_str(kind, "file_change") {
            self.edits += 1;
            return Some(());
        }
        if is_str(kind, "mcp_tool_call") {
            self.mcp += 1;
            if is_str(prop(item, "status"), "failed") {
                self.failed_mcp += 1;
            }
            return Some(());
        }
        if !is_str(kind, "command_execution") {
            return Some(());
        }
        self.shell += 1;
        match prop(item, "exit_code") {
            None | Some(JsValue::Null) => {}
            Some(JsValue::Number(n)) if *n == 0.0 => {}
            Some(_) => self.failed_shell += 1,
        }
        let command = match prop(item, "command") {
            None | Some(JsValue::Null) => "",
            Some(JsValue::String(s)) => s.as_str(),
            Some(_) => return None,
        };
        let category = shell_category(command);
        bump(&mut self.categories, category, 1);
        if !self.seen.insert(command.to_owned()) {
            self.repeats += 1;
        }
        if let Some(JsValue::String(output)) = prop(item, "aggregated_output") {
            bump(&mut self.output_tokens, category, crate::tokens(output));
        }
        Some(())
    }

    fn summary(&self) -> JsValue {
        let n = |v: usize| JsValue::Number(v as f64);
        JsValue::Object(vec![
            ("shell".into(), n(self.shell)),
            ("mcp".into(), n(self.mcp)),
            ("edits".into(), n(self.edits)),
            ("failedShell".into(), n(self.failed_shell)),
            ("failedMcp".into(), n(self.failed_mcp)),
            ("repeatedCommandStrings".into(), n(self.repeats)),
            ("shellCategories".into(), counts_js(&self.categories)),
            ("localOutputTokens".into(), counts_js(&self.output_tokens)),
        ])
    }
}

/// Everything `analyzeCoverage` accumulates.
#[derive(Default)]
struct Scan {
    exec: Exec,
    routes: Vec<(String, usize)>,
    missed: Vec<(String, usize)>,
    other_shell: usize,
    explicit_exec_mana: usize,
    files: usize,
    mana: usize,
    direct: usize,
}

impl Scan {
    /// `record(command)`.
    fn record(&mut self, command: Option<&JsValue>) {
        let call = classify(command);
        let key = match &call {
            Some(c) if c.recall => "recall".to_owned(),
            Some(Classified { route: Some(r), .. }) => format!("{}.{}", r.mode.as_str(), r.reason),
            _ => "ambiguous".to_owned(),
        };
        bump(&mut self.routes, &key, 1);
        if call.as_ref().is_some_and(|c| c.used || c.recall) {
            return;
        }
        match call.and_then(|c| c.route) {
            Some(r) if r.mode != crate::exec_route::Mode::Native => {
                bump(&mut self.missed, &r.family, 1)
            }
            _ => self.other_shell += 1,
        }
    }
}

/// The scan of `analyzeCoverage(provider, input)`; `None` where TypeScript would throw.
fn scan(provider: &str, input: &Path) -> Result<Scan, Fail> {
    let mut files = Vec::new();
    transcript_files(input, input.to_str().map(str::to_owned), &mut files)?;
    let mut c = Scan::default();
    for (file, shown) in &files {
        c.files += 1;
        let bytes = fs::read(file).map_err(|_| Fail::Delegate)?;
        let text = String::from_utf8_lossy(&bytes);
        // `readline`: lines end at `\r\n`, `\n` or a lone `\r`.
        let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
        // A `SyntaxError` from any `JSON.parse` of the line becomes this message.
        let invalid = |number: usize| match shown {
            Some(f) => Fail::Error(format!("Invalid transcript JSON in {f} at line {number}")),
            None => Fail::Delegate,
        };
        for (index, line) in normalized.split('\n').enumerate() {
            let number = index + 1;
            if js_json::js_trim(line).is_empty() {
                continue;
            }
            let body = line.strip_prefix('\u{feff}').unwrap_or(line);
            let row = object(Some(&parse(body).ok_or_else(|| invalid(number))?));
            if provider == "codex" && is_str(prop(&row, "type"), "item.completed") {
                let item = object(prop(&row, "item"));
                // `shellCategory(command)` on a non-string command.
                c.exec.observe(&item).ok_or_else(|| {
                    Fail::Raw("TypeError: command.replace is not a function".into())
                })?;
                let kind = prop(&item, "type");
                if is_str(kind, "command_execution") {
                    c.record(prop(&item, "command"));
                    if invocation_used(prop(&item, "command")) {
                        c.explicit_exec_mana += 1;
                    }
                }
                if is_str(kind, "mcp_tool_call")
                    && is_str(prop(&item, "tool"), "mana_run")
                    && is_str(prop(&item, "server"), "mana")
                {
                    c.mana += 1;
                }
            }
            let payload = object(prop(&row, "payload"));
            let message = object(prop(&row, "message"));
            let calls: Vec<JsValue> =
                if provider == "claude" && is_str(prop(&row, "type"), "assistant") {
                    match prop(&message, "content") {
                        Some(JsValue::Array(content)) => content
                            .iter()
                            .map(|b| object(Some(b)))
                            .filter(|b| is_str(prop(b, "type"), "tool_use"))
                            .collect(),
                        _ => vec![],
                    }
                } else if provider == "codex"
                    && is_str(prop(&row, "type"), "response_item")
                    && is_str(prop(&payload, "type"), "function_call")
                {
                    vec![payload.clone()]
                } else {
                    vec![]
                };
            for call in &calls {
                let args = match prop(call, "input") {
                    None | Some(JsValue::Null) => prop(call, "arguments"),
                    v => v,
                };
                let kind = match call_kind(prop(call, "name"), args) {
                    Ok(kind) => kind,
                    // An array name is coerced by `String(name)`: not modelled.
                    Err(()) if matches!(prop(call, "name"), Some(JsValue::Array(_))) => {
                        return Err(Fail::Delegate)
                    }
                    Err(()) => return Err(invalid(number)),
                };
                match kind {
                    Some("mana") => c.mana += 1,
                    Some(_) => {
                        c.direct += 1;
                        let params = call_params(args).map_err(|()| invalid(number))?;
                        let command = match prop(&params, "cmd") {
                            None | Some(JsValue::Null) => prop(&params, "command"),
                            v => v,
                        };
                        c.record(command);
                    }
                    None => {}
                }
            }
        }
    }
    c.direct = c.direct + c.exec.shell - c.explicit_exec_mana;
    c.mana += c.explicit_exec_mana;
    Ok(c)
}

fn percent(c: &Scan) -> (usize, f64) {
    let total = c.mana + c.direct;
    let percent = if total == 0 {
        0.0
    } else {
        crate::stats::js_round(1000.0 * c.mana as f64 / total as f64) / 10.0
    };
    (total, percent)
}

/// `mana coverage codex|claude <path>`: the printed report.
pub fn analyze(provider: &str, input: &Path) -> Result<String, Fail> {
    let c = scan(provider, input)?;
    let (total, percent) = percent(&c);
    Ok([
        format!("[MANA COVERAGE] provider={provider}"),
        format!("files={}", c.files),
        format!("mana_calls={} direct_shell_calls={}", c.mana, c.direct),
        format!("total_command_tool_calls={total}"),
        format!("coverage={}%", js_json::number_to_string(percent)),
        "note=coverage counts tool calls, not individual shell subcommands inside &&/pipes"
            .to_owned(),
    ]
    .join("\n"))
}

/// `mana discover|session codex|claude <path>`: `JSON.stringify(analyzeCoverage(…), null, 2)`.
pub fn analyze_json(provider: &str, input: &Path) -> Result<String, Fail> {
    let c = scan(provider, input)?;
    let (total, percent) = percent(&c);
    let mut missed = c.missed.clone();
    // `[...missed].sort((a, b) => b[1] - a[1])`: stable, by count descending.
    missed.sort_by(|a, b| b.1.cmp(&a.1));
    let n = |v: usize| JsValue::Number(v as f64);
    let mut members = vec![
        ("provider".to_owned(), JsValue::String(provider.to_owned())),
        ("routes".to_owned(), counts_js(&c.routes)),
    ];
    if c.exec.shell > 0 || c.exec.mcp > 0 {
        members.push(("execCoverage".to_owned(), c.exec.summary()));
    }
    members.extend([
        ("opportunities".to_owned(), counts_js(&missed)),
        ("otherShellCalls".to_owned(), n(c.other_shell)),
        ("transcriptFiles".to_owned(), n(c.files)),
        ("manaCalls".to_owned(), n(c.mana)),
        ("directShellCalls".to_owned(), n(c.direct)),
        ("totalCommandCalls".to_owned(), n(total)),
        ("coveragePercent".to_owned(), JsValue::Number(percent)),
    ]);
    Ok(js_json::stringify(&JsValue::Object(members), "  "))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &str) -> JsValue {
        JsValue::String(v.into())
    }

    #[test]
    fn invocation_shapes() {
        assert!(invocation_used(Some(&s("mana run -- git status"))));
        assert!(invocation_used(Some(&s(
            "C:\\bin\\MANA.EXE reduce --memory -- mvn test"
        ))));
        assert!(!invocation_used(Some(&s("mana run --"))));
        assert!(!invocation_used(Some(&s("mana recall last"))));
        assert!(!invocation_used(Some(&s("mana run -- git status | head"))));
        assert!(invocation_used(Some(&s(
            "pwsh -NoProfile -Command \"mana run -- git status\""
        ))));
    }
}
