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

use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::path::Path;

/// Same limit as the TypeScript hook reader: above it, the hook answers `{}` and stores nothing.
const MAX_INPUT: usize = 16 * 1024 * 1024;
/// `native-hook.ts`: `if(response.data.stdout.length<2048)return keep("short-output");`
const SHORT_OUTPUT_UTF16: usize = 2048;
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

/// `SessionStateStore.countHook` through the native ledger (`session_state`), refused before any
/// mutation when the ledger has a shape the native writer would not reproduce.
fn count_hook(home: &Path, session: &str, reason: &str) -> std::io::Result<()> {
    mana_core::session_state::Ledger::new(home, session).count_hook_checked(reason)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_length_matches_javascript() {
        assert_eq!(utf16_len("a\u{1F600}é"), 4);
    }
}
