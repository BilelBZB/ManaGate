//! Native fast path for `mana hook claude [--observe]`.
//!
//! Every Bash tool call in Claude Code fires `PostToolUse`. For most of them the TypeScript hook
//! only increments one `hookCounts` reason in the session ledger and answers `{}`. Starting Node
//! for that costs far more than the work itself.
//!
//! This module reproduces exactly those outcomes (`short-output`, `unsupported-shape`,
//! `nonempty-stderr` for a plain command line) plus the "other workspace" outcome that writes
//! nothing, and delegates everything else to the TypeScript hook with the same stdin bytes.
//! The rule is asymmetric on purpose: the native path acts only when it can prove the result is
//! byte-for-byte what `src/core/context/native-hook.ts` would produce; any doubt means delegation,
//! which is always correct and only slower.
//!
//! Contract mirrored (keep in sync, `benchmarks/native/hook-parity.mjs` checks it):
//! - `src/cli/index.ts` (hook branch): 16 MiB stdin limit, `console.log(JSON.stringify(result))`.
//! - `src/core/context/native-hook.ts`: event schema, cwd check, `short-output` threshold.
//! - `src/core/state/hook-session.ts`: `deriveHookSessionId`.
//! - `src/core/state/store.ts`: `countHook`, `readStored`, `writeStored`.
//! - `src/core/locking/file-lock.ts`: lock file protocol (`wx`, `"<pid>\n"`, unlink).

use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

/// Same limit as the TypeScript hook reader: above it, the hook answers `{}` and stores nothing.
const MAX_INPUT: usize = 16 * 1024 * 1024;
/// `native-hook.ts`: `if(response.data.stdout.length<2048)return keep("short-output");`
const SHORT_OUTPUT_UTF16: usize = 2048;
/// Field order produced by `readStored` and therefore by `writeStored`'s `JSON.stringify`.
const STATE_FIELDS: [&str; 16] = [
    "sessionId",
    "goal",
    "checkpoint",
    "missions",
    "presentations",
    "generation",
    "hookCounts",
    "presentationConsumer",
    "observations",
    "recallHistory",
    "recallRevision",
    "deliveredState",
    "changedFiles",
    "lastBuild",
    "revision",
    "emission",
];

