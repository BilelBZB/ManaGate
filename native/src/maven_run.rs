//! Maven in the native `mana run`, twin of `isMaven`/`prepareMaven` (`src/strategies/maven.ts`),
//! `reportFiles`/`collectReports`/`causeLines` (`src/reducers/maven/reports.ts`) and the
//! TypeScript renderer of `reduceMaven` (`src/reducers/maven/reducer.ts`, the default when neither
//! `MANA_RENDERER` nor `MANA_MAVEN_RENDERER` asks for `native`) (R6, lot L2).
//!
//! Sequence, as in `executeManaCommand`: `-B` is prepended unless batch mode is already asked;
//! the Surefire/Failsafe report files are inventoried **before** the build (identity stamps);
//! after the build, a report whose stamp did not change is stale; each fresh report is read once,
//! hashed, decoded as strict UTF-8 (a leading BOM dropped, as `TextDecoder` does), refused when it
//! is linked, changed while read, larger than 16 MiB or declares a DOCTYPE, then projected with the
//! redacted Surefire projection of `maven/xml.rs`; the archive `reports/N.json` and
//! `reports/index.json` is written with the same bytes, hence the same digests, as TypeScript.
//!
//! JavaScript semantics kept: reports in `localeCompare` order of their absolute paths
//! ([`crate::collate`]), multiline `^…$` searches walk the ECMAScript line starts, `\s`, `\b` and
//! `/i` without `u` through [`crate::js_regex`], `Set`/`Map` insertion order.
//!
//! Identity stamps: Node stamps `dev/ino/size/mtimeNs/ctimeNs`; only their equality before and
//! after the build matters, so on Windows the stamp is `size/mtime/creation` (Rust's standard
//! library exposes no file index there). Verified on Windows by Codex.
//!
//! Contract: `benchmarks/native/run-parity.mjs` (fake `mvn` copying fixture reports).

use crate::collate::locale_compare;
use crate::js_json::{self, JsValue};
use crate::js_regex::{self, split_lines};
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// `isMaven`: last path segment is `mvn`, `mvnw` or `mvnd`, optionally `.cmd`/`.exe`/`.bat`, any case.
pub fn is_maven(executable: &str) -> bool {
    let name = executable.rsplit(['/', '\\']).next().unwrap_or("");
    let lower = name.to_ascii_lowercase();
    let stem = [".cmd", ".exe", ".bat"]
        .iter()
        .find_map(|e| lower.strip_suffix(e))
        .unwrap_or(&lower);
    // `/i` without `u`: only ASCII letters fold, and `to_ascii_lowercase` changes nothing else.
    matches!(stem, "mvn" | "mvnw" | "mvnd")
}

/// `prepareMaven`: `-B` first unless `-B` or `--batch-mode` is present.
pub fn prepare_args(args: &[String]) -> Vec<String> {
    if args.iter().any(|a| a == "-B" || a == "--batch-mode") {
        return args.to_vec();
    }
    std::iter::once("-B".to_owned())
        .chain(args.iter().cloned())
        .collect()
}

/// Whether the opt-in native renderer is selected (`MANA_RENDERER ?? MANA_MAVEN_RENDERER`).
pub fn native_renderer_requested() -> bool {
    let chosen = std::env::var("MANA_RENDERER")
        .ok()
        .or_else(|| std::env::var("MANA_MAVEN_RENDERER").ok());
    chosen.as_deref() == Some("native")
}

// ---------------------------------------------------------------------------------------------
// reportFiles
// ---------------------------------------------------------------------------------------------

/// `FileMark`: identity stamp and size.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    stamp: String,
    size: u64,
}

fn mark(meta: &fs::Metadata) -> Mark {
    let nanos = |t: io::Result<std::time::SystemTime>| {
        t.ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos())
    };
    #[cfg(unix)]
    let stamp = {
        use std::os::unix::fs::MetadataExt;
        format!(
            "{}/{}/{}/{}/{}",
            meta.dev(),
            meta.ino(),
            meta.size(),
            i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec()),
            i128::from(meta.ctime()) * 1_000_000_000 + i128::from(meta.ctime_nsec())
        )
    };
    #[cfg(not(unix))]
    let stamp = format!(
        "{}/{}/{}",
        meta.len(),
        nanos(meta.modified()),
        nanos(meta.created())
    );
    let _ = nanos;
    Mark {
        stamp,
        size: meta.len(),
    }
}

