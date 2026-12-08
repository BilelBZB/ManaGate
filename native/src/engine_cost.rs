//! Adaptive engine-cost feedback (R6, lot L3) — port of `src/core/context/engine-cost.ts`
//! (`engineScope`, `expectedCost`, `decisionFor`, `recordEngineCost`; `pruneEngineCosts` is
//! already native in `retention.rs`).
//!
//! Each workspace keeps `workspaces/<16 hex>/engine-cost.json`: at most 128 rows keyed
//! `<kind>:<log2 size bucket>:<cli|mcp>/<delivery mode>`, each with totals and the four most recent
//! samples. Delivery scores a candidate as its body tokens plus the mean recall and envelope cost
//! observed for that engine; one decision in eight explores (no learned penalty) to keep learning.
//!
//! Fidelity to the TypeScript file format: rows and samples are kept as parsed JavaScript objects
//! ([`JsValue`]), so unknown members survive a rewrite in place; new rows and samples use the
//! TypeScript member order; numbers are doubles; the file is `JSON.stringify(book, null, 2) + "\n"`
//! written through a temporary file and a rename, under `engine-cost.json.lock` (60 s, 5 ms).
//! Rows are sorted by `at` descending, then `key.localeCompare`: [`locale_compare`] reproduces
//! ICU root collation for the key alphabet `[A-Za-z0-9_.:/-]` (punctuation before digits before
//! letters, case ignored at the primary level, lowercase first at the tertiary level), verified by
//! fuzz in the contract.
//!
//! Known limits (only reachable through a hand-edited file or receipt): keys outside that alphabet
//! fall back to code-point order when two rows share the same `at`; a receipt member that is not a
//! string is ignored here, where TypeScript would coerce it (and, for `project`, throw); a file
//! holding a lone surrogate escape is treated as empty.
//!
//! Contract: `benchmarks/native/engine-cost-parity.mjs`.

use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, number_to_string, parse, stringify, utf16_len, JsValue};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
#[cfg(not(windows))]
use std::path::Component;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Version tag of the feedback format; any other version starts cold.
pub const ENGINE_POLICY: &str = "engine1.policy3.span1";
const CAPACITY: usize = 128;
const WINDOW: usize = 4;
const EXPLORE_PERIOD: f64 = 8.0;
const MAX_AGE_MS: f64 = 14.0 * 86_400_000.0;
const MAX_FILE: u64 = 512 * 1024;
const ENGINES: [&str; 9] = [
    "full",
    "reference",
    "delta",
    "spans",
    "unchanged",
    "table",
    "raw",
    "diagnostics",
    "pack",
];

/// Feedback in scope for one delivery decision.
#[derive(Debug, Clone, PartialEq)]
pub struct Scope {
    pub project: String,
    pub group: String,
    /// Rows of this group, as parsed.
    pub rows: Vec<JsValue>,
    pub exploring: bool,
    /// Fixed-policy ablation (`MANA_ENGINE_FEEDBACK=fixed`).
    pub fixed: bool,
}

impl Scope {
    /// The object `engineScope` resolves to, in its member order.
    pub fn to_js(&self) -> JsValue {
        let mut members = vec![
            ("project".to_owned(), JsValue::String(self.project.clone())),
            ("group".to_owned(), JsValue::String(self.group.clone())),
            ("rows".to_owned(), JsValue::Array(self.rows.clone())),
            ("exploring".to_owned(), JsValue::Bool(self.exploring)),
        ];
        if self.fixed {
            members.push(("fixed".to_owned(), JsValue::Bool(true)));
        }
        JsValue::Object(members)
    }

    /// Inverse of [`Scope::to_js`].
    pub fn from_js(v: &JsValue) -> Option<Self> {
        Some(Self {
            project: string(v.get("project"))?.to_owned(),
            group: string(v.get("group"))?.to_owned(),
            rows: match v.get("rows")? {
                JsValue::Array(rows) => rows.clone(),
                _ => return None,
            },
            exploring: v.get("exploring") == Some(&JsValue::Bool(true)),
            fixed: v.get("fixed") == Some(&JsValue::Bool(true)),
        })
    }

