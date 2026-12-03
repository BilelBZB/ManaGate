//! Experimental representation selector. Input consists exclusively of already-redacted
//! synthetic evidence. The deployed Mana command never loads or invokes this executable.
mod filters;
mod capture;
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
            .arg("--import").arg(std::env::var("MANA_LAB_PRELOAD")?)
            .arg(entry).args(&args[1..])
            .env("MANA_LAB_KERNEL", std::env::current_exe()?).status()?;
        std::process::exit(status.code().unwrap_or(1));
    }
    if let [op,id,stream]=args.as_slice(){if op=="recall"{return capture::recall(std::path::Path::new(&std::env::var("MANA_HOME")?),id,stream);}}
    #[cfg(feature = "tiktoken")]
    let encoder = tiktoken_rs::o200k_base()?;
    #[cfg(feature = "tiktoken")]
    let count = |s: &str| encoder.encode_ordinary(s).len();
    #[cfg(feature = "prebuilt")]
    let count = |s: &str| bpe_openai::o200k_base().count(s);

    if args.first().map(String::as_str)==Some("capture"){std::process::exit(capture::run(&args[1..],count)?);}
    let input = io::stdin();
    let mut output = io::stdout().lock();
    for line in input.lock().lines() {
        let line = line?;
        if args.first().map(String::as_str)==Some("parity"){
            let row:serde_json::Value=serde_json::from_str(&line)?;
            let raw=row["raw"].as_str().ok_or("missing text")?;
            let redacted=filters::redact(raw);
            let name=row["profile"].as_str();
            let body=name.map(|p|filters::body(raw,&filters::POLICY.profiles[p])).transpose()?;
            let route=row["executable"].as_str().and_then(|cmd|filters::route(cmd,&row["args"].as_array().into_iter().flatten().filter_map(|s|s.as_str().map(str::to_owned)).collect::<Vec<_>>()));
            serde_json::to_writer(&mut output,&serde_json::json!({"tokens":count(raw),"body":body,"redacted":redacted,"route":route}))?;
            writeln!(output)?;output.flush()?;continue;
        }
        if args.first().map(String::as_str) == Some("count") {
            let text: String = serde_json::from_str(&line)?;
            writeln!(output, "{}", count(&text))?;
            output.flush()?;
            continue;
        }
        let cases: Vec<Case> = serde_json::from_str(&line)?;
        let decisions: Vec<_> = cases.iter().map(|case| {
            let raw = count(&case.raw);
            let compact = count(&case.candidate);
            (raw, compact, case.eligible && compact < raw)
        }).collect();
        serde_json::to_writer(&mut output, &decisions)?;
        writeln!(output)?;
        output.flush()?;
    }
    Ok(())
}
