// Adapted from Headroom adaptive_sizer.py, fd5e1f5. See references/upstream/notices/headroom.
//! Novelty-bounded previews (R6, lot L3) — port of `src/core/context/novelty.ts`.
//!
//! `keep_novel_lines` decides how many leading lines of a bounded preview carry new information:
//! 64-bit SimHash of lowercase 4-grams (MD5 votes) clusters near-duplicate lines, a bigram
//! coverage curve gives a knee, a diversity floor protects varied output, and a deflate-ratio
//! check widens the cut by 20 % when the kept prefix compresses very differently from the whole.
//!
//! JavaScript details reproduced: `toLowerCase` (Rust's full Unicode lowercase, final sigma
//! included), code points for `Array.from`, ECMAScript `trim` and `\s`, the CJK ranges of the
//! original regex, UTF-8 for `createHash().update(string)` and `Buffer.from`, and UTF-16 units for
//! `slice`. A surrogate pair cut by the preview limit becomes U+FFFD, which is exactly how Node
//! encodes the remaining lone surrogate in UTF-8; [`novelty_preview`] then drops it, as the
//! delivery does with `.replace(/[\uD800-\uDBFF]$/, "")`.
//!
//! **Known divergence (measured by `benchmarks/native/novelty-parity.mjs`):** the compressed
//! length comes from `flate2`/miniz_oxide at level 1, while Node uses its bundled zlib. Both emit
//! the zlib wrapper, but their level-1 match finders differ, so the two ratios differ slightly.
//! The keep count can only diverge when `|ratio(full) - ratio(subset)|` lies within that
//! difference of the 0.15 threshold; the contract reports how often that happens.

use crate::js_json::is_js_space;
use std::collections::HashSet;
use std::io::Write as _;

/// MD5 (RFC 1321). Used here only as a non-security 4-gram digest, as in the original.
pub fn md5(input: &[u8]) -> [u8; 16] {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5,
        9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10,
        15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    let k: [u32; 64] =
        std::array::from_fn(|i| ((i as f64 + 1.0).sin().abs() * 4_294_967_296.0) as u32);
    let (mut a0, mut b0, mut c0, mut d0) = (
        0x6745_2301u32,
        0xefcd_ab89u32,
        0x98ba_dcfeu32,
        0x1032_5476u32,
    );
    let mut message = input.to_vec();
    message.push(0x80);
    while message.len() % 64 != 56 {
        message.push(0);
    }
    message.extend_from_slice(&((input.len() as u64).wrapping_mul(8)).to_le_bytes());
    for chunk in message.chunks_exact(64) {
        let m: [u32; 16] = std::array::from_fn(|i| {
            u32::from_le_bytes(chunk[i * 4..i * 4 + 4].try_into().unwrap())
        });
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i / 16 {
                0 => ((b & c) | (!b & d), i),
                1 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                2 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let f = f.wrapping_add(a).wrapping_add(k[i]).wrapping_add(m[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(f.rotate_left(S[i]));
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }
    let mut out = [0u8; 16];
    for (i, word) in [a0, b0, c0, d0].iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_le_bytes());
    }
    out
}

fn fingerprint(text: &str) -> u64 {
    let chars: Vec<char> = text.to_lowercase().chars().collect();
    let mut votes = [0i32; 64];
    let mut gram = String::new();
    for i in 0..chars.len().saturating_sub(3).max(1) {
        gram.clear();
        gram.extend(&chars[i.min(chars.len())..(i + 4).min(chars.len())]);
        let bytes = md5(gram.as_bytes());
        for (b, vote) in votes.iter_mut().enumerate() {
            *vote += if bytes[b >> 3] & (1 << (b % 8)) != 0 {
                1
            } else {
                -1
            };
        }
    }
    votes
        .iter()
        .enumerate()
        .filter(|(_, v)| **v > 0)
        .fold(0u64, |fp, (b, _)| fp | (1u64 << b))
}

fn near(a: u64, b: u64) -> bool {
    (a ^ b).count_ones() <= 3
}

fn cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30ff | 0x3400..=0x4dbf | 0x4e00..=0x9fff | 0xac00..=0xd7af | 0xf900..=0xfaff)
}

