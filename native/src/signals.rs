//! Diagnostic signals and goal anchors, native twins of `src/core/context/signals.ts`,
//! `goal-anchors.ts`, `excerpt.ts` and `diagnostic-policy.ts` (R6, lot L3).
//!
//! These choose which raw lines a reference delivery keeps, so they must select the same lines as
//! TypeScript. JavaScript details reproduced:
//! - Node's `stripVTControlCharacters` pattern (reconstructed, fuzz-checked against Node);
//! - `readline` line splitting with `crlfDelay: Infinity` (`\n`, `\r\n` and a lone `\r` end a line);
//! - `/i` without `u` (ASCII folding, `é`/`É` fold), ASCII `\b`/`\w`/`\d`, and the
//!   `failed(?![=:]0)` lookahead checked by hand;
//! - string indices, slices and lengths in UTF-16 code units. A slice that splits a surrogate
//!   pair yields U+FFFD, which is also what Node writes to stdout for a lone surrogate.
//! Contract: `benchmarks/native/signals-parity.mjs`.

use regex::Regex;
use std::sync::LazyLock;

/// Node's ANSI pattern used by `util.stripVTControlCharacters`.
static VT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"[\x1B\x{9B}][\[\]()#;?]*",
        r"(?:(?:(?:(?:;[-a-zA-Z0-9/#&.:=?%@~_]+)*",
        r"|[a-zA-Z0-9]+(?:;[-a-zA-Z0-9/#&.:=?%@~_]*)*)?",
        r"(?:\x07|\x1B\x5C|\x{9C}))",
        r"|(?:(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-PR-TZcf-ntqry=><~]))"
    ))
    .expect("vt pattern")
});

/// `util.stripVTControlCharacters`.
pub fn strip_vt(s: &str) -> String {
    VT.replace_all(s, "").into_owned()
}

/// ASCII-folding class for each letter (`é`/`É` fold together, as JavaScript `/i` does).
fn ci(word: &str) -> String {
    word.chars()
        .map(|c| match c {
            'é' | 'É' => "[éÉ]".to_owned(),
            c if c.is_ascii_alphabetic() => {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            }
            ' ' => " ".to_owned(),
            c => regex::escape(&c.to_string()),
        })
        .collect()
}

static SIGNATURE: LazyLock<Regex> = LazyLock::new(|| {
    let words = [
        "ERROR",
        "ERREUR",
        "FATAL",
        "SQLSTATE",
        "assertion",
        "traceback",
        "permission denied",
        "access denied",
        "not found",
        "refused",
        "cannot",
        "invalid",
        "failure",
        "exception",
        "caused by",
    ];
    let mut alts: Vec<String> = words.iter().map(|w| ci(w)).collect();
    alts.push(format!("{}(?:{})?", ci("WARN"), ci("ING")));
    alts.push(format!("{}-[0-9]+", ci("ORA")));
    alts.push(format!("{}[0-9]{{3,}}", ci("TS")));
    alts.push(format!("{}[0-9]{{3,}}", ci("NG")));
    Regex::new(&format!(
        r"(?-u:\b)(?:{})(?-u:\b)|[A-Za-z0-9_]+(?:{}|{})(?-u:\b)|\.(?:{}|{}):\[?[0-9]+",
        alts.join("|"),
        ci("Exception"),
        ci("Error"),
        ci("java"),
        ci("ts")
    ))
    .expect("signature")
});
static FAILED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"(?-u:\b){}(?-u:\b)", ci("failed"))).expect("failed"));

/// `isCriticalLine` on an already stripped line (`signature.test`).
fn signature(clean: &str) -> bool {
    if SIGNATURE.is_match(clean) {
        return true;
    }
    // `\bfailed(?![=:]0)\b`.
    FAILED.find_iter(clean).any(|m| {
        let rest = clean[m.end()..].as_bytes();
        !(rest.len() >= 2 && matches!(rest[0], b'=' | b':') && rest[1] == b'0')
    })
}

/// `isCriticalLine`.
pub fn is_critical_line(line: &str) -> bool {
    signature(&strip_vt(line))
}