/// Result of `reportFiles(root)`.
#[derive(Debug, Clone, Default)]
pub struct Scan {
    files: Vec<(PathBuf, Mark)>,
    unreadable: usize,
}

/// `reportFiles(root)`: report XML under `target/{surefire,failsafe}-reports`, linked and generated
/// trees ignored, depth 24, at most 4096 files (beyond: none, one unreadable).
pub fn report_files(root: &Path) -> Scan {
    let mut scan = Scan::default();
    let mut overflow = false;
    fn entries(dir: &Path, scan: &mut Scan) -> Vec<fs::DirEntry> {
        match crate::runtime::node_readdir(dir) {
            Ok(list) => list,
            Err(e) => {
                if e.kind() != io::ErrorKind::NotFound {
                    scan.unreadable += 1;
                }
                Vec::new()
            }
        }
    }
    fn walk(dir: &Path, depth: usize, scan: &mut Scan, overflow: &mut bool) {
        for entry in entries(dir, scan) {
            if *overflow {
                return;
            }
            let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_dir
                || name.starts_with('.')
                || matches!(
                    name.as_str(),
                    "node_modules" | "dist" | "build" | "out" | "coverage"
                )
            {
                continue;
            }
            let full = dir.join(&name);
            if name != "target" {
                if depth < 24 {
                    walk(&full, depth + 1, scan, overflow);
                } else {
                    scan.unreadable += 1;
                }
                continue;
            }
            for report_dir in entries(&full, scan) {
                let rname = report_dir.file_name().to_string_lossy().into_owned();
                if !report_dir.file_type().is_ok_and(|t| t.is_dir())
                    || !matches!(rname.as_str(), "surefire-reports" | "failsafe-reports")
                {
                    continue;
                }
                let folder = full.join(&rname);
                for file in entries(&folder, scan) {
                    let fname = file.file_name().to_string_lossy().into_owned();
                    let lower = fname.to_ascii_lowercase();
                    if !file.file_type().is_ok_and(|t| t.is_file())
                        || !(lower.starts_with("test-") && lower.ends_with(".xml"))
                        // `/^TEST-.*\.xml$/i`: `.` stops at the ECMAScript line terminators.
                        || fname.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
                    {
                        continue;
                    }
                    if scan.files.len() >= 4096 {
                        *overflow = true;
                        scan.unreadable += 1;
                        scan.files.clear();
                        return;
                    }
                    let path = folder.join(&fname);
                    match fs::symlink_metadata(&path) {
                        Ok(m) => scan.files.push((path, mark(&m))),
                        Err(_) => scan.unreadable += 1,
                    }
                }
            }
        }
    }
    walk(root, 0, &mut scan, &mut overflow);
    scan
}

// ---------------------------------------------------------------------------------------------
// collectReports
// ---------------------------------------------------------------------------------------------

/// One failed or errored test case.
#[derive(Debug, Clone)]
pub struct FailedCase {
    id: String,
    kind: String,
    message: String,
    detail: String,
}

/// One `reports/index.json` row.
#[derive(Debug, Clone)]
struct IndexRow {
    number: usize,
    source: String,
    captured: bool,
    xml_sha256: Option<String>,
    sha256: Option<String>,
}

impl IndexRow {
    fn to_js(&self) -> JsValue {
        let s = |v: &str| JsValue::String(v.to_owned());
        let mut m = vec![
            ("number".to_owned(), JsValue::Number(self.number as f64)),
            ("source".to_owned(), s(&self.source)),
            (
                "state".to_owned(),
                s(if self.captured {
                    "captured"
                } else {
                    "unusable"
                }),
            ),
        ];
        if let Some(x) = &self.xml_sha256 {
            m.push(("xmlSha256".to_owned(), s(x)));
        }
        if let Some(x) = &self.sha256 {
            m.push(("sha256".to_owned(), s(x)));
        }
        JsValue::Object(m)
    }
}

/// `collectReports` result.
#[derive(Debug, Clone, Default)]
pub struct Evidence {
    tests: u64,
    failures: u64,
    errors: u64,
    skipped: u64,
    failed: Vec<FailedCase>,
    stale: usize,
    valid: usize,
    invalid: usize,
    partial: usize,
    unreadable: usize,
    index: Vec<IndexRow>,
    index_hash: Option<String>,
}

fn num(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(Value::as_u64).unwrap_or(0)
}
fn text(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or("").to_owned()
}

