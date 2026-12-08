//! `mana observe <capture.json|->` in the native CLI (R6, lot L4): twin of `observe()`
//! (`src/core/execution/observe.ts`) and of the `observe` branch of `src/cli/index.ts`.
//!
//! A client shell that already ran an approved command reports its streams; Mana redacts and
//! stores them (`stdout.log`, `stderr.log`, decoded like `StringDecoder`), writes the metadata with
//! `captureOrigin: "client"`, reduces and delivers the observation with the native reducers, and
//! prints the delivered text (or the raw streams) with the reported exit code.
//!
//! The capture is checked against the zod schema of `observe.ts` before anything is written. The
//! native path hands the request to TypeScript, before writing, when the capture is invalid (the
//! TypeScript error is then the one printed), when it names a signal outside the platform's
//! `os.constants.signals` table (the Linux and Windows tables are carried here), when a timestamp uses a form whose `Date.parse` this
//! port does not reproduce, or when the reducer is one the native launcher still delegates.
//!
//! Contract: `benchmarks/native/observe-parity.mjs`.

use crate::execute::{self, Execution, ParsedCommand};
use crate::js_json::{self, JsValue};
use crate::{filters, runtime, security, stream};
use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;

/// One validated capture.
pub struct Capture {
    pub executable: String,
    pub args: Vec<String>,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i64>,
    pub timed_out: bool,
    pub started_at: String,
    pub finished_at: String,
    pub duration_ms: f64,
    pub signal: Option<String>,
}

/// zod `z.string().datetime({offset: true})` restricted to the forms whose `Date.parse` value is
/// reproduced here: `YYYY-MM-DDTHH:MM[:SS[.fraction]](Z|±HH:MM|±HHMM)`. Returns milliseconds.
fn parse_datetime(text: &str) -> Option<f64> {
    let b = text.as_bytes();
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        let s = text.get(r)?;
        s.bytes()
            .all(|c| c.is_ascii_digit())
            .then(|| s.parse().ok())?
    };
    if b.len() < 17 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' {
        return None;
    }
    let (year, month, day) = (digits(0..4)?, digits(5..7)?, digits(8..10)?);
    let (hour, minute) = (digits(11..13)?, digits(14..16)?);
    // Seconds (and a fraction) are optional in zod's time pattern.
    let (second, mut i) = if b.get(16) == Some(&b':') {
        (digits(17..19)?, 19)
    } else {
        (0, 16)
    };
    if !(1..=12).contains(&month) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let max_day = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ][month as usize - 1];
    if day < 1 || day > max_day {
        return None;
    }
    let mut millis = 0i64;
    if i == 19 && b.get(i) == Some(&b'.') {
        let start = i + 1;
        i = start;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start {
            return None;
        }
        // `Date.parse` keeps the first three fractional digits.
        let frac = &text[start..i];
        let first3: String = frac.chars().chain("000".chars()).take(3).collect();
        millis = first3.parse().ok()?;
    }
    let rest = &text[i..];
    let offset_minutes = if rest == "Z" {
        0
    } else {
        // `[+-]HH:?MM`.
        let body = rest.get(1..)?;
        let (h, m) = match body.len() {
            5 if &body[2..3] == ":" => (&body[..2], &body[3..]),
            4 => (&body[..2], &body[2..]),
            _ => return None,
        };
        if !(rest.starts_with('+') || rest.starts_with('-'))
            || !h.bytes().chain(m.bytes()).all(|c| c.is_ascii_digit())
        {
            return None;
        }
        let (h, m): (i64, i64) = (h.parse().ok()?, m.parse().ok()?);
        if h > 23 || m > 59 {
            return None;
        }
        let sign = if rest.starts_with('-') { -1 } else { 1 };
        sign * (h * 60 + m)
    };
    // Days from the civil date (proleptic Gregorian), as `Date.UTC`.
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let ms = ((days * 24 + hour) * 60 + minute - offset_minutes) * 60_000 + second * 1000 + millis;
    Some(ms as f64)
}

