//! Session-only launch. Never execute, approve or rewrite a command supplied by a hook.
use mana_core::{exec_route, js_json::JsValue, observe_cli, runtime, session, tokens};
use serde_json::{json, Value};
use std::env;
use std::ffi::OsString;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

fn executable(client: &str) -> Option<PathBuf> {
    let name = format!("{client}{}", env::consts::EXE_SUFFIX);
    env::split_paths(&env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(&name))
        .find(|path| path.is_file())
}

fn hook_command(path: &Path, client: &str) -> Option<String> {
    // Hooks are shell strings. Quote only a trusted absolute binary, with no interpolation.
    let path = path.to_str()?.replace('\\', "/");
    path.chars()
        .all(|c| c.is_alphanumeric() || "/ ._:-+()".contains(c))
        .then(|| format!("\"{path}\" post-shell {client}"))
}

pub fn launch(args: &[OsString]) -> Result<(), Box<dyn std::error::Error>> {
    let client = match args.first().and_then(|a| a.to_str()) {
        Some("claude") => "claude",
        Some("codex") => "codex",
        _ => return Err("usage: mana launch claude|codex [client arguments]".into()),
    };
    if env::var_os("MANA_LAUNCH_ROOT").is_some() {
        return Err("nested Mana launch refused".into());
    }
    let exe = env::current_exe()?;
    let command =
        hook_command(&exe, client).ok_or("unsupported characters in Mana installation path")?;
    let program = executable(client).ok_or("official client executable not found on PATH")?;
    let root = env::current_dir()?;
    let home = crate::project::home().ok_or("no Mana home")?;
    if !home.is_absolute() {
        return Err("use an absolute MANA_HOME".into());
    }
    let id = format!("rf{}-{}", std::process::id(), runtime::now_ms() as u64);
    let mut child = Command::new(program);
    child
        .env("MANA_LAUNCH_ROOT", &root)
        .env("MANA_HOME", home)
        .env("MANA_SESSION_ID", &id)
        .env_remove("MANA_MISSION_ID");
    let mut rest = &args[1..];
    if rest.first().is_some_and(|s| s == "--") {
        rest = &rest[1..]
    }
    if client == "claude" {
        if rest
            .iter()
            .any(|a| a == "--settings" || a.to_string_lossy().starts_with("--settings="))
        {
            return Err("launch owns --settings for this session".into());
        }
        let cfg = json!({"hooks":{"PostToolUse":[{"matcher":"^Bash$","hooks":[{"type":"command","command":command,"timeout":15}]}]}});
        child.arg("--settings").arg(cfg.to_string());
    } else {
        // Literal TOML strings. Never inject trust, enable hooks or set an approval policy.
        let cfg=format!("hooks.PostToolUse=[{{matcher='^Bash$',hooks=[{{type='command',command='{command}',timeout=15}}]}}]");
        child.arg("-c").arg(cfg);
        eprintln!("Mana Gate: check the session PostToolUse hook in /hooks. Untrusted hooks stay inactive.");
    }
    // Inherit the console and process group. Ctrl+C reaches the foreground client directly.
    child.args(rest);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(child.exec().into())
    }
    #[cfg(not(unix))]
    {
        ctrlc::set_handler(|| {})?;
        let status = child.status()?;
        std::process::exit(status.code().unwrap_or(1));
    }
}

// Recognise literal words only. No shell expansion, splitting of pipelines or code execution.
fn words(command: &str) -> Option<Vec<String>> {
    if command.len() > 4096 {
        return None;
    }
    let mut result = Vec::new();
    let mut word = String::new();
    let mut quote = None;
    for c in command.chars() {
        match c {
            '\'' | '"' if quote == Some(c) => {
                quote = None;
                if word.is_empty() {
                    return None;
                }
            }
            '\'' | '"' if quote.is_none() && word.is_empty() => quote = Some(c),
            ' ' if quote.is_none() => {
                if !word.is_empty() {
                    result.push(std::mem::take(&mut word))
                }
            }
            _ if c.is_alphanumeric()
                || " _./:=+@,-".contains(c)
                || (c == '\\' && quote == Some('\'')) =>
            {
                word.push(c)
            }
            _ => return None,
        }
    }
    if !word.is_empty() {
        result.push(word)
    }
    (quote.is_none() && !result.is_empty() && result.len() <= 257).then_some(result)
}