/// A projected suite in the canonical member order of `canonicalSuites`.
fn suite_js(s: &Value) -> JsValue {
    let cases = s
        .get("cases")
        .and_then(Value::as_array)
        .map(|cases| {
            cases
                .iter()
                .map(|c| {
                    JsValue::Object(
                        ["id", "outcome", "type", "message", "detail"]
                            .iter()
                            .map(|k| ((*k).to_owned(), JsValue::String(text(c, k))))
                            .collect(),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    JsValue::Object(vec![
        ("tests".to_owned(), JsValue::Number(num(s, "tests") as f64)),
        (
            "failures".to_owned(),
            JsValue::Number(num(s, "failures") as f64),
        ),
        (
            "errors".to_owned(),
            JsValue::Number(num(s, "errors") as f64),
        ),
        (
            "skipped".to_owned(),
            JsValue::Number(num(s, "skipped") as f64),
        ),
        ("cases".to_owned(), JsValue::Array(cases)),
        (
            "partial".to_owned(),
            JsValue::Bool(s.get("partial").and_then(Value::as_bool).unwrap_or(false)),
        ),
    ])
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn write_private(path: &Path, data: &str) -> io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(data.as_bytes())
}

/// Read, check and project one fresh report: `(xmlSha256, suites)`; `Err(hash)` when unusable.
fn read_report(cwd: &Path, file: &Path, m: &Mark) -> Result<(String, Vec<Value>), Option<String>> {
    if m.size > 16 * 1024 * 1024 {
        return Err(None);
    }
    let actual = fs::canonicalize(file).map_err(|_| None)?;
    let rel = file.strip_prefix(cwd).map_err(|_| None)?;
    let expected = fs::canonicalize(cwd).map_err(|_| None)?.join(rel);
    if actual != expected {
        return Err(None);
    }
    let bytes = fs::read(file).map_err(|_| None)?;
    let hash = sha256_hex(&bytes);
    let fail = || Err(Some(hash.clone()));
    let Ok(xml) = std::str::from_utf8(&bytes) else {
        return fail();
    };
    let xml = xml.strip_prefix('\u{feff}').unwrap_or(xml);
    let now = fs::symlink_metadata(file).map(|meta| mark(&meta));
    if now.as_ref().ok() != Some(m)
        || xml
            .as_bytes()
            .windows(9)
            .any(|w| w.eq_ignore_ascii_case(b"<!DOCTYPE"))
    {
        return fail();
    }
    match crate::maven::xml_project(xml) {
        Some(suites) if !suites.is_empty() => Ok((hash, suites)),
        _ => fail(),
    }
}

/// `path.relative(cwd, file)` with `/` separators, for a file found under `cwd`.
fn relative(cwd: &Path, file: &Path) -> String {
    file.strip_prefix(cwd)
        .map(|r| {
            r.iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default()
}

/// `collectReports(execution, before)` on the TypeScript path (no native worker).
pub fn collect_reports(
    cwd: &Path,
    results_dir: &Path,
    before: &Scan,
    client: bool,
) -> io::Result<Evidence> {
    // A client-reported observation names no report: its build state is not certified here.
    let scan = if client {
        Scan::default()
    } else {
        report_files(cwd)
    };
    let mut ev = Evidence {
        unreadable: scan.unreadable + before.unreadable,
        ..Evidence::default()
    };
    let previous: std::collections::HashMap<&PathBuf, &Mark> =
        before.files.iter().map(|(p, m)| (p, m)).collect();
    let mut files: Vec<&(PathBuf, Mark)> = scan.files.iter().collect();
    files.sort_by(|a, b| locale_compare(&a.0.to_string_lossy(), &b.0.to_string_lossy()));
    let mut projected = 0usize;
    let mut pending: Vec<(usize, String)> = Vec::new();
    for (file, m) in files {
        let unchanged = previous.get(file).is_some_and(|b| b.stamp == m.stamp);
        if unchanged {
            ev.stale += 1;
            continue;
        }
        let number = ev.index.len() + 1;
        let source = crate::filters::redact(&relative(cwd, file));
        match read_report(cwd, file, m) {
            Err(xml_sha256) => {
                ev.invalid += 1;
                ev.index.push(IndexRow {
                    number,
                    source,
                    captured: false,
                    xml_sha256,
                    sha256: None,
                });
            }
            Ok((xml_sha256, suites)) => {
                let canonical: Vec<JsValue> = suites.iter().map(suite_js).collect();
                let suites_js = JsValue::Array(canonical);
                projected += js_json::stringify(&suites_js, "").len();
                if projected > 8 * 1024 * 1024 {
                    return Ok(Evidence {
                        stale: ev.stale,
                        invalid: ev.invalid,
                        unreadable: ev.unreadable + 1,
                        ..Evidence::default()
                    });
                }
                let data = js_json::stringify(
                    &JsValue::Object(vec![
                        ("source".to_owned(), JsValue::String(source.clone())),
                        ("xmlSha256".to_owned(), JsValue::String(xml_sha256.clone())),
                        ("suites".to_owned(), suites_js),
                    ]),
                    "",
                ) + "\n";
                let sha256 = sha256_hex(data.as_bytes());
                pending.push((number, data));
                ev.index.push(IndexRow {
                    number,
                    source,
                    captured: true,
                    xml_sha256: Some(xml_sha256),
                    sha256: Some(sha256),
                });
                ev.valid += 1;
                for s in &suites {
                    if s.get("partial").and_then(Value::as_bool) == Some(true) {
                        ev.partial += 1;
                    }
                    ev.tests += num(s, "tests");
                    ev.failures += num(s, "failures");
                    ev.errors += num(s, "errors");
                    ev.skipped += num(s, "skipped");
                    for c in s
                        .get("cases")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                    {
                        if matches!(text(c, "outcome").as_str(), "failure" | "error") {
                            ev.failed.push(FailedCase {
                                id: text(c, "id"),
                                kind: text(c, "type"),
                                message: text(c, "message"),
                                detail: text(c, "detail"),
                            });
                        }
                    }
                }
            }
        }
    }
    if !ev.index.is_empty() {
        let archive = results_dir.join("reports");
        fs::create_dir_all(&archive)?;
        for (number, data) in &pending {
            write_private(&archive.join(format!("{number}.json")), data)?;
        }
        let data = js_json::stringify(
            &JsValue::Array(ev.index.iter().map(IndexRow::to_js).collect()),
            "",
        ) + "\n";
        ev.index_hash = Some(sha256_hex(data.as_bytes()));
        write_private(&archive.join("index.json"), &data)?;
    }
    Ok(ev)
}

// ---------------------------------------------------------------------------------------------
// reduceMaven (TypeScript renderer)
// ---------------------------------------------------------------------------------------------

fn re(source: &str, ignore_case: bool) -> Regex {
    js_regex::compile(source, ignore_case).expect("maven pattern")
}

static FRAMEWORK: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"^\s*at (?:org\.(?:springframework|junit|apache\.maven)\.|java\.|jdk\.|sun\.|org\.gradle\.)",
        false,
    )
});
static AT: LazyLock<Regex> = LazyLock::new(|| re(r"^at\s", false));
static CAUSE: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"^(?:Caused by:|Suppressed:|Causé par\s*:)|\b(?:SQLSTATE|ORA-\d+)",
        true,
    )
});
static ANSI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])").expect("ansi"));
static FALLBACK_CRITICAL: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"\b(?:ERROR|ERREUR|FATAL|FAILURE|ÉCHEC|ECHEC|SQLSTATE|Exception)\b|Exception:|Caused by:|Causé par\s*:|\.java:\[?\d+",
        true,
    )
});
static BUILD_FAILURE: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"^\s*(?:\[(?:INFO|ERROR)\]\s*)?BUILD FAILURE\s*?(?:[\n\r\u2028\u2029]|$)",
        false,
    )
});
static BUILD_SUCCESS: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"^\s*(?:\[INFO\]\s*)?BUILD SUCCESS\s*?(?:[\n\r\u2028\u2029]|$)",
        false,
    )
});
static WARNING: LazyLock<Regex> = LazyLock::new(|| re(r"^\[(?:WARNING|WARN)\]", false));

