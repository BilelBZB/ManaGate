//! R6 L5: Markdown serialization for validated mission documents.
//! Scalar styles and flow folding adapted from yaml 2.9.1 (Eemeli Aro, ISC),
//! src/stringify/{stringifyString,foldFlowLines}.ts; see the retained notice.
//! This is deliberately not a general YAML serializer: unfamiliar scalar shapes
//! return None before any receipt or write, keeping the hybrid oracle available.
use crate::js_json::{self, JsValue};
use regex::Regex;
use std::sync::LazyLock;

static TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"^(?:~|[Nn]ull|NULL|[Tt]rue|TRUE|[Ff]alse|FALSE|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN)|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+|[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)|)$"
).expect("YAML core tag patterns")
});
static PLAIN_FORBIDDEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"^[\n\t ,\[\]{}#&*!|>'"%@]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$"#,
    )
    .expect("YAML plain scalar restrictions")
});

fn text(v: &JsValue) -> Option<&str> {
    if let JsValue::String(s) = v {
        Some(s)
    } else {
        None
    }
}

fn controls(s: &str) -> bool {
    s.chars()
        .any(|c| matches!(c, '\u{0}'..='\u{8}' | '\u{b}'..='\u{1f}' | '\u{7f}'..='\u{9f}'))
}

/// YAML 2.9.1 foldFlowLines for flow/quoted strings. Positions use JavaScript UTF-16 units.
fn fold(text: &str, indent: usize, initial: usize, quoted: bool) -> Option<String> {
    let t: Vec<u16> = text.encode_utf16().collect();
    let step = (81usize.saturating_sub(indent)).max(21);
    if t.len() <= step {
        return Some(text.to_owned());
    }
    let mut folds: Vec<(usize, bool)> = Vec::new();
    let mut end = 80usize.saturating_sub(initial);
    if initial > 60 {
        folds.push((0, false));
        end = 80usize.saturating_sub(indent);
    }
    let mut split = None;
    let mut prev = None;
    let mut i = 0usize;
    let (mut esc_start, mut esc_end) = (None, None);
    let space = |x: u16| matches!(x, 32 | 9 | 10);
    while i < t.len() {
        let mut ch = t[i];
        if quoted && ch == 92 {
            esc_start = Some(i);
            i += match t.get(i + 1).copied() {
                Some(120) => 3,
                Some(117) => 5,
                Some(85) => 9,
                _ => 1,
            };
            esc_end = Some(i);
        }
        if ch == 10 {
            end = i + indent + step;
            split = None;
        } else {
            if ch == 32
                && prev.is_some_and(|p| !space(p))
                && t.get(i + 1).is_some_and(|n| !space(*n))
            {
                split = Some(i);
            }
            if i >= end {
                if let Some(at) = split.take().filter(|x| *x > 0) {
                    folds.push((at, false));
                    end = at + step;
                } else if quoted {
                    while prev.is_some_and(|p| matches!(p, 32 | 9)) && i + 1 < t.len() {
                        prev = Some(ch);
                        i += 1;
                        ch = t[i];
                    }
                    let at = if esc_end.is_none_or(|x| i > x + 1) {
                        i.checked_sub(2)?
                    } else {
                        esc_start?.checked_sub(1)?
                    };
                    if folds.iter().any(|(x, _)| *x == at) {
                        return Some(text.to_owned());
                    }
                    folds.push((at, true));
                    end = at + step;
                }
            }
        }
        prev = Some(ch);
        i += 1;
    }
    if folds.is_empty() {
        return Some(text.to_owned());
    }
    let mut out = Vec::<u16>::new();
    let mut from = 0usize;
    for (at, escaped) in folds {
        if at < from || at >= t.len() {
            return None;
        }
        out.extend_from_slice(&t[from..at]);
        if escaped {
            out.push(t[at]);
            out.push(92);
        }
        out.push(10);
        out.extend(std::iter::repeat_n(32, indent));
        from = if at == 0 && !escaped { 0 } else { at + 1 };
    }
    out.extend_from_slice(&t[from..]);
    String::from_utf16(&out).ok()
}

fn double_quoted(s: &str, indent: usize, initial: usize) -> Option<String> {
    // The historical serializer uses YAML's short control escapes, not JSON's u00xx.
    // Multiline strings with control characters are left to the oracle until qualified.
    if s.contains('\n') {
        return None;
    }
    let raw = js_json::stringify(&JsValue::String(s.to_owned()), "");
    let mut out = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        let esc = chars.next()?;
        if esc != 'u' {
            out.push('\\');
            out.push(esc);
            continue;
        }
        let code: String = chars.by_ref().take(4).collect();
        if code.len() != 4 {
            return None;
        }
        let short = match code.as_str() {
            "0000" => Some("\\0"),
            "0007" => Some("\\a"),
            "000b" => Some("\\v"),
            "001b" => Some("\\e"),
            "0085" => Some("\\N"),
            "00a0" => Some("\\_"),
            "2028" => Some("\\L"),
            "2029" => Some("\\P"),
            _ => None,
        };
        if let Some(short) = short {
            out.push_str(short);
        } else if code.starts_with("00") {
            out.push_str("\\x");
            out.push_str(&code[2..]);
        } else {
            out.push_str("\\u");
            out.push_str(&code);
        }
    }
    fold(&out, indent, initial, true)
}

