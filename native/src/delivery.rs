//! Truthful delivery selection (R6, lot L3) — port of `src/core/context/delivery.ts`
//! (`consumerKey`, `makeAnchor`, `chooseDelivery`), `minimal.ts` (`minimalDelivery`) and
//! `ResultStore.holdTargets`.
//!
//! `chooseDelivery` keeps the complete redacted streams under the current handle and picks the
//! cheapest presentation that preserves every audited fact: the reducer text (`full`), the plain
//! streams (`raw`), an `unchanged` marker for an identical rerun, a key-sharing `table`, a bounded
//! `reference` preview, a context `pack`, Maven `diagnostics`, or cross-turn `spans` pointers.
//! Each candidate is scored with the Adaptive feedback (`engine_cost`), and a winning span pointer
//! pins its targets against eviction before it is used.
//!
//! Every leaf is native and has its own parity contract (signals, codec, novelty, pack, engine
//! cost, span contract). This module reproduces the orchestration exactly, including the member
//! order of each returned object and the JavaScript `Number()` reading of `MANA_CONTEXT_BUDGET`.
//! Not reproduced: the `MANA_PROFILE_FILE` timings (`timed`/`recordTime`), which measure the
//! TypeScript process itself. The clock is a parameter (`now`, milliseconds).
//!
//! Contract: `benchmarks/native/delivery-parity.mjs`.

use crate::engine_cost::{decision_for, engine_scope, expected_cost, Scope, ScopeInput};
use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, is_js_space, js_trim, number_to_string, stringify, utf16_len, JsValue};
use crate::pack::{pack_observations, preserves_integrity, Observation};
use crate::signals::{excerpt, goal_relevant, needed_supplement, scan_signals, Signals};
use crate::span_contract::{fold_delivered_spans, SPAN_REFERENCE_TTL_MS};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// A span pointer must save at least this share of the delivered tokens to be worth resolving.
const SPAN_DEDUP_MIN_GAIN: f64 = 0.15;
const RECENT_MS: f64 = 30.0 * 60.0 * 1000.0;

fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn string(v: Option<&JsValue>) -> Option<&str> {
    match v {
        Some(JsValue::String(s)) => Some(s),
        _ => None,
    }
}

fn number(v: Option<&JsValue>) -> Option<f64> {
    match v {
        Some(JsValue::Number(n)) => Some(*n),
        _ => None,
    }
}

fn truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) => false,
        Some(JsValue::Bool(b)) => *b,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JavaScript `String(value)` for the scalar members concatenated into text.