/// `/…$/m.test(raw)` for a pattern anchored at a line start: try every ECMAScript line start.
/// The translated pattern ends with "a terminator or the end", which is what `\s*$` under `m`
/// accepts after backtracking.
fn multiline_test(pattern: &Regex, raw: &str) -> bool {
    js_regex::js_line_starts(raw)
        .into_iter()
        .any(|start| pattern.is_match(&raw[start..]))
}

fn trimmed_lines(detail: &str) -> Vec<&str> {
    split_lines(detail)
        .into_iter()
        .map(js_json::js_trim)
        .collect()
}

/// `causeLines`.
pub fn cause_lines(detail: &str) -> Vec<String> {
    trimmed_lines(detail)
        .into_iter()
        .filter(|s| !s.is_empty())
        .enumerate()
        .filter(|(i, s)| *i == 0 || CAUSE.is_match(s))
        .map(|(_, s)| s.to_owned())
        .collect()
}

fn useful_stack(detail: &str) -> Vec<String> {
    let frames: Vec<&str> = trimmed_lines(detail)
        .into_iter()
        .filter(|x| AT.is_match(x))
        .collect();
    let project: Vec<&str> = frames
        .iter()
        .copied()
        .filter(|s| !FRAMEWORK.is_match(s))
        .collect();
    let mut selected: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let source = if project.is_empty() {
        &frames
    } else {
        &project
    };
    for s in cause_lines(detail)
        .into_iter()
        .chain(source.iter().take(6).map(|s| (*s).to_owned()))
    {
        if seen.insert(s.clone()) {
            selected.push(s);
        }
    }
    let omitted = frames.iter().filter(|f| !seen.contains(**f)).count();
    if omitted > 0 {
        selected.push(format!("stack_frames_omitted={omitted}"));
    }
    selected
}