    fn row(&self, engine: &str) -> Option<&JsValue> {
        let key = row_key(&self.group, engine);
        self.rows
            .iter()
            .find(|r| string(r.get("key")) == Some(key.as_str()))
    }
}

/// What a delivery reports about the result being scored.
#[derive(Debug, Clone)]
pub struct ScopeInput<'a> {
    pub kind: &'a str,
    /// `result.integrity?.structured`.
    pub structured: bool,
    pub returned_tokens: f64,
    pub raw_tokens: f64,
    /// `execution.source`: `cli`, `mcp` or `internal`.
    pub source: &'a str,
    pub first_arg: Option<&'a str>,
    pub cwd: &'a Path,
    /// `MANA_CONTEXT_MODE`.
    pub mode: Option<&'a str>,
    /// `MANA_ENGINE_FEEDBACK`.
    pub feedback: Option<&'a str>,
}

/// A feedback event: a delivery (once per result) or a later recall of that result.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Event {
    Delivery {
        raw: f64,
        delivered: f64,
        envelope: f64,
    },
    Recall(f64),
}

fn string(v: Option<&JsValue>) -> Option<&str> {
    match v {
        Some(JsValue::String(s)) => Some(s),
        _ => None,
    }
}

fn row_key(group: &str, engine: &str) -> String {
    format!("{group}/{engine}")
}

/// `typeof x === "number" && Number.isSafeInteger(x) && x >= 0`.
fn natural_value(x: f64) -> bool {
    x.fract() == 0.0 && (0.0..=9_007_199_254_740_991.0).contains(&x)
}

fn natural(v: Option<&JsValue>) -> Option<f64> {
    match v {
        Some(JsValue::Number(n)) if natural_value(*n) => Some(*n),
        _ => None,
    }
}

fn valid_sample(s: &JsValue) -> bool {
    string(s.get("id")).is_some()
        && ["raw", "delivered", "recall", "envelope"]
            .iter()
            .all(|k| natural(s.get(k)).is_some())
}

fn valid_row(r: &JsValue, cutoff: f64) -> bool {
    let key_ok = string(r.get("key")).is_some_and(|k| utf16_len(k) < 160);
    let fields_ok = [
        "observations",
        "raw",
        "delivered",
        "recall",
        "envelope",
        "at",
    ]
    .iter()
    .all(|k| natural(r.get(k)).is_some());
    let recent_ok = matches!(r.get("recent"), Some(JsValue::Array(items)) if items.len() <= WINDOW && items.iter().all(valid_sample));
    key_ok
        && fields_ok
        && natural(r.get("observations")).is_some_and(|o| o > 0.0)
        && natural(r.get("at")).is_some_and(|at| at > cutoff)
        && recent_ok
}

/// `readBook`: valid, unexpired rows of a current-version book; anything else is empty.
fn read_book(file: &Path, now: f64) -> Vec<JsValue> {
    let Ok(meta) = std::fs::metadata(file) else {
        return Vec::new();
    };
    if meta.len() > MAX_FILE {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(file) else {
        return Vec::new();
    };
    let Ok(data) = parse(&String::from_utf8_lossy(&bytes)) else {
        return Vec::new();
    };
    if string(data.get("version")) != Some(ENGINE_POLICY) {
        return Vec::new();
    }
    let Some(JsValue::Array(rows)) = data.get("rows") else {
        return Vec::new();
    };
    if rows.len() > CAPACITY {
        return Vec::new();
    }
    let cutoff = now - MAX_AGE_MS;
    rows.iter()
        .filter(|r| valid_row(r, cutoff))
        .cloned()
        .collect()
}

fn file_of(home: &Path, project: &str) -> PathBuf {
    home.join("workspaces")
        .join(project)
        .join("engine-cost.json")
}

/// `path.resolve` (lexical: `.` and `..` resolved, no symlink lookup).
fn resolve(cwd: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        std::path::absolute(cwd).unwrap_or_else(|_| cwd.to_path_buf())
    }
    #[cfg(not(windows))]
    {
        let base = if cwd.is_absolute() {
            PathBuf::new()
        } else {
            std::env::current_dir().unwrap_or_default()
        };
        let mut out = PathBuf::from("/");
        for component in base.components().chain(cwd.components()) {
            match component {
                Component::ParentDir => {
                    out.pop();
                }
                Component::Normal(name) => out.push(name),
                Component::RootDir | Component::CurDir | Component::Prefix(_) => {}
            }
        }
        out
    }
}

