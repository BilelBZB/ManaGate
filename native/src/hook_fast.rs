//! Native fast path for `mana hook <claude|codex|gemini> [--observe]`.
//!
//! Every Bash tool call in Claude Code fires `PostToolUse`. For most of them the TypeScript hook
//! only increments one `hookCounts` reason in the session ledger and answers `{}`. Starting Node
//! for that costs far more than the work itself.
//!
//! This module reproduces exactly those outcomes (`short-output`, `unsupported-shape`,
//! `nonempty-stderr` for a plain command line) plus the "other workspace" outcome that writes
//! nothing, and, since R6 L4, the replacement branch for a long clean stdout of a plain command
//! (`unregistered-command`, `no-token-benefit`, `simulated`, `replaced`: observation, reduction and
//! delivery through `observe_cli::observe_capture`; contract `hook-replace-parity.mjs`). It
//! answers `PreCompact` (checkpoint, `crate::checkpoint`), `SessionStart` (continuity pack) and
//! `UserPromptSubmit` (prompt evidence through `crate::search`); it counts pipelines (`crate::pipeline`) and delegates everything else (prompt evidence, other
//! clients) to the TypeScript hook with the same stdin bytes.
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
    Answer(String),
    /// Let the TypeScript hook run on the exact same input bytes.
    Delegate(Vec<u8>),
    /// TypeScript throws here with a known text: print it on stderr (stack frames aside), exit 1.
    Thrown(String),
}

thread_local! {
    /// Set where the TypeScript hook would throw an error whose text is reproduced exactly.
    static THROWN: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Entry point. `args` are the CLI arguments after the program name.
///
/// Returns `None` when the arguments are not a hook invocation this module understands; the
/// caller then keeps its usual dispatch (stdin untouched).
pub fn handle(args: &[String]) -> Option<Outcome> {
    let clients = ["claude", "codex", "gemini"];
    let (client, observe) = match args {
        [op, client] if op == "hook" && clients.contains(&client.as_str()) => (client, false),
        // Any second argument other than `--observe` is ignored by the TypeScript dispatcher.
        [op, client, flag] if op == "hook" && clients.contains(&client.as_str()) => {
            (client, flag == "--observe")
        }
        _ => return None,
    };
    let client: &'static str = clients.into_iter().find(|c| c == client)?;
    // `--observe`: a long clean output is simulated (`recordSimulation`) instead of delivered.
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
        return Some(Outcome::Answer("{}".to_owned()));
    }
    Some(match decide(&input, client, observe) {
        Some(answer) => Outcome::Answer(answer),
        None => match THROWN.with(|t| t.borrow_mut().take()) {
            Some(text) => Outcome::Thrown(text),
            // `JSON.parse(input)` throws before the hook runs: V8's own message.
            None => match std::str::from_utf8(&input)
                .ok()
                .and_then(mana_core::v8_json::printable_parse_error)
            {
                Some(message) => Outcome::Thrown(format!("SyntaxError: {message}")),
                None => Outcome::Delegate(input),
            },
        },
    })
}

