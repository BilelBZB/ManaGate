//! Cross-turn span pointers and their receipts (R6, lot L3) — port of
//! `src/core/context/span-contract.ts`.
//!
//! When a new observation repeats runs the same consumer has already been shown in `full` mode,
//! [`fold_delivered_spans`] replaces each run by a one-line pointer (through
//! [`crate::span_dedup::dedup_blocks`]) and returns a `mana.span.v1` receipt. The receipt binds the
//! folded body to its exact targets (SHA-256 of each target text, of the body and of the expanded
//! text), to the session, consumer and compaction generation, and expires after 30 minutes.
//! [`expand_span_body`] rebuilds the original text from authenticated targets, or refuses.
//! [`targets_still_presented`] rechecks, under the session lock, that every target is still a
//! presented `full` delivery of the same consumer and generation.
//!
//! Anchors, history and receipts are handled as parsed JavaScript objects ([`JsValue`]) because they
//! live in the TypeScript session state; strict equality (`===`) is reproduced, including
//! `undefined === undefined` for absent members. The receipt is built in the TypeScript member order.
//!
//! Contract: `benchmarks/native/span-contract-parity.mjs`.

use crate::js_json::{self, number_to_string, stringify, utf16_len, JsValue};
use crate::signals::is_critical_line;
use crate::span_dedup::{dedup_blocks, Options, SpanBlock};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;

/// Earlier observations consulted as fold targets.
pub const SPAN_DEDUP_CORPUS: usize = 8;
/// Lifetime of a pointer, and how long its targets are held against eviction (ms).
pub const SPAN_REFERENCE_TTL_MS: f64 = 30.0 * 60.0 * 1000.0;

fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn string(v: Option<&JsValue>) -> Option<&str> {
    match v {
        Some(JsValue::String(s)) => Some(s),
        _ => None,
    }
}

fn number(v: Option<&JsValue>) -> Option<f64> {
    match v {
        Some(JsValue::Number(n)) => Some(*n),
        _ => None,
    }
}

/// `Number.isSafeInteger`.
fn safe_integer(v: Option<&JsValue>) -> Option<f64> {
    number(v).filter(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0)
}

/// What the caller asserts about the delivery being expanded.
#[derive(Debug, Clone, Copy)]
pub struct ExpandContext<'a> {
    pub session: &'a str,
    /// `undefined` when absent.
    pub consumer: Option<&'a JsValue>,
    pub generation: Option<&'a JsValue>,
    pub now: f64,
}

/// `line.replace(/^[1-9]\d{0,17}(?=[:\t])/, n => isSafe(Number(n)) ? String(Number(n) + delta) : n)`.
fn shift_line_number(line: &str, delta: f64) -> String {
    let bytes = line.as_bytes();
    let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
    let follows = bytes.get(digits).is_some_and(|b| *b == b':' || *b == b'\t');
    if digits == 0 || digits > 18 || bytes[0] == b'0' || !follows {
        return line.to_owned();
    }
    let n: f64 = line[..digits].parse().unwrap_or(f64::NAN);
    if n.fract() != 0.0 || n > 9_007_199_254_740_991.0 {
        return line.to_owned();
    }
    format!("{}{}", number_to_string(n + delta), &line[digits..])
}