/// What the native layer decided for one hook invocation.
pub enum Outcome {
    /// Answer already decided: print it (with the trailing newline of `console.log`) and exit 0.
    Answer(&'static str),
    /// Let the TypeScript hook run on the exact same input bytes.
    Delegate(Vec<u8>),
}

/// Entry point. `args` are the CLI arguments after the program name.
///
/// Returns `None` when the arguments are not a hook invocation this module understands; the
/// caller then keeps its usual dispatch (stdin untouched).
pub fn handle(args: &[String]) -> Option<Outcome> {
    let observe = match args {
        [op, client] if op == "hook" && client == "claude" => false,
        [op, client, flag] if op == "hook" && client == "claude" && flag == "--observe" => true,
        _ => return None,
    };
    let _ = observe; // Every outcome handled here is counted identically in both modes.
    let mut input = Vec::new();
    // Read at most MAX_INPUT + 1 bytes: enough to know the TypeScript reader would give up.
    if io::stdin()
        .take(MAX_INPUT as u64 + 1)
        .read_to_end(&mut input)
        .is_err()
    {
        return Some(Outcome::Delegate(input));
    }
    crate::trace::mark("stdin");
    if input.len() > MAX_INPUT {
        return Some(Outcome::Answer("{}"));
    }
    Some(match decide(&input) {
        Some(answer) => Outcome::Answer(answer),
        None => Outcome::Delegate(input),
    })
}

/// Pure decision plus the single ledger write. `None` means "delegate".
fn decide(input: &[u8]) -> Option<&'static str> {
    for key in ["MANA_PROFILE_FILE", "MANA_MISSION_ID", "MANA_SESSION_ID"] {
        // The TypeScript side tests these for truthiness; any non-empty value changes its path.
        if std::env::var_os(key).is_some_and(|v| !v.is_empty()) {
            return None;
        }
    }
    let text = std::str::from_utf8(input).ok()?;
    let event: Value = serde_json::from_str(text).ok()?;
    crate::trace::mark("parse");
    let event = event.as_object()?;
    // zod `event` schema. A failed parse makes the TypeScript hook answer `{}`; we just delegate.
    let cwd = event.get("cwd")?.as_str()?;
    let session_id = event.get("session_id")?.as_str()?;
    if session_id.is_empty() || event.get("hook_event_name")?.as_str()? != "PostToolUse" {
        return None;
    }
    if event.get("tool_name").and_then(Value::as_str) != Some("Bash") {
        return None;
    }
    if let Some(ms) = event.get("duration_ms") {
        if !is_js_integer(ms) || ms.as_f64()? < 0.0 {
            return None;
        }
    }
    for (key, max) in [("source", 64), ("prompt", 65536)] {
        if let Some(v) = event.get(key) {
            if utf16_len(v.as_str()?) > max {
                return None;
            }
        }
    }
    // Same workspace only. Another workspace: `{}` and no write, exactly like TypeScript.
    let root = std::env::current_dir().ok()?;
    let root_real = fs::canonicalize(&root).ok()?;
    match fs::canonicalize(cwd) {
        Ok(real) if real == root_real => {}
        _ => return Some("{}"),
    }
    crate::trace::mark("workspace");
    let session = hook_session(&root, session_id)?;
    let reason = match shapes(event) {
        // zod `shell` (strict) or `command` rejected the payload: TypeScript only counts it.
        None => "claude.unsupported-shape",
        Some((stdout, stderr, command)) => {
            if utf16_len(stdout) < SHORT_OUTPUT_UTF16 {
                "claude.short-output"
            } else if !command.is_empty()
                && command.chars().all(simple_command_char)
                && !stderr.is_empty()
            {
                // A plain command line skips pipeline classification; non-empty stderr is refused
                // before any reducer runs. Pipelines and clean long outputs need TypeScript.
                "claude.nonempty-stderr"
            } else {
                return None;
            }
        }
    };
    let home = crate::project::home()?;
    count_hook(&home, &session, reason).ok()?;
    Some("{}")
}

/// `shell.safeParse(tool_response)` and `command.safeParse(tool_input)` both succeeding.
/// Returns `(stdout, stderr, command)` on success, `None` exactly when either schema fails.
fn shapes(event: &serde_json::Map<String, Value>) -> Option<(&str, &str, &str)> {
    let response = event.get("tool_response")?.as_object()?;
    let allowed = [
        "stdout",
        "stderr",
        "isImage",
        "noOutputExpected",
        "interrupted",
        "exitCode",
    ];
    if response.keys().any(|k| !allowed.contains(&k.as_str())) {
        return None;
    }
    let stdout = response.get("stdout")?.as_str()?;
    let stderr = response.get("stderr")?.as_str()?;
    if response.get("interrupted")? != &Value::Bool(false) {
        return None;
    }
    for flag in ["isImage", "noOutputExpected"] {
        if response.get(flag).is_some_and(|v| v != &Value::Bool(false)) {
            return None;
        }
    }
    if response.get("exitCode").is_some_and(|v| !is_js_integer(v)) {
        return None;
    }
    let command = event
        .get("tool_input")?
        .as_object()?
        .get("command")?
        .as_str()?;
    (utf16_len(command) <= 4096).then_some((stdout, stderr, command))
}

/// One character of `/^[a-zA-Z0-9_./:= +@,-]+$/` in `native-hook.ts`.
fn simple_command_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "_./:= +@,-".contains(c)
}

/// `Number.isInteger` on a JSON number.
fn is_js_integer(v: &Value) -> bool {
    match v {
        Value::Number(n) => {
            n.is_i64()
                || n.is_u64()
                || n.as_f64()
                    .is_some_and(|f| f.is_finite() && f.fract() == 0.0)
        }
        _ => false,
    }
}