/// `workspaceKey`: first 16 hex digits of the SHA-256 of the resolved path (lowercase on Windows).
pub fn workspace_key(cwd: &Path) -> String {
    let resolved = resolve(cwd).to_string_lossy().into_owned();
    let normalized = if cfg!(windows) {
        resolved.to_lowercase()
    } else {
        resolved
    };
    Sha256::digest(normalized.as_bytes())
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `projectKey`: the Git working tree when one encloses `cwd`, otherwise `cwd` itself.
pub fn project_key(cwd: &Path) -> String {
    let mut directory = resolve(cwd);
    loop {
        if std::fs::metadata(directory.join(".git")).is_ok_and(|m| m.is_file() || m.is_dir()) {
            return workspace_key(&directory);
        }
        match directory.parent() {
            Some(parent) if parent != directory => directory = parent.to_path_buf(),
            _ => return workspace_key(cwd),
        }
    }
}

/// `Math.floor(Math.log2(1 + raw))`, exact for integer token counts.
fn size_bucket(raw: f64) -> f64 {
    let v = 1.0 + raw;
    if v >= 1.0 && v.fract() == 0.0 && v < 9_007_199_254_740_992.0 {
        f64::from(63 - (v as u64).leading_zeros())
    } else {
        v.log2().floor()
    }
}

/// `engineScope`: feedback for this result, or `None` when Adaptive has no genuine choice.
pub fn engine_scope(home: &Path, input: &ScopeInput, now: f64) -> Option<Scope> {
    if (input.kind == "MAVEN" && input.structured)
        || (input.returned_tokens < 64.0 && input.raw_tokens < 256.0)
        || input.source == "internal"
        || matches!(input.mode, Some("reduce" | "minimal"))
        || (input.kind == "GIT" && input.first_arg == Some("status"))
    {
        return None;
    }
    let project = project_key(input.cwd);
    let group = format!(
        "{}:{}:{}",
        input.kind,
        number_to_string(size_bucket(input.raw_tokens)),
        input.source
    );
    if input.feedback == Some("fixed") {
        return Some(Scope {
            project,
            group,
            rows: Vec::new(),
            exploring: false,
            fixed: true,
        });
    }
    let prefix = format!("{group}/");
    let rows: Vec<JsValue> = read_book(&file_of(home, &project), now)
        .into_iter()
        .filter(|r| string(r.get("key")).is_some_and(|k| k.starts_with(&prefix)))
        .collect();
    let count = rows.iter().fold(0.0, |n, r| {
        n + natural(r.get("observations")).unwrap_or(0.0)
    });
    Some(Scope {
        project,
        group,
        rows,
        exploring: (count + 1.0) % EXPLORE_PERIOD == 0.0,
        fixed: false,
    })
}

fn recent(row: &JsValue) -> &[JsValue] {
    match row.get("recent") {
        Some(JsValue::Array(items)) => items,
        _ => &[],
    }
}

/// `expectedCost`: body tokens plus the learned recall and envelope cost of this engine.
pub fn expected_cost(
    scope: Option<&Scope>,
    engine: &str,
    body: f64,
    cold_penalty: f64,
    recalled: bool,
) -> f64 {
    let row = scope.and_then(|s| s.row(engine));
    let samples = row.map_or(&[][..], recent);
    if samples.is_empty() {
        let fixed = scope.is_some_and(|s| s.fixed);
        return body
            + if recalled && !fixed {
                0.0
            } else {
                cold_penalty
            };
    }
    if scope.is_some_and(|s| s.exploring) {
        return body;
    }
    let sum = samples.iter().fold(0.0, |n, r| {
        n + if recalled {
            0.0
        } else {
            natural(r.get("recall")).unwrap_or(0.0)
        } + natural(r.get("envelope")).unwrap_or(0.0)
    });
    body + sum / samples.len() as f64
}

/// JavaScript `Math.round` (ties toward +∞).
fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `decisionFor`: the attribution recorded on the immutable result.
pub fn decision_for(scope: Option<&Scope>, engine: &str, raw: f64, score: f64) -> Option<JsValue> {
    let scope = scope?;
    let observations = scope
        .row(engine)
        .and_then(|r| natural(r.get("observations")))
        .unwrap_or(0.0);
    Some(JsValue::Object(vec![
        ("project".into(), JsValue::String(scope.project.clone())),
        ("group".into(), JsValue::String(scope.group.clone())),
        ("engine".into(), JsValue::String(engine.into())),
        ("version".into(), JsValue::String(ENGINE_POLICY.into())),
        ("exploring".into(), JsValue::Bool(scope.exploring)),
        (
            "estimatedNet".into(),
            JsValue::Number(js_round(raw - score)),
        ),
        ("observations".into(), JsValue::Number(observations)),
    ]))
}

/// ICU root collation weights for the key alphabet: (primary, tertiary).
fn collation(c: char) -> Option<(u16, u8)> {
    Some(match c {
        '_' => (1, 0),
        '-' => (2, 0),
        ':' => (3, 0),
        '.' => (4, 0),
        '/' => (5, 0),
        '0'..='9' => (10 + c as u16 - '0' as u16, 0),
        'a'..='z' => (30 + c as u16 - 'a' as u16, 0),
        'A'..='Z' => (30 + c as u16 - 'A' as u16, 1),
        _ => return None,
    })
}

/// `a.localeCompare(b)` for row keys (see the module documentation for the scope).
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    let weights = |s: &str| s.chars().map(collation).collect::<Option<Vec<_>>>();
    match (weights(a), weights(b)) {
        (Some(x), Some(y)) => x
            .iter()
            .map(|w| w.0)
            .cmp(y.iter().map(|w| w.0))
            .then_with(|| x.iter().map(|w| w.1).cmp(y.iter().map(|w| w.1))),
        _ => a.cmp(b),
    }
}