fn fallback(raw: &str) -> Vec<String> {
    let clean = ANSI.replace_all(raw, "");
    let lines = split_lines(&clean);
    let mut selected: Vec<&str> = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    let mut critical: HashSet<&str> = HashSet::new();
    for i in 0..lines.len() {
        let line = lines[i];
        if !FALLBACK_CRITICAL.is_match(line) || js_json::js_trim(line).is_empty() {
            continue;
        }
        critical.insert(line);
        for s in &lines[i..(i + 3).min(lines.len())] {
            if !js_json::js_trim(s).is_empty() && seen.insert(s) {
                selected.push(s);
            }
        }
    }
    let mut out = Vec::new();
    if critical.len() > 40 {
        out.push(format!("diagnostics_total={}", critical.len()));
    }
    out.extend(selected.into_iter().map(str::to_owned));
    out
}

/// Inputs of [`reduce_maven`].
pub struct MavenInput<'a> {
    /// Redacted stdout.
    pub stdout: &'a str,
    /// Redacted stderr.
    pub stderr: &'a str,
    /// Exit code.
    pub exit_code: Option<i64>,
    /// Deadline reached.
    pub timed_out: bool,
    /// Signal name.
    pub signal: Option<&'a str>,
    /// Result ID.
    pub id: &'a str,
    /// Session ID.
    pub session: &'a str,
}

