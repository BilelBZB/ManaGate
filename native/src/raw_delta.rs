//! Evidence identity and RAW deltas (R6, lot L3) — port of `src/core/context/raw-delta.ts` and
//! `line-anchors.ts`.
//!
//! - [`evidence_hash`] / [`buffer_hash`]: SHA-256 of each redacted stream, combined as
//!   `sha256(hex(stdout) + ":" + hex(stderr))`, so moving bytes between streams changes identity.
//! - [`make_raw_delta`]: one splice per stream (`version: 1`) or, for dispersed changes, up to 64
//!   splices between unique shared lines found by a patience diff (`version: 2`), whichever
//!   serialises shorter.
//! - [`restore_raw_delta`]: applies a stored delta to its base after checking every coordinate,
//!   the 2 MiB bound and both digests.
//!
//! JavaScript details reproduced: inserted text is `Buffer#toString("utf8")` of the changed bytes,
//! which replaces invalid sequences with U+FFFD (same maximal-subpart rule as
//! `String::from_utf8_lossy`); `Buffer.byteLength` of that text, not of the original bytes, sizes
//! the right-hand window; line identities are decoded strings; the 256 threshold on the inserted
//! text counts UTF-16 units; the delta JSON keeps the TypeScript member order and omits an
//! unchanged stream.
//!
//! Contract: `benchmarks/native/raw-delta-parity.mjs`.

use crate::js_json::{self, number_to_string, quote, stringify, utf16_len, JsValue};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// Largest pair of streams a delta materialises or restores.
const LIMIT: usize = 2 * 1024 * 1024;
/// A line inventory stops being a useful anchor set past this many lines.
const MAX_LINES: usize = 16384;

/// Both redacted streams of one result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Streams {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// One replacement: `remove` bytes at byte offset `at` of the base become `insert`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Splice {
    pub at: usize,
    pub remove: usize,
    pub insert: String,
}

/// A unique line shared by both sides: byte offsets in each and byte length.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Anchor {
    pub a: usize,
    pub b: usize,
    pub length: usize,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn combine(stdout: &str, stderr: &str) -> String {
    hex(&Sha256::digest(format!("{stdout}:{stderr}").as_bytes()))
}

/// `bufferHash`.
pub fn buffer_hash(raw: &Streams) -> String {
    combine(
        &hex(&Sha256::digest(&raw.stdout)),
        &hex(&Sha256::digest(&raw.stderr)),
    )
}