fn js_string(v: Option<&JsValue>) -> String {
    match v {
        None => "undefined".into(),
        Some(JsValue::Null) => "null".into(),
        Some(JsValue::Bool(b)) => b.to_string(),
        Some(JsValue::Number(n)) => number_to_string(*n),
        Some(JsValue::String(s)) => s.clone(),
        Some(JsValue::Array(items)) => items
            .iter()
            .map(|i| {
                if matches!(i, JsValue::Null) {
                    String::new()
                } else {
                    js_string(Some(i))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(JsValue::Object(_)) => "[object Object]".into(),
    }
}

/// JavaScript `Number(text)` for an environment variable.
pub fn js_number(text: &str) -> f64 {
    let t = text.trim_matches(is_js_space);
    if t.is_empty() {
        return 0.0;
    }
    let radix = |prefix: [&str; 2], radix: u32| {
        prefix
            .iter()
            .find_map(|p| t.strip_prefix(p))
            .map(|digits| u64::from_str_radix(digits, radix).map_or(f64::NAN, |v| v as f64))
    };
    if let Some(v) = radix(["0x", "0X"], 16)
        .or_else(|| radix(["0o", "0O"], 8))
        .or_else(|| radix(["0b", "0B"], 2))
    {
        return v;
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    if body == "Infinity" {
        return if t.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let mut seen_digit = false;
    let mut chars = body.chars().peekable();
    while chars.peek().is_some_and(char::is_ascii_digit) {
        chars.next();
        seen_digit = true;
    }
    if chars.peek() == Some(&'.') {
        chars.next();
        while chars.peek().is_some_and(char::is_ascii_digit) {
            chars.next();
            seen_digit = true;
        }
    }
    if seen_digit && matches!(chars.peek(), Some('e' | 'E')) {
        chars.next();
        if matches!(chars.peek(), Some('+' | '-')) {
            chars.next();
        }
        let mut exp = false;
        while chars.peek().is_some_and(char::is_ascii_digit) {
            chars.next();
            exp = true;
        }
        if !exp {
            return f64::NAN;
        }
    }
    if !seen_digit || chars.next().is_some() {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

/// Environment the delivery reads (`process.env`).
#[derive(Debug, Clone, Default)]
pub struct DeliveryEnv {
    pub budget: Option<String>,
    pub mode: Option<String>,
    pub feedback: Option<String>,
    /// `MANA_CONTEXT_ID ?? CODEX_THREAD_ID ?? CLAUDE_CODE_SESSION_ID`.
    pub context_id: Option<String>,
}

impl DeliveryEnv {
    /// Read the variables from the process environment.
    pub fn from_process() -> Self {
        let var = |k| std::env::var(k).ok();
        Self {
            budget: var("MANA_CONTEXT_BUDGET"),
            mode: var("MANA_CONTEXT_MODE"),
            feedback: var("MANA_ENGINE_FEEDBACK"),
            context_id: var("MANA_CONTEXT_ID")
                .or_else(|| var("CODEX_THREAD_ID"))
                .or_else(|| var("CLAUDE_CODE_SESSION_ID")),
        }
    }
}

/// `consumerKey(id)`: knowledge of a delivered observation is private to the client conversation.
/// `process_consumer` stands for the per-process random UUID of the TypeScript module.
pub fn consumer_key(id: Option<&str>, env: &DeliveryEnv, process_consumer: &str) -> String {
    sha(id.or(env.context_id.as_deref()).unwrap_or(process_consumer))
}

/// `makeAnchor`: identity of a result, computed before taking the ledger lock.
pub fn make_anchor(
    result: &JsValue,
    execution: &JsValue,
    env: &DeliveryEnv,
    process_consumer: &str,
    now: f64,
) -> std::io::Result<JsValue> {
    let id = js_string(result.get("resultId"));
    let text = string(result.get("text")).unwrap_or("");
    let needle = format!("result={id}");
    // text.replace(/(^|\n)result=<id>(?=\n|$)/g, "$1result=<handle>")
    let semantic_text = text
        .split('\n')
        .map(|line| {
            if line == needle {
                "result=<handle>"
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    let arg = |k: &str| execution.get(k).cloned().unwrap_or(JsValue::Null);
    let scope = stringify(
        &JsValue::Array(vec![
            arg("cwd"),
            arg("source"),
            arg("executable"),
            arg("args"),
        ]),
        "",
    );
    let report_hashes = result
        .get("integrity")
        .and_then(|i| i.get("reportHashes"))
        .cloned()
        .unwrap_or(JsValue::Null);
    let semantic = stringify(
        &JsValue::Array(vec![
            result.get("kind").cloned().unwrap_or(JsValue::Null),
            result.get("status").cloned().unwrap_or(JsValue::Null),
            arg("captureOrigin"),
            arg("exitCode"),
            arg("signal"),
            arg("timedOut"),
            JsValue::String(semantic_text),
            report_hashes,
        ]),
        "",
    );
    let raw = crate::raw_delta::evidence_hash(
        Path::new(string(execution.get("stdoutPath")).unwrap_or("")),
        Path::new(string(execution.get("stderrPath")).unwrap_or("")),
    )?;
    Ok(JsValue::Object(vec![
        ("id".into(), JsValue::String(id)),
        (
            "consumer".into(),
            JsValue::String(consumer_key(
                string(execution.get("consumerId")),
                env,
                process_consumer,
            )),
        ),
        ("scope".into(), JsValue::String(sha(&scope))),
        ("raw".into(), JsValue::String(raw)),
        ("semantic".into(), JsValue::String(sha(&semantic))),
        ("at".into(), JsValue::Number(now)),
    ]))
}

/// Paths of a stored result (`ResultStore.paths`).
struct ResultPaths {
    stdout: PathBuf,
    stderr: PathBuf,
    reduced: PathBuf,
}

fn result_paths(home: &Path, session: &str, id: &str) -> ResultPaths {
    let dir = home.join("sessions").join(session).join("results").join(id);
    ResultPaths {
        stdout: dir.join("stdout.log"),
        stderr: dir.join("stderr.log"),
        reduced: dir.join("reduced.json"),
    }
}

fn read_text(path: &Path) -> std::io::Result<String> {
    Ok(String::from_utf8_lossy(&std::fs::read(path)?).into_owned())
}

fn size(path: &Path) -> std::io::Result<u64> {
    Ok(std::fs::metadata(path)?.len())
}

fn join_streams(stdout: &str, stderr: &str) -> String {
    let sep = if !stdout.is_empty() && !stderr.is_empty() && !stdout.ends_with('\n') {
        "\n"
    } else {
        ""
    };
    format!("{stdout}{sep}{stderr}")
}

/// `minimalDelivery(result, execution, alternativeTokens)`: the plain streams when the shell
/// conveys the exit code and nothing in-band would be lost.
fn minimal_delivery(
    result: &JsValue,
    execution: &JsValue,
    alternative: f64,
) -> std::io::Result<Option<(String, String)>> {
    let raw_tokens = number(result.get("rawTokenEstimate")).unwrap_or(f64::NAN);
    if string(execution.get("source")) != Some("cli")
        || execution.get("exitCode") == Some(&JsValue::Null)
        || truthy(execution.get("signal"))
        || truthy(execution.get("timedOut"))
        || string(result.get("status")) == Some("UNKNOWN")
        || truthy(result.get("integrity"))
        || string(result.get("kind")) == Some("LIQUIBASE")
        || raw_tokens > alternative
    {
        return Ok(None);
    }
    let stdout = PathBuf::from(js_string(execution.get("stdoutPath")));
    let stderr = PathBuf::from(js_string(execution.get("stderrPath")));
    if size(&stdout)? + size(&stderr)? > 256 * 1024 {
        return Ok(None);
    }
    Ok(Some((read_text(&stdout)?, read_text(&stderr)?)))
}

/// `ResultStore.holdTargets`: pin verified targets under `.proof-retention.lock`; fail closed.
pub fn hold_targets(
    home: &Path,
    session: &str,
    deps: &[JsValue],
    expires_at: f64,
    now: &dyn Fn() -> f64,
) -> bool {
    let lock = home.join(".proof-retention.lock");
    with_file_lock(&lock, LockOptions::default(), || {
        let safe = expires_at.fract() == 0.0 && expires_at.abs() <= 9_007_199_254_740_991.0;
        if expires_at <= now() || !safe {
            return Ok(false);
        }
        let dir = home.join("sessions").join(session).join("leases");
        std::fs::create_dir_all(&dir)?;
        for dep in deps {
            let id = string(dep.get("id")).unwrap_or("");
            if id.len() != 8
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b.is_ascii_uppercase())
            {
                return Ok(false);
            }
            let reduced = result_paths(home, session, id).reduced;
            let target = match std::fs::read(&reduced) {
                Ok(bytes) => js_json::parse(&String::from_utf8_lossy(&bytes))
                    .map_err(|e| std::io::Error::other(e.0))?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
                Err(e) => return Err(e),
            };
            let text = string(target.get("text"));
            if text.is_none_or(|t| Some(sha(t).as_str()) != string(dep.get("textSha"))) {
                return Ok(false);
            }
            std::fs::write(
                dir.join(format!("{id}.{}", number_to_string(expires_at))),
                "",
            )?;
        }
        Ok(expires_at > now())
    })
    .unwrap_or(false)
}

/// `line.replace(/^\s*\[(?:ERROR|WARNING|WARN)\]\s*/, "").trim()`.
fn normalize(line: &str) -> String {
    let rest = line.trim_start_matches(is_js_space);
    let stripped = ["[ERROR]", "[WARNING]", "[WARN]"]
        .iter()
        .find_map(|p| rest.strip_prefix(p))
        .map(|r| r.trim_start_matches(is_js_space));
    js_trim(stripped.unwrap_or(line)).to_owned()
}

fn observation_of(result: &JsValue) -> Observation {
    Observation {
        id: js_string(result.get("resultId")),
        text: string(result.get("text")).unwrap_or("").to_owned(),
        status: js_string(result.get("status")),
        retrievable: truthy(result.get("retrievable")),
        integrity: result.get("integrity").cloned(),
        has_diagnostics: matches!(result.get("diagnostics"), Some(JsValue::Array(d)) if !d.is_empty()),
    }
}

/// Mutable selection state of `chooseDelivery`.
struct Choice {
    text: String,
    mode: &'static str,
    base: Option<String>,
    cost: f64,
    score: f64,
}

/// A delivery as `chooseDelivery` returns it. Members follow the order of the TypeScript return
/// site that produced it; absent ones are `undefined` there and omitted here.
pub type Delivery = JsValue;

fn streams_json(stdout: &str, stderr: &str) -> JsValue {
    JsValue::Object(vec![
        ("stdout".into(), JsValue::String(stdout.into())),
        ("stderr".into(), JsValue::String(stderr.into())),
    ])
}

fn object(members: Vec<(&str, Option<JsValue>)>) -> JsValue {
    JsValue::Object(
        members
            .into_iter()
            .filter_map(|(k, v)| v.map(|v| (k.to_owned(), v)))
            .collect(),
    )
}

/// Displayed digest of the raw evidence: the first 16 hex characters of its SHA-256, for the
/// reader only. The full digest stays in the anchor, the metadata and every integrity check;
/// this prefix is never an identifier, a cache key or a proof (`result=<id>` names the result).
pub(crate) fn short_sha(full: &str) -> &str {
    full.get(..16).unwrap_or(full)
}

fn tokens(text: &str) -> f64 {
    crate::tokens(text) as f64
}

/// `chooseDelivery(result, execution, anchor, history, goal, store)`.
#[allow(clippy::too_many_lines)]
pub fn choose_delivery(
    result: &JsValue,
    execution: &JsValue,
    anchor: &JsValue,
    history: &[JsValue],
    goal: &str,
    home: &Path,
    env: &DeliveryEnv,
    now: &dyn Fn() -> f64,
) -> Result<Delivery, String> {
    let io = |e: std::io::Error| e.to_string();
    let result_text = string(result.get("text")).unwrap_or("").to_owned();
    let kind = js_string(result.get("kind"));
    let status = js_string(result.get("status"));
    let full_tokens = number(result.get("returnedTokenEstimate")).unwrap_or(f64::NAN);
    let raw_tokens = number(result.get("rawTokenEstimate")).unwrap_or(f64::NAN);
    let requested = env.budget.as_deref().map_or(768.0, js_number);
    if requested.fract() != 0.0 || !(64.0..=65536.0).contains(&requested) {
        return Err("MANA_CONTEXT_BUDGET must be 64..65536".into());
    }
    let anchor_at = number(anchor.get("at")).unwrap_or(f64::NAN);
    let history: Vec<JsValue> = history
        .iter()
        .filter(|old| {
            old.get("presented") != Some(&JsValue::Bool(false))
                && old.get("consumer") == anchor.get("consumer")
                && old.get("generation") == anchor.get("generation")
                && anchor_at - number(old.get("at")).unwrap_or(f64::NAN) < RECENT_MS
        })
        .cloned()
        .collect();
    let prior = history
        .iter()
        .find(|old| old.get("scope") == anchor.get("scope"));
    let relevant = goal_relevant(goal, &result_text);
    let recent = prior.is_some();
    let budget = 64f64.max(
        (requested
            * if relevant {
                1.0
            } else if recent {
                0.65
            } else {
                0.85
            })
        .floor(),
    );
    let anchor_id = js_string(anchor.get("id"));
    let exit = match execution.get("exitCode") {
        None | Some(JsValue::Null) => "unknown".to_owned(),
        other => js_string(other),
    };
    let lead = format!("{kind} {status} exit={exit} result={anchor_id}");
    let mode_env = env.mode.as_deref();
    let minimal = mode_env == Some("minimal");
    let args0 = match execution.get("args") {
        Some(JsValue::Array(a)) => string(a.first()).map(str::to_owned),
        _ => None,
    };
    let git_status = kind == "GIT" && args0.as_deref() == Some("status");
    let num = |v: f64| Some(JsValue::Number(v));
    let base_fields = |text: String, mode: &str, base: Option<String>, cost: f64| {
        vec![
            ("text", Some(JsValue::String(text))),
            ("mode", Some(JsValue::String(mode.into()))),
            ("base", base.map(JsValue::String)),
            ("budget", num(budget)),
            ("fullTokens", num(full_tokens)),
            ("cost", num(cost)),
        ]
    };
    if minimal || (git_status && raw_tokens <= full_tokens) {
        if let Some((stdout, stderr)) =
            minimal_delivery(result, execution, full_tokens).map_err(io)?
        {
            let mut m = base_fields(join_streams(&stdout, &stderr), "raw", None, raw_tokens);
            m.push(("rawStreams", Some(streams_json(&stdout, &stderr))));
            return Ok(object(m));
        }
    }
    let session = js_string(execution.get("sessionId"));
    let scope_input = ScopeInput {
        kind: &kind,
        structured: truthy(result.get("integrity").and_then(|i| i.get("structured"))),
        returned_tokens: full_tokens,
        raw_tokens,
        source: string(execution.get("source")).unwrap_or(""),
        first_arg: args0.as_deref(),
        cwd: Path::new(string(execution.get("cwd")).unwrap_or("")),
        mode: mode_env,
        feedback: env.feedback.as_deref(),
    };
    let scope: Option<Scope> = engine_scope(home, &scope_input, now());
    let scope = scope.as_ref();
    let mut choice = Choice {
        text: result_text.clone(),
        mode: "full",
        base: None,
        cost: full_tokens,
        score: expected_cost(scope, "full", full_tokens, 0.0, false),
    };
    let integrity = result.get("integrity");
    let learned = crate::learn::LearnedPolicy::load(home);
    let tool = string(execution.get("executable"))
        .map(|e| e.rsplit(['/', '\\']).next().unwrap_or(e).to_lowercase())
        .unwrap_or_default();
    let learned_entry = scope.and_then(|sc| learned.lookup(&sc.group, &tool, &sc.project));
    let offer = |choice: &mut Choice,
                 candidate: String,
                 kind: &'static str,
                 base: Option<String>,
                 recalled: bool| {
        if !preserves_integrity(&result_text, integrity, &candidate) {
            return;
        }
        let t = tokens(&candidate);
        let penalty = match kind {
            "reference" | "pack" => full_tokens.min(256.0) * if relevant { 0.65 } else { 0.20 },
            "spans" => 8.0,
            _ => 0.0,
        };
        let mut predicted = expected_cost(scope, kind, t, penalty, recalled);
        // A learned policy entry (promoted, explicitly enabled, current generation) lowers the
        // predicted cost of its engine by the measured saving per run. The audit records the
        // adjustment only; the final strategy and its outcome are read from the result later.
        if let Some((key, engine, saving)) = learned_entry {
            if engine == kind {
                crate::learn::audit(
                    home,
                    &crate::learn::Adjustment {
                        policy: learned.id(),
                        result: &anchor_id,
                        key,
                        recommended: engine,
                        saving,
                        predicted_before: predicted,
                        incumbent: choice.score,
                    },
                );
                predicted -= saving;
            }
        }
        if predicted < choice.score {
            *choice = Choice {
                text: candidate,
                mode: kind,
                base,
                cost: t,
                score: predicted,
            };
        }
    };
    let mut raw_streams: Option<(String, String)> = None;
    let mut span: Option<JsValue> = None;
    let mut canonical: Option<String> = None;
    let source = string(execution.get("source")).unwrap_or("");
    let exit_known = execution.get("exitCode") != Some(&JsValue::Null);
    if !git_status
        && (full_tokens >= 64.0 || raw_tokens >= 256.0 || source == "cli")
        && mode_env != Some("reduce")
    {
        let paths = result_paths(home, &session, &anchor_id);
        let plain_eligible = source == "cli"
            && exit_known
            && !truthy(execution.get("signal"))
            && !truthy(execution.get("timedOut"))
            && status != "UNKNOWN"
            && kind != "MAVEN"
            && kind != "LIQUIBASE";
        if plain_eligible
            && raw_tokens <= full_tokens
            && raw_tokens <= 768.0
            && size(&paths.stdout).map_err(io)? + size(&paths.stderr).map_err(io)? <= 32768
        {
            let stdout = read_text(&paths.stdout).map_err(io)?;
            let stderr = read_text(&paths.stderr).map_err(io)?;
            let raw = join_streams(&stdout, &stderr);
            let raw_cost = tokens(&raw);
            let structured =
                utf16_len(&raw) > 512 && raw.trim_start_matches(is_js_space).starts_with('[');
            let rows = scope.is_some_and(|s| !s.rows.is_empty());
            if raw_cost <= full_tokens
                && (raw.is_empty() || (prior.is_none() && !structured && !rows))
                && preserves_integrity(&result_text, integrity, &raw)
            {
                let mut m = base_fields(raw, "raw", None, raw_cost);
                m.push(("engine", decision_for(scope, "raw", raw_tokens, raw_cost)));
                m.push(("rawStreams", Some(streams_json(&stdout, &stderr))));
                return Ok(object(m));
            }
            if !raw.is_empty() {
                offer(&mut choice, raw, "raw", None, false);
                raw_streams = Some((stdout, stderr));
            }
        }
        if full_tokens < 64.0 && raw_tokens < 256.0 {
            let mut m = base_fields(choice.text, choice.mode, choice.base, choice.cost);
            let streams = (choice.mode == "raw").then_some(raw_streams).flatten();
            m.push(("rawStreams", streams.map(|(o, e)| streams_json(&o, &e))));
            return Ok(object(m));
        }
        let equal = history.iter().find(|old| {
            old.get("scope") == anchor.get("scope")
                && old.get("raw") == anchor.get("raw")
                && old.get("semantic") == anchor.get("semantic")
        });
        let previous = equal.or(prior);
        let available = previous.is_some_and(|p| {
            let old = result_paths(home, &session, &js_string(p.get("id")));
            [old.stdout, old.stderr, old.reduced]
                .iter()
                .all(|f| std::fs::metadata(f).is_ok())
        });
        let stdout_text = || read_text(&paths.stdout).map_err(io);
        let stderr_text = || read_text(&paths.stderr).map_err(io);
        let has_diagnostics =
            matches!(result.get("diagnostics"), Some(JsValue::Array(d)) if !d.is_empty());
        let unchanged = !minimal
            && equal.is_some()
            && available
            && status == "PASS"
            && !has_diagnostics
            && scan_signals(&stdout_text()?, &stderr_text()?, "", 0, 1, |_, _, _| {}).total == 0;
        if unchanged {
            let equal_id = js_string(equal.and_then(|e| e.get("id")));
            let marker = format!(
                "{lead} unchanged={equal_id} sha256_16={}",
                short_sha(&js_string(anchor.get("raw")))
            );
            offer(&mut choice, marker, "unchanged", Some(equal_id), false);
        } else {
            let known_lines: std::collections::HashSet<String> = choice
                .text
                .split('\n')
                .map(|l| normalize(l.strip_suffix('\r').unwrap_or(l)))
                .collect();
            let mut known = known_lines;
            let mut missing: Vec<String> = Vec::new();
            let mut diagnostic_lines: Vec<String> = Vec::new();
            let mut first_framework_frame: Option<String> = None;
            let mut stderr_signals = 0usize;
            let mut critical_at: Vec<(bool, usize)> = Vec::new();
            let inventory: Signals = scan_signals(
                &stdout_text()?,
                &stderr_text()?,
                goal,
                0,
                24,
                |line, stream, n| {
                    if stream == "stderr" {
                        stderr_signals += 1;
                    }
                    critical_at.push((stream == "stderr", n));
                    if !needed_supplement(line, &kind, goal) {
                        let key = normalize(line);
                        if key.starts_with("at ") && first_framework_frame.is_none() {
                            first_framework_frame = Some(key);
                        }
                        return;
                    }
                    if kind == "MAVEN" && !js_trim(line).is_empty() {
                        let key = normalize(line);
                        if !diagnostic_lines.contains(&key) {
                            diagnostic_lines.push(key);
                        }
                    }
                    let key = normalize(line);
                    if key.is_empty() || known.contains(&key) {
                        return;
                    }
                    known.insert(key.clone());
                    if !result_text.contains(&key) {
                        missing.push(format!("{stream}:{n} {line}"));
                    }
                },
            );
            let client_unknown = status == "UNKNOWN"
                && string(execution.get("captureOrigin")) == Some("client")
                && execution.get("exitCode") == Some(&JsValue::Null)
                && !truthy(execution.get("timedOut"))
                && !truthy(execution.get("signal"));
            let critical = truthy(integrity.and_then(|i| i.get("structured")))
                || truthy(integrity.and_then(|i| i.get("uncertain")))
                || inventory.total > 0
                || (status != "PASS" && !client_unknown)
                || has_diagnostics;
            // A large search listing (raw output over 4x the budget and over 4 096 tokens, exit 0,
            // nothing on stderr): every file and matching line number, the matched text left in
            // the evidence (`mana result grep|around|show`). It replaces both a raw delivery
            // (matched source lines that merely contain "error" are data, not diagnostics) and a
            // preview, which would drop files silently. Smaller listings keep the usual choice.
            let listing = if kind == "SEARCH"
                && status == "PASS"
                && stderr_signals == 0
                && choice.base.is_none()
                && !truthy(integrity.and_then(|i| i.get("structured")))
                && raw_tokens > (4.0 * budget).max(4096.0)
            {
                let cwd = Path::new(string(execution.get("cwd")).unwrap_or(""));
                crate::search_inventory::search_inventory(&stdout_text()?, |file| {
                    cwd.join(file).is_file()
                })
                .and_then(|inv| {
                    [Some(inv.detailed), inv.relative, Some(inv.counts)]
                        .into_iter()
                        .flatten()
                        .find(|text| tokens(text) <= 3.0 * budget)
                })
            } else {
                None
            };
            // A large critical output (raw over 8x the budget and over 8 192 tokens): every
            // critical line with 3 lines of context and the first and last 3 lines of each stream,
            // omitted stretches counted and retrievable by line. Used only when it fits in 4x the
            // budget; otherwise the usual critical delivery stands. Maven and Liquibase keep
            // their structured reducers.
            let digest = if critical
                && listing.is_none()
                && kind != "MAVEN"
                && kind != "LIQUIBASE"
                && choice.base.is_none()
                && !critical_at.is_empty()
                && !truthy(integrity.and_then(|i| i.get("structured")))
                && raw_tokens > (8.0 * budget).max(8192.0)
            {
                let at: Vec<(&str, usize)> = critical_at
                    .iter()
                    .map(|(e, n)| (if *e { "stderr" } else { "stdout" }, *n))
                    .collect();
                let (body, kept) =
                    crate::critical_digest::critical_digest(&stdout_text()?, &stderr_text()?, &at);
                let total: usize = crate::signals::readline_lines(&stdout_text()?).len()
                    + crate::signals::readline_lines(&stderr_text()?).len();
                let raw_sha = js_string(anchor.get("raw"));
                let text = format!(
                    "{lead} sha256_16={}\ncritical_lines={}; kept {kept} of {total} lines (critical lines with 3 lines of context and their next frames, first and last 3 lines of each stream; other lines by shape)\n{}\n{body}\nmore: mana recall {anchor_id} --lines <stream> <start> <count> | mana result grep {anchor_id} <pattern> [pattern...]",
                    short_sha(&raw_sha),
                    critical_at.len(),
                    crate::critical_digest::NUMBERS_NOTE
                );
                (tokens(&text) <= 4.0 * budget).then_some(text)
            } else {
                None
            };
            // A large output without diagnostics (same size rule): every distinct line shape
            // once, digits normalized, with counts, so one odd line among thousands of routine
            // ones stays visible (a preview would show only the beginning). Search listings
            // keep their inventory; Maven and Liquibase their reducers.
            let shaped = if !critical
                && listing.is_none()
                && !matches!(kind.as_str(), "MAVEN" | "LIQUIBASE" | "SEARCH")
                && choice.base.is_none()
                && !truthy(integrity.and_then(|i| i.get("structured")))
                && (raw_tokens > (8.0 * budget).max(8192.0)
                    || (kind == "GIT" && raw_tokens > 2.0 * budget))
            {
                // A diff gets its structured digest from 2x the budget (a preview would drop
                // later files); other outputs only past 8x the budget and 8 192 tokens.
                let large = raw_tokens > (8.0 * budget).max(8192.0);
                let raw_sha = js_string(anchor.get("raw"));
                let more = format!("more: mana recall {anchor_id} --lines <stream> <start> <count> | mana result grep {anchor_id} <pattern> [pattern...]");
                // A unified diff gets the structured digest (per file and hunk); any other output
                // the shape digest.
                let diff = if kind == "GIT" && stderr_text()?.is_empty() {
                    crate::critical_digest::diff_digest(&stdout_text()?).map(|body| {
                        format!("{lead} sha256_16={}\n{body}\n{more}", short_sha(&raw_sha))
                    })
                } else {
                    None
                };
                let text = match diff {
                    Some(text) => Some(text),
                    None if large => {
                        crate::critical_digest::shape_digest(&stdout_text()?, &stderr_text()?).map(
                            |(body, distinct)| {
                                format!(
                                    "{lead} sha256_16={}\ndistinct_shapes={distinct} (each distinct line once, digits normalized; repeats counted)\n{}\n{body}\n{more}",
                                    short_sha(&raw_sha),
                                    crate::critical_digest::NUMBERS_NOTE
                                )
                            },
                        )
                    }
                    None => None,
                };
                text.filter(|text| tokens(text) <= 4.0 * budget)
            } else {
                None
            };
            let listed = listing.is_some() || digest.is_some() || shaped.is_some();
            let critical = critical && !listed;
            if let Some(text) = shaped {
                let cost = tokens(&text);
                let penalty = full_tokens.min(256.0) * if relevant { 0.65 } else { 0.20 };
                choice = Choice {
                    score: expected_cost(scope, "reference", cost, penalty, false),
                    text,
                    mode: "reference",
                    base: None,
                    cost,
                };
            }
            if let Some(text) = digest {
                let cost = tokens(&text);
                choice = Choice {
                    score: expected_cost(scope, "diagnostics", cost, 0.0, false),
                    text,
                    mode: "diagnostics",
                    base: None,
                    cost,
                };
            }
            if let Some(listing) = listing {
                let raw_sha = js_string(anchor.get("raw"));
                let mut parts = vec![format!("{lead} sha256_16={}", short_sha(&raw_sha)), listing];
                parts.extend(inventory.relevant.iter().cloned());
                parts.push(format!("lines: mana result grep {anchor_id} <pattern> [pattern...] | mana result around {anchor_id} <pattern> | full: mana result show {anchor_id}"));
                let text = parts.join("\n");
                let cost = tokens(&text);
                let penalty = full_tokens.min(256.0) * if relevant { 0.65 } else { 0.20 };
                choice = Choice {
                    score: expected_cost(scope, "reference", cost, penalty, false),
                    text,
                    mode: "reference",
                    base: None,
                    cost,
                };
            }
            let mut fold_source = choice.text.clone();
            if critical {
                if !missing.is_empty() && choice.mode != "raw" {
                    choice.text = format!(
                        "{}\n{}\ncritical_lines={}; mana result diagnostics {anchor_id} 0",
                        choice.text,
                        missing.join("\n"),
                        inventory.total
                    );
                    choice.cost = tokens(&choice.text);
                    choice.score = expected_cost(scope, choice.mode, choice.cost, 0.0, false);
                    fold_source = choice.text.clone();
                }
                if let Some(frame) = first_framework_frame {
                    if !diagnostic_lines.iter().any(|l| l.starts_with("at "))
                        && !diagnostic_lines.contains(&frame)
                    {
                        diagnostic_lines.push(frame);
                    }
                }
                if !truthy(execution.get("timedOut"))
                    && !truthy(execution.get("signal"))
                    && exit_known
                    && kind == "MAVEN"
                    && result_text.contains("structured_reports=none_fresh")
                    && !diagnostic_lines.is_empty()
                {
                    let facts = integrity.and_then(|i| i.get("facts"));
                    let mut parts: Vec<String> = vec![lead.clone()];
                    if truthy(facts) {
                        parts.push(js_string(facts));
                    }
                    parts.push("structured_reports=none_fresh".into());
                    parts.extend(
                        result_text
                            .split('\n')
                            .filter(|s| {
                                s.starts_with("reports_")
                                    || s.starts_with("suites_partial=")
                                    || s.starts_with("diagnostics_total=")
                            })
                            .map(str::to_owned),
                    );
                    parts.extend(diagnostic_lines.iter().filter(|l| !l.is_empty()).cloned());
                    offer(&mut choice, parts.join("\n"), "diagnostics", None, false);
                }
            } else if !minimal && !listed {
                if kind != "MAVEN"
                    && kind != "LIQUIBASE"
                    && size(&paths.stdout).map_err(io)? <= 2 * 1024 * 1024
                    && size(&paths.stderr).map_err(io)? == 0
                {
                    for table in crate::codec::table_candidates(&stdout_text()?).unwrap_or_default()
                    {
                        offer(
                            &mut choice,
                            format!("{lead}\n{table}"),
                            "table",
                            None,
                            false,
                        );
                    }
                }
                if choice.cost > budget && choice.base.is_none() {
                    let m = 640f64.min(budget) as usize;
                    let prefix = crate::novelty::novelty_preview(&excerpt(&result_text, m), m);
                    let raw_sha = js_string(anchor.get("raw"));
                    let mut parts =
                        vec![format!("{lead} sha256_16={}", short_sha(&raw_sha)), prefix];
                    parts.extend(inventory.relevant.iter().cloned());
                    parts.push(format!("full: mana result show {anchor_id} | raw: mana result page {anchor_id} stdout"));
                    offer(&mut choice, parts.join("\n"), "reference", None, false);
                    if inventory.relevant.is_empty() && status == "PASS" {
                        let packed = pack_observations(
                            &[observation_of(result)],
                            budget,
                            &JsValue::Object(Vec::new()),
                            goal,
                        )?;
                        if matches!(packed.metrics.get("referenced"), Some(JsValue::Array(r)) if !r.is_empty())
                        {
                            offer(
                                &mut choice,
                                format!(
                                    "{lead} sha256_16={}\n{}",
                                    short_sha(&raw_sha),
                                    packed.text
                                ),
                                "pack",
                                None,
                                false,
                            );
                        }
                    }
                }
            }
            if kind != "MAVEN" && kind != "LIQUIBASE" {
                let read = |id: &str| -> Option<String> {
                    let file = result_paths(home, &session, id).reduced;
                    let parsed = js_json::parse(&read_text(&file).ok()?).ok()?;
                    string(parsed.get("text"))
                        .filter(|t| !t.is_empty())
                        .map(str::to_owned)
                };
                if let Some(folded) =
                    fold_delivered_spans(&fold_source, anchor, &history, &session, &read, now())
                {
                    let t = tokens(&folded.text);
                    let deps = match folded.contract.get("dependencies") {
                        Some(JsValue::Array(d)) => d.clone(),
                        _ => Vec::new(),
                    };
                    if t <= (choice.cost * (1.0 - SPAN_DEDUP_MIN_GAIN)).floor() {
                        let recalled = deps.iter().all(|dep| {
                            history.iter().any(|old| {
                                old.get("id") == dep.get("id")
                                    && old.get("recalledSha") == dep.get("textSha")
                            })
                        });
                        offer(
                            &mut choice,
                            folded.text.clone(),
                            "spans",
                            Some(folded.base.clone()),
                            recalled,
                        );
                    }
                    if choice.mode == "spans" {
                        let expires = number(folded.contract.get("expiresAt")).unwrap_or(f64::NAN);
                        if hold_targets(home, &session, &deps, expires, now) {
                            span = Some(folded.contract.clone());
                            canonical = Some(fold_source.clone());
                        } else {
                            choice.cost = tokens(&fold_source);
                            choice.text = fold_source;
                            choice.mode = "full";
                            choice.base = None;
                            choice.score = expected_cost(scope, "full", choice.cost, 0.0, false);
                        }
                    }
                }
            }
        }
    }
    let expands = matches!(kind.as_str(), "SEARCH" | "NPM" | "TYPESCRIPT" | "ANGULAR");
    if expands
        && choice.mode == "full"
        && !minimal
        && mode_env != Some("reduce")
        && choice.cost >= raw_tokens
    {
        if let Some((stdout, stderr)) =
            minimal_delivery(result, execution, choice.cost).map_err(io)?
        {
            let t = tokens(&stdout) + tokens(&stderr);
            if t <= choice.cost {
                return Ok(object(vec![
                    (
                        "text",
                        Some(JsValue::String(join_streams(&stdout, &stderr))),
                    ),
                    ("mode", Some(JsValue::String("raw".into()))),
                    ("budget", num(budget)),
                    ("fullTokens", num(full_tokens)),
                    ("cost", num(t)),
                    ("rawStreams", Some(streams_json(&stdout, &stderr))),
                    ("engine", decision_for(scope, "raw", raw_tokens, t)),
                ]));
            }
        }
    }
    let engine = decision_for(scope, choice.mode, raw_tokens, choice.score);
    let streams = (choice.mode == "raw").then_some(raw_streams).flatten();
    let mut m = base_fields(choice.text, choice.mode, choice.base, choice.cost);
    m.push(("span", span));
    m.push(("canonical", canonical.map(JsValue::String)));
    m.push(("engine", engine));
    m.push(("rawStreams", streams.map(|(o, e)| streams_json(&o, &e))));
    Ok(object(m))
}

fn write_json(file: &Path, value: &JsValue, now: f64) -> std::io::Result<()> {
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temp = PathBuf::from(format!(
        "{}.{}.{}.tmp",
        file.display(),
        std::process::id(),
        number_to_string(now)
    ));
    std::fs::write(&temp, stringify(value, "  ") + "\n")?;
    std::fs::rename(&temp, file)
}

/// `{...object, key: value}` on a parsed object: an existing member keeps its position.
fn with(mut object: JsValue, key: &str, value: Option<JsValue>) -> JsValue {
    if let JsValue::Object(members) = &mut object {
        match (members.iter().position(|(k, _)| k == key), value) {
            (Some(i), Some(v)) => members[i].1 = v,
            (Some(i), None) => {
                members.remove(i);
            }
            (None, Some(v)) => members.push((key.to_owned(), v)),
            (None, None) => {}
        }
    }
    object
}

fn other(e: String) -> std::io::Error {
    std::io::Error::other(e)
}

/// `SessionStateStore.deliver(result, execution, store)`: choose the delivery, then commit the
/// canonical result, the observation and the Adaptive feedback under the session lock, before the
/// handle is exposed to any concurrent command. Returns the delivered result.
/// `recordSimulation(result, execution, store)` (`src/core/context/observation.ts`), for
/// `mana run --observe`: one independent observation is simulated and stored in `reduced.json`;
/// nothing is presented, leased as a span or learned as a delivery.
pub fn record_simulation(
    home: &Path,
    result: &JsValue,
    execution: &JsValue,
    env: &DeliveryEnv,
    process_consumer: &str,
    now: &dyn Fn() -> f64,
    reduced_path: &Path,
) -> std::io::Result<JsValue> {
    use sha2::{Digest, Sha256};
    let anchor = make_anchor(result, execution, env, process_consumer, now())?;
    let choice =
        choose_delivery(result, execution, &anchor, &[], "", home, env, now).map_err(other)?;
    let candidate_tokens = if truthy(choice.get("rawStreams")) {
        choice.get("cost").cloned().unwrap_or(JsValue::Null)
    } else {
        let origin_client =
            execution.get("captureOrigin") == Some(&JsValue::String("client".into()));
        let text = format!(
            "{}{}",
            js_string(choice.get("text")),
            if origin_client { "" } else { "\n" }
        );
        JsValue::Number(tokens(&text))
    };
    let raw = result
        .get("rawTokenEstimate")
        .cloned()
        .unwrap_or(JsValue::Null);
    let text = string(result.get("text")).unwrap_or("");
    let mut recorded = result.clone();
    recorded.set(
        "simulation",
        JsValue::Object(vec![
            (
                "mode".into(),
                choice.get("mode").cloned().unwrap_or(JsValue::Null),
            ),
            ("candidateTokens".into(), candidate_tokens),
            ("rawTokens".into(), raw.clone()),
        ]),
    );
    recorded.set(
        "delivery",
        JsValue::Object(vec![
            ("mode".into(), JsValue::String("raw".into())),
            ("tokens".into(), raw),
            ("headerTokens".into(), JsValue::Number(0.0)),
            (
                "fullTokens".into(),
                result
                    .get("returnedTokenEstimate")
                    .cloned()
                    .unwrap_or(JsValue::Null),
            ),
            (
                "budget".into(),
                choice.get("budget").cloned().unwrap_or(JsValue::Null),
            ),
            (
                "rawSha256".into(),
                anchor.get("raw").cloned().unwrap_or(JsValue::Null),
            ),
            (
                "canonicalSha256".into(),
                JsValue::String(format!("{:x}", Sha256::digest(text.as_bytes()))),
            ),
        ]),
    );
    crate::execute::write_json(&reduced_path.to_string_lossy(), &recorded)?;
    Ok(recorded)
}

pub fn deliver(
    home: &Path,
    result: &JsValue,
    execution: &JsValue,
    env: &DeliveryEnv,
    process_consumer: &str,
    now: &dyn Fn() -> f64,
) -> std::io::Result<JsValue> {
    use crate::session_state::{recall_history, Ledger};
    let session = js_string(result.get("sessionId"));
    let result_id = js_string(result.get("resultId"));
    let ledger = Ledger::new(home, &session);
    let identity = make_anchor(result, execution, env, process_consumer, now())?;
    let snapshot = ledger.read()?;
    let observations = |state: &crate::session_state::Stored| match state.get("observations") {
        Some(JsValue::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    let generation_of = |state: &crate::session_state::Stored| match state.get("generation") {
        None | Some(JsValue::Null) => JsValue::Number(0.0),
        Some(g) => g.clone(),
    };
    let goal_of =
        |state: &crate::session_state::Stored| string(state.get("goal")).unwrap_or("").to_owned();
    let mut anchor = with(identity, "generation", Some(generation_of(&snapshot)));
    let initial = choose_delivery(
        result,
        execution,
        &anchor,
        &observations(&snapshot),
        &goal_of(&snapshot),
        home,
        env,
        now,
    )
    .map_err(other)?;
    ledger.locked(|l| {
        let state = l.read()?;
        let history = observations(&state);
        anchor = with(anchor.clone(), "generation", Some(generation_of(&state)));
        let first_id = |h: &[JsValue]| h.first().and_then(|a| a.get("id")).cloned();
        let span_ok = match initial.get("span") {
            Some(span) => {
                crate::span_contract::targets_still_presented(span, &history, &anchor, now())
            }
            None => true,
        };
        let unchanged = snapshot.get("generation") == state.get("generation")
            && snapshot.get("goal") == state.get("goal")
            && snapshot.get("recallRevision") == state.get("recallRevision")
            && first_id(&observations(&snapshot)) == first_id(&history)
            && span_ok;
        let chosen = if unchanged {
            initial.clone()
        } else {
            choose_delivery(
                result,
                execution,
                &anchor,
                &history,
                &goal_of(&state),
                home,
                env,
                now,
            )
            .map_err(other)?
        };
        let kind = js_string(result.get("kind"));
        let build = if kind == "MAVEN" {
            Some(JsValue::Object(vec![
                (
                    "status".into(),
                    result.get("status").cloned().unwrap_or(JsValue::Null),
                ),
                (
                    "resultId".into(),
                    result.get("resultId").cloned().unwrap_or(JsValue::Null),
                ),
                (
                    "updatedAt".into(),
                    execution
                        .get("finishedAt")
                        .cloned()
                        .unwrap_or(JsValue::Null),
                ),
            ]))
            .map(|b| match (b, execution.get("finishedAt")) {
                // `updatedAt: execution.finishedAt` is dropped by JSON.stringify when undefined.
                (JsValue::Object(mut m), None) => {
                    m.pop();
                    JsValue::Object(m)
                }
                (b, _) => b,
            })
        } else {
            state.get("lastBuild").cloned()
        };
        let or_null = |v: Option<&JsValue>| v.cloned().unwrap_or(JsValue::Null);
        let signature = sha(&stringify(
            &JsValue::Array(vec![
                or_null(anchor.get("consumer")),
                or_null(anchor.get("generation")),
                or_null(state.get("goal")),
                or_null(build.as_ref().and_then(|b| b.get("status"))),
                or_null(state.get("changedFiles")),
            ]),
            "",
        ));
        let raw_streams = chosen.get("rawStreams").cloned();
        let chosen_text = string(chosen.get("text")).unwrap_or("").to_owned();
        let chosen_cost = number(chosen.get("cost")).unwrap_or(f64::NAN);
        let mode = js_string(chosen.get("mode"));
        let header = if raw_streams.is_none()
            && state.get("deliveredState").and_then(|v| string(Some(v))) != Some(signature.as_str())
        {
            let mut parts = Vec::new();
            if truthy(state.get("goal")) {
                parts.push(format!("goal={}", js_string(state.get("goal"))));
            }
            if let Some(b) = build.as_ref().filter(|_| kind != "MAVEN") {
                if truthy(Some(b)) {
                    parts.push(format!(
                        "last_build={} result={}",
                        js_string(b.get("status")),
                        js_string(b.get("resultId"))
                    ));
                }
            }
            parts.join("\n")
        } else {
            String::new()
        };
        let text = if header.is_empty() {
            chosen_text.clone()
        } else {
            format!("{header}\n{chosen_text}")
        };
        let tokens = if header.is_empty() {
            chosen_cost
        } else {
            crate::tokens(&text) as f64
        };
        let engine = chosen.get("engine").cloned().map(|e| {
            let net = number(e.get("estimatedNet")).unwrap_or(f64::NAN) - (tokens - chosen_cost);
            with(e, "estimatedNet", Some(JsValue::Number(net)))
        });
        let result_text = string(result.get("text")).unwrap_or("").to_owned();
        let canonical = match chosen.get("canonical") {
            Some(JsValue::String(c)) => c.clone(),
            _ if mode == "full" => chosen_text.clone(),
            _ => result_text,
        };
        let canonical_sha = sha(&canonical);
        let integrity = result.get("integrity");
        let preserved = truthy(integrity).then(|| {
            JsValue::Bool(preserves_integrity(
                string(result.get("text")).unwrap_or(""),
                integrity,
                &text,
            ))
        });
        let full_tokens = chosen.get("fullTokens").cloned();
        let delivery = object(vec![
            (
                "canonicalSha256",
                Some(JsValue::String(canonical_sha.clone())),
            ),
            ("mode", Some(JsValue::String(mode.clone()))),
            ("engine", engine.clone()),
            ("span", chosen.get("span").cloned()),
            ("rawSha256", anchor.get("raw").cloned()),
            ("base", chosen.get("base").cloned()),
            ("budget", chosen.get("budget").cloned()),
            ("tokens", Some(JsValue::Number(tokens))),
            ("headerTokens", Some(JsValue::Number(tokens - chosen_cost))),
            ("fullTokens", full_tokens),
            ("representationPreserved", preserved),
        ]);
        let reduced = with(
            with(
                result.clone(),
                "text",
                Some(JsValue::String(canonical.clone())),
            ),
            "delivery",
            Some(delivery.clone()),
        );
        let paths = result_paths(home, &session, &result_id);
        write_json(&paths.reduced, &reduced, now())?;
        let mut next = state.clone();
        next.set("lastBuild", build);
        if raw_streams.is_none() {
            next.set("deliveredState", Some(JsValue::String(signature)));
        } else {
            next.set("deliveredState", state.get("deliveredState").cloned());
        }
        next.set(
            "recallHistory",
            Some(recall_history(&state, history.get(127), now())?),
        );
        let bump = if kind == "MAVEN" { 1.0 } else { 0.0 };
        next.set("revision", Some(JsValue::Number(state.revision() + bump)));
        let text_sha = if chosen_text == canonical {
            canonical_sha
        } else {
            sha(&chosen_text)
        };
        let observation = with(
            with(
                with(
                    anchor.clone(),
                    "presented",
                    Some(JsValue::Bool(mode != "raw")),
                ),
                "mode",
                Some(JsValue::String(mode.clone())),
            ),
            "textSha",
            Some(JsValue::String(text_sha)),
        );
        let mut observations: Vec<JsValue> = vec![observation];
        observations.extend(history.iter().cloned());
        observations.truncate(128);
        next.set("observations", Some(JsValue::Array(observations)));
        l.write(&next)?;
        if let Some(engine) = &engine {
            let encoded = if string(execution.get("source")) == Some("mcp") {
                stringify(
                    &JsValue::Object(vec![(
                        "content".into(),
                        JsValue::Array(vec![JsValue::Object(vec![
                            ("type".into(), JsValue::String("text".into())),
                            ("text".into(), JsValue::String(text.clone())),
                        ])]),
                    )]),
                    "",
                )
            } else if raw_streams.is_some() {
                text.clone()
            } else {
                format!("{text}\n")
            };
            let envelope = (crate::tokens(&encoded) as f64 - tokens).max(0.0);
            crate::engine_cost::record_engine_cost(
                home,
                Some(engine),
                &format!("{session}/{result_id}"),
                crate::engine_cost::Event::Delivery {
                    raw: number(result.get("rawTokenEstimate")).unwrap_or(f64::NAN),
                    delivered: tokens,
                    envelope,
                },
                now(),
            );
        }
        let lossy = if mode == "raw" || mode == "table" {
            JsValue::Bool(false)
        } else if truthy(result.get("lossy")) {
            result.get("lossy").cloned().unwrap_or(JsValue::Bool(true))
        } else {
            JsValue::Bool(mode != "full")
        };
        let mut out = with(result.clone(), "text", Some(JsValue::String(text)));
        out = with(out, "rawStreams", raw_streams);
        out = with(out, "returnedTokenEstimate", Some(JsValue::Number(tokens)));
        out = with(out, "delivery", Some(delivery));
        Ok(with(out, "lossy", Some(lossy)))
    })
}

/// Span pointer lifetime, re-exported for callers that hold targets themselves.
pub const SPAN_TTL_MS: f64 = SPAN_REFERENCE_TTL_MS;

fn env_of(v: Option<&JsValue>) -> DeliveryEnv {
    let get = |k: &str| v.and_then(|e| string(e.get(k))).map(str::to_owned);
    DeliveryEnv {
        budget: get("MANA_CONTEXT_BUDGET"),
        mode: get("MANA_CONTEXT_MODE"),
        feedback: get("MANA_ENGINE_FEEDBACK"),
        context_id: get("MANA_CONTEXT_ID")
            .or_else(|| get("CODEX_THREAD_ID"))
            .or_else(|| get("CLAUDE_CODE_SESSION_ID")),
    }
}

fn answer(req: &JsValue) -> JsValue {
    let reply = |k: &str, v: JsValue| JsValue::Object(vec![(k.into(), v)]);
    let now_value = number(req.get("now")).unwrap_or(0.0);
    let now = move || now_value;
    let env = env_of(req.get("env"));
    let null = JsValue::Null;
    match string(req.get("op")) {
        Some("anchor") => match make_anchor(
            req.get("result").unwrap_or(&null),
            req.get("execution").unwrap_or(&null),
            &env,
            string(req.get("processConsumer")).unwrap_or(""),
            now_value,
        ) {
            Ok(a) => reply("ok", a),
            Err(e) => reply("error", JsValue::String(e.to_string())),
        },
        Some("choose") => {
            let history = match req.get("history") {
                Some(JsValue::Array(h)) => h.clone(),
                _ => Vec::new(),
            };
            match choose_delivery(
                req.get("result").unwrap_or(&null),
                req.get("execution").unwrap_or(&null),
                req.get("anchor").unwrap_or(&null),
                &history,
                string(req.get("goal")).unwrap_or(""),
                Path::new(string(req.get("home")).unwrap_or("")),
                &env,
                &now,
            ) {
                Ok(d) => reply("ok", d),
                Err(e) => reply("error", JsValue::String(e)),
            }
        }
        Some("deliver") => match deliver(
            Path::new(string(req.get("home")).unwrap_or("")),
            req.get("result").unwrap_or(&null),
            req.get("execution").unwrap_or(&null),
            &env,
            string(req.get("processConsumer")).unwrap_or(""),
            &now,
        ) {
            Ok(d) => reply("ok", d),
            Err(e) => reply("error", JsValue::String(e.to_string())),
        },
        Some("number") => reply(
            "value",
            JsValue::Number(js_number(string(req.get("text")).unwrap_or(""))),
        ),
        _ => reply("error", JsValue::String("unknown request".into())),
    }
}

/// `mana internal delivery`: one JSON request per line (`anchor`, `choose`, `number`), with the
/// environment as `env` and the clock as `now`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let reply = match js_json::parse(&line) {
            Ok(req) => answer(&req),
            Err(e) => JsValue::Object(vec![("error".into(), JsValue::String(e.0))]),
        };
        out.write_all(stringify(&reply, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn number_reads_like_javascript() {
        assert_eq!(js_number(""), 0.0);
        assert_eq!(js_number(" 768 "), 768.0);
        assert_eq!(js_number("0x40"), 64.0);
        assert_eq!(js_number("1e3"), 1000.0);
        assert_eq!(js_number(".5"), 0.5);
        assert_eq!(js_number("5."), 5.0);
        assert!(js_number("12px").is_nan());
        assert!(js_number("inf").is_nan());
        assert_eq!(js_number("-Infinity"), f64::NEG_INFINITY);
    }

    #[test]
    fn normalize_strips_maven_prefix() {
        assert_eq!(normalize("  [ERROR] boom  "), "boom");
        assert_eq!(normalize("[INFO] x"), "[INFO] x");
    }
}