fn number(row: &JsValue, key: &str) -> f64 {
    match row.get(key) {
        Some(JsValue::Number(n)) => *n,
        _ => 0.0,
    }
}

fn add(row: &mut JsValue, key: &str, amount: f64) {
    let value = number(row, key) + amount;
    row.set(key, JsValue::Number(value));
}

fn recent_mut(row: &mut JsValue) -> Option<&mut Vec<JsValue>> {
    match row {
        JsValue::Object(members) => {
            members
                .iter_mut()
                .find(|(k, _)| k == "recent")
                .and_then(|(_, v)| match v {
                    JsValue::Array(items) => Some(items),
                    _ => None,
                })
        }
        _ => None,
    }
}

/// `store.writeJson`: two-space JSON plus newline, temporary file then rename.
fn write_json(file: &Path, book: &JsValue) -> std::io::Result<()> {
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let temp = PathBuf::from(format!(
        "{}.{}.{}.tmp",
        file.display(),
        std::process::id(),
        stamp
    ));
    std::fs::write(&temp, format!("{}\n", stringify(book, "  ")))?;
    std::fs::rename(&temp, file)
}

fn valid_receipt(receipt: &JsValue) -> Option<(&str, &str, &str)> {
    let project = string(receipt.get("project"))?;
    let group = string(receipt.get("group"))?;
    let engine = string(receipt.get("engine"))?;
    let hex16 = project.len() == 16
        && project
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    // /^[\w.-]{1,48}:\d{1,2}:(cli|mcp)$/i
    let mut parts = group.rsplitn(3, ':');
    let (source, bucket, kind) = (parts.next()?, parts.next()?, parts.next()?);
    let group_ok = (1..=48).contains(&kind.len())
        && kind
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
        && (1..=2).contains(&bucket.len())
        && bucket.bytes().all(|b| b.is_ascii_digit())
        && (source.eq_ignore_ascii_case("cli") || source.eq_ignore_ascii_case("mcp"));
    (string(receipt.get("version")) == Some(ENGINE_POLICY)
        && hex16
        && group_ok
        && ENGINES.contains(&engine))
    .then_some((project, group, engine))
}

