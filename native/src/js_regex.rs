//! JavaScript regular expressions (no `u` flag) rewritten for the Rust `regex` crate (R6, lot L2).
//!
//! Mana Gate's reducers and declarative profiles are written as ECMAScript literals. Their meaning
//! differs from the Rust `regex` crate on a few constructs, and every difference changes which
//! lines a reducer keeps. [`translate`] rewrites a JavaScript source so that the Rust engine
//! matches exactly the same strings:
//! - `\d`, `\w` are ASCII and `\b`, `\B` are ASCII word boundaries (Rust is Unicode-wide);
//! - `\s`, `\S` use the ECMAScript WhiteSpace and LineTerminator set (Rust omits U+FEFF and adds
//!   U+0085);
//! - `.` excludes the four ECMAScript line terminators (Rust excludes `\n` only);
//! - inside a class, `\b` is a backspace;
//! - with the `i` flag and no `u` flag, JavaScript folds a letter with its case partner but never
//!   maps a non-ASCII letter to an ASCII one (`ſ` is not `s`, Kelvin `K` is not `k`), whereas
//!   Rust's `(?i)` uses Unicode simple folding. ASCII letters become explicit two-letter classes and
//!   non-ASCII letters keep a local `(?i:…)`, so the two folds coincide.
//!
//! Not supported (never present in the translated sources, and rejected by the Rust parser
//! anyway): lookaround, backreferences, the `y` and `s` flags.
//!
//! The JavaScript multiline anchors (`m` flag) are not translated: callers that need them walk the
//! ECMAScript line starts themselves ([`js_line_starts`]).

use regex::Regex;

/// ECMAScript `\s` (WhiteSpace and LineTerminator), as the body of a Rust character class.
pub const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}";

/// Rewrite a JavaScript regex source (no `u` flag) into an equivalent Rust pattern.
///
/// `ignore_case` is the JavaScript `i` flag.
pub fn translate(source: &str, ignore_case: bool) -> String {
    let chars: Vec<char> = source.chars().collect();
    let mut out = String::with_capacity(source.len() * 2);
    let mut in_class = false;
    // Position just after `[` or `[^`, where `]` is literal in neither engine we target.
    let mut class_start = 0usize;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && i + 1 < chars.len() {
            let e = chars[i + 1];
            i += 2;
            let set = match e.to_ascii_lowercase() {
                's' => Some(JS_SPACE),
                'd' => Some("0-9"),
                'w' => Some("0-9A-Za-z_"),
                _ => None,
            };
            if let Some(body) = set {
                let negated = e.is_ascii_uppercase();
                match (in_class, negated) {
                    (true, false) => out.push_str(body),
                    _ if negated => {
                        out.push_str("[^");
                        out.push_str(body);
                        out.push(']');
                    }
                    _ => {
                        out.push('[');
                        out.push_str(body);
                        out.push(']');
                    }
                }
                continue;
            }
            match e {
                'b' if in_class => out.push_str(r"\x08"),
                'b' => out.push_str(r"(?-u:\b)"),
                'B' => out.push_str(r"(?-u:\B)"),
                '/' => out.push('/'),
                c => {
                    out.push('\\');
                    out.push(c);
                }
            }
            continue;
        }
        if in_class {
            if c == ']' && i > class_start {
                in_class = false;
                out.push(']');
                i += 1;
                continue;
            }
            if ignore_case {
                // A range `a-z` inside a class: add its case partner range.
                if i + 2 < chars.len() && chars[i + 1] == '-' && chars[i + 2] != ']' {
                    let (lo, hi) = (c, chars[i + 2]);
                    push_class_char(&mut out, lo);
                    out.push('-');
                    push_class_char(&mut out, hi);
                    if lo.is_ascii_lowercase() && hi.is_ascii_lowercase() {
                        out.push(lo.to_ascii_uppercase());
                        out.push('-');
                        out.push(hi.to_ascii_uppercase());
                    } else if lo.is_ascii_uppercase() && hi.is_ascii_uppercase() {
                        out.push(lo.to_ascii_lowercase());
                        out.push('-');
                        out.push(hi.to_ascii_lowercase());
                    }
                    i += 3;
                    continue;
                }
                push_class_char(&mut out, c);
                for partner in case_partners(c) {
                    push_class_char(&mut out, partner);
                }
            } else {
                push_class_char(&mut out, c);
            }
            i += 1;
            continue;
        }
        match c {
            '[' => {
                in_class = true;
                out.push('[');
                i += 1;
                if chars.get(i) == Some(&'^') {
                    out.push('^');
                    i += 1;
                }
                class_start = i;
                continue;
            }
            '.' => out.push_str(r"[^\n\r\x{2028}\x{2029}]"),
            c if ignore_case && c.is_alphabetic() => {
                let partners = case_partners(c);
                if partners.is_empty() {
                    out.push(c);
                } else {
                    out.push('[');
                    out.push(c);
                    out.extend(partners);
                    out.push(']');
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    out
}

/// Characters JavaScript `/i` (no `u`) treats as equal to `c`: `Canonicalize` maps through
/// `toUpperCase` when the result is one character and does not turn a non-ASCII letter into an
/// ASCII one.
fn case_partners(c: char) -> Vec<char> {
    let canon = |x: char| -> char {
        let mut up = x.to_uppercase();
        match (up.next(), up.next()) {
            (Some(u), None) if !(u.is_ascii() && !x.is_ascii()) => u,
            _ => x,
        }
    };
    let target = canon(c);
    let mut partners = Vec::new();
    let mut consider = |x: char| {
        if x != c && canon(x) == target && !partners.contains(&x) {
            partners.push(x);
        }
    };
    consider(target);
    for x in c.to_lowercase() {
        consider(x);
    }
    for x in target.to_lowercase() {
        consider(x);
    }
    partners
}

fn push_class_char(out: &mut String, c: char) {
    // `-` and `^` keep their JavaScript role; `[`, `&` and `~` would open a nested class or a
    // set operation in Rust, so they are escaped.
    if matches!(c, '[' | ']' | '&' | '~') {
        out.push('\\');
    }
    out.push(c);
}

/// Compile a JavaScript regex source with JavaScript semantics.
pub fn compile(source: &str, ignore_case: bool) -> Result<Regex, regex::Error> {
    Regex::new(&translate(source, ignore_case))
}

/// Byte offsets where a JavaScript `^` matches under the `m` flag: 0 and after each of `\n`,
/// `\r`, U+2028 and U+2029.
pub fn js_line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (i, c) in text.char_indices() {
        if matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            starts.push(i + c.len_utf8());
        }
    }
    starts
}

/// Split on the four ECMAScript line terminators, keeping each terminator with nothing: the
/// pieces a `.`-only multiline pattern can see between two anchors.
pub fn js_line_segments(text: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = 0;
    for (i, c) in text.char_indices() {
        if matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            out.push((start, i));
            start = i + c.len_utf8();
        }
    }
    out.push((start, text.len()));
    out
}