fn validate(v: &JsValue) -> Option<Capture> {
    let JsValue::Object(members) = v else {
        return None;
    };
    const KEYS: [&str; 9] = [
        "executable",
        "args",
        "stdout",
        "stderr",
        "exitCode",
        "timedOut",
        "signal",
        "startedAt",
        "finishedAt",
    ];
    if members.iter().any(|(k, _)| !KEYS.contains(&k.as_str())) {
        return None;
    }
    let text = |k: &str| match v.get(k) {
        Some(JsValue::String(s)) => Some(s.clone()),
        _ => None,
    };
    let executable = text("executable")?;
    let units = js_json::utf16_len(&executable);
    if !(1..=1024).contains(&units) {
        return None;
    }
    let args = match v.get("args")? {
        JsValue::Array(a) if a.len() <= 256 => a
            .iter()
            .map(|x| match x {
                JsValue::String(s) if js_json::utf16_len(s) <= 4096 => Some(s.clone()),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()?,
        _ => return None,
    };
    let exit_code = match v.get("exitCode")? {
        JsValue::Null => None,
        JsValue::Number(n) if n.fract() == 0.0 && n.is_finite() && n.abs() < 9.0e15 => {
            Some(*n as i64)
        }
        _ => return None,
    };
    let timed_out = match v.get("timedOut")? {
        JsValue::Bool(b) => *b,
        _ => return None,
    };
    // `Object.hasOwn(os.constants.signals, signal)` and no exit code; the table is the platform's.
    let signal = match v.get("signal") {
        None | Some(JsValue::Null) => None,
        Some(JsValue::String(name)) => {
            if !SIGNALS.contains(&name.as_str()) || exit_code.is_some() {
                return None;
            }
            Some(name.clone())
        }
        _ => return None,
    };
    let (started_at, finished_at) = (text("startedAt")?, text("finishedAt")?);
    let duration_ms = parse_datetime(&finished_at)? - parse_datetime(&started_at)?;
    if duration_ms < 0.0 {
        return None;
    }
    Some(Capture {
        executable,
        args,
        stdout: text("stdout")?,
        stderr: text("stderr")?,
        exit_code,
        timed_out,
        started_at,
        finished_at,
        duration_ms,
        signal,
    })
}

/// `os.constants.signals` of Node 22 on this platform; empty where it is not reproduced here (a
/// signal then sends the capture to TypeScript).
#[cfg(target_os = "linux")]
const SIGNALS: &[&str] = &[
    "SIGHUP",
    "SIGINT",
    "SIGQUIT",
    "SIGILL",
    "SIGTRAP",
    "SIGABRT",
    "SIGIOT",
    "SIGBUS",
    "SIGFPE",
    "SIGKILL",
    "SIGUSR1",
    "SIGSEGV",
    "SIGUSR2",
    "SIGPIPE",
    "SIGALRM",
    "SIGTERM",
    "SIGCHLD",
    "SIGSTKFLT",
    "SIGCONT",
    "SIGSTOP",
    "SIGTSTP",
    "SIGTTIN",
    "SIGTTOU",
    "SIGURG",
    "SIGXCPU",
    "SIGXFSZ",
    "SIGVTALRM",
    "SIGPROF",
    "SIGWINCH",
    "SIGIO",
    "SIGPOLL",
    "SIGPWR",
    "SIGSYS",
];
#[cfg(windows)]
const SIGNALS: &[&str] = &[
    "SIGHUP", "SIGINT", "SIGILL", "SIGABRT", "SIGFPE", "SIGKILL", "SIGSEGV", "SIGTERM", "SIGBREAK",
    "SIGWINCH",
];
#[cfg(not(any(target_os = "linux", windows)))]
const SIGNALS: &[&str] = &[];

fn read_input(source: &str) -> Option<String> {
    const LIMIT: u64 = 16 * 1024 * 1024;
    if source == "-" {
        let mut bytes = Vec::new();
        io::stdin()
            .lock()
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .ok()?;
        if bytes.len() as u64 > LIMIT {
            return None;
        }
        return Some(String::from_utf8_lossy(&bytes).into_owned());
    }
    let meta = fs::metadata(source).ok()?;
    if !meta.is_file() || meta.len() > LIMIT {
        return None;
    }
    Some(String::from_utf8_lossy(&fs::read(source).ok()?).into_owned())
}

/// zod v3's issues for the `capture` schema of `src/core/execution/observe.ts`, in its order.
fn capture_issues(v: &JsValue) -> Vec<JsValue> {
    use std::sync::LazyLock;
    // `z.string().datetime({ offset: true })`, zod 3.25.
    static DATETIME: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(concat!(
            r"^((\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|",
            r"\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\d|3[01])|(0[469]|11)-(0[1-9]|[12]\d|30)|(02)-(0[1-9]|1\d|2[0-8])))",
            r"T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|([+-]\d{2}:?\d{2}))$"
        ).replace(r"\d", "[0-9]").as_str())
        .expect("static pattern")
    });
    let s = |v: &str| JsValue::String(v.into());
    let n = |v: f64| JsValue::Number(v);
    let path = |p: &[JsValue]| JsValue::Array(p.to_vec());
    let received = |v: Option<&JsValue>| match v {
        None => "undefined",
        Some(JsValue::Null) => "null",
        Some(JsValue::Bool(_)) => "boolean",
        Some(JsValue::Number(_)) => "number",
        Some(JsValue::String(_)) => "string",
        Some(JsValue::Array(_)) => "array",
        Some(JsValue::Object(_)) => "object",
    };
    let invalid_type = |expected: &str, got: Option<&JsValue>, at: &[JsValue]| {
        let got = received(got);
        let message = if got == "undefined" {
            "Required".to_owned()
        } else {
            format!("Expected {expected}, received {got}")
        };
        JsValue::Object(vec![
            ("code".into(), s("invalid_type")),
            ("expected".into(), s(expected)),
            ("received".into(), s(got)),
            ("path".into(), path(at)),
            ("message".into(), s(&message)),
        ])
    };
    let size = |code: &str, bound: f64, kind: &str, at: &[JsValue]| {
        let (key, verb, unit) = match (code, kind) {
            ("too_small", "string") => ("minimum", "at least", "character(s)"),
            ("too_big", "string") => ("maximum", "at most", "character(s)"),
            (_, _) => ("maximum", "at most", "element(s)"),
        };
        let noun = if kind == "string" { "String" } else { "Array" };
        JsValue::Object(vec![
            ("code".into(), s(code)),
            (key.into(), n(bound)),
            ("type".into(), s(kind)),
            ("inclusive".into(), JsValue::Bool(true)),
            ("exact".into(), JsValue::Bool(false)),
            (
                "message".into(),
                s(&format!(
                    "{noun} must contain {verb} {} {unit}",
                    js_json::number_to_string(bound)
                )),
            ),
            ("path".into(), path(at)),
        ])
    };
    let JsValue::Object(members) = v else {
        return vec![invalid_type("object", Some(v), &[])];
    };
    let mut issues = Vec::new();
    let key = |k: &str| JsValue::String(k.into());
    let string = |issues: &mut Vec<JsValue>, k: &str, bounds: Option<(f64, f64)>| match v.get(k) {
        Some(JsValue::String(text)) => {
            let units = js_json::utf16_len(text) as f64;
            if let Some((min, max)) = bounds {
                if units < min {
                    issues.push(size("too_small", min, "string", &[key(k)]));
                } else if units > max {
                    issues.push(size("too_big", max, "string", &[key(k)]));
                }
            }
            true
        }
        other => {
            issues.push(invalid_type("string", other, &[key(k)]));
            false
        }
    };
    string(&mut issues, "executable", Some((1.0, 1024.0)));
    match v.get("args") {
        Some(JsValue::Array(items)) => {
            if items.len() > 256 {
                issues.push(size("too_big", 256.0, "array", &[key("args")]));
            }
            for (i, item) in items.iter().enumerate() {
                let at = [key("args"), n(i as f64)];
                match item {
                    JsValue::String(text) if js_json::utf16_len(text) > 4096 => {
                        issues.push(size("too_big", 4096.0, "string", &at));
                    }
                    JsValue::String(_) => {}
                    other => issues.push(invalid_type("string", Some(other), &at)),
                }
            }
        }
        other => issues.push(invalid_type("array", other, &[key("args")])),
    }
    string(&mut issues, "stdout", None);
    string(&mut issues, "stderr", None);
    match v.get("exitCode") {
        Some(JsValue::Null) => {}
        Some(JsValue::Number(x)) if x.fract() == 0.0 => {}
        Some(JsValue::Number(_)) => issues.push(JsValue::Object(vec![
            ("code".into(), s("invalid_type")),
            ("expected".into(), s("integer")),
            ("received".into(), s("float")),
            ("message".into(), s("Expected integer, received float")),
            ("path".into(), path(&[key("exitCode")])),
        ])),
        other => issues.push(invalid_type("number", other, &[key("exitCode")])),
    }
    match v.get("timedOut") {
        Some(JsValue::Bool(_)) => {}
        other => issues.push(invalid_type("boolean", other, &[key("timedOut")])),
    }
    match v.get("signal") {
        None | Some(JsValue::Null) | Some(JsValue::String(_)) => {}
        other => issues.push(invalid_type("string", other, &[key("signal")])),
    }
    for k in ["startedAt", "finishedAt"] {
        if let Some(JsValue::String(text)) = v.get(k) {
            if !DATETIME.is_match(text) {
                issues.push(JsValue::Object(vec![
                    ("code".into(), s("invalid_string")),
                    ("validation".into(), s("datetime")),
                    ("message".into(), s("Invalid datetime")),
                    ("path".into(), path(&[key(k)])),
                ]));
            }
        } else {
            string(&mut issues, k, None);
        }
    }
    const KEYS: [&str; 9] = [
        "executable",
        "args",
        "stdout",
        "stderr",
        "exitCode",
        "timedOut",
        "signal",
        "startedAt",
        "finishedAt",
    ];
    let extra: Vec<&String> = members
        .iter()
        .map(|(k, _)| k)
        .filter(|k| !KEYS.contains(&k.as_str()))
        .collect();
    if !extra.is_empty() {
        let listed = extra
            .iter()
            .map(|k| format!("'{k}'"))
            .collect::<Vec<_>>()
            .join(", ");
        issues.push(JsValue::Object(vec![
            ("code".into(), s("unrecognized_keys")),
            (
                "keys".into(),
                JsValue::Array(extra.iter().map(|k| s(k)).collect()),
            ),
            ("path".into(), path(&[])),
            (
                "message".into(),
                s(&format!("Unrecognized key(s) in object: {listed}")),
            ),
        ]));
    }
    issues
}