fn route(command: &str) -> Option<(String, Vec<String>)> {
    let mut argv = words(command)?;
    let executable = argv.remove(0);
    let name = exec_route::executable_name(&executable);
    if !matches!(
        name.as_str(),
        "git" | "rg" | "mvn" | "mvnw" | "mvnd" | "npm" | "tsc" | "ng" | "ls" | "node"
    ) {
        return None;
    }
    if argv.iter().any(|s| {
        matches!(
            s.as_str(),
            "--json"
                | "--xml"
                | "-z"
                | "--null"
                | "--watch"
                | "--interactive"
                | "--help"
                | "--version"
                | "--porcelain"
        ) || s.starts_with("--porcelain=")
    }) {
        return None;
    }
    let node_test = name == "node" && argv.first().is_some_and(|a| a == "--test");
    if name == "npm" && !matches!(argv.first().map(String::as_str), Some("test" | "run")) {
        return None;
    }
    if !node_test
        && exec_route::command_route(&executable, &argv, cfg!(windows), None).mode
            == exec_route::Mode::Native
    {
        return None;
    }
    Some((executable, argv))
}

// Codex may send a formatted command result or a structured exec envelope.
// Preserve the original status frame. Without a final status there is no replacement.
fn codex_text(response: &Value) -> Option<(&str, String)> {
    if response.get("exit_code").and_then(Value::as_i64) == Some(0)
        && response.get("session_id").is_none_or(Value::is_null)
    {
        return Some((
            response.get("output")?.as_str()?,
            "Exit code: 0\nOutput:\n".into(),
        ));
    }
    let text = response.as_str()?;
    let (meta, body) = text.split_once("\nOutput:\n")?;
    if meta.len() > 512
        || !meta
            .lines()
            .any(|l| matches!(l, "Exit code: 0" | "Process exited with code 0"))
    {
        return None;
    }
    Some((body, format!("{meta}\nOutput:\n")))
}

