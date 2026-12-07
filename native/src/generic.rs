//! Conservative generic reducer, native twin of `src/reducers/generic/reducer.ts` (R6, lot L2).
//!
//! Used when no structured adapter recognises the command. Small outputs come back nearly
//! verbatim; large ones keep a head, every diagnostic line and a tail, plus the retrieval handle.
//! JavaScript semantics reproduced: ANSI stripping, `\r(?!\n)` → newline, `split(/\r?\n/)`,
//! `trimEnd` with the ECMAScript whitespace set, and the diagnostic pattern with ASCII `\b` and
//! ASCII-only case folding (`/i` without `u`; `É` still folds with `é`). Token counts use the
//! native o200k counter, already held equal to the TypeScript tokenizer by `validate tokenizers`.
//! Contract: `benchmarks/native/generic-parity.mjs`.

use regex::Regex;
use std::sync::LazyLock;

static ANSI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])").expect("ansi"));

fn ci(word: &str) -> String {
    word.chars()
        .map(|c| match c {
            'É' | 'é' => "[éÉ]".to_owned(),
            c if c.is_ascii_alphabetic() => {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            }
            c => regex::escape(&c.to_string()),
        })
        .collect()
}

static DIAGNOSTIC: LazyLock<Regex> = LazyLock::new(|| {
    let alts = [
        ci("ERROR"),
        ci("ERREUR"),
        ci("FATAL"),
        format!("{}(?:{}|{})?", ci("FAIL"), ci("ED"), ci("URE")),
        ci("ÉCHEC"),
        ci("ECHEC"),
        ci("Exception"),
        format!("{}(?:{})?", ci("WARN"), ci("ING")),
        ci("AVERTISSEMENT"),
    ];
    Regex::new(&format!(r"(?-u:\b)(?:{})(?-u:\b)", alts.join("|"))).expect("diagnostic")
});

/// ECMAScript `trimEnd`.
fn trim_end(s: &str) -> &str {
    s.trim_end_matches(|c: char| {
        matches!(
            c,
            '\u{9}'..='\u{d}'
                | ' '
                | '\u{a0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
        )
    })
}

fn normalize_lines(raw: &str) -> Vec<String> {
    let stripped = ANSI.replace_all(raw, "");
    // `\r(?!\n)` → `\n`.
    let mut text = String::with_capacity(stripped.len());
    let mut chars = stripped.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' && chars.peek() != Some(&'\n') {
            text.push('\n');
        } else {
            text.push(c);
        }
    }
    // `split(/\r?\n/)`.
    text.split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_owned())
        .collect()
}

fn dedupe_exact(lines: Vec<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut previous: Option<String> = None;
    let mut count = 0usize;
    for line in lines {
        if previous.as_deref() == Some(line.as_str()) {
            count += 1;
            continue;
        }
        if let Some(p) = previous.take() {
            out.push(if count > 1 {
                format!("{p} ×{count}")
            } else {
                p
            });
        }
        previous = Some(line);
        count = 1;
    }
    if let Some(p) = previous {
        out.push(if count > 1 {
            format!("{p} ×{count}")
        } else {
            p
        });
    }
    out
}

/// Outcome of [`reduce_generic`], the fields of the TypeScript `ManaResult` it builds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Generic {
    /// `PASS`, `FAIL` or `UNKNOWN`.
    pub status: &'static str,
    /// Delivered text.
    pub text: String,
    /// Tokens of the raw output.
    pub raw_tokens: usize,
    /// Tokens of `text`.
    pub returned_tokens: usize,
    /// Whether lines were dropped.
    pub lossy: bool,
}

/// `reduceGeneric` on already redacted streams.
pub fn reduce_generic(
    stdout: &str,
    stderr: &str,
    exit_code: Option<i64>,
    timed_out: bool,
    id: &str,
    count: impl Fn(&str) -> usize,
) -> Generic {
    let raw = if stderr.is_empty() {
        stdout.to_owned()
    } else {
        let sep = if !stdout.is_empty() && !stdout.ends_with('\n') {
            "\n"
        } else {
            ""
        };
        format!("{stdout}{sep}{stderr}")
    };
    let raw_tokens = count(&raw);
    let status = if timed_out {
        "UNKNOWN"
    } else {
        match exit_code {
            Some(0) => "PASS",
            None => "UNKNOWN",
            Some(_) => "FAIL",
        }
    };
    let normalized = dedupe_exact(normalize_lines(&raw));
    let (body, lossy) = if raw_tokens < 2_000 {
        (trim_end(&normalized.join("\n")).to_owned(), false)
    } else {
        let mut selected: Vec<String> = normalized.iter().take(20).cloned().collect();
        let mut seen: std::collections::HashSet<String> = selected.iter().cloned().collect();
        for line in normalized.iter().filter(|l| DIAGNOSTIC.is_match(l)) {
            if seen.insert(line.clone()) {
                selected.push(line.clone());
            }
        }
        let tail_start = normalized.len().saturating_sub(20);
        for line in &normalized[tail_start..] {
            if !selected.contains(line) {
                selected.push(line.clone());
            }
        }
        (trim_end(&selected.join("\n")).to_owned(), true)
    };
    let prefix = if timed_out {
        format!("[MANA]\nstatus={status}\ntimed_out=true")
    } else {
        format!("[MANA]\nstatus={status}")
    };
    let candidate = if body.is_empty() {
        format!("{prefix}\nresult={id}")
    } else {
        format!("{prefix}\n{body}\nresult={id}")
    };
    let candidate_tokens = count(&candidate);
    let text = if raw_tokens < 2_000 && candidate_tokens as f64 >= raw_tokens as f64 * 0.4 {
        if raw.is_empty() {
            format!("{prefix}\nresult={id}")
        } else {
            format!("{prefix}\n{}\nresult={id}", trim_end(&raw))
        }
    } else {
        candidate
    };
    let returned_tokens = count(&text);
    Generic {
        status,
        text,
        raw_tokens,
        returned_tokens,
        lossy,
    }
}

/// `mana internal generic`: one JSON request per line
/// `{"stdout":…,"stderr":…,"exitCode":0|null,"timedOut":false,"id":"…"}`, one JSON answer per line.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        stdout: String,
        stderr: String,
        exit_code: Option<i64>,
        timed_out: bool,
        id: String,
    }
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let r: Request = serde_json::from_str(&line?)?;
        let g = reduce_generic(
            &r.stdout,
            &r.stderr,
            r.exit_code,
            r.timed_out,
            &r.id,
            crate::tokens,
        );
        serde_json::to_writer(
            &mut out,
            &serde_json::json!({"status":g.status,"text":g.text,"rawTokenEstimate":g.raw_tokens,
                "returnedTokenEstimate":g.returned_tokens,"lossy":g.lossy}),
        )?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