/// Pure decision plus the single ledger write. `None` means "delegate".
fn decide(input: &[u8], client: &'static str, observe: bool) -> Option<String> {
    // `MANA_PROFILE_FILE` is honoured by `crate::trace` (`hook-native` rows). `MANA_MISSION_ID` and
    // `MANA_SESSION_ID` select the session exactly as `resolveSessionId` does, see `hook_session`.
    let text = std::str::from_utf8(input).ok()?;
    let event: Value = serde_json::from_str(text).ok()?;
    crate::trace::mark("parse");
    let event = event.as_object()?;
    // zod `event` schema. A failed parse makes the TypeScript hook answer `{}`; we just delegate.
    let cwd = event.get("cwd")?.as_str()?;
    let session_id = event.get("session_id")?.as_str()?;
    let hook_event = event.get("hook_event_name")?.as_str()?;
    if session_id.is_empty() {
        return None;
    }
    let tool_name = match event.get("tool_name") {
        None => None,
        Some(v) => Some(v.as_str()?),
    };
    for key in ["source", "prompt"] {
        if event.get(key).is_some_and(|v| !v.is_string()) {
            return None;
        }
    }
    let post_bash = client == "claude" && hook_event == "PostToolUse" && tool_name == Some("Bash");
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
    // `--observe` answers `{}` for everything but a Claude Bash `PostToolUse`, before any check.
    if observe && !post_bash {
        return Some("{}".to_owned());
    }
    // Same workspace only. Another workspace: `{}` and no write, exactly like TypeScript.
    let root = std::env::current_dir().ok()?;
    let root_real = fs::canonicalize(&root).ok()?;
    match fs::canonicalize(cwd) {
        Ok(real) if real == root_real => {}
        _ => return Some("{}".to_owned()),
    }
    crate::trace::mark("workspace");
    let session = explicit_session(&root)?.or_else(|| hook_session(&root, session_id))?;
    let home = crate::project::home()?;
    // A ledger whose structure is invalid (a field of the wrong kind) is refused before any
    // write, lock included: no repair, no reset. Isolated UTF-16 units in opaque values are
    // preserved by count-only operations; operations that consume strings still use strict read.
    if let Some(defect) = mana_core::session_state::Ledger::new(Path::new(&home), &session)
        .structural_defect(&format!("{client}.probe"))
    {
        THROWN.with(|t| {
            *t.borrow_mut() = Some(format!(
                "Error: Hook event refused: the session ledger is invalid ({defect})"
            ))
        });
        return None;
    }
    let compaction = if client == "gemini" {
        "PreCompress"
    } else {
        "PreCompact"
    };
    // `continuitySupport(client)`: Claude and Codex define both events, Gemini none.
    let continuity = client != "gemini";
    match hook_event {
        // `ledger.checkpoint(session, root, [])`; outside Git, `forgetPresentations` only.
        e if e == compaction => {
            let reason = format!("{client}.compaction");
            // The counter is written after the checkpoint: refuse a ledger it would reject first.
            if !mana_core::session_state::Ledger::new(&home, &session).can_count_hook(&reason) {
                return None;
            }
            mana_core::checkpoint::pre_compact(&home, &session, &root).ok()?;
            count_hook(&home, &session, &reason).ok()?;
            return Some("{}".to_owned());
        }
        "SessionStart" if continuity => return session_start(event, client, &home, &session),
        // `promptPack` needs the evidence search (L5): only the empty prompt is answered here.
        "UserPromptSubmit" if continuity => {
            let prompt = event.get("prompt").and_then(Value::as_str).unwrap_or("");
            if prompt.is_empty() {
                count_hook(&home, &session, &format!("{client}.prompt-empty")).ok()?;
                return Some("{}".to_owned());
            }
            return prompt_evidence(prompt, client, &home, &session);
        }
        _ if !post_bash => return Some("{}".to_owned()),
        _ => {}
    }
    let reason = match shapes(event) {
        // zod `shell` (strict) or `command` rejected the payload: TypeScript only counts it.
        None => "claude.unsupported-shape",
        Some((stdout, stderr, command)) => {
            let simple = !command.is_empty() && command.chars().all(simple_command_char);
            if utf16_len(stdout) < SHORT_OUTPUT_UTF16 {
                "claude.short-output"
            } else if simple && !stderr.is_empty() {
                // A plain command line skips pipeline classification; non-empty stderr is refused
                // before any reducer runs.
                "claude.nonempty-stderr"
            } else if simple {
                // A long clean output of a plain command: observe, reduce, maybe replace.
                return replace(
                    event, &root, &home, &session, session_id, stdout, command, observe,
                );
            } else {
                // `classifyPipeline`: no pipeline route is enabled, so the verdict is a counter.
                let verdict =
                    mana_core::pipeline::classify(command, mana_core::pipeline::Shell::Bash);
                let reason = if verdict.candidate {
                    "unqualified"
                } else {
                    verdict.reason
                };
                let reason = format!("claude.pipeline-{reason}");
                count_hook(&home, &session, &reason).ok()?;
                return Some("{}".to_owned());
            }
        }
    };
    count_hook(&home, &session, reason).ok()?;
    Some("{}".to_owned())
}