/// `durationMs < 0` or a signal that is unknown or comes with an exit code, on a capture zod
/// accepts; `None` when the timestamps cannot be read natively.
fn invalid_process_state(v: &JsValue) -> Option<bool> {
    let time = |k: &str| match v.get(k) {
        Some(JsValue::String(t)) => parse_datetime(t),
        _ => None,
    };
    let duration = time("finishedAt")? - time("startedAt")?;
    let signal_bad = match v.get("signal") {
        Some(JsValue::String(name)) => {
            !SIGNALS.contains(&name.as_str()) || !matches!(v.get("exitCode"), Some(JsValue::Null))
        }
        _ => false,
    };
    Some(duration < 0.0 || signal_bad)
}

/// `mana observe <capture>`: `Some(exit)` when answered natively, `None` to delegate.
///
/// Reading `-` consumes stdin, so a delegated stdin request is replayed to TypeScript through
/// `replay`.
pub fn run_cli(args: &[String], replay: &mut Option<Vec<u8>>) -> Option<i32> {
    let [op, source] = args else { return None };
    if op != "observe" {
        return None;
    }
    let raw = read_input(source);
    if source == "-" {
        *replay = raw.as_ref().map(|r| r.as_bytes().to_vec());
    }
    let raw = raw?;
    let home = execute::mana_home()?;
    let cwd_path = std::env::current_dir().ok()?;
    let cwd = cwd_path.to_str()?.to_owned();
    let value = match js_json::parse(&raw) {
        Ok(value) => value,
        // `JSON.parse(input)` throws after `resolveSessionId(cwd)`: same side effects, V8's text.
        Err(_) => {
            let message = crate::v8_json::printable_parse_error(&raw)?;
            crate::session::resolve_session_id(
                &cwd_path,
                Path::new(&home),
                crate::session::DEFAULT_IDLE_MS,
                &crate::session::SessionEnv::from_process(),
                &runtime::now_ms,
            )
            .ok()?;
            eprintln!("SyntaxError: {message}");
            return Some(1);
        }
    };
    let Some(capture) = validate(&value) else {
        // `observe` runs after `resolveSessionId(cwd)`: resolve it for the same side effects,
        // then reproduce zod's issues or the process-state error.
        let issues = capture_issues(&value);
        if issues.is_empty() && !invalid_process_state(&value)? {
            return None;
        }
        crate::session::resolve_session_id(
            &cwd_path,
            Path::new(&home),
            crate::session::DEFAULT_IDLE_MS,
            &crate::session::SessionEnv::from_process(),
            &runtime::now_ms,
        )
        .ok()?;
        if issues.is_empty() {
            return Some(crate::error_exit("Invalid client process state"));
        }
        eprintln!("{}", filters::redact(&crate::zod::error_text(&issues)));
        return Some(1);
    };
    let session = crate::session::resolve_session_id(
        &cwd_path,
        Path::new(&home),
        crate::session::DEFAULT_IDLE_MS,
        &crate::session::SessionEnv::from_process(),
        &runtime::now_ms,
    )
    .ok()?;
    match observe_capture(&capture, &cwd, &session, Path::new(&home), None, false)? {
        Ok(result) => {
            let print = || -> io::Result<i32> {
                let mut out = io::stdout().lock();
                match result.get("rawStreams") {
                    Some(raw @ JsValue::Object(_)) => {
                        let part = |k: &str| match raw.get(k) {
                            Some(JsValue::String(s)) => s.clone(),
                            _ => String::new(),
                        };
                        out.write_all(part("stdout").as_bytes())?;
                        out.flush()?;
                        io::stderr().write_all(part("stderr").as_bytes())?;
                    }
                    _ => {
                        let text = match result.get("text") {
                            Some(JsValue::String(s)) => s.clone(),
                            _ => String::new(),
                        };
                        out.write_all(format!("{text}\n").as_bytes())?;
                        out.flush()?;
                    }
                }
                Ok(match result.get("exitCode") {
                    Some(JsValue::Number(n)) => *n as i32,
                    _ => 1,
                })
            };
            Some(print().unwrap_or(1))
        }
        Err(e) => {
            // Evidence is partly written: report like the TypeScript top-level handler.
            eprintln!("Error: {e}");
            Some(1)
        }
    }
}