/// `recordEngineCost`: merge one event under the workspace lock. Never fails the caller.
pub fn record_engine_cost(
    home: &Path,
    receipt: Option<&JsValue>,
    id: &str,
    event: Event,
    now: f64,
) {
    let Some((project, group, engine)) = receipt.and_then(valid_receipt) else {
        return;
    };
    let values_ok = match event {
        Event::Recall(n) => natural_value(n),
        Event::Delivery {
            raw,
            delivered,
            envelope,
        } => [raw, delivered, envelope].into_iter().all(natural_value),
    };
    if !values_ok {
        return;
    }
    let file = file_of(home, project);
    let key = row_key(group, engine);
    let lock = PathBuf::from(format!("{}.lock", file.display()));
    let options = LockOptions {
        timeout: Duration::from_millis(60_000),
        retry: Duration::from_millis(5),
        ..LockOptions::default()
    };
    let _ = with_file_lock(&lock, options, || {
        let mut rows = read_book(&file, now);
        let index = match rows
            .iter()
            .position(|r| string(r.get("key")) == Some(key.as_str()))
        {
            Some(i) => i,
            None => {
                if matches!(event, Event::Recall(_)) {
                    return Ok(());
                }
                rows.push(JsValue::Object(vec![
                    ("key".into(), JsValue::String(key.clone())),
                    ("raw".into(), JsValue::Number(0.0)),
                    ("delivered".into(), JsValue::Number(0.0)),
                    ("recall".into(), JsValue::Number(0.0)),
                    ("envelope".into(), JsValue::Number(0.0)),
                    ("observations".into(), JsValue::Number(0.0)),
                    ("recent".into(), JsValue::Array(Vec::new())),
                    ("at".into(), JsValue::Number(now)),
                ]));
                rows.len() - 1
            }
        };
        let row = &mut rows[index];
        let sample = recent(row)
            .iter()
            .position(|s| string(s.get("id")) == Some(id));
        match event {
            Event::Recall(recall) => {
                add(row, "recall", recall);
                if let (Some(i), Some(items)) = (sample, recent_mut(row)) {
                    add(&mut items[i], "recall", recall);
                }
            }
            Event::Delivery {
                raw,
                delivered,
                envelope,
            } => {
                if sample.is_some() {
                    return Ok(());
                }
                add(row, "observations", 1.0);
                add(row, "raw", raw);
                add(row, "delivered", delivered);
                add(row, "envelope", envelope);
                if let Some(items) = recent_mut(row) {
                    items.insert(
                        0,
                        JsValue::Object(vec![
                            ("id".into(), JsValue::String(id.into())),
                            ("raw".into(), JsValue::Number(raw)),
                            ("delivered".into(), JsValue::Number(delivered)),
                            ("envelope".into(), JsValue::Number(envelope)),
                            ("recall".into(), JsValue::Number(0.0)),
                        ]),
                    );
                    items.truncate(WINDOW);
                }
            }
        }
        row.set("at", JsValue::Number(now));
        rows.sort_by(|a, b| {
            number(b, "at")
                .partial_cmp(&number(a, "at"))
                .unwrap_or(Ordering::Equal)
                .then_with(|| {
                    locale_compare(
                        string(a.get("key")).unwrap_or(""),
                        string(b.get("key")).unwrap_or(""),
                    )
                })
        });
        rows.truncate(CAPACITY);
        let book = JsValue::Object(vec![
            ("version".into(), JsValue::String(ENGINE_POLICY.into())),
            ("rows".into(), JsValue::Array(rows)),
        ]);
        write_json(&file, &book)
    });
}

