//! Cross-observation verbatim span deduplication, native twin of `src/core/context/span-dedup.ts`.
//!
//! Port of Headroom `headroom/transforms/cross_turn_dedup.py` (`dedup_blocks`, `_longest_match`,
//! `_num_and_key`, `_pointer`) at fd5e1f5c83481216073d89bcfcda3e2d152fa6dc, Apache-2.0, through the
//! TypeScript port. Notices: `references/upstream/notices/headroom`.
//!
//! R2c: native launcher routes do not run the TypeScript delivery layer, so they cannot fold a
//! span already delivered earlier. This module is the first building block of a native delivery
//! path. It must stay byte-identical to the TypeScript module; `benchmarks/native/span-dedup-parity.mjs`
//! compares both on the pinned Headroom fixture and on generated corpora. The TypeScript module
//! remains the implementation of the Node path until the native delivery path replaces it.
//!
//! JavaScript semantics reproduced on purpose:
//! - lengths compared with `.length` are UTF-16 code units ([`utf16_len`]);
//! - lengths taken from `[...s]` are code points (`chars().count()`);
//! - `trim()` uses the ECMAScript whitespace set ([`js_trim`]), which differs from Rust's;
//! - line numbers are JavaScript numbers (`f64`), so shifts and their printing match exactly.

use std::collections::HashMap;

/// Minimum length, in lines, for folding a repeated run.
pub const DEFAULT_MIN_LINES: usize = 3;
/// Minimum length, in characters, for folding a repeated run.
pub const DEFAULT_MIN_CHARS: usize = 40;
/// Candidate anchors kept per line key, in first-seen order.
pub const MAX_ANCHOR_CANDIDATES: usize = 16;
/// `Number.MAX_SAFE_INTEGER`.
const MAX_SAFE: f64 = 9_007_199_254_740_991.0;

/// One observation already in, or about to enter, the model's context.
#[derive(Debug, Clone)]
pub struct SpanBlock {
    /// Observation text.
    pub text: String,
    /// Stable, absolute label used in pointers (`result ABCD2345`).
    pub label: String,
    /// Never rewritten, but still a reference target.
    pub protected: bool,
}

/// Counters returned with the rewritten blocks.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SpanStats {
    /// Accepted folds.
    pub spans_folded: usize,
    /// Lines replaced by pointers.
    pub lines_removed: usize,
    /// Code points saved, never negative.
    pub chars_removed: usize,
}

/// Exact zero-based coordinates of one accepted fold (`onFold` in TypeScript).
#[derive(Debug, Clone, PartialEq)]
pub struct Fold {
    /// Index of the rewritten block.
    pub block: usize,
    /// Line index of the run in the earlier block.
    pub source: usize,
    /// Index of the pointer line in the rewritten block.
    pub marker: usize,
    /// Run length in lines.
    pub length: usize,
    /// Uniform line-number shift.
    pub delta: f64,
}

/// Options mirroring `SpanDedupOptions`.
pub struct Options<'a> {
    /// Minimum folded run in lines.
    pub min_lines: usize,
    /// Minimum folded run in code points.
    pub min_chars: usize,
    /// Last word on a candidate span: `None` refuses the fold, `Some(note)` accepts it.
    pub describe_span: Option<&'a dyn Fn(&[&str], f64) -> Option<String>>,
}

impl Default for Options<'_> {
    fn default() -> Self {
        Self {
            min_lines: DEFAULT_MIN_LINES,
            min_chars: DEFAULT_MIN_CHARS,
            describe_span: None,
        }
    }
}

/// Result of [`dedup_blocks`].
#[derive(Debug, Clone)]
pub struct Deduped {
    /// Rewritten blocks, same count and order as the input.
    pub blocks: Vec<String>,
    /// Counters.
    pub stats: SpanStats,
    /// Accepted folds in order.
    pub folds: Vec<Fold>,
}

/// JavaScript `String.prototype.length`.
pub fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// ECMAScript `WhiteSpace` and `LineTerminator`, the set `String.prototype.trim` removes.
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// JavaScript `String.prototype.trim`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

struct Keyed<'a> {
    number: Option<f64>,
    key: &'a str,
    content: &'a str,
}

/// Split an unpadded leading line number (`123:` or `123<TAB>`, no leading zero, at most 18 digits).
fn num_and_key(line: &str) -> Keyed<'_> {
    let bytes = line.as_bytes();
    if matches!(bytes.first(), Some(b'1'..=b'9')) {
        let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
        if digits <= 18 && matches!(bytes.get(digits), Some(b':') | Some(b'\t')) {
            // `Number(...)` then `Number.isSafeInteger`: exact below 2^53, rejected above.
            let parsed: u64 = line[..digits].parse().unwrap_or(u64::MAX);
            let number =
                (parsed as f64 <= MAX_SAFE && parsed <= MAX_SAFE as u64).then_some(parsed as f64);
            return Keyed {
                number,
                key: &line[digits..],
                content: &line[digits + 1..],
            };
        }
    }
    Keyed {
        number: None,
        key: line,
        content: line,
    }
}

