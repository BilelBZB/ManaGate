//! Experimental representation selector. Input consists exclusively of already-redacted
//! synthetic evidence. The deployed Mana command never loads or invokes this executable.
#[cfg(feature = "prebuilt")]
use mana_core::indexed;
use mana_core::{capture, cascade, filters, proof, stream};
use serde::Deserialize;
use std::io::{self, BufRead, Write};

#[derive(Deserialize)]
struct Case {
    raw: String,
    candidate: String,
    eligible: bool,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Hybrid control: measure the native front-end boundary before unchanged TypeScript work.
    if std::env::args().nth(1).as_deref() == Some("typescript") {
        let status = std::process::Command::new("node")
            .arg("benchmarks/native/replay.mjs")
            .status()?;
        std::process::exit(status.code().unwrap_or(1));
    }
    let args: Vec<_> = std::env::args().skip(1).collect();
    if matches!(args.as_slice(), [name, ..] if name == "cli") {
        let entry = std::env::var("MANA_LAB_CLI")?;
        let status = std::process::Command::new("node")
            .arg("--import")
            .arg(std::env::var("MANA_LAB_PRELOAD")?)
            .arg(entry)
            .args(&args[1..])
            .env("MANA_LAB_KERNEL", std::env::current_exe()?)
            .status()?;
        std::process::exit(status.code().unwrap_or(1));
    }
    if args.first().map(String::as_str) == Some("redact-stream") {
        stream::copy(io::stdin().lock(), io::stdout().lock())?;
        return Ok(());
    }
    // Lets the parity suite prove this binary carries the rules `value.ts` currently declares.
    if args.first().map(String::as_str) == Some("policy-digest") {
        println!("{}", filters::policy_digest());
        return Ok(());
    }
    if let [op, id, stream] = args.as_slice() {
        if op == "recall" {
            let mut evidence = proof::verified(
                std::path::Path::new(&std::env::var("MANA_HOME")?),
                id,
                stream,
            )?;
            io::copy(&mut evidence, &mut io::stdout().lock())?;
            return Ok(());
        }
    }
    #[cfg(feature = "tiktoken")]
    let encoder =
        std::cell::LazyCell::new(|| tiktoken_rs::o200k_base().expect("embedded o200k encoder"));
    #[cfg(feature = "tiktoken")]
    let count = |s: &str| encoder.encode_ordinary(s).len();
    #[cfg(feature = "prebuilt")]
    let full_only = std::env::var_os("MANA_LAB_FULL_BPE").is_some();
    #[cfg(feature = "prebuilt")]
    let count = |s: &str| {
        if !full_only {
            if let Some(n) = indexed::count(s) {
                return n;
            }
        }
        bpe_openai::o200k_base().count(s)
    };