/// `expandSpanBody`: the redacted body rebuilt from authenticated targets, or `None` to request the
/// complete stored observation.
pub fn expand_span_body(
    contract: &JsValue,
    body: &str,
    targets: &HashMap<String, String>,
    ctx: ExpandContext,
) -> Option<String> {
    if string(contract.get("version")) != Some("mana.span.v1")
        || contract.get("session") != Some(&JsValue::String(ctx.session.to_owned()))
        || ctx.consumer != contract.get("consumer")
        || ctx.generation != contract.get("generation")
        // `now >= undefined` is false in JavaScript: only a numeric deadline can expire.
        || number(contract.get("expiresAt")).is_some_and(|e| ctx.now >= e)
        || string(contract.get("bodySha")) != Some(sha(body).as_str())
    {
        return None;
    }
    let lines: Vec<&str> = body.split('\n').collect();
    let mut by_target: HashMap<&str, Vec<&str>> = HashMap::new();
    let JsValue::Array(dependencies) = contract.get("dependencies")? else {
        return None;
    };
    for dep in dependencies {
        let id = string(dep.get("id"))?;
        let target = targets.get(id)?;
        if string(dep.get("textSha")) != Some(sha(target).as_str()) {
            return None;
        }
        by_target.insert(id, target.split('\n').collect());
    }
    let JsValue::Array(segments) = contract.get("segments")? else {
        return None;
    };
    let mut expanded: Vec<String> = Vec::new();
    let mut cursor = 0usize;
    for seg in segments {
        let source = string(seg.get("target")).and_then(|t| by_target.get(t))?;
        let (s, m, l, d) = (
            safe_integer(seg.get("source"))?,
            safe_integer(seg.get("marker"))?,
            safe_integer(seg.get("length"))?,
            safe_integer(seg.get("delta"))?,
        );
        if s < 0.0
            || m < cursor as f64
            || m >= lines.len() as f64
            || l < 1.0
            || s + l > source.len() as f64
        {
            return None;
        }
        let (s, m, l) = (s as usize, m as usize, l as usize);
        expanded.extend(lines[cursor..m].iter().map(|x| (*x).to_owned()));
        cursor = m + 1;
        for line in &source[s..s + l] {
            expanded.push(if d != 0.0 {
                shift_line_number(line, d)
            } else {
                (*line).to_owned()
            });
        }
    }
    expanded.extend(
        lines[cursor.min(lines.len())..]
            .iter()
            .map(|x| (*x).to_owned()),
    );
    let result = expanded.join("\n");
    (string(contract.get("expandedSha")) == Some(sha(&result).as_str())).then_some(result)
}

/// `targetsStillPresented`.
pub fn targets_still_presented(
    contract: &JsValue,
    history: &[JsValue],
    anchor: &JsValue,
    now: f64,
) -> bool {
    let Some(expires) = number(contract.get("expiresAt")) else {
        return false;
    };
    let Some(JsValue::Array(dependencies)) = contract.get("dependencies") else {
        return false;
    };
    now < expires
        && dependencies.iter().all(|dep| {
            history.iter().any(|old| {
                old.get("id") == dep.get("id")
                    && old.get("presented") != Some(&JsValue::Bool(false))
                    && string(old.get("mode")) == Some("full")
                    && old.get("textSha") == dep.get("textSha")
                    && old.get("consumer") == anchor.get("consumer")
                    && old.get("generation") == anchor.get("generation")
            })
        })
}

/// `describeFoldedSpan`: `None` refuses the fold, `Some(note)` accepts it.
fn describe_folded_span(span: &[&str], delta: f64) -> Option<String> {
    let diagnostics: Vec<&str> = span
        .iter()
        .copied()
        .filter(|l| is_critical_line(l))
        .collect();
    if diagnostics.is_empty() {
        return Some(String::new());
    }
    if delta != 0.0 || diagnostics.len() > 3 || diagnostics.iter().any(|l| utf16_len(l) > 240) {
        return None;
    }
    let n = diagnostics.len();
    Some(format!(
        "{}; {} {}",
        diagnostics.join(" | "),
        n,
        if n == 1 { "diagnostic" } else { "diagnostics" }
    ))
}

/// `store.readReduced(session, id).text`, or `None` for a missing, unreadable or empty result.
pub fn read_reduced_text(home: &Path, session: &str, id: &str) -> Option<String> {
    let file = home
        .join("sessions")
        .join(session)
        .join("results")
        .join(id)
        .join("reduced.json");
    let bytes = std::fs::read(file).ok()?;
    let parsed = js_json::parse(&String::from_utf8_lossy(&bytes)).ok()?;
    string(parsed.get("text"))
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
}

/// Output of [`fold_delivered_spans`].
#[derive(Debug, Clone, PartialEq)]
pub struct Folded {
    /// Folded body followed by one `recall:` line per target.
    pub text: String,
    /// First target id.
    pub base: String,
    /// The `mana.span.v1` receipt.
    pub contract: JsValue,
}

impl Folded {
    pub fn to_js(&self) -> JsValue {
        JsValue::Object(vec![
            ("text".into(), JsValue::String(self.text.clone())),
            ("base".into(), JsValue::String(self.base.clone())),
            ("contract".into(), self.contract.clone()),
        ])
    }
}

