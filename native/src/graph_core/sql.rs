//! Scan literal CREATE TABLE/VIEW declarations without executing or resolving SQL.
use serde_json::{json, Value};

fn identifier_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '_' || ch == '$'
}

fn sql_space(ch: char) -> bool {
    matches!(ch, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' |
        '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn keyword<'a>(input: &'a str, expected: &str) -> Option<&'a str> {
    let (word, tail) = input.split_at_checked(expected.len())?;
    if !word.eq_ignore_ascii_case(expected) || !tail.starts_with(sql_space) {
        return None;
    }
    Some(tail.trim_start_matches(sql_space))
}

fn quoted_end(source: &str, fence: char, backslash: bool) -> Option<usize> {
    let mut chars = source.char_indices().skip(1).peekable();
    while let Some((pos, ch)) = chars.next() {
        if backslash && ch == '\\' {
            chars.next();
        } else if ch == fence {
            if chars.peek().is_some_and(|(_, next)| *next == fence) {
                chars.next();
            } else {
                return Some(pos + ch.len_utf8());
            }
        }
    }
    None
}

fn identifier(input: &str) -> Option<usize> {
    let first = input.chars().next()?;
    if first == '"' {
        return quoted_end(input, '"', false).filter(|end| *end > 2);
    }
    if !first.is_ascii_alphabetic() && first != '_' {
        return None;
    }
    Some(input.find(|ch| !identifier_char(ch)).unwrap_or(input.len()))
}

fn declaration(input: &str) -> Option<(usize, &str, &'static str)> {
    let mut rest = keyword(input, "CREATE")?;
    if let Some(after_or) = keyword(rest, "OR") {
        rest = keyword(after_or, "REPLACE").or_else(|| keyword(after_or, "ALTER"))?;
    }
    let kind = if let Some(after_table) = keyword(rest, "TABLE") {
        rest = after_table;
        "declares_table"
    } else {
        rest = keyword(keyword(rest, "MATERIALIZED").unwrap_or(rest), "VIEW")?;
        "declares_view"
    };
    if let Some(after_if) = keyword(rest, "IF") {
        rest = keyword(keyword(after_if, "NOT")?, "EXISTS")?;
    }
    let mut end = identifier(rest)?;
    if let Some(tail) = rest[end..].strip_prefix('.') {
        if let Some(second) = identifier(tail) {
            end += 1 + second;
        }
    }
    Some((input.len() - rest.len(), &rest[..end], kind))
}

fn comment_end(input: &str) -> usize {
    let mut depth = 1;
    let mut i = 2;
    while i + 1 < input.len() {
        match &input.as_bytes()[i..i + 2] {
            b"/*" => { depth += 1; i += 2; }
            b"*/" => {
                depth -= 1;
                i += 2;
                if depth == 0 { return i; }
            }
            _ => i += 1,
        }
    }
    input.len()
}

fn dollar_end(input: &str) -> Option<usize> {
    let tail = input.as_bytes().get(1..)?;
    let first = *tail.first()?;
    let size = if first == b'$' {
        2
    } else if first.is_ascii_alphabetic() || first == b'_' {
        let tag_end = tail.iter().position(|b| !b.is_ascii_alphanumeric() && *b != b'_')?;
        if tail[tag_end] != b'$' { return None; }
        tag_end + 2
    } else {
        return None;
    };
    Some(input[size..].find(&input[..size]).map_or(input.len(), |at| 2 * size + at))
}

/// Return literal declarations with a one-based line and zero-based UTF-16 offset.
pub fn sql_objects(text: &str) -> Vec<Value> {
    let mut found = Vec::new();
    let (mut current, mut line, mut offset) = (0, 1, 0);
    while current < text.len() {
        let rest = &text[current..];
        let first = rest.chars().next().expect("nonempty remaining SQL");
        let opaque = if rest.starts_with("--") {
            Some(rest.find('\n').unwrap_or(rest.len()))
        } else if rest.starts_with("/*") {
            Some(comment_end(rest))
        } else if first == '\'' || first == '"' {
            Some(quoted_end(rest, first, first == '\'').unwrap_or(rest.len()))
        } else if first == '$' {
            dollar_end(rest)
        } else {
            None
        };
        let consumed = if let Some(len) = opaque {
            len
        } else if first == 'c' || first == 'C' {
            let at_boundary = !text[..current].chars().next_back().is_some_and(identifier_char);
            if let Some((start, name, relation)) = at_boundary.then(|| declaration(rest)).flatten() {
                let prefix = &rest[..start];
                found.push(json!({"label": name, "line": line + prefix.bytes().filter(|b| *b == b'\n').count(),
                    "offset": offset + prefix.encode_utf16().count(), "relation": relation}));
                start + name.len()
            } else {
                first.len_utf8()
            }
        } else {
            first.len_utf8()
        };
        let chunk = &rest[..consumed];
        line += chunk.bytes().filter(|b| *b == b'\n').count();
        offset += chunk.encode_utf16().count();
        current += consumed;
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_declarations_outside_opaque_spans_are_indexed() {
        let source = "-- 🧪\n/* /* nested */ CREATE TABLE falsehood */\nDO $tag$ CREATE TABLE ignored $tag$;\nCREATE OR REPLACE VIEW \"a\".b AS SELECT 'CREATE TABLE ghost';";
        let result = sql_objects(source);
        assert_eq!(result.len(), 1);
        assert_eq!(result[0]["label"], "\"a\".b");
        assert_eq!(result[0]["line"], 4);
        let at = source.find("\"a\".b").unwrap();
        assert_eq!(result[0]["offset"], source[..at].encode_utf16().count());
    }
}