fn file_hash(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

/// `evidenceHash`: streamed digest of both stream files.
pub fn evidence_hash(stdout: &Path, stderr: &Path) -> std::io::Result<String> {
    Ok(combine(&file_hash(stdout)?, &file_hash(stderr)?))
}

/// `deltaInput`: both streams when together they fit in 2 MiB.
pub fn delta_input(stdout: &Path, stderr: &Path) -> std::io::Result<Option<Streams>> {
    let total = std::fs::metadata(stdout)?.len() + std::fs::metadata(stderr)?.len();
    if total > LIMIT as u64 {
        return Ok(None);
    }
    Ok(Some(Streams {
        stdout: std::fs::read(stdout)?,
        stderr: std::fs::read(stderr)?,
    }))
}

/// `Buffer#toString("utf8", start, end)` with `subarray` clamping.
fn decode(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

fn splice(a: &[u8], b: &[u8]) -> Option<Splice> {
    if a == b {
        return None;
    }
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    while start > 0 && start < b.len() && (b[start] & 0xc0) == 0x80 {
        start -= 1;
    }
    let mut suffix = 0;
    while suffix < a.len() - start
        && suffix < b.len() - start
        && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
    {
        suffix += 1;
    }
    while suffix > 0 && (b[b.len() - suffix] & 0xc0) == 0x80 {
        suffix -= 1;
    }
    Some(Splice {
        at: start,
        remove: a.len() - start - suffix,
        insert: decode(&b[start..b.len() - suffix]),
    })
}

/// `lineAnchors`: unique lines present on both sides, longest chain increasing on both sides.
pub fn line_anchors(a: &[u8], b: &[u8]) -> Vec<Anchor> {
    /// Decoded line → first byte range, `None` once repeated; keys in first-occurrence order.
    fn positions(input: &[u8]) -> Option<(Vec<String>, HashMap<String, Option<(usize, usize)>>)> {
        let (mut order, mut map) = (Vec::new(), HashMap::new());
        let (mut start, mut count) = (0usize, 0usize);
        while start < input.len() {
            if count >= MAX_LINES {
                return None;
            }
            let end = input[start..]
                .iter()
                .position(|&c| c == b'\n')
                .map_or(input.len(), |p| start + p + 1);
            let line = decode(&input[start..end]);
            match map.get_mut(&line) {
                Some(slot) => *slot = None,
                None => {
                    order.push(line.clone());
                    map.insert(line, Some((start, end)));
                }
            }
            start = end;
            count += 1;
        }
        Some((order, map))
    }
    let (Some((order, left)), Some((_, right))) = (positions(a), positions(b)) else {
        return Vec::new();
    };
    let mut pairs = Vec::new();
    for key in &order {
        if let (Some(Some(p)), Some(Some(q))) = (left.get(key), right.get(key)) {
            if a[p.0..p.1] == b[q.0..q.1] {
                pairs.push(Anchor {
                    a: p.0,
                    b: q.0,
                    length: p.1 - p.0,
                });
            }
        }
    }
    let mut tails: Vec<usize> = Vec::new();
    let mut previous: Vec<isize> = vec![-1; pairs.len()];
    for i in 0..pairs.len() {
        let (mut lo, mut hi) = (0, tails.len());
        while lo < hi {
            let mid = (lo + hi) / 2;
            if pairs[tails[mid]].b < pairs[i].b {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        previous[i] = if lo > 0 { tails[lo - 1] as isize } else { -1 };
        if lo == tails.len() {
            tails.push(i);
        } else {
            tails[lo] = i;
        }
    }
    let mut result = Vec::new();
    let mut i = tails.last().map_or(-1, |&t| t as isize);
    while i >= 0 {
        result.push(pairs[i as usize]);
        i = previous[i as usize];
    }
    result.reverse();
    result
}

fn split_change(a: &[u8], b: &[u8], change: Option<&Splice>) -> Option<Vec<Splice>> {
    let change = change?;
    if change.remove < 256 || utf16_len(&change.insert) < 256 {
        return Some(vec![change.clone()]);
    }
    let start = change.at;
    let left = &a[start.min(a.len())..(start + change.remove).min(a.len())];
    let right = &b[start.min(b.len())..(start + change.insert.len()).min(b.len())];
    let anchors = line_anchors(left, right);
    if anchors.is_empty() {
        return Some(vec![change.clone()]);
    }
    let mut operations = Vec::new();
    let (mut old, mut current) = (0usize, 0usize);
    let sentinel = Anchor {
        a: left.len(),
        b: right.len(),
        length: 0,
    };
    for anchor in anchors.iter().chain(std::iter::once(&sentinel)) {
        let l = &left[old.min(anchor.a)..anchor.a];
        let r = &right[current.min(anchor.b)..anchor.b];
        if let Some(gap) = splice(l, r) {
            operations.push(Splice {
                at: start + old + gap.at,
                ..gap
            });
        }
        if operations.len() > 64 {
            return Some(vec![change.clone()]);
        }
        old = anchor.a + anchor.length;
        current = anchor.b + anchor.length;
    }
    Some(operations)
}

fn splice_json(s: &Splice, out: &mut String) {
    out.push_str("{\"at\":");
    out.push_str(&number_to_string(s.at as f64));
    out.push_str(",\"remove\":");
    out.push_str(&number_to_string(s.remove as f64));
    out.push_str(",\"insert\":");
    quote(&s.insert, out);
    out.push('}');
}

/// A delta exactly as `JSON.stringify(makeRawDelta(a, b))` writes it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawDelta {
    pub version: u8,
    pub base: String,
    pub target: String,
    pub stdout: Option<Vec<Splice>>,
    pub stderr: Option<Vec<Splice>>,
}

impl RawDelta {
    /// `JSON.stringify` of the delta, members in TypeScript order, unchanged streams omitted.
    pub fn to_json(&self) -> String {
        let mut out = format!(
            "{{\"version\":{},\"base\":\"{}\",\"target\":\"{}\"",
            self.version, self.base, self.target
        );
        for (name, ops) in [("stdout", &self.stdout), ("stderr", &self.stderr)] {
            let Some(ops) = ops else { continue };
            out.push_str(",\"");
            out.push_str(name);
            out.push_str("\":");
            if self.version == 1 {
                splice_json(&ops[0], &mut out);
            } else {
                out.push('[');
                for (i, op) in ops.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    splice_json(op, &mut out);
                }
                out.push(']');
            }
        }
        out.push('}');
        out
    }
}

/// `makeRawDelta`.
pub fn make_raw_delta(a: &Streams, b: &Streams) -> RawDelta {
    let (base, target) = (buffer_hash(a), buffer_hash(b));
    let one = (splice(&a.stdout, &b.stdout), splice(&a.stderr, &b.stderr));
    let old = RawDelta {
        version: 1,
        base: base.clone(),
        target: target.clone(),
        stdout: one.0.clone().map(|s| vec![s]),
        stderr: one.1.clone().map(|s| vec![s]),
    };
    let stdout = split_change(&a.stdout, &b.stdout, one.0.as_ref());
    let stderr = split_change(&a.stderr, &b.stderr, one.1.as_ref());
    if stdout.as_ref().map_or(0, Vec::len) < 2 && stderr.as_ref().map_or(0, Vec::len) < 2 {
        return old;
    }
    let multi = RawDelta {
        version: 2,
        base,
        target,
        stdout,
        stderr,
    };
    if multi.to_json().len() < old.to_json().len() {
        multi
    } else {
        old
    }
}

/// `Number.isSafeInteger`.
fn safe_integer(v: Option<&JsValue>) -> Option<i64> {
    match v {
        Some(JsValue::Number(n)) if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0 => {
            Some(*n as i64)
        }
        _ => None,
    }
}

/// JavaScript truthiness of a parsed member.
fn truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) => false,
        Some(JsValue::Bool(b)) => *b,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `restoreRawDelta` on a delta parsed from storage. Every failure is an error; nothing partial
/// is ever returned.
pub fn restore_raw_delta(base: &Streams, d: &JsValue) -> Result<Streams, String> {
    let version = match d.get("version") {
        Some(JsValue::Number(n)) if *n == 1.0 || *n == 2.0 => *n as u8,
        _ => return Err("RAW delta base mismatch".into()),
    };
    if d.get("base") != Some(&JsValue::String(buffer_hash(base))) {
        return Err("RAW delta base mismatch".into());
    }
    let mut restored = base.clone();
    let mut size: i64 = 0;
    for name in ["stdout", "stderr"] {
        let raw = if name == "stdout" {
            &base.stdout
        } else {
            &base.stderr
        };
        let member = d.get(name);
        if !truthy(member) {
            size += raw.len() as i64;
            continue;
        }
        let ops: Vec<&JsValue> = if version == 2 {
            match member {
                Some(JsValue::Array(items)) if items.len() <= 64 => items.iter().collect(),
                _ => return Err("Invalid RAW delta operations".into()),
            }
        } else {
            vec![member.unwrap_or(&JsValue::Null)]
        };
        let mut out = Vec::with_capacity(raw.len());
        let mut cursor: i64 = 0;
        for op in ops {
            let range = || "Invalid RAW delta range".to_owned();
            let (Some(at), Some(remove)) =
                (safe_integer(op.get("at")), safe_integer(op.get("remove")))
            else {
                return Err(range());
            };
            let Some(JsValue::String(insert)) = op.get("insert") else {
                return Err(range());
            };
            if at < cursor || remove < 0 || at + remove > raw.len() as i64 {
                return Err(range());
            }
            size += at - cursor + insert.len() as i64;
            if size > LIMIT as i64 {
                return Err("Restored delta exceeds limit".into());
            }
            out.extend_from_slice(&raw[cursor as usize..at as usize]);
            out.extend_from_slice(insert.as_bytes());
            cursor = at + remove;
        }
        size += raw.len() as i64 - cursor;
        if size > LIMIT as i64 {
            return Err("Restored delta exceeds limit".into());
        }
        out.extend_from_slice(&raw[cursor as usize..]);
        if name == "stdout" {
            restored.stdout = out;
        } else {
            restored.stderr = out;
        }
    }
    if size > LIMIT as i64 || d.get("target") != Some(&JsValue::String(buffer_hash(&restored))) {
        return Err("RAW delta target mismatch".into());
    }
    Ok(restored)
}

fn unhex(s: &str) -> Option<Vec<u8>> {
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(s.get(i..i + 2)?, 16).ok())
        .collect()
}