/// `foldDeliveredSpans`. `read` returns the stored redacted text of a result (see
/// [`read_reduced_text`]); `now` is `Date.now()` for the self-check.
pub fn fold_delivered_spans(
    text: &str,
    anchor: &JsValue,
    history: &[JsValue],
    session: &str,
    read: &dyn Fn(&str) -> Option<String>,
    now: f64,
) -> Option<Folded> {
    let anchor_id = anchor.get("id");
    let targets: Vec<&JsValue> = history
        .iter()
        .filter(|old| {
            string(old.get("mode")) == Some("full")
                && old.get("id") != anchor_id
                && truthy(old.get("textSha"))
        })
        .take(SPAN_DEDUP_CORPUS)
        .collect();
    if targets.is_empty() {
        return None;
    }
    let mut corpus: Vec<(String, SpanBlock)> = targets
        .iter()
        .filter_map(|old| {
            // `path.join` rejects a non-string id, and the read error is swallowed.
            let id = string(old.get("id"))?.to_owned();
            let stored = read(&id)?;
            (Some(sha(&stored).as_str()) == string(old.get("textSha"))).then(|| {
                (
                    id.clone(),
                    SpanBlock {
                        text: stored,
                        label: format!("result {id}"),
                        protected: true,
                    },
                )
            })
        })
        .collect();
    corpus.reverse();
    if corpus.is_empty() {
        return None;
    }
    let mut blocks: Vec<SpanBlock> = corpus.iter().map(|c| c.1.clone()).collect();
    blocks.push(SpanBlock {
        text: text.to_owned(),
        label: format!("result {}", js_string(anchor_id)),
        protected: false,
    });
    let describe = |span: &[&str], delta: f64| describe_folded_span(span, delta);
    let options = Options {
        describe_span: Some(&describe),
        ..Options::default()
    };
    let deduped = dedup_blocks(&blocks, &options);
    let folded = deduped.blocks.last()?.clone();
    if deduped.stats.spans_folded == 0 || folded == text {
        return None;
    }
    // `label.slice(7)` of "result <id>".
    let target_of = |block: usize| corpus[block].1.label.chars().skip(7).collect::<String>();
    let segments: Vec<(String, &crate::span_dedup::Fold)> = deduped
        .folds
        .iter()
        .map(|f| (target_of(f.block), f))
        .collect();
    let mut ids: Vec<String> = Vec::new();
    for (target, _) in &segments {
        if !ids.contains(target) {
            ids.push(target.clone());
        }
    }
    let dependencies: Vec<JsValue> = ids
        .iter()
        .map(|id| {
            let sha = targets
                .iter()
                .find(|t| js_string(t.get("id")) == *id)
                .and_then(|t| t.get("textSha").cloned())
                .unwrap_or(JsValue::Null);
            JsValue::Object(vec![
                ("id".into(), JsValue::String(id.clone())),
                ("textSha".into(), sha),
            ])
        })
        .collect();
    let segment_json: Vec<JsValue> = segments
        .iter()
        .map(|(target, f)| {
            JsValue::Object(vec![
                ("target".into(), JsValue::String(target.clone())),
                ("source".into(), JsValue::Number(f.source as f64)),
                ("marker".into(), JsValue::Number(f.marker as f64)),
                ("length".into(), JsValue::Number(f.length as f64)),
                ("delta".into(), JsValue::Number(f.delta)),
            ])
        })
        .collect();
    let generation = match anchor.get("generation") {
        None | Some(JsValue::Null) => JsValue::Number(0.0),
        Some(g) => g.clone(),
    };
    let at = number(anchor.get("at")).unwrap_or(f64::NAN);
    let mut members = vec![
        ("version".to_owned(), JsValue::String("mana.span.v1".into())),
        ("session".to_owned(), JsValue::String(session.into())),
    ];
    // `consumer: anchor.consumer!` — JSON.stringify drops an undefined member.
    if let Some(consumer) = anchor.get("consumer") {
        members.push(("consumer".into(), consumer.clone()));
    }
    members.extend([
        ("generation".to_owned(), generation),
        (
            "expiresAt".to_owned(),
            JsValue::Number(at + SPAN_REFERENCE_TTL_MS),
        ),
        ("dependencies".to_owned(), JsValue::Array(dependencies)),
        ("segments".to_owned(), JsValue::Array(segment_json)),
        ("bodySha".to_owned(), JsValue::String(sha(&folded))),
        ("expandedSha".to_owned(), JsValue::String(sha(text))),
    ]);
    let contract = JsValue::Object(members);
    let by_id: HashMap<String, String> = corpus
        .iter()
        .map(|(id, b)| (id.clone(), b.text.clone()))
        .collect();
    let ctx = ExpandContext {
        session,
        consumer: contract.get("consumer"),
        generation: contract.get("generation"),
        now,
    };
    expand_span_body(&contract, &folded, &by_id, ctx)?;
    let single = (segments.len() == 1).then(|| segments[0].1);
    let commands: Vec<String> = ids
        .iter()
        .map(|id| match single {
            Some(f) => format!(
                "mana result show {id} {}-{}",
                f.source + 1,
                f.source + f.length
            ),
            None => format!("mana result show {id}"),
        })
        .collect();
    Some(Folded {
        text: format!("{folded}\nrecall: {}", commands.join("\nrecall: ")),
        base: ids[0].clone(),
        contract,
    })
}