fn answer(req: &JsValue) -> JsValue {
    let num = |k: &str| match req.get(k) {
        Some(JsValue::Number(n)) => *n,
        _ => 0.0,
    };
    let text = |k: &str| string(req.get(k));
    let scope = || match req.get("scope") {
        Some(JsValue::Null) | None => None,
        Some(v) => Scope::from_js(v),
    };
    let reply = |k: &str, v: JsValue| JsValue::Object(vec![(k.into(), v)]);
    match text("op") {
        Some("scope") => {
            let cwd = PathBuf::from(text("cwd").unwrap_or("."));
            let input = ScopeInput {
                kind: text("kind").unwrap_or(""),
                structured: req.get("structured") == Some(&JsValue::Bool(true)),
                returned_tokens: num("returned"),
                raw_tokens: num("raw"),
                source: text("source").unwrap_or(""),
                first_arg: text("arg0"),
                cwd: &cwd,
                mode: text("mode"),
                feedback: text("feedback"),
            };
            let home = PathBuf::from(text("home").unwrap_or(""));
            reply(
                "scope",
                engine_scope(&home, &input, num("now")).map_or(JsValue::Null, |s| s.to_js()),
            )
        }
        Some("cost") => reply(
            "cost",
            JsValue::Number(expected_cost(
                scope().as_ref(),
                text("engine").unwrap_or(""),
                num("body"),
                num("cold"),
                req.get("recalled") == Some(&JsValue::Bool(true)),
            )),
        ),
        Some("decision") => reply(
            "decision",
            decision_for(
                scope().as_ref(),
                text("engine").unwrap_or(""),
                num("raw"),
                num("score"),
            )
            .unwrap_or(JsValue::Null),
        ),
        Some("record") => {
            let event = match req.get("event") {
                Some(e) if e.get("recall").is_some() => Event::Recall(match e.get("recall") {
                    Some(JsValue::Number(n)) => *n,
                    _ => -1.0,
                }),
                Some(e) => {
                    let field = |k| match e.get(k) {
                        Some(JsValue::Number(n)) => *n,
                        _ => -1.0,
                    };
                    Event::Delivery {
                        raw: field("raw"),
                        delivered: field("delivered"),
                        envelope: field("envelope"),
                    }
                }
                None => Event::Recall(-1.0),
            };
            let home = PathBuf::from(text("home").unwrap_or(""));
            record_engine_cost(
                &home,
                req.get("receipt"),
                text("id").unwrap_or(""),
                event,
                num("now"),
            );
            reply("ok", JsValue::Bool(true))
        }
        Some("compare") => reply(
            "order",
            JsValue::Number(
                match locale_compare(text("a").unwrap_or(""), text("b").unwrap_or("")) {
                    Ordering::Less => -1.0,
                    Ordering::Equal => 0.0,
                    Ordering::Greater => 1.0,
                },
            ),
        ),
        Some("workspace") => reply(
            "key",
            JsValue::String(project_key(Path::new(text("cwd").unwrap_or(".")))),
        ),
        _ => reply("error", JsValue::String("unknown request".into())),
    }
}

/// `mana internal engine-cost`: one JSON request per line (`scope`, `cost`, `decision`, `record`,
/// `compare`, `workspace`), the clock passed as `now` in milliseconds.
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
    fn collation_matches_icu_root_on_key_alphabet() {
        let mut keys = vec![
            "a/x", "A/x", "a:x", "ab", "a_b", "a-b", "a.b", "a1", "aB", "Ab",
        ];
        keys.sort_by(|a, b| locale_compare(a, b));
        assert_eq!(
            keys,
            ["a_b", "a-b", "a:x", "a.b", "a/x", "A/x", "a1", "ab", "aB", "Ab"]
        );
    }

    #[test]
    fn cost_and_rounding() {
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(expected_cost(None, "full", 100.0, 20.0, false), 120.0);
        assert_eq!(expected_cost(None, "full", 100.0, 20.0, true), 100.0);
        assert_eq!(size_bucket(0.0), 0.0);
        assert_eq!(size_bucket(255.0), 8.0);
        assert_eq!(size_bucket(254.0), 7.0);
    }
}