fn streams_of(v: Option<&JsValue>) -> Option<Streams> {
    let get = |name| match v?.get(name) {
        Some(JsValue::String(s)) => unhex(s),
        _ => None,
    };
    Some(Streams {
        stdout: get("stdout")?,
        stderr: get("stderr")?,
    })
}

fn streams_json(s: &Streams) -> JsValue {
    JsValue::Object(vec![
        ("stdout".into(), JsValue::String(hex(&s.stdout))),
        ("stderr".into(), JsValue::String(hex(&s.stderr))),
    ])
}

fn answer(req: &JsValue) -> JsValue {
    let str_of = |k| match req.get(k) {
        Some(JsValue::String(s)) => Some(s.as_str()),
        _ => None,
    };
    let fail = |e: String| JsValue::Object(vec![("error".into(), JsValue::String(e))]);
    let ok = |k: &str, v: JsValue| JsValue::Object(vec![(k.into(), v)]);
    match str_of("op") {
        Some("make") => match (streams_of(req.get("a")), streams_of(req.get("b"))) {
            (Some(a), Some(b)) => ok("delta", JsValue::String(make_raw_delta(&a, &b).to_json())),
            _ => fail("invalid streams".into()),
        },
        Some("restore") => match (
            streams_of(req.get("base")),
            str_of("delta").map(js_json::parse),
        ) {
            (Some(base), Some(Ok(d))) => match restore_raw_delta(&base, &d) {
                Ok(s) => ok("ok", streams_json(&s)),
                Err(e) => fail(e),
            },
            (_, Some(Err(e))) => fail(e.0),
            _ => fail("invalid request".into()),
        },
        Some("anchors") => match (str_of("a").and_then(unhex), str_of("b").and_then(unhex)) {
            (Some(a), Some(b)) => ok(
                "anchors",
                JsValue::Array(
                    line_anchors(&a, &b)
                        .into_iter()
                        .map(|x| {
                            JsValue::Array(vec![
                                JsValue::Number(x.a as f64),
                                JsValue::Number(x.b as f64),
                                JsValue::Number(x.length as f64),
                            ])
                        })
                        .collect(),
                ),
            ),
            _ => fail("invalid request".into()),
        },
        Some("evidence") => match (str_of("stdout"), str_of("stderr")) {
            (Some(o), Some(e)) => match evidence_hash(Path::new(o), Path::new(e)) {
                Ok(h) => ok("hash", JsValue::String(h)),
                Err(e) => fail(e.to_string()),
            },
            _ => fail("invalid request".into()),
        },
        _ => fail("unknown request".into()),
    }
}