/// UTF-16 view of a string, for JavaScript indices.
fn u16s(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}
fn from16(v: &[u16]) -> String {
    String::from_utf16_lossy(v)
}
fn is_js_space(c: char) -> bool {
    matches!(c, '\u{9}'..='\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}'
        | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// `excerpt(text, limit)`: bounded preview, preferring complete lines.
pub fn excerpt(text: &str, limit: usize) -> String {
    let units = u16s(text);
    let mut prefix: Vec<u16> = units[..limit.min(units.len())].to_vec();
    // `.replace(/[\uD800-\uDBFF]$/, "")`
    if prefix.last().is_some_and(|u| (0xd800..0xdc00).contains(u)) {
        prefix.pop();
    }
    if prefix.len() == units.len() {
        return text.to_owned();
    }
    if let Some(i) = prefix.iter().rposition(|&u| u == u16::from(b'\n')) {
        if i > 0 {
            return from16(&prefix[..i]);
        }
    }
    // `prefix.search(/\s+\S*$/u)`: start of the last whitespace run followed only by non-space.
    let s = from16(&prefix);
    let chars: Vec<char> = s.chars().collect();
    let mut end_non_space = chars.len();
    while end_non_space > 0 && !is_js_space(chars[end_non_space - 1]) {
        end_non_space -= 1;
    }
    let boundary_chars = {
        let mut i = end_non_space;
        while i > 0 && is_js_space(chars[i - 1]) {
            i -= 1;
        }
        (end_non_space > 0).then_some(i)
    };
    if let Some(b) = boundary_chars {
        let b16: usize = chars[..b].iter().map(|c| c.len_utf16()).sum();
        if b16 as f64 >= limit as f64 * 0.75 {
            return from16(&u16s(&s)[..b16]);
        }
    }
    s
}

static MAVEN_PREFIX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\[(?:ERROR|WARNING|INFO)\][\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]*").expect("prefix")
});
static FRAMEWORK_FRAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^at (?:org\.springframework\.(?:test|util)\.|org\.junit\.|org\.apache\.maven\.|org\.apache\.maven\.surefire\.|java\.base/|java\.lang\.reflect\.|jdk\.internal\.reflect\.)").expect("frame")
});
static MAVEN_NOISE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:-> \[Help [0-9]+\]|\[Help [0-9]+\] https?://cwiki\.apache\.org/|To see the full stack trace of the errors, re-run Maven|Re-run Maven using the -X switch|For more information about the errors and possible solutions|See dump files \(if any exist\)|See .+surefire-reports for the individual test results\.|-{4,}$|BUILD FAILURE$)").expect("noise")
});

/// JavaScript `goal.toLowerCase().split(/\s+/).some(t => t.length >= 4 && s.toLowerCase().includes(t))`.
pub fn goal_relevant(goal: &str, text: &str) -> bool {
    let lower = text.to_lowercase();
    goal.to_lowercase()
        .split(is_js_space)
        .any(|t| t.encode_utf16().count() >= 4 && lower.contains(t))
}

/// `neededSupplement(line, kind, goal)`.
pub fn needed_supplement(line: &str, kind: &str, goal: &str) -> bool {
    if kind != "MAVEN" {
        return true;
    }
    let trimmed = js_trim(line);
    let s = MAVEN_PREFIX.replace(trimmed, "");
    if s.is_empty() || matches!(s.as_ref(), "ERROR" | "[ERROR" | "ERROR]" | "[ERROR]") {
        return false;
    }
    if goal_relevant(goal, &s) {
        return true;
    }
    !(FRAMEWORK_FRAME.is_match(&s) || MAVEN_NOISE.is_match(&s))
}

static TERM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}0-9_]{3,}").expect("term"));
static STOP: [&str; 13] = [
    "the", "with", "for", "and", "les", "des", "pour", "avec", "latest", "last", "recent",
    "newest", "dernier",
];
static RECENT: LazyLock<Regex> = LazyLock::new(|| {
    let alts = ["latest", "last", "recent", "newest", "dernier"]
        .iter()
        .map(|w| ci(w))
        .chain([format!("{}(?:{})?", ci("récent"), ci("e"))])
        .collect::<Vec<_>>()
        .join("|");
    Regex::new(&format!(r"(?-u:\b)(?:{alts})(?-u:\b)")).expect("recent")
});