/// `reduceCapturedMaven` on the TypeScript renderer path: the `ManaResult` fields.
pub fn reduce_maven(input: &MavenInput, ev: &Evidence, count: impl Fn(&str) -> usize) -> JsValue {
    let MavenInput {
        stdout,
        stderr,
        exit_code,
        timed_out,
        signal,
        id,
        session,
    } = *input;
    let joiner = if !stdout.is_empty() && !stderr.is_empty() && !stdout.ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let raw = format!("{stdout}{joiner}{stderr}");
    let incomplete = ev.invalid + ev.partial + ev.unreadable > 0;
    let build_failure = multiline_test(&BUILD_FAILURE, &raw);
    let build_success = multiline_test(&BUILD_SUCCESS, &raw);
    let build = if build_failure {
        "FAIL"
    } else if build_success {
        "PASS"
    } else {
        "UNVERIFIED"
    };
    let interrupted = timed_out || signal.is_some() || exit_code.is_none();
    let failed_count = ev.failures + ev.errors;
    let test_status = if failed_count > 0 {
        "FAIL"
    } else if ev.valid == 0 {
        "UNVERIFIED"
    } else if incomplete || interrupted {
        "PARTIAL"
    } else if ev.tests == 0 {
        "EMPTY"
    } else if ev.skipped == ev.tests {
        "SKIPPED"
    } else {
        "PASS"
    };
    let status = if interrupted {
        "UNKNOWN"
    } else if exit_code != Some(0) || build_failure || test_status == "FAIL" {
        "FAIL"
    } else if test_status == "PASS" || build == "PASS" {
        "PASS"
    } else {
        "UNKNOWN"
    };
    let exit_text = exit_code.map_or_else(|| "unknown".to_owned(), |c| c.to_string());
    let facts = format!("process_exit={exit_text} build={build} test_status={test_status}");
    let mut lines: Vec<String> = vec!["[MAVEN]".into(), status.into(), facts.clone()];
    if timed_out {
        lines.push("timed_out=true".into());
    }
    if ev.stale > 0 {
        lines.push(format!("reports_stale={}", ev.stale));
    }
    if ev.partial > 0 {
        lines.push(format!("suites_partial={}", ev.partial));
    }
    if incomplete {
        lines.push(format!(
            "reports_unusable={} directories_unreadable={}",
            ev.invalid, ev.unreadable
        ));
    }
    if let Some(sig) = signal {
        lines.push(format!("signal={sig}"));
    }
    if ev.valid > 0 {
        lines.push(format!(
            "tests={} failed={} skipped={}",
            ev.tests, failed_count, ev.skipped
        ));
    } else {
        lines.push("structured_reports=none_fresh".into());
    }
    if !ev.index.is_empty() {
        lines.push(format!(
            "reports={}; mana result report {id}",
            ev.index.len()
        ));
    }
    if status != "PASS" || ev.valid == 0 {
        lines.extend(fallback(&raw));
    }
    // `Map` of trimmed warning lines, insertion order, with their counts.
    let mut warnings: Vec<(String, usize)> = Vec::new();
    for line in trimmed_lines(&raw) {
        if WARNING.is_match(line) {
            match warnings.iter_mut().find(|(l, _)| l == line) {
                Some(slot) => slot.1 += 1,
                None => warnings.push((line.to_owned(), 1)),
            }
        }
    }
    let listed: std::collections::HashMap<String, usize> = lines
        .iter()
        .enumerate()
        .map(|(i, l)| (l.clone(), i))
        .collect();
    for (line, n) in warnings {
        let label = if n > 1 {
            format!("{line} (x{n})")
        } else {
            line.clone()
        };
        match listed.get(&line) {
            Some(&i) => lines[i] = label,
            None => lines.push(label),
        }
    }
    for (i, c) in ev.failed.iter().enumerate() {
        let details = if i < 10 {
            useful_stack(&c.detail)
        } else {
            cause_lines(&c.detail)
        };
        lines.push(c.id.clone());
        lines.push(
            [c.kind.as_str(), c.message.as_str()]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(": "),
        );
        lines.extend(details);
    }
    if ev.failed.len() > 10 {
        lines.push(format!(
            "test_details_omitted={}; mana result report {id}",
            ev.failed.len() - 10
        ));
    }
    if failed_count > ev.failed.len() as u64 {
        lines.push(format!(
            "failure_ids_unavailable={}",
            failed_count - ev.failed.len() as u64
        ));
    }
    lines.push(format!("result={id}"));
    let joined = lines
        .into_iter()
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let text = crate::filters::redact(&joined);
    let s = |v: &str| JsValue::String(v.to_owned());
    let mut integrity = vec![
        ("facts".to_owned(), s(&facts)),
        ("structured".to_owned(), JsValue::Bool(!ev.index.is_empty())),
        ("uncertain".to_owned(), JsValue::Bool(test_status != "PASS")),
    ];
    if let Some(h) = &ev.index_hash {
        integrity.push(("indexHash".to_owned(), s(h)));
    }
    integrity.push((
        "reportHashes".to_owned(),
        JsValue::Array(
            ev.index
                .iter()
                .map(|r| s(r.sha256.as_deref().unwrap_or("")))
                .collect(),
        ),
    ));
    JsValue::Object(vec![
        ("resultId".to_owned(), s(id)),
        ("sessionId".to_owned(), s(session)),
        ("kind".to_owned(), s("MAVEN")),
        ("status".to_owned(), s(status)),
        ("text".to_owned(), s(&text)),
        (
            "rawTokenEstimate".to_owned(),
            JsValue::Number(count(&raw) as f64),
        ),
        (
            "returnedTokenEstimate".to_owned(),
            JsValue::Number(count(&text) as f64),
        ),
        ("integrity".to_owned(), JsValue::Object(integrity)),
        ("lossy".to_owned(), JsValue::Bool(true)),
        ("retrievable".to_owned(), JsValue::Bool(true)),
    ])
}

