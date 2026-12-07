//! Context packs and integrity guard (R6, lot L3) — port of `src/core/context/pack.ts`
//! (`packObservations`) and of `preservesIntegrity` (`src/core/coverage/integrity.ts`).
//!
//! - [`preserves_integrity`]: an alternative representation may replace an audited result only if
//!   it keeps the structured canonical text, or the integrity facts and every required line
//!   (`process_exit=`, `reports_…`, `SQLSTATE`, `caused by`, …).
//! - [`pack_observations`]: renders up to 32 results under a token budget, replacing the least
//!   relevant eligible ones by a compact excerpt with a recall command, and freezes earlier choices
//!   while their evidence is unchanged. Failures, warnings, integrity evidence and non-retrievable
//!   results are never shortened.
//!
//! JavaScript details reproduced: both regular expressions have the `i` flag without `u`, so case
//! folding and `\b` are ASCII only (the protection pattern's `failed(?![=:]0)` lookahead is
//! written out by hand); `String.prototype.includes(undefined)` searches `"undefined"`; choices are
//! JavaScript objects (array-index ids enumerate first, unknown members of a previous choice are
//! kept); counts use the exact o200k_base ordinary-token count shared with TypeScript.
//!
//! Contract: `benchmarks/native/pack-parity.mjs`.

use crate::js_json::{self, from_entries, stringify, JsValue};
use crate::signals::{excerpt, goal_terms};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

static REQUIRED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i-u)^(?:process_exit=|reports_|suites_partial=|timed_out=|structured_reports=|diagnostics_total=|failure_ids_unavailable=)|\b(?:caused by|SQLSTATE|ORA-\d+|SQLException)\b",
    )
    .expect("static pattern")
});

/// The parts of a stored `ManaResult` these functions read.
#[derive(Debug, Clone, PartialEq)]
pub struct Observation {
    pub id: String,
    pub text: String,
    pub status: String,
    /// `result.retrievable`, JavaScript truthiness.
    pub retrievable: bool,
    /// `result.integrity`, when the member exists (even `null`).
    pub integrity: Option<JsValue>,
    /// `Boolean(result.diagnostics?.length)`.
    pub has_diagnostics: bool,
}