const TRIVIAL: [&str; 15] = [
    "return", "pass", "else:", "try:", "except:", "finally:", "break", "continue", "});", "})",
    "],", "),", "\"\"\"", "'''", "...",
];

fn is_trivial(content: &str) -> bool {
    let s = js_trim(content);
    s.chars().count() < 4 || TRIVIAL.contains(&s)
}

/// Python `repr` of a short anchor, the established pointer encoding.
fn python_repr(value: &str) -> String {
    let quote = if value.contains('\'') && !value.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::new();
    out.push(quote);
    for c in value.chars() {
        let code = c as u32;
        match c {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            _ if c == quote => {
                out.push('\\');
                out.push(c);
            }
            _ if code < 0x20 || code == 0x7f => out.push_str(&format!("\\x{code:02x}")),
            _ => out.push(c),
        }
    }
    out.push(quote);
    out
}

/// JavaScript number-to-string for an integral shift (never exponent below 1e21).
fn js_integer(value: f64) -> String {
    format!("{value}")
}

/// One line naming the earlier observation, its run length, the line-number shift and any note.
fn pointer(span: &[&str], label: &str, delta: f64, note: &str) -> String {
    let lead = span.iter().find(|line| !js_trim(line).is_empty());
    let raw = lead.map_or("", |l| js_trim(num_and_key(l).content));
    let count = raw.chars().count();
    let anchor = if count > 20 {
        raw.chars().take(17).collect::<String>() + "..."
    } else {
        raw.to_owned()
    };
    let shift = if delta == 0.0 {
        String::new()
    } else {
        format!(
            " {}{}L",
            if delta > 0.0 { "+" } else { "" },
            js_integer(delta)
        )
    };
    let suffix = if note.is_empty() {
        String::new()
    } else {
        format!("; {note}")
    };
    format!(
        "[↑{}L same as {label}{shift}: {}{suffix}]",
        span.len(),
        python_repr(&anchor)
    )
}

type Index<'a> = HashMap<&'a str, Vec<(usize, usize)>>;

fn index_lines<'a>(lines: &[Option<&'a str>], block: usize, index: &mut Index<'a>) {
    for (position, line) in lines.iter().enumerate() {
        let Some(line) = line else { continue };
        let keyed = num_and_key(line);
        if is_trivial(keyed.content) {
            continue;
        }
        let bucket = index.entry(keyed.key).or_default();
        if bucket.len() < MAX_ANCHOR_CANDIDATES {
            bucket.push((block, position));
        }
    }
}

struct Match {
    source: usize,
    length: usize,
    block: usize,
    delta: f64,
}

/// Longest run starting at `start` found in a single earlier block, allowing one uniform shift.
fn longest_match(
    current: &[&str],
    start: usize,
    index: &Index<'_>,
    corpus: &[Vec<Option<&str>>],
) -> Option<Match> {
    let candidates = index.get(num_and_key(current[start]).key)?;
    let mut best = Match {
        source: 0,
        length: 0,
        block: 0,
        delta: 0.0,
    };
    for &(block, position) in candidates {
        let lines = &corpus[block];
        let mut length = 0;
        let mut delta: Option<f64> = None;
        while start + length < current.len() && position + length < lines.len() {
            let Some(earlier) = lines[position + length] else {
                break;
            };
            let later = current[start + length];
            let (a, b) = (num_and_key(later), num_and_key(earlier));
            if a.key != b.key {
                break;
            }
            match (a.number, b.number) {
                (Some(x), Some(y)) => {
                    let shift = x - y;
                    match delta {
                        None => delta = Some(shift),
                        Some(d) if d != shift => break,
                        _ => {}
                    }
                }
                _ if later != earlier => break,
                _ => {}
            }
            length += 1;
        }
        if length > best.length {
            best = Match {
                source: position,
                length,
                block,
                delta: delta.unwrap_or(0.0),
            };
        }
    }
    (best.length > 0).then_some(best)
}