    if let [op, id, stream, age] = args.as_slice() {
        if op == "preview" {
            let raw = capture::recover(
                std::path::Path::new(&std::env::var("MANA_HOME")?),
                id,
                stream,
            )?;
            io::stdout()
                .write_all(cascade::preview(&raw, id, stream, age.parse()?, count).as_bytes())?;
            return Ok(());
        }
    }
    if args.first().map(String::as_str) == Some("fixture-capture") {
        // This entry point exists only in the laboratory binary. READY is written by the
        // actual descendant. ARMED releases it after the controller starts the measured phase.
        let ready = std::path::PathBuf::from(std::env::var_os("READY").ok_or("missing READY")?);
        let armed = std::path::PathBuf::from(std::env::var_os("ARMED").ok_or("missing ARMED")?);
        let timeout = std::env::var("MANA_NATIVE_TIMEOUT_MS")?.parse::<u64>()?;
        let root = std::path::PathBuf::from(std::env::var_os("MANA_HOME").ok_or("missing store")?);
        let observation = capture::run_with_deadline(
            &args[1..],
            count,
            true,
            Some(&root),
            &proof::session()?,
            |_| {
                use std::time::{Duration, Instant};
                let setup = Instant::now() + Duration::from_secs(30);
                while !ready.is_file() && Instant::now() < setup {
                    std::thread::sleep(Duration::from_millis(2));
                }
                let now = Instant::now();
                if ready.is_file() && std::fs::write(&armed, b"armed").is_ok() {
                    now + Duration::from_millis(timeout)
                } else {
                    now // fail closed; the harness requires the ARMED receipt
                }
            },
        )?;
        io::stdout().write_all(observation.stdout.as_bytes())?;
        io::stderr().write_all(observation.stderr.as_bytes())?;
        std::process::exit(observation.exit);
    }
    if args.first().map(String::as_str) == Some("capture") {
        let observation = capture::run(&args[1..], count, true)?;
        io::stdout().write_all(observation.stdout.as_bytes())?;
        io::stdout().flush()?;
        io::stderr().write_all(observation.stderr.as_bytes())?;
        std::process::exit(observation.exit);
    }
    let input = io::stdin();
    let mut output = io::stdout().lock();
    for line in input.lock().lines() {
        let line = line?;
        if args.first().map(String::as_str) == Some("batch") {
            let request: Vec<String> = serde_json::from_str(&line)?;
            serde_json::to_writer(&mut output, &capture::run(&request, count, false)?)?;
            writeln!(output)?;
            output.flush()?;
            continue;
        }
        if args.first().map(String::as_str) == Some("observed-body") {
            #[derive(Deserialize)]
            struct Input {
                command: String,
                args: Vec<String>,
                stdout: String,
                stderr: String,
                exit: i32,
            }
            let input: Input = serde_json::from_str(&line)?;
            let out = filters::redact(&input.stdout);
            let body = (input.exit == 0 && input.stderr.is_empty())
                .then(|| {
                    mana_core::registry::classify(&input.command, &input.args)
                        .and_then(|route| mana_core::registry::reduce(&route, &out))
                })
                .flatten();
            serde_json::to_writer(&mut output, &body)?;
            writeln!(output)?;
            output.flush()?;
            continue;
        }
        if args.first().map(String::as_str) == Some("parity") {
            let row: serde_json::Value = serde_json::from_str(&line)?;
            let raw = row["raw"].as_str().ok_or("missing text")?;
            let redacted = filters::redact(raw);
            let name = row["profile"].as_str();
            let body = name
                .map(|p| filters::body(raw, &filters::POLICY.profiles[p]))
                .transpose()?;
            let route = row["executable"].as_str().and_then(|cmd| {
                filters::route(
                    cmd,
                    &row["args"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|s| s.as_str().map(str::to_owned))
                        .collect::<Vec<_>>(),
                )
            });
            let stderr = row["stderr"].as_str().unwrap_or("");
            let routed = route
                .map(|p| {
                    filters::streams(
                        &redacted,
                        &filters::redact(stderr),
                        &filters::POLICY.profiles[p],
                        row["exit"].as_i64().unwrap_or(0) == 0,
                    )
                })
                .transpose()?;
            serde_json::to_writer(
                &mut output,
                &serde_json::json!({"tokens":count(raw),"body":body,"redacted":redacted,"route":route,"streams":routed}),
            )?;
            writeln!(output)?;
            output.flush()?;
            continue;
        }
        if args.first().map(String::as_str) == Some("count") {
            let text: String = serde_json::from_str(&line)?;
            writeln!(output, "{}", count(&text))?;
            output.flush()?;
            continue;
        }
        let cases: Vec<Case> = serde_json::from_str(&line)?;
        let decisions: Vec<_> = cases
            .iter()
            .map(|case| {
                let raw = count(&case.raw);
                let compact = count(&case.candidate);
                (raw, compact, case.eligible && compact < raw)
            })
            .collect();
        serde_json::to_writer(&mut output, &decisions)?;
        writeln!(output)?;
        output.flush()?;
    }
    Ok(())
}