/// The replacement branch of `nativeHook` for a plain command with a long, clean stdout.
#[allow(clippy::too_many_arguments)]
fn replace(
    event: &serde_json::Map<String, Value>,
    root: &Path,
    home: &Path,
    session: &str,
    session_id: &str,
    stdout: &str,
    command: &str,
    observe: bool,
) -> Option<String> {
    let keep = |reason: &str| -> Option<String> {
        count_hook(home, session, &format!("claude.{reason}")).ok()?;
        Some("{}".to_owned())
    };
    // `command.trim().split(/\s+/)`: the plain character set has no whitespace but the space.
    let words: Vec<&str> = command
        .trim_matches(' ')
        .split(' ')
        .filter(|w| !w.is_empty())
        .collect();
    let (executable, args) = match words.split_first() {
        Some((e, a)) => (
            e.to_string(),
            a.iter().map(|x| x.to_string()).collect::<Vec<_>>(),
        ),
        None => (String::new(), Vec::new()),
    };
    let filters = std::env::var("MANA_FILTERS").ok();
    if executable.is_empty()
        || mana_core::exec_route::command_route(
            &executable,
            &args,
            cfg!(windows),
            filters.as_deref(),
        )
        .mode
            == mana_core::exec_route::Mode::Native
    {
        return keep("unregistered-command");
    }
    // `observe` would reject these with a zod error: let TypeScript raise it. A ledger the native
    // writer would refuse also goes to TypeScript now, before any evidence is written.
    if utf16_len(&executable) > 1024
        || args.len() > 256
        || !mana_core::session_state::Ledger::new(home, session).can_count_hook("claude.replaced")
    {
        return None;
    }
    let response = event.get("tool_response")?.as_object()?;
    let exit_code = match response.get("exitCode") {
        None => None,
        Some(v) => Some(v.as_f64()? as i64),
    };
    let duration = event
        .get("duration_ms")
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let ended = mana_core::runtime::now_ms();
    let capture = mana_core::observe_cli::Capture {
        executable,
        args,
        stdout: stdout.to_owned(),
        stderr: String::new(),
        exit_code,
        timed_out: false,
        started_at: mana_core::runtime::iso(ended - duration),
        finished_at: mana_core::runtime::iso(ended),
        duration_ms: duration,
        signal: None,
    };
    let cwd = root.to_str()?;
    let observation = match mana_core::observe_cli::observe_capture(
        &capture,
        cwd,
        session,
        home,
        Some(session_id),
        observe,
    )? {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Error: {e}");
            std::process::exit(1);
        }
    };
    if observe {
        return keep("simulated");
    }
    let original = mana_core::tokens(stdout) as f64;
    let returned = match observation.get("returnedTokenEstimate") {
        Some(mana_core::js_json::JsValue::Number(n)) => *n,
        _ => f64::NAN,
    };
    let id = match observation.get("resultId") {
        Some(mana_core::js_json::JsValue::String(s)) => s.clone(),
        _ => return None,
    };
    if returned >= original {
        let ledger = mana_core::session_state::Ledger::new(home, session);
        ledger
            .mark_not_presented(&id, mana_core::runtime::now_ms())
            .ok()?;
        let paths = mana_core::execute::result_paths(&home.to_string_lossy(), session, &id);
        let reduced = Path::new(&paths.directory).join("reduced.json");
        if let Ok(bytes) = fs::read(&reduced) {
            let mut canonical = mana_core::js_json::parse(&String::from_utf8_lossy(&bytes)).ok()?;
            if let Some(delivery) = canonical
                .get("delivery")
                .filter(|d| !matches!(d, mana_core::js_json::JsValue::Null))
            {
                let mut delivery = delivery.clone();
                delivery.set("tokens", mana_core::js_json::JsValue::Number(original));
                delivery.set("headerTokens", mana_core::js_json::JsValue::Number(0.0));
                canonical.set("delivery", delivery);
                mana_core::execute::write_json(&reduced.to_string_lossy(), &canonical).ok()?;
            }
        }
        return keep("no-token-benefit");
    }
    count_hook(home, session, "claude.replaced").ok()?;
    // `{...response.data, stdout: observation.text}`: zod's shape order, present members only.
    let text = match observation.get("text") {
        Some(mana_core::js_json::JsValue::String(t)) => t.clone(),
        _ => String::new(),
    };
    use mana_core::js_json::JsValue;
    let leaf = |v: &Value| match v {
        Value::Bool(b) => JsValue::Bool(*b),
        Value::Number(n) => JsValue::Number(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => JsValue::String(s.clone()),
        _ => JsValue::Null,
    };
    let mut updated = Vec::new();
    for key in [
        "stdout",
        "stderr",
        "isImage",
        "noOutputExpected",
        "interrupted",
        "exitCode",
    ] {
        if let Some(v) = response.get(key) {
            let value = if key == "stdout" {
                JsValue::String(text.clone())
            } else {
                leaf(v)
            };
            updated.push((key.to_owned(), value));
        }
    }
    let answer = JsValue::Object(vec![(
        "hookSpecificOutput".into(),
        JsValue::Object(vec![
            (
                "hookEventName".into(),
                JsValue::String("PostToolUse".into()),
            ),
            ("updatedToolOutput".into(), JsValue::Object(updated)),
        ]),
    )]);
    Some(mana_core::js_json::stringify(&answer, ""))
}