fn coverage(lines: &[String]) -> Vec<usize> {
    let mut seen: HashSet<(String, String)> = HashSet::new();
    lines
        .iter()
        .map(|line| {
            let lower = line.to_lowercase();
            let trimmed = crate::js_json::js_trim(&lower);
            let mut words: Vec<String> = if trimmed.is_empty() {
                vec![String::new()]
            } else {
                trimmed
                    .split(is_js_space)
                    .filter(|w| !w.is_empty())
                    .map(str::to_owned)
                    .collect()
            };
            let word = words[0].clone();
            if words.len() == 1 && word.chars().any(cjk) {
                words = word.chars().map(String::from).collect();
            }
            if words.len() <= 1 {
                seen.insert((word.clone(), String::new()));
            }
            for pair in words.windows(2) {
                seen.insert((pair[0].clone(), pair[1].clone()));
            }
            seen.len()
        })
        .collect()
}

fn knee(curve: &[usize]) -> Option<usize> {
    let n = curve.len();
    let min = curve[0] as f64;
    let range = curve[n - 1] as f64 - min;
    if range == 0.0 {
        return Some(1);
    }
    let (mut index, mut best) = (0usize, -1.0f64);
    for (i, v) in curve.iter().enumerate() {
        let d = (*v as f64 - min) / range - i as f64 / (n - 1) as f64;
        if d > best {
            best = d;
            index = i;
        }
    }
    (best >= 0.05).then_some(index + 1)
}

/// `deflateSync(bytes, {level: 1}).length / bytes.length`, 1 for empty input.
fn ratio(bytes: &[u8]) -> f64 {
    if bytes.is_empty() {
        return 1.0;
    }
    let mut encoder = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::new(1));
    let compressed = encoder
        .write_all(bytes)
        .and_then(|_| encoder.finish())
        .map_or(bytes.len() + 11, |v| v.len());
    compressed as f64 / bytes.len() as f64
}

/// Decision trace of one call, for the parity contract.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Trace {
    /// Lines kept.
    pub keep: usize,
    /// Keep count before the deflate check (`None` when the check did not run).
    pub before_deflate: Option<usize>,
    /// `|ratio(full) - ratio(subset)|` with this implementation's compressor.
    pub gap: Option<f64>,
}

/// `keepNovelLines` with its decision trace.
pub fn keep_novel_lines_traced(lines: &[String]) -> Trace {
    let n = lines.len();
    let done = |keep| Trace {
        keep,
        before_deflate: None,
        gap: None,
    };
    if n <= 8 {
        return done(n);
    }
    let mut clusters: Vec<u64> = Vec::new();
    let mut exact: HashSet<String> = HashSet::new();
    for line in lines {
        let lower = line.to_lowercase();
        if !exact.insert(lower.clone()) {
            continue;
        }
        let fp = fingerprint(&lower);
        if !clusters.iter().any(|rep| near(*rep, fp)) {
            clusters.push(fp);
        }
    }
    if clusters.len() <= 3 {
        return done(3);
    }
    let diversity = clusters.len() as f64 / n as f64;
    let floor = 3usize.max((n as f64 * (0.3 + 0.7 * diversity)).floor() as usize);
    let mut k = 3usize
        .max(knee(&coverage(lines)).unwrap_or(floor))
        .max(if diversity > 0.7 { floor } else { 0 });
    if k >= n {
        return done(n);
    }
    let full = lines.join("\n");
    if full.len() >= 200 {
        let before = k;
        let gap = (ratio(full.as_bytes()) - ratio(lines[..k].join("\n").as_bytes())).abs();
        if gap > 0.15 {
            k = n.min((k as f64 * 1.2).floor() as usize);
        }
        return Trace {
            keep: k,
            before_deflate: Some(before),
            gap: Some(gap),
        };
    }
    done(k)
}

/// `keepNovelLines`: number of leading lines worth keeping in a bounded preview.
pub fn keep_novel_lines(lines: &[String]) -> usize {
    keep_novel_lines_traced(lines).keep
}