fn truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) => false,
        Some(JsValue::Bool(b)) => *b,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// JavaScript `String(value)` for an id member (strings in practice).
fn js_string(v: Option<&JsValue>) -> String {
    match v {
        Some(JsValue::String(s)) => s.clone(),
        Some(JsValue::Number(n)) => number_to_string(*n),
        None => "undefined".into(),
        Some(other) => stringify(other, ""),
    }
}

fn answer(req: &JsValue) -> JsValue {
    let reply = |k: &str, v: JsValue| JsValue::Object(vec![(k.into(), v)]);
    let list = |k: &str| match req.get(k) {
        Some(JsValue::Array(items)) => items.clone(),
        _ => Vec::new(),
    };
    let now = number(req.get("now")).unwrap_or(0.0);
    match string(req.get("op")) {
        Some("fold") => {
            let home = std::path::PathBuf::from(string(req.get("home")).unwrap_or(""));
            let session = string(req.get("session")).unwrap_or("");
            let read = |id: &str| read_reduced_text(&home, session, id);
            let result = fold_delivered_spans(
                string(req.get("text")).unwrap_or(""),
                req.get("anchor").unwrap_or(&JsValue::Null),
                &list("history"),
                session,
                &read,
                now,
            );
            reply("result", result.map_or(JsValue::Null, |f| f.to_js()))
        }
        Some("expand") => {
            let targets: HashMap<String, String> = match req.get("targets") {
                Some(JsValue::Object(m)) => m
                    .iter()
                    .filter_map(|(k, v)| match v {
                        JsValue::String(s) => Some((k.clone(), s.clone())),
                        _ => None,
                    })
                    .collect(),
                _ => HashMap::new(),
            };
            let context = req.get("context").unwrap_or(&JsValue::Null);
            let ctx = ExpandContext {
                session: string(context.get("session")).unwrap_or(""),
                consumer: context.get("consumer"),
                generation: context.get("generation"),
                now: number(context.get("now")).unwrap_or(0.0),
            };
            let out = expand_span_body(
                req.get("contract").unwrap_or(&JsValue::Null),
                string(req.get("body")).unwrap_or(""),
                &targets,
                ctx,
            );
            reply("text", out.map_or(JsValue::Null, JsValue::String))
        }
        Some("presented") => reply(
            "ok",
            JsValue::Bool(targets_still_presented(
                req.get("contract").unwrap_or(&JsValue::Null),
                &list("history"),
                req.get("anchor").unwrap_or(&JsValue::Null),
                now,
            )),
        ),
        _ => reply("error", JsValue::String("unknown request".into())),
    }
}

/// `mana internal span-contract`: one JSON request per line (`fold`, `expand`, `presented`), the
/// clock passed as `now` in milliseconds.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let reply = match js_json::parse(&line) {
            Ok(req) => answer(&req),
            Err(e) => JsValue::Object(vec![("error".into(), JsValue::String(e.0))]),
        };
        out.write_all(stringify(&reply, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_number_shift_follows_the_regex() {
        assert_eq!(shift_line_number("12:foo", 3.0), "15:foo");
        assert_eq!(shift_line_number("7\tbar", -2.0), "5\tbar");
        assert_eq!(shift_line_number("012:x", 1.0), "012:x");
        assert_eq!(shift_line_number("12 x", 1.0), "12 x");
        assert_eq!(
            shift_line_number("1234567890123456789:x", 1.0),
            "1234567890123456789:x"
        );
        assert_eq!(
            shift_line_number("99999999999999999:x", 1.0),
            "99999999999999999:x"
        );
    }
}