fn scalar(v: &JsValue, indent: usize, initial: usize) -> Option<String> {
    match v {
        JsValue::Number(n) if n.is_finite() => Some(js_json::number_to_string(*n)),
        JsValue::Bool(b) => Some(b.to_string()),
        JsValue::Null => Some("null".into()),
        JsValue::String(s) => {
            if controls(s) {
                return double_quoted(s, indent, initial);
            }
            if s.contains('\n') {
                // Mission text is trimmed. Preserve literal lines and chomping exactly.
                // Long, indented folded blocks need the upstream block-fold oracle.
                if s.lines().any(|l| js_json::utf16_len(l) + indent > 80)
                    || s.starts_with([' ', '\n'])
                    || s.ends_with([' ', '\n', '\t'])
                {
                    return None;
                }
                let pad = " ".repeat(indent);
                let mut out = String::from("|-");
                let lines: Vec<&str> = s.split('\n').collect();
                for line in lines {
                    out.push('\n');
                    if !line.is_empty() {
                        out.push_str(&pad);
                        out.push_str(line);
                    }
                }
                return Some(out);
            }
            let needs_quote =
                s.starts_with('\u{60}') || PLAIN_FORBIDDEN.is_match(s) || TAG.is_match(s);
            if !needs_quote {
                return fold(s, indent, initial, false);
            }
            if s.contains('"') && !s.contains('\'') {
                return fold(&format!("'{}'", s), indent, initial, false);
            }
            double_quoted(s, indent, initial)
        }
        _ => None,
    }
}

/// Render the fixed mission metadata schema in insertion order. Arrays are only events;
/// mapping keys are validated fixed names, and never taken as executable syntax.
fn mapping(members: &[(String, JsValue)], indent: usize) -> Option<String> {
    let pad = " ".repeat(indent);
    let mut lines = Vec::new();
    for (key, value) in members {
        if key == "spec" {
            continue;
        }
        if !key.bytes().all(|b| b.is_ascii_alphabetic()) {
            return None;
        }
        let item = match value {
            JsValue::Object(m) => format!("{pad}{key}:\n{}", mapping(m, indent + 2)?),
            JsValue::Array(a) if a.is_empty() => format!("{pad}{key}: []"),
            JsValue::Array(a) => {
                let mut items = vec![format!("{pad}{key}:")];
                for v in a {
                    let JsValue::Object(m) = v else {
                        return None;
                    };
                    let rendered = mapping(m, indent + 4)?;
                    let first = rendered.strip_prefix(&" ".repeat(indent + 4))?;
                    items.push(format!("{pad}  - {first}"));
                }
                items.join("\n")
            }
            _ => {
                let rendered = scalar(value, indent + 2, key.len() + 2)?;
                if rendered.starts_with('\n') {
                    format!("{pad}{key}:{rendered}")
                } else {
                    format!("{pad}{key}: {rendered}")
                }
            }
        };
        lines.push(item);
    }
    Some(lines.join("\n"))
}

/// Native serializeMission(d, "md") for the supported YAML scalar shapes. No storage access.
pub fn serialize(doc: &JsValue) -> Option<String> {
    let JsValue::Object(members) = doc else {
        return None;
    };
    let spec = doc.get("spec")?;
    let mut out = vec![
        "---".to_owned(),
        mapping(members, 0)?,
        "---".to_owned(),
        "# Mana Bridge".to_owned(),
    ];
    for (key, title) in [
        ("title", "Titre"),
        ("objective", "Objectif"),
        ("decisions", "Décisions validées"),
        ("constraints", "Contraintes"),
        ("acceptance", "Critères d’acceptation"),
        ("instructions", "Instructions"),
    ] {
        out.push(String::new());
        out.push(format!("## {title}"));
        match spec.get(key)? {
            JsValue::String(s) => out.extend(s.split('\n').map(|l| format!("> {l}"))),
            JsValue::Array(a) => {
                for v in a {
                    out.push(format!("- {}", text(v)?.replace('\n', "\n  ")));
                }
            }
            _ => return None,
        }
    }
    Some(out.join("\n") + "\n")
}