/// `SessionStart`: a context rebuilt by a compaction or a resume gets the continuity pack
/// (`resumePack`), charged in `retrievals.jsonl` as a `continuity` recall.
fn session_start(
    event: &serde_json::Map<String, Value>,
    client: &str,
    home: &Path,
    session: &str,
) -> Option<String> {
    use mana_core::js_json::JsValue;
    let source = event.get("source").and_then(Value::as_str).unwrap_or("");
    if source != "compact" && source != "resume" {
        count_hook(home, session, &format!("{client}.session-start-ignored")).ok()?;
        return Some("{}".to_owned());
    }
    let pack = mana_core::checkpoint::resume_pack(
        home,
        session,
        mana_core::checkpoint::RESUME_PACK_BUDGET,
    )
    .ok()?;
    if pack.is_empty() {
        count_hook(home, session, &format!("{client}.session-start-empty")).ok()?;
        return Some("{}".to_owned());
    }
    // Checked before the first write: the ledger must be one the native writer reproduces.
    let ledger = mana_core::session_state::Ledger::new(home, session);
    let reason = format!("{client}.session-start");
    if !ledger.can_count_hook(&reason) {
        return None;
    }
    ledger.count_hook(&reason).ok()?;
    let store = mana_core::retrieval::Store::new(home, session);
    store
        .record(Some(""), "continuity", "cli", Some(&pack), None)
        .ok()?;
    let answer = JsValue::Object(vec![(
        "hookSpecificOutput".into(),
        JsValue::Object(vec![
            (
                "hookEventName".into(),
                JsValue::String("SessionStart".into()),
            ),
            ("additionalContext".into(), JsValue::String(pack)),
        ]),
    )]);
    Some(mana_core::js_json::stringify(&answer, ""))
}

/// `UserPromptSubmit` with a prompt: `promptPack`, charged as a `continuity` recall when it says
/// something.
fn prompt_evidence(prompt: &str, client: &str, home: &Path, session: &str) -> Option<String> {
    use mana_core::js_json::JsValue;
    let ledger = mana_core::session_state::Ledger::new(home, session);
    // Both counters are written after the search records its retrieval: refuse first.
    let (unmatched, matched) = (
        format!("{client}.prompt-unmatched"),
        format!("{client}.prompt-evidence"),
    );
    if !ledger.can_count_hook(&unmatched) || !ledger.can_count_hook(&matched) {
        return None;
    }
    let pack = mana_core::checkpoint::prompt_pack(
        home,
        session,
        prompt,
        mana_core::checkpoint::PROMPT_PACK_BUDGET,
    )
    .ok()?;
    if pack.is_empty() {
        count_hook(home, session, &unmatched).ok()?;
        return Some("{}".to_owned());
    }
    ledger.count_hook(&matched).ok()?;
    mana_core::retrieval::Store::new(home, session)
        .record(Some(""), "continuity", "cli", Some(&pack), None)
        .ok()?;
    let answer = JsValue::Object(vec![(
        "hookSpecificOutput".into(),
        JsValue::Object(vec![
            (
                "hookEventName".into(),
                JsValue::String("UserPromptSubmit".into()),
            ),
            ("additionalContext".into(), JsValue::String(pack)),
        ]),
    )]);
    Some(mana_core::js_json::stringify(&answer, ""))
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
/// Why TypeScript rejects a hook input this module delegated, for the native-only package.
///
/// Only fixed texts: the input and environment values are never echoed. The explicit-session
/// messages are the TypeScript ones.
pub fn rejection(input: &[u8]) -> &'static str {
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    if serde_json::from_slice::<Value>(input).is_err() {
        return "Invalid hook input: not a JSON value";
    }
    if let Some(id) = var("MANA_MISSION_ID") {
        if !mana_core::session::is_uuid(&id) {
            return "Invalid MANA_MISSION_ID: expected a mission UUID";
        }
    } else if let Some(name) = var("MANA_SESSION_ID") {
        if mana_core::session::validate_explicit(&name).is_err() {
            return "Invalid MANA_SESSION_ID: use 1–128 safe characters, not a path or a reserved device name.";
        }
    }
    "Hook event refused: the session ledger or workspace cannot be updated safely"
}

/// `resolveSessionId` precedence: `MANA_MISSION_ID`, then `MANA_SESSION_ID` (truthy values only).
///
/// `Some(None)`: no override, use the hook ID. `None`: the override is invalid; the TypeScript
/// hook throws there, so the caller delegates and keeps that exact error path.
fn explicit_session(root: &Path) -> Option<Option<String>> {
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let thrown = |text: String| THROWN.with(|t| *t.borrow_mut() = Some(text));
    if let Some(id) = var("MANA_MISSION_ID") {
        // `missionSession`: `z.string().uuid().parse(id)` throws zod's dump.
        if !mana_core::session::is_uuid(&id) {
            thrown(mana_core::zod_uuid_text().to_owned());
            return None;
        }
        return mana_core::session::mission_session(root, &id)
            .ok()
            .map(Some);
    }
    if let Some(name) = var("MANA_SESSION_ID") {
        if let Err(e) = mana_core::session::validate_explicit(&name) {
            thrown(format!("Error: {e}"));
            return None;
        }
        let home = crate::project::home()?;
        return mana_core::session::named_session(root, Path::new(&home), &name)
            .ok()
            .map(Some);
    }
    Some(None)
}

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