/// `goalTerms(goal)`.
pub fn goal_terms(goal: &str) -> Vec<String> {
    let lower = goal.to_lowercase();
    let mut out: Vec<String> = Vec::new();
    for m in TERM.find_iter(&lower) {
        let w = m.as_str();
        if out.iter().any(|o| o == w) {
            continue;
        }
        out.push(w.to_owned());
    }
    out.retain(|w| !STOP.contains(&w.as_str()) && w != "récent" && w != "récente");
    out.truncate(12);
    out
}

struct Anchor {
    position: usize,
    mask: u32,
    shape: String,
    excerpt: String,
    score: u32,
}

/// `GoalAnchors`: bounded shortlist of noncritical stdout lines matching goal terms.
pub struct GoalAnchors {
    words: Vec<String>,
    recent: bool,
    pool: Vec<Anchor>,
}

static DIGITS: LazyLock<Regex> = LazyLock::new(|| Regex::new("[0-9]+").expect("digits"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]+").expect("spaces")
});

impl GoalAnchors {
    /// `new GoalAnchors(goal)`.
    pub fn new(goal: &str) -> Self {
        Self {
            words: goal_terms(goal),
            recent: RECENT.is_match(goal),
            pool: Vec::new(),
        }
    }
    /// `add(line, position)`.
    pub fn add(&mut self, line: &str, position: usize) {
        if self.words.is_empty() {
            return;
        }
        let lower = u16s(&line.to_lowercase());
        let (mut mask, mut first, mut score) = (0u32, usize::MAX, 0u32);
        for (i, word) in self.words.iter().enumerate() {
            let w = u16s(word);
            if let Some(index) = lower
                .windows(w.len().max(1))
                .position(|win| win == w.as_slice())
            {
                mask |= 1 << i;
                first = first.min(index);
                score += 1;
            }
        }
        if mask == 0 {
            return;
        }
        let units = u16s(line);
        let start = first.saturating_sub(56);
        let end = (start + 320).min(units.len());
        let body = from16(&units[start.min(units.len())..end]);
        let excerpt = if start > 0 {
            format!("…{body}")
        } else {
            body
        };
        let shape =
            js_trim(&SPACES.replace_all(&DIGITS.replace_all(&excerpt.to_lowercase(), "#"), " "))
                .to_owned();
        if let Some(previous) = self
            .pool
            .iter()
            .position(|a| a.mask == mask && a.shape == shape)
        {
            if !self.recent {
                return;
            }
            self.pool.remove(previous);
        }
        self.pool.push(Anchor {
            position,
            mask,
            shape,
            excerpt,
            score,
        });
        let recent = self.recent;
        self.pool.sort_by(|a, b| {
            b.score.cmp(&a.score).then_with(|| {
                if recent {
                    b.position.cmp(&a.position)
                } else {
                    a.position.cmp(&b.position)
                }
            })
        });
        if self.pool.len() > 12 {
            self.pool.pop();
        }
    }
    /// `render()`.
    pub fn render(&self) -> Vec<String> {
        let mut unused: Vec<&Anchor> = self.pool.iter().collect();
        let mut result: Vec<&Anchor> = Vec::new();
        let mut covered = 0u32;
        while !unused.is_empty() && result.len() < 3 {
            let (mut best, mut highest) = (0usize, -1i64);
            for (i, a) in unused.iter().enumerate() {
                let gain = (a.mask & !covered).count_ones();
                let weight = i64::from(a.score) + 2 * i64::from(gain);
                if weight > highest {
                    best = i;
                    highest = weight;
                }
            }
            let selected = unused.remove(best);
            covered |= selected.mask;
            result.push(selected);
        }
        result.sort_by_key(|a| a.position);
        result
            .iter()
            .map(|a| format!("stdout:{} {}", a.position, a.excerpt))
            .collect()
    }
}