// Claude's successful Bash event can omit exitCode. Never synthesize a process
// status. Only use text formatters on the bytes actually retained by the store.
fn without_status(capture: &observe_cli::Capture, raw: &str, id: &str) -> Option<String> {
    use mana_core::dev_tools;
    let name = exec_route::executable_name(&capture.executable);
    let argv = &capture.args;
    let sub = argv.first().map(String::as_str);
    let summary = match (name.as_str(), sub) {
        ("git", Some("status")) => dev_tools::compact_git_status(raw)?,
        ("git", Some("diff")) => dev_tools::compact_diff(raw)?,
        ("rg", _) if argv.iter().any(|a| a == "--files") => dev_tools::group_paths(raw)?,
        ("rg", _) => dev_tools::group_matches(raw)?,
        ("mvn" | "mvnd" | "mvnw", _) => {
            // Omit Maven progress chatter only. Retain every non-INFO line,
            // build outcome, suite name, count, duration and diagnostic.
            if !raw.lines().any(|l| l == "[INFO] BUILD SUCCESS") {
                return None;
            }
            raw.lines()
                .filter(|l| {
                    !l.starts_with("[INFO]")
                        || mana_core::signals::is_critical_line(l)
                        || [
                            "Building ",
                            "BUILD ",
                            "Running ",
                            "Tests run:",
                            "Total time:",
                            "Compiling ",
                            "Reactor Summary",
                        ]
                        .iter()
                        .any(|s| l.contains(s))
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        _ => return None,
    };
    Some(format!("[Mana Gate excerpt, exit unknown, result={id}]\n{summary}\n[more: mana recall {id} --lines stdout 1 80]"))
}

fn response(client: &str, event: &Value) -> Option<Value> {
    if event.get("hook_event_name")? != "PostToolUse" || event.get("tool_name")? != "Bash" {
        return None;
    }
    let cwd = Path::new(event.get("cwd")?.as_str()?);
    let root = env::current_dir().ok()?;
    if !cwd.is_absolute()
        || root.canonicalize().ok()? != cwd.canonicalize().ok()?
        || PathBuf::from(env::var_os("MANA_LAUNCH_ROOT")?)
            .canonicalize()
            .ok()?
            != root.canonicalize().ok()?
    {
        return None;
    }
    let session_id = event.get("session_id")?.as_str()?;
    if session_id.is_empty() || session_id.len() > 128 {
        return None;
    }
    let input = event.get("tool_input")?;
    if input.get("run_in_background") == Some(&Value::Bool(true)) {
        return None;
    }
    let (executable, args) = route(input.get("command")?.as_str()?)?;
    let out = event.get("tool_response")?;
    let (body, prefix) = match client {
        "claude" => {
            if out.get("interrupted")? != false
                || out.get("stderr")? != ""
                || out.get("exitCode").is_some_and(|v| v.as_i64() != Some(0))
                || [
                    "isImage",
                    "noOutputExpected",
                    "backgroundTaskId",
                    "persistedOutputPath",
                ]
                .iter()
                .any(|k| out.get(k).is_some_and(|v| !v.is_null() && v != false))
            {
                return None;
            }
            (out.get("stdout")?.as_str()?, String::new())
        }
        "codex" => codex_text(out)?,
        _ => return None,
    };
    if body.encode_utf16().count() < 2048
        || body.contains(['\0', '\u{fffd}'])
        || [
            "tokens truncated",
            "[output truncated]",
            "Output truncated to",
            "<persisted-output>",
        ]
        .iter()
        .any(|s| body.contains(s))
    {
        return None;
    }
    let home = crate::project::home()?;
    let key = env::var("MANA_SESSION_ID").ok()?;
    let session = session::named_session(&root, &home, &key).ok()?;
    let end = runtime::now_ms();
    let duration = event
        .get("duration_ms")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        .min(86400000) as f64;
    let capture = observe_cli::Capture {
        executable,
        args,
        stdout: body.into(),
        stderr: String::new(),
        exit_code: if client == "codex" {
            Some(0)
        } else {
            out.get("exitCode").and_then(Value::as_i64)
        },
        timed_out: false,
        started_at: runtime::iso(end - duration),
        finished_at: runtime::iso(end),
        duration_ms: duration,
        signal: None,
    };
    let observation = observe_cli::observe_capture(
        &capture,
        root.to_str()?,
        &session,
        &home,
        Some(session_id),
        false,
    )?
    .ok()?;
    let JsValue::String(text) = observation.get("text")? else {
        return None;
    };
    let JsValue::String(id) = observation.get("resultId")? else {
        return None;
    };
    let paths = mana_core::execute::result_paths(home.to_str()?, &session, id);
    let alternative = if capture.exit_code.is_none() {
        std::fs::read_to_string(&paths.stdout)
            .ok()
            .and_then(|raw| without_status(&capture, &raw, id))
    } else {
        None
    };
    let text = alternative.as_ref().unwrap_or(text);
    let value = format!("{prefix}{text}");
    let skip = !text.contains(id)
        || tokens(&value) >= tokens(body)
        || body
            .lines()
            .filter(|l| mana_core::signals::is_critical_line(l))
            .any(|l| !text.contains(l));
    let proof = json!({"version":1,"client":client,"id":id,"originalTokens":tokens(body),"deliveredTokens":if skip{tokens(body)}else{tokens(&value)},"replace":!skip,"unknownExit":capture.exit_code.is_none()});
    // A hook receipt is a proposal. Only the client's trace establishes delivery.
    let receipt = Path::new(&paths.directory).join("launch.json");
    std::fs::write(receipt, proof.to_string()).ok()?;
    if skip {
        let _ = mana_core::session_state::Ledger::new(&home, &session)
            .mark_not_presented(id, runtime::now_ms());
        return None;
    }
    if client == "claude" {
        let mut updated = out.clone();
        updated["stdout"] = json!(text);
        return Some(
            json!({"hookSpecificOutput":{"hookEventName":"PostToolUse","updatedToolOutput":updated}}),
        );
    }
    Some(json!({"continue":false,"stopReason":value}))
}

pub fn post(client: &str) {
    let mut bytes = Vec::new();
    let limit = 16 * 1024 * 1024;
    let answer = io::stdin()
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .ok()
        .filter(|n| *n <= limit as usize)
        .and_then(|_| serde_json::from_slice(&bytes).ok())
        .and_then(|v| response(client, &v))
        .unwrap_or_else(|| json!({}));
    println!("{answer}");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn literal_only() {
        for c in [
            "git status",
            "git diff",
            "rg -n foo 'a b'",
            "mvn.cmd -o test",
            "node --test",
            "npm test",
            "rg --files",
            "tsc --noEmit",
        ] {
            assert!(route(c).is_some(), "{c}")
        }
        for c in [
            "mana run git status",
            "git status | more",
            "git status > a",
            "rg -n x && echo y",
            "git status; git log",
            "Set-Location a\ngit status",
            "git status --porcelain",
            "git diff --stat",
            "rg --json -n x",
            "rg -n $foo",
            "cat f",
            "git status '",
            "node -e hello",
            "",
        ] {
            assert!(route(c).is_none(), "{c}")
        }
    }
    #[test]
    fn status_required() {
        assert!(codex_text(&json!("Process exited with code 1\nOutput:\nfail")).is_none());
        assert!(codex_text(&json!({"session_id":123,"output":"running"})).is_none());
        assert_eq!(
            codex_text(&json!("Exit code: 0\nOutput:\nok")).unwrap().0,
            "ok"
        );
    }
}