/// ECMAScript `trimStart`.
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(crate::js_json::is_js_space)
}

/// ECMAScript `trimEnd`.
pub fn trim_end(s: &str) -> &str {
    s.trim_end_matches(crate::js_json::is_js_space)
}

/// `text.split(/\r?\n/)`.
pub fn split_lines(text: &str) -> Vec<&str> {
    let mut pieces: Vec<&str> = text.split('\n').collect();
    let last = pieces.len() - 1;
    for p in &mut pieces[..last] {
        *p = p.strip_suffix('\r').unwrap_or(p);
    }
    pieces
}

/// `text.replace(/\r?\n$/, "")`.
pub fn strip_final_newline(text: &str) -> &str {
    text.strip_suffix('\n')
        .map(|t| t.strip_suffix('\r').unwrap_or(t))
        .unwrap_or(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ascii_classes_and_fold() {
        let r = compile(r"\bwarn\w*\b", true).unwrap();
        assert!(r.is_match("a WARNING b"));
        assert!(!compile("^s", true).unwrap().is_match("ſ"));
        assert!(r.is_match("éwarn")); // é is not an ASCII word character: boundary
        let k = compile("k", true).unwrap();
        assert!(!k.is_match("\u{212A}"));
        let e = compile("é", true).unwrap();
        assert!(e.is_match("É"));
        let dot = compile("^a.b$", false).unwrap();
        assert!(!dot.is_match("a\rb"));
        let space = compile(r"^\s$", false).unwrap();
        assert!(space.is_match("\u{feff}"));
        assert!(!space.is_match("\u{85}"));
        let class = compile(r"[a-c\d]", true).unwrap();
        assert!(class.is_match("B"));
    }

    #[test]
    fn line_starts() {
        assert_eq!(js_line_starts("a\rb\u{2028}c"), vec![0, 2, 6]);
    }
}