/// `text.slice(0, max)` in UTF-16 units; a cut surrogate pair leaves U+FFFD and `true`.
fn slice16(text: &str, max: usize) -> (String, bool) {
    let mut out = String::new();
    let mut units = 0;
    for c in text.chars() {
        let w = c.len_utf16();
        if units + w > max {
            if units < max {
                out.push('\u{fffd}');
                return (out, true);
            }
            break;
        }
        units += w;
        out.push(c);
    }
    (out, false)
}

/// Lines of the preview of `text` bounded to `max_chars` UTF-16 units, and whether the bound cut
/// a surrogate pair (then the last line ends with a synthetic U+FFFD).
pub fn preview_lines(text: &str, max_chars: usize) -> (Vec<String>, bool) {
    let (sample, cut) = slice16(text, max_chars);
    (sample.split('\n').map(str::to_owned).collect(), cut)
}

/// `noveltyPreview(text, max).replace(/[\uD800-\uDBFF]$/, "")`, as the delivery uses it.
pub fn novelty_preview(text: &str, max_chars: usize) -> String {
    let (lines, cut) = preview_lines(text, max_chars);
    let keep = keep_novel_lines(&lines);
    let mut out = lines[..keep].join("\n");
    if cut && keep == lines.len() {
        out.pop();
    }
    out
}

/// `mana internal novelty`: one JSON request per line.
/// - `{"op":"keep","lines":["…",…]}` → `{"keep":n,"beforeDeflate":n|null,"gap":x|null}`;
/// - `{"op":"preview","text":"…","max":n}` → `{"text":"…"}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use crate::js_json::{parse, stringify, JsValue};
    use std::io::BufRead;
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    let num = |n: Option<f64>| n.map_or(JsValue::Null, JsValue::Number);
    for line in stdin.lines() {
        let line = line?;
        let reply = match parse(&line) {
            Ok(req) => match (
                req.get("op"),
                req.get("lines"),
                req.get("text"),
                req.get("max"),
            ) {
                (Some(JsValue::String(op)), Some(JsValue::Array(items)), _, _) if op == "keep" => {
                    let lines: Vec<String> = items
                        .iter()
                        .map(|v| match v {
                            JsValue::String(s) => s.clone(),
                            _ => String::new(),
                        })
                        .collect();
                    let t = keep_novel_lines_traced(&lines);
                    JsValue::Object(vec![
                        ("keep".into(), JsValue::Number(t.keep as f64)),
                        (
                            "beforeDeflate".into(),
                            num(t.before_deflate.map(|v| v as f64)),
                        ),
                        ("gap".into(), num(t.gap)),
                    ])
                }
                (
                    Some(JsValue::String(op)),
                    _,
                    Some(JsValue::String(text)),
                    Some(JsValue::Number(max)),
                ) if op == "preview" => JsValue::Object(vec![(
                    "text".into(),
                    JsValue::String(novelty_preview(text, *max as usize)),
                )]),
                _ => JsValue::Object(vec![(
                    "error".into(),
                    JsValue::String("unknown request".into()),
                )]),
            },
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

    fn hex(b: [u8; 16]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn md5_rfc1321_vectors() {
        assert_eq!(hex(md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex(md5(b"abc")), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            hex(md5(b"message digest")),
            "f96b697d7cb7938d525a2f31aaf161d0"
        );
        assert_eq!(
            hex(md5(
                b"12345678901234567890123456789012345678901234567890123456789012345678901234567890"
            )),
            "57edf4a22be3c955ac49da2e2107b67a"
        );
    }

    #[test]
    fn short_and_repetitive_inputs() {
        let few: Vec<String> = (0..5).map(|i| format!("l{i}")).collect();
        assert_eq!(keep_novel_lines(&few), 5);
        let same: Vec<String> = (0..40).map(|_| "same line".to_owned()).collect();
        assert_eq!(keep_novel_lines(&same), 3);
        assert_eq!(slice16("a😀b", 2), ("a\u{fffd}".to_owned(), true));
    }
}