/// JavaScript `String.prototype.length`.
fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `resolveHookSessionId` + `deriveHookSessionId` for a hook-supplied id.
///
/// Delegates (`None`) whenever the JavaScript and Rust string handling could differ: control
/// characters (JSON escaping), a byte-order mark (`trim`), or non-ASCII on Windows (`toLowerCase`).
fn hook_session(root: &Path, raw_id: &str) -> Option<String> {
    let workspace = root.to_str()?;
    for s in [workspace, raw_id] {
        if s.chars().any(|c| (c as u32) < 0x20 || c == '\u{feff}') {
            return None;
        }
    }
    if raw_id.trim().is_empty() {
        return None;
    }
    let workspace = if cfg!(windows) {
        if !workspace.is_ascii() {
            return None;
        }
        workspace.to_ascii_lowercase()
    } else {
        workspace.to_owned()
    };
    // `path.resolve(cwd)` is the identity for an absolute, already normalised current directory.
    if workspace.len() > 1 && (workspace.ends_with('/') || workspace.ends_with('\\')) {
        let drive_root = cfg!(windows) && workspace.len() == 3 && workspace.as_bytes()[1] == b':';
        if !drive_root {
            return None;
        }
    }
    let payload = serde_json::to_string(&[workspace.as_str(), raw_id]).ok()?;
    let digest = Sha256::digest(payload.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02X}")).collect();
    Some(format!("H{}", &hex[..32]))
}

/// Lock owned by this process; released on drop exactly like the `finally` in `withFileLock`.
struct Lock(PathBuf);
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// `SessionStateStore.countHook`. Errors mean "nothing written, delegate".
///
/// Only an existing, canonical ledger is updated. A missing ledger (first event of a session),
/// a busy lock or any unexpected content is left to TypeScript, which owns creation, waiting
/// and stale-lock recovery.
fn count_hook(home: &Path, session: &str, reason: &str) -> io::Result<()> {
    let dir = home.join("sessions").join(session);
    let file = dir.join("state.json");
    if !file.is_file() {
        return Err(io::ErrorKind::NotFound.into());
    }
    // Decide before any mutation, the lock file included: a ledger the native path would refuse
    // (decimal, foreign member, non-canonical layout) is delegated without touching `.state.lock`.
    // The ledger is read again under the lock; only a concurrent rewrite between both reads can
    // still lead to lock, release, delegate, which is the same sequence TypeScript itself performs.
    let before = fs::read_to_string(&file)?;
    if increment(&before, session, reason).is_none() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "non-canonical ledger",
        ));
    }
    crate::trace::mark("precheck");
    let lock_path = dir.join(".state.lock");
    let mut lock_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&lock_path)?;
    let lock = Lock(lock_path);
    lock_file.write_all(format!("{}\n", std::process::id()).as_bytes())?;
    drop(lock_file);
    crate::trace::mark("lock");
    let original = fs::read_to_string(&file)?;
    let updated = increment(&original, session, reason)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "non-canonical ledger"))?;
    let temp = dir.join(format!("state.json.{}.tmp", std::process::id()));
    let written = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options.open(&temp)?.write_all(updated.as_bytes())?;
        fs::rename(&temp, &file)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    crate::trace::mark("write");
    drop(lock);
    crate::trace::mark("unlock");
    written
}

/// Top-level members in source order, values kept as exact source text.
struct Members(Vec<(String, Box<RawValue>)>);
impl<'de> serde::Deserialize<'de> for Members {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Members;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Members, A::Error> {
                let mut out = Vec::new();
                while let Some(entry) = map.next_entry::<String, Box<RawValue>>()? {
                    out.push(entry);
                }
                Ok(Members(out))
            }
        }
        d.deserialize_map(V)
    }
}