/// `observe(input, cwd, sessionId, store, consumerId, observeOnly)` for a validated capture.
/// `None` (nothing written) when the reducer is one the native launcher still delegates;
/// `Some(Err)` when a failure happened after evidence was written.
pub fn observe_capture(
    capture: &Capture,
    cwd: &str,
    session: &str,
    home: &Path,
    consumer_id: Option<&str>,
    observe_only: bool,
) -> Option<io::Result<JsValue>> {
    let home = home.to_string_lossy().into_owned();
    let parsed = ParsedCommand {
        executable: filters::redact(&capture.executable),
        args: security::redact_command_args(&capture.args),
        cwd: cwd.to_owned(),
    };
    let reducer = execute::native_reducer(&parsed)?;
    let (id, paths) = execute::allocate(&home, session).ok()?;
    let save = |value: &str, file: &str| -> io::Result<()> {
        let f = execute::create_private(file, false)?;
        stream::copy_text(value.as_bytes(), f)
    };
    Some((|| -> io::Result<JsValue> {
        save(&capture.stdout, &paths.stdout)?;
        save(&capture.stderr, &paths.stderr)?;
        let execution = Execution {
            id,
            session: session.to_owned(),
            source: "cli",
            security: security::classify(&parsed.executable, &parsed.args),
            executable: parsed.executable.clone(),
            args: parsed.args.clone(),
            cwd: cwd.to_owned(),
            exit_code: capture.exit_code,
            signal: capture.signal.clone(),
            duration_ms: capture.duration_ms,
            started_at: capture.started_at.clone(),
            finished_at: capture.finished_at.clone(),
            paths,
            normalized: Vec::new(),
            timed_out: capture.timed_out,
            client: true,
            consumer_id: consumer_id.map(str::to_owned),
        };
        execute::write_json(&execution.paths.metadata, &execution.to_js())?;
        let result = execute::reduce_execution(&execution, &home, reducer, None, observe_only)?;
        execute::prune_if_due_best_effort(&home);
        Ok(result)
    })())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn datetimes_like_date_parse() {
        assert_eq!(parse_datetime("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(
            parse_datetime("2026-12-07T10:00:00.1239Z"),
            Some(1_796_637_600_123.0)
        );
        assert_eq!(
            parse_datetime("2026-12-07T11:00:00+01:00"),
            parse_datetime("2026-12-07T10:00:00Z")
        );
        assert_eq!(parse_datetime("2026-02-29T00:00:00Z"), None);
        assert_eq!(
            parse_datetime("2026-12-07T10:00Z"),
            Some(1_796_637_600_000.0)
        );
        assert_eq!(
            parse_datetime("2026-12-07T10:00:00+0100"),
            Some(1_796_634_000_000.0)
        );
        assert_eq!(parse_datetime("2026-12-07T10:00:00.5+01"), None);
    }
}
