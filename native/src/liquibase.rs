//! Standalone Liquibase observations share the compiled RTK/Mana noise and diagnostic rules.
use crate::{filters, tokens};
use regex::{RegexBuilder, RegexSet};
use serde::Deserialize;
use std::{
    io::{self, Read},
    sync::LazyLock,
};

static NOISE: LazyLock<RegexSet> = LazyLock::new(|| {
    RegexSet::new(&filters::POLICY.liquibase.noise).expect("compiled Liquibase rules")
});
static CRITICAL: LazyLock<regex::Regex> = LazyLock::new(|| {
    RegexBuilder::new(&filters::POLICY.liquibase.critical)
        .case_insensitive(true)
        .build()
        .expect("compiled diagnostic rule")
});
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    stdout: String,
    stderr: String,
    id: String,
    exit: Option<i32>,
    timed_out: bool,
}
pub fn observation() -> Result<(), Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    io::stdin()
        .lock()
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Liquibase observation exceeds budget".into());
    }
    let input: Input = serde_json::from_slice(&bytes)?;
    let status = if input.timed_out || input.exit.is_none() {
        "UNKNOWN"
    } else if input.exit != Some(0) {
        "FAIL"
    } else if input.stdout.trim().is_empty() && input.stderr.trim().is_empty() {
        "UNKNOWN"
    } else {
        "PASS"
    };
    let head = format!(
        "[MANA LIQUIBASE] status={status} exit_code={}",
        input
            .exit
            .map_or_else(|| "unknown".into(), |e| e.to_string())
    );
    let frame = |omitted, body: &str, err: &str| {
        let mut lines = vec![
            head.clone(),
            format!(
                "omitted_stdout_lines={omitted} timed_out={}",
                input.timed_out
            ),
        ];
        if !body.is_empty() {
            lines.push(body.into())
        }
        if !err.is_empty() {
            lines.push(format!("stderr (complete):\n{err}"))
        }
        lines.push(format!("result={}", input.id));
        lines.join("\n")
    };
    let mut retained = Vec::new();
    let mut omitted = 0;
    for (i, line) in filters::strip_ansi(&input.stdout).lines().enumerate() {
        if status == "PASS" && !CRITICAL.is_match(line) && NOISE.is_match(line) {
            omitted += 1
        } else {
            retained.push(format!("stdout:{}: {line}", i + 1))
        }
    }
    let raw = frame(0, &input.stdout, &input.stderr);
    let compact = frame(
        omitted,
        &retained.join("\n"),
        &filters::strip_ansi(&input.stderr),
    );
    let raw_cost = tokens(&raw);
    let compact_cost = tokens(&compact);
    let lossy = omitted > 0 && compact_cost < raw_cost;
    let (text, sent) = if lossy {
        (compact, compact_cost)
    } else {
        (raw, raw_cost)
    };
    serde_json::to_writer(
        io::stdout().lock(),
        &serde_json::json!({"status":status,"text":text,"lossy":lossy,"sentTokens":sent,"rawTokens":tokens(&format!("{}\n{}",input.stdout,input.stderr))}),
    )?;
    Ok(())
}