/// Render one member value at depth 1 the way `readStored` then `JSON.stringify(_, null, 2)` would.
fn rendered_fields(
    members: &[(String, Box<RawValue>)],
    session: &str,
) -> Option<Vec<(&'static str, String)>> {
    let lookup: HashMap<&str, &RawValue> =
        members.iter().map(|(k, v)| (k.as_str(), &**v)).collect();
    if lookup.len() != members.len() {
        return None; // Duplicate keys: JavaScript would silently keep the last one.
    }
    let mut out = Vec::new();
    for key in STATE_FIELDS {
        let raw = lookup.get(key).map(|v| v.get());
        let value = match key {
            "sessionId" => serde_json::to_string(session).ok()?,
            "changedFiles" => match raw {
                Some(r) if r.starts_with('[') => r.to_owned(),
                _ => "[]".to_owned(),
            },
            "revision" => match raw {
                Some(r) if r.starts_with(|c: char| c == '-' || c.is_ascii_digit()) => r.to_owned(),
                _ => "0".to_owned(),
            },
            "emission" => match raw {
                None | Some("null") => "{\n    \"sinceFull\": 0\n  }".to_owned(),
                Some(r) => r.to_owned(),
            },
            _ => match raw {
                Some(r) => r.to_owned(),
                None => continue,
            },
        };
        out.push((key, value));
    }
    Some(out)
}

fn render(fields: &[(&'static str, String)]) -> String {
    let body: Vec<String> = fields
        .iter()
        .map(|(k, v)| format!("  \"{k}\": {v}"))
        .collect();
    format!("{{\n{}\n}}\n", body.join(",\n"))
}

/// Return the new ledger text, or `None` if the ledger is not exactly what `writeStored` writes.
///
/// The canonical check is the safety net: if re-rendering the untouched ledger does not give back
/// the original bytes, unknown members, foreign formatting or a session mismatch exist, and only
/// TypeScript may decide what to do with them.
fn increment(original: &str, session: &str, reason: &str) -> Option<String> {
    if !numbers_are_js_canonical(original) {
        return None;
    }
    let Members(members) = serde_json::from_str(original).ok()?;
    let mut fields = rendered_fields(&members, session)?;
    if render(&fields) != original {
        return None;
    }
    let counts_text = match fields.iter().find(|(k, _)| *k == "hookCounts") {
        None => None,
        Some((_, v)) if v == "null" => None,
        Some((_, v)) => Some(v.clone()),
    };
    let mut counts: Vec<(String, String)> = match &counts_text {
        None => Vec::new(),
        Some(text) if text.starts_with('{') => {
            let Members(entries) = serde_json::from_str(text).ok()?;
            entries
                .into_iter()
                .map(|(k, v)| (k, v.get().to_owned()))
                .collect()
        }
        Some(_) => return None, // `{...5}` or `{..."ab"}`: leave JavaScript's spread semantics to it.
    };
    if counts.iter().any(|(k, _)| is_array_index(k)) {
        return None; // JavaScript would reorder integer-like keys first.
    }
    match counts.iter_mut().find(|(k, _)| k == reason) {
        Some((_, v)) => {
            let n = v
                .parse::<u64>()
                .ok()
                .filter(|n| *n < (1u64 << 53) - 1 && n.to_string() == *v)?;
            *v = (n + 1).to_string();
        }
        None => counts.push((reason.to_owned(), "1".to_owned())),
    }
    let body: Vec<String> = counts
        .iter()
        .map(|(k, v)| Some(format!("    {}: {v}", serde_json::to_string(k).ok()?)))
        .collect::<Option<_>>()?;
    let rendered = format!("{{\n{}\n  }}", body.join(",\n"));
    match fields.iter_mut().find(|(k, _)| *k == "hookCounts") {
        Some((_, v)) => *v = rendered,
        None => {
            // `hookCounts` sits right after `generation` in `readStored`'s literal.
            let at = fields
                .iter()
                .position(|(k, _)| {
                    STATE_FIELDS.iter().position(|f| f == k)
                        > STATE_FIELDS.iter().position(|f| *f == "hookCounts")
                })
                .unwrap_or(fields.len());
            fields.insert(at, ("hookCounts", rendered));
        }
    }
    Some(render(&fields))
}

/// True when every number literal in `text` is a safe canonical integer.
///
/// Raw member values are copied verbatim, so any literal TypeScript would respell (`0.0`, `1e2`,
/// `-0`, or a decimal tie such as `1000000000000000.3`, written `…0.2` by JavaScript) must never
/// reach the native write. Matching `Number.prototype.toString` for every decimal is not worth a
/// JavaScript serializer in Rust for a session counter, so only integers whose spelling cannot
/// change are accepted: optional `-`, no leading zero, magnitude at most 2^53 - 1, not `-0`.
/// Everything else is left to TypeScript, before anything is written.
fn numbers_are_js_canonical(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                i += 1;
                while i < bytes.len() && bytes[i] != b'"' {
                    i += if bytes[i] == b'\\' { 2 } else { 1 };
                }
                i += 1;
            }
            b'-' | b'0'..=b'9' => {
                let start = i;
                while i < bytes.len()
                    && matches!(bytes[i], b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9')
                {
                    i += 1;
                }
                if !is_safe_integer_text(&text[start..i]) {
                    return false;
                }
            }
            _ => i += 1,
        }
    }
    true
}

