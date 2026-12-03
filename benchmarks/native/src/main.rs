//! Experimental representation selector. Input consists exclusively of already-redacted
//! synthetic evidence. The deployed Mana command never loads or invokes this executable.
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
    #[cfg(feature = "tiktoken")]
    let encoder = tiktoken_rs::o200k_base()?;
    #[cfg(feature = "tiktoken")]
    let count = |s: &str| encoder.encode_ordinary(s).len();
    #[cfg(feature = "prebuilt")]
    let encoder = bpe_openai::o200k_base();
    #[cfg(feature = "prebuilt")]
    let count = |s: &str| encoder.count(s);

    let input = io::stdin();
    let mut output = io::stdout().lock();
    for line in input.lock().lines() {
        let cases: Vec<Case> = serde_json::from_str(&line?)?;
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
