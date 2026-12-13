//! Platform alpha entry point. Dispatch happens exactly once, before the tool process starts.
use std::ffi::OsString;
use std::io::{self, IsTerminal, Write};
use std::process::Command;

mod dashboard;
mod hook_fast;
mod launch;
mod project;
use mana_core::trace;

/// A delegated command whose TypeScript runtime cannot start: say so, not an OS debug dump.
fn node_error(e: std::io::Error) -> Box<dyn std::error::Error> {
    if e.kind() == std::io::ErrorKind::NotFound {
        "Node.js was not found: this hybrid package (.mana-hybrid) delegates this command to the \
         historical TypeScript runtime (dist/); install Node.js 22 or later, or use the native package"
            .into()
    } else {
        format!("Node.js could not be started for a delegated command: {e}").into()
    }
}

fn main() {
    if let Err(e) = run() {
        // `Display`, not the `Debug` dump `main` would print for an error it returns.
        eprintln!("Error: {}", mana_core::filters::redact(&e.to_string()));
        std::process::exit(1);
    }
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    trace::start();
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    if args.first().is_some_and(|op| op == "launch") {
        return launch::launch(&args[1..]);
    }
    if let [op, client] = args.as_slice() {
        if op == "post-shell" {
            launch::post(client.to_str().unwrap_or(""));
            return Ok(());
        }
    }
    if args.first().is_some_and(|op| op == "reduce")
        && args.get(1).is_some_and(|flag| flag == "--shell")
    {
        let [_, _, dialect, dash, body] = args.as_slice() else {
            return Err(
                "expected reduce --shell powershell|bash -- <one pipeline argument>".into(),
            );
        };
        if dash != "--" {
            return Err("expected -- before pipeline".into());
        }
        std::process::exit(mana_core::capture::shell_final(
            dialect.to_str().ok_or("invalid shell name")?,
            body,
        )?);
    }
    let text: Option<Vec<String>> = args.iter().map(|s| s.to_str().map(str::to_owned)).collect();
    if let Some([internal, op, rest @ ..]) = text.as_deref() {
        if internal == "internal" && op == "token-count" && rest.is_empty() {
            return mana_core::indexed::run_token_count();
        }
        if internal == "internal" && op == "signals" && rest.is_empty() {
            return mana_core::signals::run_internal();
        }
        if internal == "internal" && op == "zod-mission" && rest.is_empty() {
            return mana_core::zod_schema::run_internal();
        }
        if internal == "internal" && op == "v8-json" && rest.is_empty() {
            return mana_core::v8_json::run_internal();
        }
        if internal == "internal" && op == "codec" && rest.is_empty() {
            return mana_core::codec::run_internal();
        }
        if internal == "internal" && op == "raw-delta" && rest.is_empty() {
            return mana_core::raw_delta::run_internal();
        }
        if internal == "internal" && op == "novelty" && rest.is_empty() {
            return mana_core::novelty::run_internal();
        }
        if internal == "internal" && op == "engine-cost" && rest.is_empty() {
            return mana_core::engine_cost::run_internal();
        }
        if internal == "internal" && op == "pack" && rest.is_empty() {
            return mana_core::pack::run_internal();
        }
        if internal == "internal" && op == "span-contract" && rest.is_empty() {
            return mana_core::span_contract::run_internal();
        }
        if internal == "internal" && op == "delivery" && rest.is_empty() {
            return mana_core::delivery::run_internal();
        }
        if internal == "internal" && op == "session-resolve" && rest.is_empty() {
            return mana_core::session::run_internal();
        }
        if internal == "internal" && op == "liquibase-reduce" && rest.is_empty() {
            return mana_core::execute::run_internal_liquibase();
        }
        if internal == "internal" && op == "route" && rest.is_empty() {
            return mana_core::exec_route::run_internal();
        }
        if internal == "internal" && op == "graph-impact-batch" && rest.is_empty() {
            return mana_core::graph_impact::run_batch_diagnostic();
        }
        if internal == "internal" && op == "win-shim" && rest.is_empty() {
            return mana_core::win_shim::run_internal();
        }
        if internal == "internal" && op == "pipeline-classify" && rest.is_empty() {
            return mana_core::pipeline::run_internal();
        }
        if internal == "internal" && op == "dev-reduce" && rest.is_empty() {
            return mana_core::dev_tools::run_internal();
        }
        if internal == "internal" && op == "generic" && rest.is_empty() {
            return mana_core::generic::run_internal();
        }
        if internal == "internal" && op == "security" && rest.is_empty() {
            return mana_core::security::run_internal();
        }
        if internal == "internal" && op == "js-json" && rest.is_empty() {
            return mana_core::js_json::run_internal();
        }
        if internal == "internal" && op == "prune" {
            return mana_core::retention::run_internal(rest);
        }
        if internal == "internal" && op == "state" {
            return mana_core::session_state::run_internal(rest);
        }
        if internal == "internal" && op == "lock-increment" {
            return mana_core::file_lock::run_increment(rest);
        }
    }
    if let Some([internal, op]) = text.as_deref() {
        if internal == "internal" && op == "span-dedup" {
            return mana_core::span_dedup::run_internal();
        }
        if internal == "internal" && op == "maven-collect" {
            return mana_core::maven::collect::run();
        }
        if internal == "internal"
            && matches!(
                op.as_str(),
                "render-stream"
                    | "maven-stream"
                    | "maven-xml"
                    | "maven-render"
                    | "liquibase-render"
                    | "dev-render"
                    | "age-preview"
            )
        {
            return mana_core::renderer::run(op);
        }
    }
    trace::mark("pre-package");
    let package = std::env::current_exe()?;
    #[cfg(unix)]
    let package = package.canonicalize()?;
    let package = package.parent().ok_or("installation has no parent")?;
    if args.is_empty() && io::stdin().is_terminal() && io::stdout().is_terminal() {
        dashboard::run(package)?;
        return Ok(());
    }
    if args.is_empty() {
        // An invocation without a command (no terminal): usage on stderr, exit code 2.
        eprintln!("{}", mana_core::usage_text());
        std::process::exit(2);
    }
    if let Some(code) = args
        .iter()
        .map(|a| a.to_str().map(str::to_owned))
        .collect::<Option<Vec<String>>>()
        .and_then(|a| mana_core::help::run_cli(&a))
    {
        std::process::exit(code);
    }
    trace::mark("pre-run");
    // `mana run -- <command…>`: native when the route is ported, otherwise delegated before it runs.
    if let Some([op, rest @ ..]) = text.as_deref() {
        if op == "run" {
            if let Some((command, flags)) = mana_core::execute::parse_run(rest) {
                trace::path("run-native");
                if let mana_core::execute::CliOutcome::Exit(code) =
                    mana_core::execute::run_cli(command, flags)
                {
                    trace::mark("output");
                    trace::flush();
                    std::process::exit(code);
                }
            }
        }
    }
    if let Some(text) = text.as_deref() {
        let parsed = match text {
            [op, dash, command, argv @ ..] if op == "reduce" && dash == "--" => Some((
                std::env::var("MANA_STORAGE").as_deref() == Ok("memory"),
                command,
                argv,
            )),
            [op, flag, dash, command, argv @ ..]
                if op == "reduce" && flag == "--memory" && dash == "--" =>
            {
                Some((true, command, argv))
            }
            _ => None,
        };
        if let Some((memory, command, argv)) = parsed {
            if let Some(route) = mana_core::registry::classify(command, argv) {
                if !(cfg!(windows) && matches!(route, mana_core::registry::Route::Build)) {
                    trace::path("reduce-native");
                    let scope = if memory {
                        None
                    } else {
                        project::scope(package)?
                    };
                    trace::mark("scope");
                    if scope.is_none() {
                        trace::disable_profile_file();
                    }
                    let mut request = vec![
                        if scope.is_some() { "auto" } else { "memory" }.to_owned(),
                        command.clone(),
                    ];
                    request.extend_from_slice(argv);
                    let result = mana_core::capture::run_scoped(
                        &request,
                        mana_core::tokens,
                        true,
                        scope.as_ref().map(|s| s.home.as_path()),
                        scope.as_ref().map_or("", |s| &s.session),
                    )?;
                    trace::mark("capture");
                    io::stdout().write_all(result.stdout.as_bytes())?;
                    io::stderr().write_all(result.stderr.as_bytes())?;
                    trace::mark("output");
                    trace::flush();
                    std::process::exit(result.exit);
                }
            }
        }
    }
    // `mana mcp` with the developer profile: the native stdio server.
    // `mana mcp …`: the TypeScript dispatcher starts the server whatever follows `mcp`.
    if text
        .as_deref()
        .and_then(<[String]>::first)
        .map(String::as_str)
        == Some("mcp")
        && mana_core::mcp::native_profile()
    {
        trace::path("mcp-native");
        trace::mark("mcp.ready");
        trace::flush_trace();
        let result = mana_core::mcp::serve();
        trace::mark("mcp.serve");
        trace::flush_profile();
        result?;
        return Ok(());
    }
    // `mana observe <capture|->`: a client-reported observation.
    let mut replay: Option<Vec<u8>> = None;
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::observe_cli::run_cli(args, &mut replay) {
            trace::path("observe-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana session hook`: hook JSON on stdin, scoped session ID on stdout.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::session::hook_cli(args, &mut replay) {
            trace::path("session-hook-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // Advisory repetition report over the session's own receipts (R5, native only).
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::repeats::run_cli(args) {
            trace::path("repeats-native");
            trace::flush();
            std::process::exit(code);
        }
        if let Some(code) = mana_core::reuse::run_cli(args) {
            trace::path("reuse-native");
            trace::flush();
            std::process::exit(code);
        }
        if let Some(code) = mana_core::value::run_cli(args) {
            trace::path("value-native");
            trace::flush();
            std::process::exit(code);
        }
        if let Some(code) = mana_core::self_install::run_cli(args) {
            trace::path("self-native");
            trace::flush();
            std::process::exit(code);
        }
        if let Some(code) = mana_core::learn::run_cli(args) {
            trace::path("learn-native");
            trace::flush();
            std::process::exit(code);
        }
        if let Some(code) = mana_core::memory::run_cli(args) {
            trace::path("memory-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // Session metrics and state: `stats`, `gain`, `session`, `state`, `state goal`.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::stats::run_cli(args) {
            trace::path("stats-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // Graph operations over validated source indexes, and SQL/cache-only indexing.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::graph_workspace::run_cli(args) {
            trace::path("graph-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana bridge import|export … json|diff|report|verify|record`: shared missions.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::bridge::run_cli(args) {
            trace::path("bridge-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana skills search|show|sections …`: the bundled reviewed skills.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::skills::run_cli(args, package) {
            trace::path("skills-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana tools search <query> [catalog] [limit]`: the bundled API catalog.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::catalog::tools_cli(args, package) {
            trace::path("catalog-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana doctor --context`, `mana adoption report|label …`: no session resolved.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::integration::run_cli(args) {
            trace::path("integration-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana benchmark [transcript] <file>`: offline measurements, no session resolved.
    if let Some(args) = text.as_deref() {
        if let Some(code) = mana_core::metrics_cli::run_cli(args) {
            trace::path("benchmark-native");
            trace::flush();
            std::process::exit(code);
        }
    }
    // `mana codec decode <file>`: no session is resolved for it.
    if let Some([op, decode, file, ..]) = text.as_deref() {
        if op == "codec" && decode == "decode" && !file.is_empty() {
            if let Some(code) = mana_core::codec::decode_cli(file) {
                trace::path("codec-native");
                trace::flush();
                std::process::exit(code);
            }
        }
    }
    // Evidence retrieval: `recall`, `result show|page|grep|around|report|diagnostics`, `debug raw`,
    // `coverage result`.
    if let Some([op, ..]) = text.as_deref() {
        let second = text.as_deref().and_then(|t| t.get(1)).map(String::as_str);
        let nonempty = |i: usize| {
            text.as_deref()
                .and_then(|t| t.get(i))
                .is_some_and(|t| !t.is_empty())
        };
        let pack = op == "context"
            && (second == Some("pack")
                || (second == Some("find") && nonempty(2))
                || (second == Some("search") && nonempty(2) && nonempty(3)));
        let coverage = op == "coverage"
            && matches!(
                text.as_deref().and_then(|t| t.get(1)).map(String::as_str),
                Some("result" | "codex" | "claude")
            )
            && text
                .as_deref()
                .and_then(|t| t.get(2))
                .is_some_and(|t| !t.is_empty());
        let discover = matches!(op.as_str(), "discover" | "session")
            && matches!(second, Some("codex" | "claude"))
            && nonempty(2);
        if matches!(op.as_str(), "recall" | "result" | "debug") || pack || coverage || discover {
            if let mana_core::retrieval::Outcome::Exit(code) =
                mana_core::retrieval::run_cli(text.as_deref().unwrap_or(&[]))
            {
                trace::path("retrieval-native");
                trace::flush();
                std::process::exit(code);
            }
        }
    }
    // `mana reduce -- <command…>` outside the native fast routes: `runCli(reduce=true)`.
    if let Some([op, rest @ ..]) = text.as_deref() {
        if op == "reduce" && rest.first().map(String::as_str) != Some("--shell") {
            if let Some((command, flags)) = mana_core::execute::parse_cli(rest, true) {
                trace::path("reduce-run-native");
                if let mana_core::execute::CliOutcome::Exit(code) =
                    mana_core::execute::run_cli(command, flags)
                {
                    trace::mark("output");
                    trace::flush();
                    std::process::exit(code);
                }
            }
        }
    }
    // Delegation exists only in a package explicitly marked hybrid; otherwise every refusal is
    // native, whatever `dist/` or Node installation happens to be present.
    let hybrid = mana_core::runtime::hybrid_entry(package);
    let entry = hybrid
        .clone()
        .unwrap_or_else(|| package.join("dist/cli/index.js"));
    // Claude Code runs this hook after every Bash call: answer the common cases without Node.
    if let Some(outcome) = text.as_deref().and_then(hook_fast::handle) {
        match outcome {
            hook_fast::Outcome::Answer(json) => {
                println!("{json}");
                trace::path("hook-native");
                trace::mark("output");
                trace::flush();
                return Ok(());
            }
            hook_fast::Outcome::Thrown(text) => {
                eprintln!("{}", mana_core::filters::redact(&text));
                trace::path("hook-native");
                trace::flush();
                std::process::exit(1);
            }
            hook_fast::Outcome::Delegate(input) => {
                if hybrid.is_none() {
                    // Native-only package: every valid event is answered natively; what remains
                    // here is what TypeScript rejects (malformed JSON, invalid explicit session,
                    // a ledger it refuses). Same outcome: nothing on stdout, one `Error:` line,
                    // exit 1 (non-blocking for Claude Code, which blocks only on exit 2). The
                    // hook input is never echoed.
                    eprintln!("Error: {}", hook_fast::rejection(&input));
                    trace::path("hook-native-only-rejected");
                    trace::flush();
                    std::process::exit(1);
                }
                let mut child = Command::new("node")
                    .arg(&entry)
                    .args(&args)
                    .stdin(std::process::Stdio::piped())
                    .spawn()
                    .map_err(node_error)?;
                // Write then close stdin so the TypeScript reader sees end of input.
                let written = child
                    .stdin
                    .take()
                    .ok_or("hook stdin unavailable")?
                    .write_all(&input);
                if let Err(e) = written {
                    // The TypeScript hook may stop reading early (16 MiB limit); that is not an error.
                    if e.kind() != io::ErrorKind::BrokenPipe {
                        return Err(e.into());
                    }
                }
                let code = child.wait()?.code().unwrap_or(1);
                trace::path("hook-delegated");
                trace::mark("node");
                trace::flush();
                std::process::exit(code);
            }
        }
    }
    if hybrid.is_none() {
        // Native-only package: the native routes refused this call (unported variant or an error
        // path whose exact TypeScript message is not reproduced). Same shape as the CLI's
        // top-level catch: one `Error: …` line on stderr, exit code 1. Arguments may carry
        // secrets, so only a known subcommand name is ever echoed, never an argument value.
        eprintln!(
            "Error: not available in the native-only package: {} (unported variant, or stored data this version cannot read exactly; run mana doctor and report both)",
            native_only_label(&args)
        );
        trace::path("native-only-refused");
        trace::flush();
        std::process::exit(1);
    }
    if let Some(input) = replay {
        // stdin was consumed by the native attempt: hand the same bytes to TypeScript.
        let mut child = Command::new("node")
            .arg(&entry)
            .args(&args)
            .stdin(std::process::Stdio::piped())
            .spawn()
            .map_err(node_error)?;
        let _ = child
            .stdin
            .take()
            .ok_or("stdin unavailable")?
            .write_all(&input);
        trace::path("node");
        trace::flush();
        std::process::exit(child.wait()?.code().unwrap_or(1));
    }
    let mut node = Command::new("node");
    node.arg(entry).args(args);
    trace::path("node");
    trace::flush();
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(node_error(node.exec()))
    }
    #[cfg(not(unix))]
    {
        std::process::exit(node.status().map_err(node_error)?.code().unwrap_or(1));
    }
}

/// The subcommand to name in a native-only refusal: only fixed command words, never a value.
fn native_only_label(args: &[std::ffi::OsString]) -> String {
    const WORDS: &[&str] = &[
        "run",
        "reduce",
        "session",
        "observe",
        "context",
        "result",
        "debug",
        "stats",
        "gain",
        "activate",
        "deactivate",
        "adoption",
        "doctor",
        "mcp",
        "hook",
        "codec",
        "benchmark",
        "discover",
        "recall",
        "coverage",
        "state",
        "skills",
        "bridge",
        "graph",
        "tools",
        "pack",
        "show",
        "page",
        "grep",
        "around",
        "raw",
        "label",
        "report",
        "search",
        "find",
        "decode",
        "transcript",
        "policy",
        "goal",
        "checkpoint",
        "resume",
        "sections",
        "select",
        "open-local",
        "import",
        "export",
        "diff",
        "record",
        "handoff",
        "verify",
        "validate",
        "index",
        "map",
        "query",
        "impact",
        "delta",
        "restore",
        "diagnostics",
        "codex",
        "claude",
        "gemini",
    ];
    let words: Vec<&str> = args
        .iter()
        .take(2)
        .map_while(|a| a.to_str().filter(|w| WORDS.contains(w)))
        .collect();
    if words.is_empty() {
        "this command".to_owned()
    } else {
        format!("mana {}", words.join(" "))
    }
}