/// Canonical decimal spelling of an integer in `[-(2^53 - 1), 2^53 - 1]`, other than `-0`.
fn is_safe_integer_text(token: &str) -> bool {
    const MAX_SAFE: u64 = (1 << 53) - 1;
    let digits = token.strip_prefix('-').unwrap_or(token);
    !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && (digits == "0" || !digits.starts_with('0'))
        && token != "-0"
        && digits.parse::<u64>().is_ok_and(|n| n <= MAX_SAFE)
}

/// ECMAScript array index: canonical decimal below 2^32 - 1.
fn is_array_index(key: &str) -> bool {
    key.parse::<u32>()
        .is_ok_and(|n| n != u32::MAX && n.to_string() == key)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "{\n  \"sessionId\": \"HABC\",\n  \"changedFiles\": [],\n  \"revision\": 0,\n  \"emission\": {\n    \"sinceFull\": 0\n  }\n}\n";

    #[test]
    fn adds_counter_after_generation_slot() {
        let out = increment(BASE, "HABC", "claude.short-output").unwrap();
        assert_eq!(out, "{\n  \"sessionId\": \"HABC\",\n  \"hookCounts\": {\n    \"claude.short-output\": 1\n  },\n  \"changedFiles\": [],\n  \"revision\": 0,\n  \"emission\": {\n    \"sinceFull\": 0\n  }\n}\n");
        let again = increment(&out, "HABC", "claude.short-output").unwrap();
        assert!(again.contains("\"claude.short-output\": 2"));
    }

    #[test]
    fn refuses_foreign_or_mismatched_ledgers() {
        assert!(increment(BASE, "HOTHER", "r").is_none());
        assert!(increment(
            &BASE.replace("\"revision\"", "\"extra\": 1,\n  \"revision\""),
            "HABC",
            "r"
        )
        .is_none());
        assert!(increment(&BASE.replace("\n}\n", "\n}"), "HABC", "r").is_none());
        let odd = BASE.replace(
            "\"changedFiles\"",
            "\"hookCounts\": {\n    \"r\": \"3\"\n  },\n  \"changedFiles\"",
        );
        assert!(increment(&odd, "HABC", "r").is_none());
    }

    #[test]
    fn refuses_numbers_javascript_would_respell() {
        for bad in [
            "0.0",
            "1.50",
            "1e2",
            "-0",
            "5E-1",
            "0.0000001",
            "1e21",
            "01",
        ] {
            let ledger = BASE.replace("\"revision\": 0", &format!("\"revision\": {bad}"));
            assert!(increment(&ledger, "HABC", "r").is_none(), "{bad}");
        }
        for good in ["7", "-3", "0", "123456789012", "9007199254740991"] {
            let ledger = BASE.replace("\"revision\": 0", &format!("\"revision\": {good}"));
            assert!(increment(&ledger, "HABC", "r").is_some(), "{good}");
        }
        let quoted = BASE.replace("\"HABC\",", "\"HABC\",\n  \"goal\": \"v1.0 \\\" 0.0\",");
        assert!(
            increment(&quoted, "HABC", "r").is_some(),
            "numbers inside strings are ignored"
        );
    }

    #[test]
    fn utf16_length_matches_javascript() {
        assert_eq!(utf16_len("a\u{1F600}é"), 4);
    }
}
