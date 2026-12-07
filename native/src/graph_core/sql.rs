//! Conservative PostgreSQL declaration scanner. Port of src/core/graph/sql.ts at 770eca58.
//! Adaptation of Graphify graphify/extractors/sql.py; upstream notices retained in the repository.
use regex::Regex;
use serde_json::{json, Value};
use std::sync::LazyLock;

const WS: &str = r"[\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]";
static DECL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"^(?i-u:CREATE){WS}+(?:(?i-u:OR){WS}+(?i-u:REPLACE|ALTER){WS}+)?((?i-u:TABLE)|(?:(?i-u:MATERIALIZED){WS}+)?(?i-u:VIEW)){WS}+(?:(?i-u:IF){WS}+(?i-u:NOT){WS}+(?i-u:EXISTS){WS}+)?")).expect("SQL declaration")
});
static ATOM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^(?:"(?:[^"]|"")+"|[a-zA-Z_][a-zA-Z_0-9$]*)"#).expect("SQL atom")
});
static DOLLAR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\$(?:[a-zA-Z_][a-zA-Z_0-9]*)?\$").expect("SQL quote"));

fn advance(text: &str, i: &mut usize, to: usize, line: &mut usize, offset: &mut usize) {
    let chunk = &text[*i..to];
    *line += chunk.bytes().filter(|b| *b == b'\n').count();
    *offset += chunk.encode_utf16().count();
    *i = to;
}
fn next(text: &str, i: usize) -> usize {
    i + text[i..].chars().next().expect("valid offset").len_utf8()
}
fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Literal table and view declarations; skips nested comments, strings and routine bodies.
/// Coordinates match JavaScript: one-based line and zero-based UTF-16 offset.
pub fn sql_objects(text: &str) -> Vec<Value> {
    let mut found = Vec::new();
    let (mut i, mut line, mut offset, mut comment) = (0, 1, 0, 0usize);
    let mut quote = String::new();
    while i < text.len() {
        let ch = text.as_bytes()[i];
        let mut to = next(text, i);
        if comment > 0 {
            if text[i..].starts_with("/*") {
                comment += 1;
                to = i + 2;
            } else if text[i..].starts_with("*/") {
                comment -= 1;
                to = i + 2;
            }
        } else if !quote.is_empty() {
            if text[i..].starts_with(quote.as_str()) {
                to = i + quote.len();
                if (quote == "'" || quote == "\"") && text[to..].starts_with(quote.as_str()) {
                    to += quote.len();
                } else {
                    quote.clear();
                }
            } else if quote == "'" && ch == b'\\' && to < text.len() {
                to = next(text, to);
            }
        } else if text[i..].starts_with("--") {
            to = text[i..].find('\n').map(|j| i + j).unwrap_or(text.len());
        } else if text[i..].starts_with("/*") {
            comment = 1;
            to = i + 2;
        } else if ch == b'\'' || ch == b'"' {
            quote = (ch as char).to_string();
        } else if ch == b'$' {
            if let Some(d) = DOLLAR.find(&text[i..]) {
                quote = d.as_str().to_owned();
                to = i + d.end();
            }
        } else if (ch == b'c' || ch == b'C') && (i == 0 || !is_word(text.as_bytes()[i - 1])) {
            if let Some(prefix) = DECL.captures(&text[i..]) {
                let pos = i + prefix.get(0).expect("prefix").end();
                if let Some(first) = ATOM.find(&text[pos..]) {
                    let mut end = pos + first.end();
                    if text.as_bytes().get(end) == Some(&b'.') {
                        if let Some(second) = ATOM.find(&text[end + 1..]) {
                            end += 1 + second.end();
                        }
                    }
                    let prefix_text = &text[i..pos];
                    let kind = if prefix
                        .get(1)
                        .expect("kind")
                        .as_str()
                        .eq_ignore_ascii_case("TABLE")
                    {
                        "declares_table"
                    } else {
                        "declares_view"
                    };
                    found.push(json!({"label":&text[pos..end],"offset":offset+prefix_text.encode_utf16().count(),
                        "line":line+prefix_text.bytes().filter(|b|*b==b'\n').count(),"relation":kind}));
                    to = end;
                }
            }
        }
        advance(text, &mut i, to, &mut line, &mut offset);
    }
    found
}