/// `readline` lines (`crlfDelay: Infinity`): `\n`, `\r\n` and lone `\r` end a line; a final
/// line without terminator is kept, a trailing terminator adds no empty line.
pub fn readline_lines(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let bytes = text.as_bytes();
    let (mut start, mut i) = (0, 0);
    while i < bytes.len() {
        match bytes[i] {
            b'\n' => {
                out.push(&text[start..i]);
                i += 1;
                start = i;
            }
            b'\r' => {
                out.push(&text[start..i]);
                i += if bytes.get(i + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                start = i;
            }
            _ => i += 1,
        }
    }
    if start < bytes.len() {
        out.push(&text[start..]);
    }
    out
}

/// Result of [`scan_signals`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signals {
    /// Critical lines and their continuations.
    pub total: usize,
    /// Selected entries `stream:line preview`.
    pub signals: Vec<String>,
    /// Goal anchors from noncritical stdout.
    pub relevant: Vec<String>,
    /// Entries whose preview was clipped at 1 600 units.
    pub clipped: usize,
    /// Next page offset.
    pub next_offset: Option<usize>,
}

/// `scanSignals` over the two streams' contents.
pub fn scan_signals(
    stdout: &str,
    stderr: &str,
    goal: &str,
    offset: usize,
    limit: usize,
    mut on_critical: impl FnMut(&str, &str, usize),
) -> Signals {
    let mut anchors = GoalAnchors::new(goal);
    let (mut signals, mut total, mut chars, mut clipped) = (Vec::new(), 0usize, 0usize, 0usize);
    for (stream, text) in [("stdout", stdout), ("stderr", stderr)] {
        let mut continuation = 0;
        for (n, line) in readline_lines(text).into_iter().enumerate() {
            let line_no = n + 1;
            let clean = strip_vt(line);
            if js_trim(&clean).is_empty() {
                continuation = 0;
                continue;
            }
            let critical = stream == "stderr" || signature(&clean);
            if critical || continuation > 0 {
                on_critical(&clean, stream, line_no);
                if total >= offset && signals.len() < limit && chars < 24_000 {
                    let units = u16s(&clean);
                    if units.len() > 1600 {
                        clipped += 1;
                    }
                    let preview = from16(&units[..units.len().min(1600)]);
                    let entry = format!("{stream}:{line_no} {preview}");
                    chars += entry.encode_utf16().count();
                    signals.push(entry);
                }
                total += 1;
                continuation = usize::from(critical);
            } else {
                anchors.add(&clean, line_no);
            }
        }
    }
    let next_offset = (offset + signals.len() < total).then_some(offset + signals.len());
    Signals {
        total,
        relevant: anchors.render(),
        signals,
        clipped,
        next_offset,
    }
}

/// `mana internal signals`: one JSON request per line, for the parity contract.
/// `{"op":"scan","stdout":…,"stderr":…,"goal":…,"offset":0,"limit":24,"kind":"GENERIC"}` answers the
/// scan plus the `onCritical` calls with `neededSupplement`; `{"op":"excerpt","text":…,"limit":n}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let r: serde_json::Value = serde_json::from_str(&line?)?;
        let s = |k: &str| r[k].as_str().unwrap_or_default().to_owned();
        let answer = match r["op"].as_str() {
            Some("excerpt") => {
                serde_json::json!({"text": excerpt(&s("text"), r["limit"].as_u64().unwrap_or(0) as usize)})
            }
            _ => {
                let mut calls = Vec::new();
                let (kind, goal) = (s("kind"), s("goal"));
                let scan = scan_signals(
                    &s("stdout"),
                    &s("stderr"),
                    &goal,
                    r["offset"].as_u64().unwrap_or(0) as usize,
                    r["limit"].as_u64().unwrap_or(24) as usize,
                    |l, stream, n| {
                        calls.push(serde_json::json!([
                            stream,
                            n,
                            needed_supplement(l, &kind, &goal)
                        ]))
                    },
                );
                serde_json::json!({"total":scan.total,"signals":scan.signals,"relevant":scan.relevant,
                    "clipped":scan.clipped,"nextOffset":scan.next_offset,"calls":calls})
            }
        };
        serde_json::to_writer(&mut out, &answer)?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