/// JavaScript `String(value)` for the JSON values a stored member can hold.
fn js_string(v: Option<&JsValue>) -> String {
    match v {
        None => "undefined".into(),
        Some(JsValue::Null) => "null".into(),
        Some(JsValue::Bool(b)) => b.to_string(),
        Some(JsValue::Number(n)) => js_json::number_to_string(*n),
        Some(JsValue::String(s)) => s.clone(),
        Some(JsValue::Array(items)) => items
            .iter()
            .map(|i| match i {
                JsValue::Null => String::new(),
                other => js_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(JsValue::Object(_)) => "[object Object]".into(),
    }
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

/// `preservesIntegrity(result, candidate)`.
pub fn preserves_integrity(text: &str, integrity: Option<&JsValue>, candidate: &str) -> bool {
    let Some(evidence) = integrity.filter(|e| truthy(Some(e))) else {
        return true;
    };
    if truthy(evidence.get("structured")) {
        return candidate.contains(text);
    }
    candidate.contains(&js_string(evidence.get("facts")))
        && text
            .split('\n')
            .filter(|line| REQUIRED.is_match(line))
            .all(|line| candidate.contains(line))
}

fn word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `/\b(?:error|erreur|fatal|exception|warning|warn|sqlstate|failed(?![=:]0)|failure)\b/i`.
fn needs_protection(text: &str) -> bool {
    const WORDS: [&str; 9] = [
        "error",
        "erreur",
        "fatal",
        "exception",
        "warning",
        "warn",
        "sqlstate",
        "failed",
        "failure",
    ];
    let bytes = text.as_bytes();
    for start in 0..bytes.len() {
        if !word_byte(bytes[start]) || (start > 0 && word_byte(bytes[start - 1])) {
            continue;
        }
        for word in WORDS {
            let end = start + word.len();
            if end > bytes.len() || !bytes[start..end].eq_ignore_ascii_case(word.as_bytes()) {
                continue;
            }
            if end < bytes.len() && word_byte(bytes[end]) {
                continue;
            }
            if word == "failed"
                && matches!(bytes.get(end), Some(b'=' | b':'))
                && bytes.get(end + 1) == Some(&b'0')
            {
                continue;
            }
            return true;
        }
    }
    false
}

fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Result of [`pack_observations`], as `JSON.stringify` would write it.
#[derive(Debug, Clone, PartialEq)]
pub struct Pack {
    pub choices: JsValue,
    pub text: String,
    pub metrics: JsValue,
}

impl Pack {
    pub fn to_js(&self) -> JsValue {
        JsValue::Object(vec![
            ("choices".into(), self.choices.clone()),
            ("text".into(), JsValue::String(self.text.clone())),
            ("metrics".into(), self.metrics.clone()),
        ])
    }
}

struct Row<'a> {
    id: &'a str,
    result: &'a Observation,
    full: String,
    visible: String,
    eligible: bool,
}

/// `packObservations(results, budget, history, goal)`. `history` is the stored object of earlier
/// choices; the error strings are the TypeScript ones.
pub fn pack_observations(
    results: &[Observation],
    budget: f64,
    history: &JsValue,
    goal: &str,
) -> Result<Pack, String> {
    if budget.fract() != 0.0 || !(32.0..=65536.0).contains(&budget) {
        return Err("Context budget must be 32..65536 tokens".into());
    }
    let distinct: std::collections::HashSet<&str> = results.iter().map(|r| r.id.as_str()).collect();
    if results.is_empty() || results.len() > 32 || distinct.len() != results.len() {
        return Err("Choose 1..32 distinct results".into());
    }
    let mut choices = match history {
        JsValue::Object(members) => from_entries(members.clone()),
        _ => JsValue::Object(Vec::new()),
    };
    let mut rows = Vec::with_capacity(results.len());
    for result in results {
        let id = result.id.as_str();
        let hash = sha(&result.text);
        let prior = history.get(id).filter(|p| truthy(Some(p)));
        if prior.is_some_and(|p| js_string(p.get("hash")) != hash) {
            return Err(format!("Previously presented evidence changed: {id}"));
        }
        let full = format!("[{id}]\n{}", result.text);
        let protect = !result.retrievable
            || result.integrity.is_some()
            || result.status != "PASS"
            || result.has_diagnostics
            || needs_protection(&result.text);
        let choice = match prior {
            Some(p) if !protect => p.clone(),
            _ => JsValue::Object(vec![("hash".into(), JsValue::String(hash))]),
        };
        let visible = match choice.get("replacement") {
            None | Some(JsValue::Null) => full.clone(),
            other => js_string(other),
        };
        choices.set(id, choice);
        rows.push(Row {
            id,
            result,
            full,
            visible,
            eligible: prior.is_none() && !protect,
        });
    }
    let render = |rows: &[Row]| {
        format!(
            "{}\n",
            rows.iter()
                .map(|r| r.visible.as_str())
                .collect::<Vec<_>>()
                .join("\n\n")
        )
    };
    let full_text = format!(
        "{}\n",
        rows.iter()
            .map(|r| r.full.as_str())
            .collect::<Vec<_>>()
            .join("\n\n")
    );
    let full_tokens = crate::tokens(&full_text);
    let mut text = render(&rows);
    let mut returned = if text == full_text {
        full_tokens
    } else {
        crate::tokens(&text)
    };
    let mut evaluated = 0usize;
    if returned as f64 > budget {
        let terms = goal_terms(goal);
        let mut candidates: Vec<(usize, String, i64, usize)> = rows
            .iter()
            .enumerate()
            .filter(|(_, r)| r.eligible)
            .map(|(i, r)| {
                let compact = format!(
                    "[{} {}]\n{}\n[full: mana result show {}]",
                    r.id,
                    r.result.status,
                    excerpt(&r.result.text, 180),
                    r.id
                );
                let saving = crate::tokens(&r.full) as i64 - crate::tokens(&compact) as i64;
                let lower = if terms.is_empty() {
                    String::new()
                } else {
                    r.result.text.to_lowercase()
                };
                let relevance = terms.iter().filter(|t| lower.contains(t.as_str())).count();
                (i, compact, saving, relevance)
            })
            .collect();
        evaluated = candidates.len();
        candidates.retain(|c| c.2 > 0);
        candidates.sort_by(|a, b| a.3.cmp(&b.3).then(b.2.cmp(&a.2)));
        for (i, compact, _, _) in candidates {
            if returned as f64 <= budget {
                break;
            }
            rows[i].visible = compact.clone();
            let next = render(&rows);
            let cost = crate::tokens(&next);
            if cost >= returned {
                rows[i].visible = rows[i].full.clone();
                continue;
            }
            let hash = choices
                .get(rows[i].id)
                .and_then(|c| c.get("hash"))
                .cloned()
                .unwrap_or(JsValue::Null);
            choices.set(
                rows[i].id,
                JsValue::Object(vec![
                    ("hash".into(), hash),
                    ("replacement".into(), JsValue::String(compact)),
                ]),
            );
            text = next;
            returned = cost;
        }
    }
    if matches!(&choices, JsValue::Object(m) if m.len() > 8192) {
        return Err("Context presentation history is full for this session".into());
    }
    let referenced: Vec<JsValue> = rows
        .iter()
        .filter(|r| {
            choices
                .get(r.id)
                .and_then(|c| c.get("replacement"))
                .is_some()
        })
        .map(|r| JsValue::String(r.id.to_owned()))
        .collect();
    let n = |v: usize| JsValue::Number(v as f64);
    let metrics = JsValue::Object(vec![
        ("encoding".into(), JsValue::String("o200k_base".into())),
        ("budget".into(), JsValue::Number(budget)),
        ("fullTokens".into(), n(full_tokens)),
        ("returnedTokens".into(), n(returned)),
        ("evaluatedCandidates".into(), n(evaluated)),
        (
            "savedTokens".into(),
            JsValue::Number(full_tokens as f64 - returned as f64),
        ),
        (
            "overBudgetTokens".into(),
            JsValue::Number((returned as f64 - budget).max(0.0)),
        ),
        ("referenced".into(), JsValue::Array(referenced)),
    ]);
    Ok(Pack {
        choices,
        text,
        metrics,
    })
}

pub(crate) fn observation(v: &JsValue) -> Option<Observation> {
    let s = |k| match v.get(k) {
        Some(JsValue::String(s)) => Some(s.clone()),
        _ => None,
    };
    Some(Observation {
        id: s("resultId")?,
        text: s("text")?,
        status: s("status")?,
        retrievable: truthy(v.get("retrievable")),
        integrity: v.get("integrity").cloned(),
        has_diagnostics: matches!(v.get("diagnostics"), Some(JsValue::Array(d)) if !d.is_empty()),
    })
}

/// `mana internal pack`: one JSON request per line.
/// - `{"op":"pack","results":[ManaResult…],"budget":n,"history":{…},"goal":"…"}` →
///   `{"ok":{choices,text,metrics}}` or `{"error":"…"}`;
/// - `{"op":"integrity","result":ManaResult,"candidate":"…"}` → `{"ok":true|false}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    let reply = |k: &str, v: JsValue| JsValue::Object(vec![(k.into(), v)]);
    for line in stdin.lines() {
        let line = line?;
        let answer = match js_json::parse(&line) {
            Ok(req) => match req.get("op") {
                Some(JsValue::String(op)) if op == "pack" => {
                    let results: Option<Vec<Observation>> = match req.get("results") {
                        Some(JsValue::Array(items)) => items.iter().map(observation).collect(),
                        _ => None,
                    };
                    let budget = match req.get("budget") {
                        Some(JsValue::Number(n)) => *n,
                        _ => f64::NAN,
                    };
                    let goal = match req.get("goal") {
                        Some(JsValue::String(g)) => g.as_str(),
                        _ => "",
                    };
                    match results {
                        Some(results) => {
                            match pack_observations(
                                &results,
                                budget,
                                req.get("history").unwrap_or(&JsValue::Null),
                                goal,
                            ) {
                                Ok(pack) => reply("ok", pack.to_js()),
                                Err(e) => reply("error", JsValue::String(e)),
                            }
                        }
                        None => reply("error", JsValue::String("invalid results".into())),
                    }
                }
                Some(JsValue::String(op)) if op == "integrity" => {
                    let result = req.get("result").unwrap_or(&JsValue::Null);
                    let text = match result.get("text") {
                        Some(JsValue::String(t)) => t.as_str(),
                        _ => "",
                    };
                    let candidate = match req.get("candidate") {
                        Some(JsValue::String(c)) => c.as_str(),
                        _ => "",
                    };
                    reply(
                        "ok",
                        JsValue::Bool(preserves_integrity(
                            text,
                            result.get("integrity"),
                            candidate,
                        )),
                    )
                }
                _ => reply("error", JsValue::String("unknown request".into())),
            },
            Err(e) => reply("error", JsValue::String(e.0)),
        };
        out.write_all(stringify(&answer, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protection_words() {
        assert!(needs_protection("BUILD ERROR"));
        assert!(!needs_protection("tests failed=0 ok"));
        assert!(needs_protection("tests failed=1"));
        assert!(!needs_protection("warnings: none"));
        assert!(needs_protection("warn: x"));
        assert!(!needs_protection("terrors"));
    }

    #[test]
    fn integrity_requires_facts_and_lines() {
        let integrity = js_json::parse(r#"{"facts":"exit=1"}"#).unwrap();
        let text = "head\nprocess_exit=1\nCaused by: boom";
        assert!(preserves_integrity(
            text,
            Some(&integrity),
            "exit=1 process_exit=1 Caused by: boom"
        ));
        assert!(!preserves_integrity(
            text,
            Some(&integrity),
            "exit=1 process_exit=1"
        ));
        assert!(preserves_integrity(text, None, ""));
    }
}
