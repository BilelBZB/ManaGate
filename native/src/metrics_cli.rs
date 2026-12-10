//! Offline measurement commands, native twins of `summarizeTrials` (`src/core/metrics/trials.ts`),
//! `transcriptMetrics`/`usageFromRows` (`src/core/metrics/transcript.ts`) and `ExecCoverage`
//! (`src/core/metrics/exec-usage.ts`) (R6 L4).
//!
//! `mana benchmark <trials.jsonl>` and `mana benchmark transcript <rollout.jsonl>` print the same
//! pretty JSON as TypeScript. Every input TypeScript rejects (a trial outside its zod schema, a
//! malformed line, inconsistent provider counters, a non-string command) is handed back to it, so
//! the error text stays TypeScript's. Contract: `benchmarks/native/metrics-parity.mjs`.

use crate::js_json::{self, JsValue};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

fn num(x: f64) -> JsValue {
    JsValue::Number(x)
}

fn s(x: &str) -> JsValue {
    JsValue::String(x.to_owned())
}

fn obj(members: Vec<(&str, JsValue)>) -> JsValue {
    JsValue::Object(
        members
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

fn opt(x: Option<f64>) -> JsValue {
    x.map_or(JsValue::Null, num)
}

// ---------------------------------------------------------------------------------------------
// Trials

/// A–F: docs/reprise/BENCHMARK_AF.md; G: Context Mode (docs/r2c/BENCH_AGENT_R3.md).
const ARMS: [&str; 7] = ["A", "B", "C", "D", "E", "F", "G"];

#[derive(Clone)]
struct Trial {
    /// Parsed object in schema order (zod strips unknown keys).
    value: JsValue,
    task: String,
    revision: String,
    gate: String,
    model: String,
    effort: String,
    arm: String,
    repeat: f64,
    success: bool,
    regressions: f64,
    critical_lost: f64,
    input: f64,
    output: f64,
    wall_ms: f64,
}

const NONNEGATIVE: [&str; 6] = [
    "regressions",
    "criticalLost",
    "input",
    "output",
    "turns",
    "tools",
];
const NULLABLE: [&str; 6] = [
    "cached",
    "reasoning",
    "retrieval",
    "peakContext",
    "cpuMs",
    "peakRssBytes",
];

fn is_int(x: f64) -> bool {
    x.is_finite() && x.fract() == 0.0
}

/// `trial.parse(item)`; `None` when zod would throw.
/// zod's issues for the `trial` schema of `src/core/metrics/trials.ts` (not strict).
fn trial_issues(item: &JsValue) -> Vec<JsValue> {
    use crate::zod::{self, Seg};
    if !matches!(item, JsValue::Object(_)) {
        return vec![zod::invalid_type("object", Some(item), &[])];
    }
    let mut out = Vec::new();
    let text = |k: &str, out: &mut Vec<JsValue>| match item.get(k) {
        Some(JsValue::String(v)) => {
            if v.is_empty() {
                out.push(zod::size("too_small", 1.0, "string", &[Seg::Key(k)]));
            }
        }
        other => out.push(zod::invalid_type("string", other, &[Seg::Key(k)])),
    };
    text("task", &mut out);
    match item.get("revision") {
        Some(JsValue::String(v)) => {
            if !(v.len() == 40 && v.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9'))) {
                out.push(zod::invalid_string("regex", &[Seg::Key("revision")]));
            }
        }
        other => out.push(zod::invalid_type("string", other, &[Seg::Key("revision")])),
    }
    text("gate", &mut out);
    text("model", &mut out);
    text("effort", &mut out);
    match item.get("arm") {
        Some(JsValue::String(v)) if ARMS.contains(&v.as_str()) => {}
        other => out.push(zod::invalid_enum(&ARMS, other, &[Seg::Key("arm")])),
    }
    zod::positive(item.get("repeat"), &[Seg::Key("repeat")], &mut out);
    match item.get("success") {
        Some(JsValue::Bool(_)) => {}
        other => out.push(zod::invalid_type("boolean", other, &[Seg::Key("success")])),
    }
    const FIELDS: [(&str, bool); 14] = [
        ("regressions", false),
        ("criticalLost", false),
        ("input", false),
        ("cached", true),
        ("output", false),
        ("reasoning", true),
        ("turns", false),
        ("tools", false),
        ("retrieval", true),
        ("wallMs", false),
        ("peakContext", true),
        ("cpuMs", true),
        ("peakRssBytes", true),
        ("diskBytes", true),
    ];
    for (k, nullable) in FIELDS {
        let v = item.get(k);
        if nullable && matches!(v, Some(JsValue::Null)) {
            continue;
        }
        zod::count(v, &[Seg::Key(k)], &mut out);
    }
    out
}

fn parse_trial(item: &JsValue) -> Option<Trial> {
    if !matches!(item, JsValue::Object(_)) {
        return None;
    }
    let text = |k: &str| match item.get(k) {
        Some(JsValue::String(v)) if !v.is_empty() => Some(v.clone()),
        _ => None,
    };
    let count = |k: &str| match item.get(k) {
        Some(JsValue::Number(x)) if is_int(*x) && *x >= 0.0 => Some(*x),
        _ => None,
    };
    let nullable = |k: &str| match item.get(k) {
        Some(JsValue::Null) => Some(JsValue::Null),
        Some(JsValue::Number(x)) if is_int(*x) && *x >= 0.0 => Some(num(*x)),
        _ => None,
    };
    let task = text("task")?;
    let revision = match item.get("revision") {
        Some(JsValue::String(v))
            if v.len() == 40 && v.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9')) =>
        {
            v.clone()
        }
        _ => return None,
    };
    let gate = text("gate")?;
    let model = text("model")?;
    let effort = text("effort")?;
    let arm = match item.get("arm") {
        Some(JsValue::String(v)) if ARMS.contains(&v.as_str()) => v.clone(),
        _ => return None,
    };
    let repeat = match item.get("repeat") {
        Some(JsValue::Number(x)) if is_int(*x) && *x > 0.0 => *x,
        _ => return None,
    };
    let success = match item.get("success") {
        Some(JsValue::Bool(b)) => *b,
        _ => return None,
    };
    for k in NONNEGATIVE {
        count(k)?;
    }
    for k in NULLABLE {
        nullable(k)?;
    }
    let wall_ms = count("wallMs")?;
    nullable("diskBytes")?;
    let order = [
        "task",
        "revision",
        "gate",
        "model",
        "effort",
        "arm",
        "repeat",
        "success",
        "regressions",
        "criticalLost",
        "input",
        "cached",
        "output",
        "reasoning",
        "turns",
        "tools",
        "retrieval",
        "wallMs",
        "peakContext",
        "cpuMs",
        "peakRssBytes",
        "diskBytes",
    ];
    let value = JsValue::Object(
        order
            .iter()
            .map(|k| {
                (
                    (*k).to_owned(),
                    item.get(k).cloned().unwrap_or(JsValue::Null),
                )
            })
            .collect(),
    );
    Some(Trial {
        value,
        task,
        revision,
        gate,
        model,
        effort,
        arm,
        repeat,
        success,
        regressions: count("regressions")?,
        critical_lost: count("criticalLost")?,
        input: count("input")?,
        output: count("output")?,
        wall_ms,
    })
}

fn median(values: &[f64]) -> f64 {
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = v.len() / 2;
    (v[mid] + v[(v.len() - 1) >> 1]) / 2.0
}

fn accepted(r: &Trial) -> bool {
    r.success && r.regressions == 0.0 && r.critical_lost == 0.0
}

fn per_success(runs: &[&Trial]) -> Option<f64> {
    let n = runs.iter().filter(|r| accepted(r)).count();
    if n == 0 {
        return None;
    }
    let sum = runs.iter().fold(0.0, |sum, r| sum + r.input + r.output);
    Some(sum / n as f64)
}

/// `summarizeTrials(input)`.
fn summarize_trials(input: &[JsValue]) -> Result<JsValue, Fail> {
    let mut groups: Vec<(JsValue, Vec<(String, Trial)>)> = Vec::new();
    for item in input {
        let Some(r) = parse_trial(item) else {
            let issues = trial_issues(item);
            return Err(if issues.is_empty() {
                Fail::Delegate
            } else {
                Fail::Zod(crate::zod::error_text(&issues))
            });
        };
        let sub = |k: &str| match r.value.get(k) {
            Some(JsValue::Number(x)) => *x,
            _ => 0.0,
        };
        if sub("cached") > r.input || sub("reasoning") > r.output {
            return Err(Fail::Thrown("Invalid provider token subsets".into()));
        }
        let key = JsValue::Array(vec![
            s(&r.task),
            s(&r.revision),
            s(&r.gate),
            s(&r.model),
            s(&r.effort),
        ]);
        let id = format!("{}-{}", r.arm, js_json::number_to_string(r.repeat));
        let rows = match groups.iter_mut().find(|(k, _)| *k == key) {
            Some(g) => &mut g.1,
            None => {
                groups.push((key, vec![]));
                &mut groups.last_mut().unwrap().1
            }
        };
        if rows.iter().any(|(k, _)| *k == id) {
            return Err(Fail::Thrown(format!("Duplicate trial {id}")));
        }
        rows.push((id, r));
    }
    let out = groups
        .iter()
        .map(|(key, rows)| {
            let find = |id: &str| rows.iter().find(|(k, _)| k == id).map(|(_, t)| t);
            let base_of = |r: &Trial| find(&format!("A-{}", js_json::number_to_string(r.repeat)));
            let arms = ARMS
                .iter()
                .map(|arm| {
                    let current: Vec<&Trial> = rows
                        .iter()
                        .map(|(_, t)| t)
                        .filter(|t| t.arm == *arm)
                        .collect();
                    let pairs: Vec<&Trial> = current
                        .iter()
                        .copied()
                        .filter(|r| base_of(r).is_some())
                        .collect();
                    let savings: Vec<f64> = pairs
                        .iter()
                        .filter_map(|r| {
                            let a = base_of(r).unwrap();
                            let total = a.input + a.output;
                            (total != 0.0).then(|| 100.0 * (1.0 - (r.input + r.output) / total))
                        })
                        .collect();
                    let cost = per_success(&pairs);
                    let bases: Vec<&Trial> = pairs.iter().map(|r| base_of(r).unwrap()).collect();
                    let base_cost = per_success(&bases);
                    let enough = pairs.len() >= 3;
                    let gain = match (enough, base_cost, cost) {
                        (true, Some(b), Some(c)) if b != 0.0 && !b.is_nan() => {
                            Some(100.0 * (1.0 - c / b))
                        }
                        _ => None,
                    };
                    obj(vec![
                        ("arm", s(arm)),
                        (
                            "tokensPerAcceptedTask",
                            opt(if enough { cost } else { None }),
                        ),
                        ("pairedGainPerAcceptedTaskPercent", opt(gain)),
                        ("runs", num(current.len() as f64)),
                        ("pairs", num(pairs.len() as f64)),
                        (
                            "successes",
                            num(current.iter().filter(|r| r.success).count() as f64),
                        ),
                        (
                            "regressions",
                            num(current.iter().fold(0.0, |n, r| n + r.regressions)),
                        ),
                        (
                            "criticalLost",
                            num(current.iter().fold(0.0, |n, r| n + r.critical_lost)),
                        ),
                        (
                            "medianPairedTokenSavingPercent",
                            opt((savings.len() >= 3).then(|| median(&savings))),
                        ),
                        (
                            "medianWallMs",
                            opt((!current.is_empty()).then(|| {
                                median(&current.iter().map(|r| r.wall_ms).collect::<Vec<_>>())
                            })),
                        ),
                        (
                            "measurements",
                            JsValue::Array(current.iter().map(|r| r.value.clone()).collect()),
                        ),
                    ])
                })
                .collect();
            obj(vec![("group", key.clone()), ("arms", JsValue::Array(arms))])
        })
        .collect();
    Ok(JsValue::Array(out))
}

// ---------------------------------------------------------------------------------------------
// ExecCoverage

fn pattern(cell: &'static OnceLock<Regex>, source: &str, ignore_case: bool) -> &'static Regex {
    cell.get_or_init(|| crate::js_regex::compile(source, ignore_case).expect("static pattern"))
}

/// `shellCategory(command)`.
fn shell_category(command: &str) -> &'static str {
    static WRAP: OnceLock<Regex> = OnceLock::new();
    static QUOTES: OnceLock<Regex> = OnceLock::new();
    static BENCH: OnceLock<Regex> = OnceLock::new();
    static READ: OnceLock<Regex> = OnceLock::new();
    static SEARCH: OnceLock<Regex> = OnceLock::new();
    static GIT: OnceLock<Regex> = OnceLock::new();
    let unwrapped = pattern(
        &WRAP,
        r#"^.*?(?:powershell(?:\.exe)?|pwsh(?:\.exe)?)["']?\s+-Command\s+"#,
        true,
    )
    .replacen(command, 1, "");
    let stripped = pattern(&QUOTES, r#"^["']|["']$"#, false).replace_all(&unwrapped, "");
    let cmd = js_json::js_trim(&stripped);
    if cmd.contains([';', '|', '&', '\r', '\n']) {
        return "compound";
    }
    if pattern(
        &BENCH,
        r"\bnode\s+check\.mjs\s+(spring|sql|angular)\b",
        true,
    )
    .is_match(cmd)
    {
        return "benchmark-check";
    }
    if pattern(&READ, r"\b(?:Get-Content|cat|type)\b", true).is_match(cmd) {
        return "read";
    }
    if pattern(&SEARCH, r"\b(?:rg|Get-ChildItem)\b", true).is_match(cmd) {
        return "search";
    }
    if pattern(&GIT, r"\bgit\b", true).is_match(cmd) {
        return "git";
    }
    "other"
}

#[derive(Default)]
struct ExecCoverage {
    categories: Vec<(String, f64)>,
    output_tokens: Vec<(String, f64)>,
    seen: std::collections::HashSet<String>,
    shell: f64,
    mcp: f64,
    failed_shell: f64,
    failed_mcp: f64,
    repeats: f64,
    edits: f64,
}

fn bump(list: &mut Vec<(String, f64)>, key: &str, by: f64) {
    match list.iter_mut().find(|(k, _)| k == key) {
        Some(slot) => slot.1 += by,
        None => list.push((key.to_owned(), by)),
    }
}

impl ExecCoverage {
    /// `observe(item)`; `None` when TypeScript would throw.
    fn observe(&mut self, item: &JsValue) -> Option<()> {
        let kind = item.get("type");
        let is = |v: Option<&JsValue>, x: &str| matches!(v, Some(JsValue::String(t)) if t == x);
        if is(kind, "file_change") {
            self.edits += 1.0;
            return Some(());
        }
        if is(kind, "mcp_tool_call") {
            self.mcp += 1.0;
            if is(item.get("status"), "failed") {
                self.failed_mcp += 1.0;
            }
            return Some(());
        }
        if !is(kind, "command_execution") {
            return Some(());
        }
        self.shell += 1.0;
        match item.get("exit_code") {
            None | Some(JsValue::Null) => {}
            Some(JsValue::Number(x)) if *x == 0.0 => {}
            Some(_) => self.failed_shell += 1.0,
        }
        let command = match item.get("command") {
            None | Some(JsValue::Null) => String::new(),
            Some(JsValue::String(c)) => c.clone(),
            Some(_) => return None,
        };
        let category = shell_category(&command);
        bump(&mut self.categories, category, 1.0);
        if !self.seen.insert(command) {
            self.repeats += 1.0;
        }
        if let Some(JsValue::String(output)) = item.get("aggregated_output") {
            bump(
                &mut self.output_tokens,
                category,
                crate::tokens(output) as f64,
            );
        }
        Some(())
    }

    fn summary(&self) -> JsValue {
        let map = |l: &[(String, f64)]| {
            js_json::from_entries(l.iter().map(|(k, v)| (k.clone(), num(*v))))
        };
        obj(vec![
            ("shell", num(self.shell)),
            ("mcp", num(self.mcp)),
            ("edits", num(self.edits)),
            ("failedShell", num(self.failed_shell)),
            ("failedMcp", num(self.failed_mcp)),
            ("repeatedCommandStrings", num(self.repeats)),
            ("shellCategories", map(&self.categories)),
            ("localOutputTokens", map(&self.output_tokens)),
        ])
    }
}

// ---------------------------------------------------------------------------------------------
// Transcript

/// `obj(v)`: a plain object or `{}`.
fn plain(v: Option<&JsValue>) -> JsValue {
    match v {
        Some(o @ JsValue::Object(_)) => o.clone(),
        _ => JsValue::Object(vec![]),
    }
}

/// `integer(value)`: a safe nonnegative integer.
fn integer(v: Option<&JsValue>) -> Option<f64> {
    match v {
        Some(JsValue::Number(x)) if is_int(*x) && x.abs() <= 9007199254740991.0 && *x >= 0.0 => {
            Some(*x)
        }
        _ => None,
    }
}

fn is(v: Option<&JsValue>, x: &str) -> bool {
    matches!(v, Some(JsValue::String(t)) if t == x)
}

/// `Date.parse` for ISO instants; other strings make the native side delegate.
fn timestamp(text: &str) -> Option<f64> {
    let b = text.as_bytes();
    let iso = b.len() >= 20
        && b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b'T'
        && b[13] == b':'
        && b[16] == b':'
        && b[b.len() - 1] == b'Z'
        && (b.len() == 20 || (b[19] == b'.' && b.len() == 24));
    if !iso {
        return None;
    }
    let at = crate::runtime::parse_iso(text);
    at.is_finite().then_some(at)
}

struct Event {
    input: f64,
    output: f64,
    cached: Option<f64>,
    reasoning: Option<f64>,
    single: bool,
}

/// `transcriptRows` lines: `readline` splits on `\r\n`, `\n` and a lone `\r`.
/// Why a native metrics computation stopped.
enum Fail {
    /// TypeScript fails in a way not reproduced here (zod, `TypeError`, `Date.parse`): delegate.
    Delegate,
    /// TypeScript throws `Error(message)`.
    Thrown(String),
    /// TypeScript throws a `ZodError` with this complete text.
    Zod(String),
}

/// The transcript rows in order; `None` marks a line `JSON.parse` rejects. TypeScript reads lines
/// lazily, so a malformed line only throws once every row before it has been processed.
fn rows(text: &str) -> Vec<Option<JsValue>> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = Vec::new();
    for line in normalized.split('\n') {
        if js_json::js_trim(line).is_empty() {
            continue;
        }
        let body = line.strip_prefix('\u{feff}').unwrap_or(line);
        out.push(js_json::parse(body).ok().map(|v| plain(Some(&v))));
    }
    out
}

/// `usageFromRows(records)`; `None` when TypeScript would throw.
fn usage_from_rows(records: &[Option<JsValue>]) -> Result<Vec<(String, JsValue)>, Fail> {
    let mut models: Vec<String> = Vec::new();
    let mut efforts: Vec<String> = Vec::new();
    let mut calls: Vec<String> = Vec::new();
    let mut completed: Vec<String> = Vec::new();
    let mut total: Option<JsValue> = None;
    let mut peak: Option<f64> = None;
    let (mut first, mut last): (Option<f64>, Option<f64>) = (None, None);
    let mut exec = ExecCoverage::default();
    let mut events: Vec<Event> = Vec::new();
    let (mut prior_input, mut prior_output) = (0.0, 0.0);
    let (mut prior_cache, mut prior_reason): (Option<f64>, Option<f64>) = (Some(0.0), Some(0.0));
    let (mut compactions, mut exec_turns) = (0.0, 0.0);
    let (mut previous_total, mut unidentified, mut unnamed, mut count) = (0.0, 0.0, 0.0, 0.0);
    let add = |set: &mut Vec<String>, v: &str| {
        if !set.iter().any(|x| x == v) {
            set.push(v.to_owned());
        }
    };
    for row in records {
        let Some(row) = row else {
            return Err(Fail::Thrown("Invalid transcript JSONL".into()));
        };
        count += 1.0;
        let p = plain(row.get("payload"));
        if let Some(JsValue::String(t)) = row.get("timestamp") {
            let stamp = timestamp(t).ok_or(Fail::Delegate)?;
            first = Some(first.map_or(stamp, |f| f.min(stamp)));
            last = Some(last.map_or(stamp, |l| l.max(stamp)));
        }
        let kind = row.get("type");
        if is(kind, "item.completed") {
            exec.observe(&plain(row.get("item")))
                .ok_or(Fail::Delegate)?;
        }
        if is(kind, "turn.completed") {
            exec_turns += 1.0;
            let u = plain(row.get("usage"));
            let (Some(n), Some(o)) = (
                integer(u.get("input_tokens")),
                integer(u.get("output_tokens")),
            ) else {
                return Err(Fail::Thrown("Invalid exec usage".into()));
            };
            let c = integer(u.get("cached_input_tokens"));
            let r = integer(u.get("reasoning_output_tokens"));
            if c.unwrap_or(0.0) > n || r.unwrap_or(0.0) > o {
                return Err(Fail::Thrown("Inconsistent provider token subsets".into()));
            }
            prior_input += n;
            prior_output += o;
            prior_cache = match (prior_cache, c) {
                (Some(a), Some(b)) => Some(a + b),
                _ => None,
            };
            prior_reason = match (prior_reason, r) {
                (Some(a), Some(b)) => Some(a + b),
                _ => None,
            };
            total = Some(obj(vec![
                ("input_tokens", num(prior_input)),
                ("output_tokens", num(prior_output)),
                ("cached_input_tokens", opt(prior_cache)),
                ("reasoning_output_tokens", opt(prior_reason)),
                ("total_tokens", num(prior_input + prior_output)),
            ]));
        }
        if is(kind, "compacted")
            || (is(kind, "event_msg") && is(p.get("type"), "context_compacted"))
        {
            compactions += 1.0;
        }
        if is(kind, "turn_context") {
            if let Some(JsValue::String(m)) = p.get("model") {
                add(&mut models, m);
            }
            if let Some(JsValue::String(e)) = p.get("effort") {
                add(&mut efforts, e);
            }
        }
        if is(kind, "response_item") {
            let tool_call = match p.get("type") {
                Some(JsValue::String(t)) => {
                    ["function_call", "custom_tool_call", "local_shell_call"].contains(&t.as_str())
                }
                // `String(p.type)` of an array could match.
                Some(JsValue::Array(_)) => return Err(Fail::Delegate),
                _ => false,
            };
            if tool_call {
                match p.get("call_id") {
                    Some(JsValue::String(id)) => add(&mut calls, id),
                    _ => unidentified += 1.0,
                }
            }
        }
        if !is(kind, "event_msg") {
            continue;
        }
        if is(p.get("type"), "task_complete") || is(p.get("type"), "turn_complete") {
            match p.get("turn_id") {
                Some(JsValue::String(id)) => add(&mut completed, id),
                _ => unnamed += 1.0,
            }
        }
        if !is(p.get("type"), "token_count") {
            continue;
        }
        let info = plain(p.get("info"));
        let next = plain(info.get("total_token_usage"));
        let (Some(n), Some(out)) = (
            integer(next.get("input_tokens")),
            integer(next.get("output_tokens")),
        ) else {
            continue;
        };
        if n + out < previous_total {
            return Err(Fail::Thrown(
                "Cumulative provider counters reset. Use a single fresh rollout.".into(),
            ));
        }
        if n < prior_input || out < prior_output {
            return Err(Fail::Thrown("A cumulative counter decreased".into()));
        }
        let cache = integer(next.get("cached_input_tokens"));
        let reason = integer(next.get("reasoning_output_tokens"));
        let last_usage = plain(info.get("last_token_usage"));
        if n + out != previous_total {
            let di = n - prior_input;
            let d_out = out - prior_output;
            let dc = match (cache, prior_cache) {
                (Some(a), Some(b)) => Some(a - b),
                _ => None,
            };
            let dr = match (reason, prior_reason) {
                (Some(a), Some(b)) => Some(a - b),
                _ => None,
            };
            if dc.is_some_and(|d| d < 0.0 || d > di) || dr.is_some_and(|d| d < 0.0 || d > d_out) {
                return Err(Fail::Thrown(
                    "Inconsistent provider request increments".into(),
                ));
            }
            events.push(Event {
                input: di,
                output: d_out,
                cached: dc,
                reasoning: dr,
                single: integer(last_usage.get("input_tokens")) == Some(di)
                    && integer(last_usage.get("output_tokens")) == Some(d_out),
            });
        }
        prior_input = n;
        prior_output = out;
        prior_cache = cache;
        prior_reason = reason;
        previous_total = n + out;
        total = Some(next.clone());
        if let Some(used) = integer(last_usage.get("input_tokens")) {
            peak = Some(peak.unwrap_or(0.0).max(used));
        }
    }
    let total = total.ok_or(Fail::Thrown(
        "Transcript contains no cumulative Codex usage".into(),
    ))?;
    let cached = integer(total.get("cached_input_tokens"));
    let input = integer(total.get("input_tokens")).ok_or(Fail::Delegate)?;
    let output = integer(total.get("output_tokens")).ok_or(Fail::Delegate)?;
    let reasoning = integer(total.get("reasoning_output_tokens"));
    if cached.unwrap_or(0.0) > input || reasoning.unwrap_or(0.0) > output {
        return Err(Fail::Thrown("Inconsistent provider token subsets".into()));
    }
    let exec_mode = exec_turns != 0.0;
    let strings = |v: &[String]| JsValue::Array(v.iter().map(|x| s(x)).collect());
    let mut m: Vec<(String, JsValue)> = vec![
        ("rows".into(), num(count)),
        ("models".into(), strings(&models)),
        ("efforts".into(), strings(&efforts)),
        ("input".into(), num(input)),
        ("cached".into(), opt(cached)),
        ("uncached".into(), opt(cached.map(|c| input - c))),
        ("output".into(), num(output)),
        ("reasoning".into(), opt(reasoning)),
        (
            "providerTotal".into(),
            opt(integer(total.get("total_tokens"))),
        ),
        (
            "turns".into(),
            num(if exec_mode {
                exec_turns
            } else {
                completed.len() as f64 + unnamed
            }),
        ),
        (
            "tools".into(),
            num(if exec_mode {
                exec.shell + exec.mcp
            } else {
                calls.len() as f64 + unidentified
            }),
        ),
        (
            "scope".into(),
            s(if exec_mode {
                "exec-turn-aggregate"
            } else {
                "rollout-usage-events"
            }),
        ),
        (
            "usageEvents".into(),
            JsValue::Array(
                events
                    .iter()
                    .map(|e| {
                        obj(vec![
                            ("input", num(e.input)),
                            ("output", num(e.output)),
                            ("cached", opt(e.cached)),
                            ("reasoning", opt(e.reasoning)),
                            ("singleRequest", JsValue::Bool(e.single)),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "compactionMarkers".into(),
            if exec_mode {
                JsValue::Null
            } else {
                num(compactions)
            },
        ),
    ];
    if exec_mode {
        m.push(("execCoverage".into(), exec.summary()));
    }
    m.push(("maxReportedRequestInput".into(), opt(peak)));
    m.push((
        "transcriptElapsedMs".into(),
        match (first, last) {
            (Some(f), Some(l)) => num(l - f),
            _ => JsValue::Null,
        },
    ));
    Ok(m)
}

/// `transcriptMetrics(file)`.
fn transcript_metrics(file: &str) -> Result<JsValue, Fail> {
    let bytes = std::fs::read(file).map_err(|_| Fail::Delegate)?;
    let records = rows(&String::from_utf8_lossy(&bytes));
    let mut m = usage_from_rows(&records)?;
    m.push((
        "transcriptSha256".into(),
        s(&format!("{:x}", Sha256::digest(&bytes))),
    ));
    Ok(JsValue::Object(m))
}

/// `mana benchmark transcript <file>` / `mana benchmark <trials>`: the pretty JSON, or `None`
/// to delegate.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "benchmark" {
        return None;
    }
    let value = match rest {
        [t, file, ..] if t == "transcript" && !file.is_empty() => transcript_metrics(file),
        [file, ..] if !file.is_empty() => {
            let text = match crate::codec::read_local_checked(file, 8 * 1024 * 1024) {
                Ok(text) => text,
                Err(Some(message)) => return Some(crate::error_exit(&message)),
                Err(None) => return None,
            };
            // `JSON.parse` of every line first, with V8's message for the first invalid one.
            let mut lines = Vec::new();
            for line in crate::js_regex::split_lines(js_json::js_trim(&text)) {
                match js_json::parse(line) {
                    Ok(v) => lines.push(v),
                    Err(_) => match crate::v8_json::printable_parse_error(line) {
                        Some(message) => {
                            eprintln!("SyntaxError: {message}");
                            return Some(1);
                        }
                        None => return None,
                    },
                }
            }
            summarize_trials(&lines)
        }
        _ => return None,
    };
    let value = match value {
        Ok(value) => value,
        Err(Fail::Thrown(message)) => return Some(crate::error_exit(&message)),
        Err(Fail::Zod(text)) => {
            eprintln!("{}", crate::filters::redact(&text));
            return Some(1);
        }
        Err(Fail::Delegate) => return None,
    };
    use std::io::Write;
    let text = js_json::stringify(&value, "  ");
    let mut out = std::io::stdout().lock();
    Some(
        match out
            .write_all(format!("{text}\n").as_bytes())
            .and_then(|()| out.flush())
        {
            Ok(()) => 0,
            Err(_) => 1,
        },
    )
}