/// Rewrite later verbatim spans as pointers. Never loses a line.
pub fn dedup_blocks(blocks: &[SpanBlock], options: &Options<'_>) -> Deduped {
    let mut stats = SpanStats::default();
    let mut folds = Vec::new();
    let split: Vec<Vec<&str>> = blocks
        .iter()
        .map(|b| b.text.split('\n').collect())
        .collect();
    let mut corpus: Vec<Vec<Option<&str>>> = Vec::new();
    let mut index: Index<'_> = HashMap::new();
    let mut rewritten = Vec::with_capacity(blocks.len());
    for (position, block) in blocks.iter().enumerate() {
        let lines = &split[position];
        if block.protected {
            let verbatim: Vec<Option<&str>> = lines.iter().map(|l| Some(*l)).collect();
            index_lines(&verbatim, corpus.len(), &mut index);
            corpus.push(verbatim);
            rewritten.push(block.text.clone());
            continue;
        }
        let mut kept: Vec<String> = Vec::new();
        let mut verbatim: Vec<Option<&str>> = Vec::new();
        let mut i = 0;
        while i < lines.len() {
            if let Some(m) = longest_match(lines, i, &index, &corpus) {
                if m.length >= options.min_lines {
                    let span = &lines[i..i + m.length];
                    let span_text = span.join("\n");
                    let note = match options.describe_span {
                        Some(describe) => describe(span, m.delta),
                        None => Some(String::new()),
                    };
                    if let Some(note) = note {
                        let marker = pointer(span, &blocks[m.block].label, m.delta, &note);
                        let span_chars = span_text.chars().count();
                        if span_chars >= options.min_chars
                            && utf16_len(&marker) < utf16_len(&span_text)
                        {
                            stats.spans_folded += 1;
                            stats.lines_removed += m.length;
                            stats.chars_removed +=
                                span_chars.saturating_sub(marker.chars().count());
                            folds.push(Fold {
                                block: m.block,
                                source: m.source,
                                marker: kept.len(),
                                length: m.length,
                                delta: m.delta,
                            });
                            kept.push(marker);
                            verbatim.extend(std::iter::repeat_n(None, m.length));
                            i += m.length;
                            continue;
                        }
                    }
                }
            }
            kept.push(lines[i].to_owned());
            verbatim.push(Some(lines[i]));
            i += 1;
        }
        index_lines(&verbatim, corpus.len(), &mut index);
        corpus.push(verbatim);
        rewritten.push(kept.join("\n"));
    }
    Deduped {
        blocks: rewritten,
        stats,
        folds,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(text: &str, label: &str) -> SpanBlock {
        SpanBlock {
            text: text.to_owned(),
            label: label.to_owned(),
            protected: false,
        }
    }

    #[test]
    fn folds_a_shifted_grep_run_and_keeps_short_ones() {
        let first =
            "10:alpha beta gamma delta\n11:epsilon zeta eta theta\n12:iota kappa lambda mu\n13:end";
        let second =
            "20:alpha beta gamma delta\n21:epsilon zeta eta theta\n22:iota kappa lambda mu\nnew";
        let out = dedup_blocks(
            &[block(first, "result A"), block(second, "result B")],
            &Options::default(),
        );
        assert_eq!(out.blocks[0], first);
        assert_eq!(
            out.blocks[1],
            "[↑3L same as result A +10L: 'alpha beta gamma ...']\nnew"
        );
        assert_eq!(out.stats.spans_folded, 1);
        let short = dedup_blocks(
            &[block("a\nb", "A"), block("a\nb", "B")],
            &Options::default(),
        );
        assert_eq!(short.blocks[1], "a\nb");
    }

    #[test]
    fn javascript_string_helpers() {
        assert_eq!(js_trim("\u{feff} x \u{3000}"), "x");
        assert_eq!(js_trim("\u{85}x"), "\u{85}x");
        assert_eq!(python_repr("it's"), "\"it's\"");
        assert_eq!(python_repr("a'b\"c\u{1}"), "'a\\'b\"c\\x01'");
        assert_eq!(utf16_len("😀é"), 3);
        assert!(num_and_key("9007199254740993:x").number.is_none());
        assert_eq!(num_and_key("12\tx").number, Some(12.0));
        assert!(num_and_key("012:x").number.is_none());
    }
}

/// `mana internal span-dedup`: one JSON request per stdin line, one JSON response per stdout line.
///
/// Request: `{"blocks":[{"text":…,"label":…,"protected":false}],"minLines":3,"minChars":40}`.
/// Response: `{"blocks":[…],"stats":{"spansFolded":…,"linesRemoved":…,"charsRemoved":…},"folds":[…]}`.
/// Used by the parity contract; no file access, no command execution.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use serde::Deserialize;
    use std::io::{BufRead, Write};
    #[derive(Deserialize)]
    struct Block {
        text: String,
        label: String,
        #[serde(default)]
        protected: bool,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        blocks: Vec<Block>,
        min_lines: Option<usize>,
        min_chars: Option<usize>,
    }
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let request: Request = serde_json::from_str(&line?)?;
        let blocks: Vec<SpanBlock> = request
            .blocks
            .into_iter()
            .map(|b| SpanBlock {
                text: b.text,
                label: b.label,
                protected: b.protected,
            })
            .collect();
        let options = Options {
            min_lines: request.min_lines.unwrap_or(DEFAULT_MIN_LINES),
            min_chars: request.min_chars.unwrap_or(DEFAULT_MIN_CHARS),
            describe_span: None,
        };
        let result = dedup_blocks(&blocks, &options);
        let folds: Vec<serde_json::Value> = result
            .folds
            .iter()
            .map(|f| {
                serde_json::json!({"block":f.block,"source":f.source,"marker":f.marker,"length":f.length,"delta":f.delta as i64})
            })
            .collect();
        serde_json::to_writer(
            &mut out,
            &serde_json::json!({
                "blocks": result.blocks,
                "stats": {"spansFolded": result.stats.spans_folded, "linesRemoved": result.stats.lines_removed, "charsRemoved": result.stats.chars_removed},
                "folds": folds,
            }),
        )?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
