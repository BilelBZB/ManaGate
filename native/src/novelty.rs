//! Recoverable bounded previews: a redundant suffix may be omitted only if each
//! of its lines occurs verbatim in the retained prefix. Never normalize evidence.
//! The complete observation remains available through the existing raw reference.
//! Earlier preview implementations and their provenance remain in private history.

use std::collections::HashSet;
use std::io::Write as _;

/// Legacy RFC 1321 compatibility helper. Not used by the preview policy.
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

/// Legacy trace fields are retained for JSON protocol compatibility.
/// No compression-ratio check is performed by this policy.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Trace {
    pub keep: usize,
    pub before_deflate: Option<usize>,
    pub gap: Option<f64>,
}

pub fn keep_novel_lines_traced(lines: &[String]) -> Trace {
    let keep = if lines.len() <= 8 {
        lines.len()
    } else {
        let mut seen: HashSet<&str> = HashSet::new();
        let mut end = 3;
        for (index, line) in lines.iter().enumerate() {
            if seen.insert(line.as_str()) {
                end = end.max(index + 1);
            }
        }
        end
    };
    Trace { keep, before_deflate: None, gap: None }
}

pub fn keep_novel_lines(lines: &[String]) -> usize {
    keep_novel_lines_traced(lines).keep
}

/// Return only complete Unicode scalars within the UTF-16 bound.
/// The flag reports whether a surrogate pair would have been split.
pub fn preview_lines(text: &str, max_chars: usize) -> (Vec<String>, bool) {
    let mut units = 0usize;
    let mut end = 0usize;
    let mut cut = false;
    for (offset, ch) in text.char_indices() {
        let width = ch.len_utf16();
        if width > max_chars.saturating_sub(units) {
            cut = units < max_chars;
            break;
        }
        units += width;
        end = offset + ch.len_utf8();
    }
    (text[..end].split('\n').map(str::to_owned).collect(), cut)
}

pub fn novelty_preview(text: &str, max_chars: usize) -> String {
    let (lines, _) = preview_lines(text, max_chars);
    lines[..keep_novel_lines(&lines)].join("\n")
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

    #[test]
    fn legacy_rfc1321_vectors() {
        let hex = |b: [u8; 16]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(hex(md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex(md5(b"abc")), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(hex(md5(b"message digest")), "f96b697d7cb7938d525a2f31aaf161d0");
        assert_eq!(hex(md5(b"12345678901234567890123456789012345678901234567890123456789012345678901234567890")), "57edf4a22be3c955ac49da2e2107b67a");
    }

    #[test]
    fn retains_first_occurrence_of_each_exact_line() {
        assert_eq!(keep_novel_lines(&[]), 0);
        assert_eq!(keep_novel_lines(&vec!["same".into(); 8]), 8);
        assert_eq!(keep_novel_lines(&vec!["same".into(); 40]), 3);
        let mut lines = vec!["same".into(); 40];
        lines.push("ERROR: new diagnostic".into());
        assert_eq!(keep_novel_lines(&lines), 41);
        let lines: Vec<String> = (0..100).map(|i| format!("module {i}")).collect();
        assert_eq!(keep_novel_lines(&lines), lines.len());
        let mut lines = vec!["x".into(); 20];
        lines.extend(["X".into(), "x ".into(), "".into()]);
        assert_eq!(keep_novel_lines(&lines), 23);
    }

    #[test]
    fn never_splits_a_unicode_scalar() {
        assert_eq!(novelty_preview("a😀b", 0), "");
        assert_eq!(novelty_preview("a😀b", 2), "a");
        assert_eq!(novelty_preview("a😀b", 3), "a😀");
        assert_eq!(preview_lines("a😀b", 2), (vec!["a".into()], true));
        assert_eq!(novelty_preview("日本語\n😀", 5), "日本語\n");
    }

    #[test]
    fn generated_prefix_covers_every_distinct_line() {
        let words = ["a", "A", "a ", "", "😀", "日本語", "ERROR: module 1", "ERROR: module 2", "\t", "résumé"];
        let mut state = 31u32;
        let mut next = || { state = state.wrapping_mul(1664525).wrapping_add(1013904223); state };
        for _ in 0..5000 {
            let count = (next() % 200) as usize;
            let lines: Vec<String> = (0..count).map(|_| words[next() as usize % words.len()].into()).collect();
            let k = keep_novel_lines(&lines);
            assert!(k >= lines.len().min(3) && k <= lines.len());
            assert_eq!(lines[..k].iter().collect::<HashSet<_>>(), lines.iter().collect::<HashSet<_>>());
            if lines.len() > 8 && k > 3 { assert!(!lines[..k-1].contains(&lines[k-1])); }
            let bound = (next() % 640) as usize;
            let text = lines.join("\n");
            let (bounded, _) = preview_lines(&text, bound);
            let preview = novelty_preview(&text, bound);
            assert!(text.starts_with(&preview));
            assert!(preview.encode_utf16().count() <= bound);
            let kept = preview.split('\n').collect::<HashSet<_>>();
            assert_eq!(kept, bounded.iter().map(String::as_str).collect::<HashSet<_>>());
        }
    }
}
