//! Transcript coverage, native twin of `analyzeCoverage` (`src/core/coverage/analyzer.ts`) and of
//! the parts of `ExecCoverage` (`src/core/metrics/exec-usage.ts`) and `classifyInvocation`
//! (`src/core/execution/registry.ts`) that reach the `mana coverage codex|claude <path>` report
//! (R6 L4).
//!
//! The CLI prints six figures: provider, transcript files, Mana calls, direct shell calls, their
//! total and the coverage percentage. Route breakdowns, missed opportunities and per-category output
//! tokens are computed by TypeScript but never printed, so they are not reproduced here. Anything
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
fn transcript_files(input: &Path, out: &mut Vec<PathBuf>) -> Option<()> {
    let meta = fs::symlink_metadata(input).ok()?;
    if meta.is_file() {
        out.push(input.to_owned());
    } else if meta.is_dir() {
        for entry in crate::runtime::node_readdir(input).ok()? {
            let kind = entry.file_type().ok()?;
            let child = input.join(entry.file_name());
            if kind.is_dir() {
                transcript_files(&child, out)?;
            } else if kind.is_file() && entry.file_name().to_string_lossy().ends_with(".jsonl") {
                out.push(child);
            }
        }
    }
    Some(())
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

/// `classifyWords(words)?.used`.
fn words_used(words: &[String]) -> bool {
    let Some(first) = words.first() else {
        return false;
    };
    let mana = executable_name(first) == "mana";
    let second = words.get(1).map(String::as_str);
    if mana && second == Some("recall") {
        return false;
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
    used && words.get(start).is_some_and(|w| !w.is_empty())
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

/// `classifyInvocation(command)?.used`.
pub fn invocation_used(command: Option<&JsValue>) -> bool {
    match command {
        Some(JsValue::Array(items)) => {
            let words: Option<Vec<String>> = items
                .iter()
                .map(|w| match w {
                    JsValue::String(s) => Some(s.clone()),
                    _ => None,
                })
                .collect();
            words.is_some_and(|w| words_used(&w))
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
                return false;
            }
            let tokens: Vec<&str> = tokens_re().find_iter(&text).map(|m| m.as_str()).collect();
            let collapsed = spaces_re().replace_all(&text, " ");
            if tokens.is_empty() || tokens.join(" ") != js_json::js_trim(&collapsed) {
                return false;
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
            words_used(&words)
        }
        _ => false,
    }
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

/// Counters that reach the printed report.
#[derive(Default)]
struct Counts {
    files: usize,
    mana: usize,
    direct: usize,
    exec_shell: usize,
    explicit_exec_mana: usize,
}

/// `analyzeCoverage(provider, input)` reduced to the printed figures; the report text.
pub fn analyze(provider: &str, input: &Path) -> Option<String> {
    let mut files = Vec::new();
    transcript_files(input, &mut files)?;
    let mut c = Counts::default();
    for file in &files {
        c.files += 1;
        let bytes = fs::read(file).ok()?;
        let text = String::from_utf8_lossy(&bytes);
        // `readline`: lines end at `\r\n`, `\n` or a lone `\r`.
        let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
        for line in normalized.split('\n') {
            if js_json::js_trim(line).is_empty() {
                continue;
            }
            let body = line.strip_prefix('\u{feff}').unwrap_or(line);
            let row = object(Some(&parse(body)?));
            if provider == "codex" && is_str(prop(&row, "type"), "item.completed") {
                let item = object(prop(&row, "item"));
                let kind = prop(&item, "type");
                if is_str(kind, "command_execution") {
                    c.exec_shell += 1;
                    // `shellCategory(item.command ?? "")` calls `.replace`: only strings survive.
                    match prop(&item, "command") {
                        None | Some(JsValue::Null) | Some(JsValue::String(_)) => {}
                        Some(_) => return None,
                    }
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
                match call_kind(prop(call, "name"), args).ok()? {
                    Some("mana") => c.mana += 1,
                    Some(_) => c.direct += 1,
                    None => {}
                }
            }
        }
    }
    let direct = c.direct + c.exec_shell - c.explicit_exec_mana;
    let mana = c.mana + c.explicit_exec_mana;
    let total = mana + direct;
    let percent = if total == 0 {
        0.0
    } else {
        crate::stats::js_round(1000.0 * mana as f64 / total as f64) / 10.0
    };
    Some(
        [
            format!("[MANA COVERAGE] provider={provider}"),
            format!("files={}", c.files),
            format!("mana_calls={mana} direct_shell_calls={direct}"),
            format!("total_command_tool_calls={total}"),
            format!("coverage={}%", js_json::number_to_string(percent)),
            "note=coverage counts tool calls, not individual shell subcommands inside &&/pipes"
                .to_owned(),
        ]
        .join("\n"),
    )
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