/// `reduceCapturedMaven` with `MANA_RENDERER=native`: the Rust lane renderer over the same frozen evidence.
///
/// Returns `None` when the renderer output is not a valid observation, so the caller keeps the
/// TypeScript-equivalent rendering exactly as `renderNative(...).catch(() => null)` does.
pub fn reduce_maven_native(
    input: &MavenInput,
    executable: &str,
    args: &[String],
    tree_kill_failed: bool,
    ev: &Evidence,
    count: impl Fn(&str) -> usize,
) -> Option<JsValue> {
    static DAEMON: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\bmvnd(?:\.cmd|\.exe)?$").unwrap());
    let failed: Vec<Value> = ev
        .failed
        .iter()
        .map(|c| serde_json::json!({"id":c.id,"type":c.kind,"message":c.message,"detail":c.detail}))
        .collect();
    let payload = serde_json::json!({
        "id": input.id,
        "args": args,
        "daemon": DAEMON.is_match(executable),
        "stdout": input.stdout,
        "stderr": input.stderr,
        "exitCode": input.exit_code,
        "timedOut": input.timed_out,
        "signal": input.signal,
        "treeKillFailed": tree_kill_failed,
        "evidence": {
            "total": {"tests":ev.tests,"failures":ev.failures,"errors":ev.errors,"skipped":ev.skipped},
            "failed": failed,
            "stale": ev.stale,
            "invalid": ev.invalid,
            "valid": ev.valid,
            "partial": ev.partial,
            "unreadable": ev.unreadable,
            "reports": ev.index.len(),
        },
    });
    let out = crate::maven::from_bytes(payload.to_string().as_bytes()).ok()?;
    let status = out.get("status")?.as_str()?;
    let text = out.get("text")?.as_str()?;
    let facts = out.get("facts")?.as_str()?;
    let uncertain = out.get("uncertain")?.as_bool()?;
    let raw_tokens = out.get("rawTokens")?.as_u64()?;
    let sent_tokens = out.get("sentTokens")?.as_u64()?;
    if !matches!(status, "PASS" | "FAIL" | "UNKNOWN")
        || !text.ends_with(&format!("result={}", input.id))
    {
        return None;
    }
    let redacted = crate::filters::redact(text);
    let returned = if redacted == text {
        sent_tokens as f64
    } else {
        count(&redacted) as f64
    };
    let s = |v: &str| JsValue::String(v.to_owned());
    let mut integrity = vec![
        ("facts".to_owned(), s(facts)),
        ("structured".to_owned(), JsValue::Bool(!ev.index.is_empty())),
        ("uncertain".to_owned(), JsValue::Bool(uncertain)),
    ];
    if let Some(h) = &ev.index_hash {
        integrity.push(("indexHash".to_owned(), s(h)));
    }
    integrity.push((
        "reportHashes".to_owned(),
        JsValue::Array(
            ev.index
                .iter()
                .map(|r| s(r.sha256.as_deref().unwrap_or("")))
                .collect(),
        ),
    ));
    Some(JsValue::Object(vec![
        ("resultId".to_owned(), s(input.id)),
        ("sessionId".to_owned(), s(input.session)),
        ("kind".to_owned(), s("MAVEN")),
        ("status".to_owned(), s(status)),
        ("text".to_owned(), s(&redacted)),
        (
            "rawTokenEstimate".to_owned(),
            JsValue::Number(raw_tokens as f64),
        ),
        (
            "returnedTokenEstimate".to_owned(),
            JsValue::Number(returned),
        ),
        ("integrity".to_owned(), JsValue::Object(integrity)),
        ("lossy".to_owned(), JsValue::Bool(true)),
        ("retrievable".to_owned(), JsValue::Bool(true)),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maven_names_and_batch_mode() {
        assert!(is_maven("/opt/maven/bin/mvn"));
        assert!(is_maven("C:\\m\\MVNW.CMD"));
        assert!(!is_maven("mvn.sh"));
        assert_eq!(prepare_args(&["test".into()]), vec!["-B", "test"]);
        assert_eq!(prepare_args(&["--batch-mode".into()]), vec!["--batch-mode"]);
    }

    #[test]
    fn build_markers_are_multiline() {
        assert!(multiline_test(&BUILD_FAILURE, "x\n[INFO] BUILD FAILURE\n"));
        assert!(multiline_test(&BUILD_FAILURE, "x\n\n  BUILD FAILURE  "));
        assert!(!multiline_test(&BUILD_FAILURE, "x BUILD FAILURE"));
        assert!(!multiline_test(&BUILD_SUCCESS, "[INFO] BUILD SUCCESS!"));
    }
}