/// `mana internal raw-delta`: one JSON request per stdin line, bytes as lowercase hex.
/// - `{"op":"make","a":{"stdout","stderr"},"b":{…}}` → `{"delta":"<JSON.stringify(delta)>"}`;
/// - `{"op":"restore","base":{…},"delta":"<json>"}` → `{"ok":{"stdout","stderr"}}` or `{"error"}`;
/// - `{"op":"anchors","a":"<hex>","b":"<hex>"}` → `{"anchors":[[a,b,length],…]}`;
/// - `{"op":"evidence","stdout":"<path>","stderr":"<path>"}` → `{"hash":"…"}`.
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

    fn s(o: &str, e: &str) -> Streams {
        Streams {
            stdout: o.as_bytes().to_vec(),
            stderr: e.as_bytes().to_vec(),
        }
    }

    #[test]
    fn round_trip_single_and_multi() {
        let a = s("one\ntwo\nthree\n", "");
        let b = s("one\n2\nthree\n", "warn\n");
        let d = make_raw_delta(&a, &b);
        assert_eq!(d.version, 1);
        let parsed = js_json::parse(&d.to_json()).unwrap();
        assert_eq!(restore_raw_delta(&a, &parsed).unwrap(), b);
        let left: String = (0..200)
            .map(|i| format!("line {i} {}\n", "x".repeat(i % 7)))
            .collect();
        let right = left
            .replace("line 10 ", "LINE 10 ")
            .replace("line 150 ", "L150 ");
        let (a, b) = (s(&left, ""), s(&right, ""));
        let d = make_raw_delta(&a, &b);
        assert_eq!(d.version, 2);
        assert_eq!(
            restore_raw_delta(&a, &js_json::parse(&d.to_json()).unwrap()).unwrap(),
            b
        );
        assert!(restore_raw_delta(&b, &js_json::parse(&d.to_json()).unwrap()).is_err());
    }
}
