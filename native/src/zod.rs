//! zod v3 (3.25) issue objects, key for key, for the schemas whose errors the native paths reproduce.
//!
//! The issues stay exact (`zod-mission-parity` compares them); the CLI prints them as one line,
//! [`error_text`], like the TypeScript top-level `catch`, instead of zod's JSON dump.

use crate::js_json::{self, JsValue};

/// A path segment: an object key or an array index.
pub enum Seg<'a> {
    Key(&'a str),
    Index(usize),
}

fn path(at: &[Seg<'_>]) -> JsValue {
    JsValue::Array(
        at.iter()
            .map(|s| match s {
                Seg::Key(k) => JsValue::String((*k).into()),
                Seg::Index(i) => JsValue::Number(*i as f64),
            })
            .collect(),
    )
}

fn s(v: &str) -> JsValue {
    JsValue::String(v.into())
}

/// zod's `getParsedType` for JSON values (`None` is `undefined`).
pub fn received(v: Option<&JsValue>) -> &'static str {
    match v {
        None => "undefined",
        Some(JsValue::Null) => "null",
        Some(JsValue::Bool(_)) => "boolean",
        Some(JsValue::Number(_)) => "number",
        Some(JsValue::String(_)) => "string",
        Some(JsValue::Array(_)) => "array",
        Some(JsValue::Object(_)) => "object",
    }
}

/// `invalid_type`; `Required` when the value is missing.
pub fn invalid_type(expected: &str, got: Option<&JsValue>, at: &[Seg<'_>]) -> JsValue {
    let got = received(got);
    let message = if got == "undefined" {
        "Required".to_owned()
    } else {
        format!("Expected {expected}, received {got}")
    };
    JsValue::Object(vec![
        ("code".into(), s("invalid_type")),
        ("expected".into(), s(expected)),
        ("received".into(), s(got)),
        ("path".into(), path(at)),
        ("message".into(), s(&message)),
    ])
}

/// `z.number().int()` on a float.
pub fn not_integer(at: &[Seg<'_>]) -> JsValue {
    JsValue::Object(vec![
        ("code".into(), s("invalid_type")),
        ("expected".into(), s("integer")),
        ("received".into(), s("float")),
        ("message".into(), s("Expected integer, received float")),
        ("path".into(), path(at)),
    ])
}

/// `too_small` / `too_big` for `"string"`, `"array"` or `"number"` (inclusive bounds).
pub fn size(code: &str, bound: f64, kind: &str, at: &[Seg<'_>]) -> JsValue {
    let small = code == "too_small";
    let bound_text = js_json::number_to_string(bound);
    let message = match kind {
        "string" => format!(
            "String must contain {} {bound_text} character(s)",
            if small { "at least" } else { "at most" }
        ),
        "array" => format!(
            "Array must contain {} {bound_text} element(s)",
            if small { "at least" } else { "at most" }
        ),
        _ => format!(
            "Number must be {} {bound_text}",
            if small {
                "greater than or equal to"
            } else {
                "less than or equal to"
            }
        ),
    };
    JsValue::Object(vec![
        ("code".into(), s(code)),
        (
            (if small { "minimum" } else { "maximum" }).into(),
            JsValue::Number(bound),
        ),
        ("type".into(), s(kind)),
        ("inclusive".into(), JsValue::Bool(true)),
        ("exact".into(), JsValue::Bool(false)),
        ("message".into(), s(&message)),
        ("path".into(), path(at)),
    ])
}

/// `invalid_string` for a `regex` (message `Invalid`) or a `datetime` check.
pub fn invalid_string(validation: &str, at: &[Seg<'_>]) -> JsValue {
    let message = if validation == "regex" {
        "Invalid".to_owned()
    } else {
        format!("Invalid {validation}")
    };
    JsValue::Object(vec![
        ("validation".into(), s(validation)),
        ("code".into(), s("invalid_string")),
        ("message".into(), s(&message)),
        ("path".into(), path(at)),
    ])
}

/// `unrecognized_keys` of a `.strict()` object.
pub fn unrecognized(keys: &[&str], at: &[Seg<'_>]) -> JsValue {
    let listed = keys
        .iter()
        .map(|k| format!("'{k}'"))
        .collect::<Vec<_>>()
        .join(", ");
    JsValue::Object(vec![
        ("code".into(), s("unrecognized_keys")),
        (
            "keys".into(),
            JsValue::Array(keys.iter().map(|k| s(k)).collect()),
        ),
        ("path".into(), path(at)),
        (
            "message".into(),
            s(&format!("Unrecognized key(s) in object: {listed}")),
        ),
    ])
}

/// The line the CLI prints for a `ZodError` with these issues (same text as the TypeScript
/// top-level `catch`, `src/cli/index.ts`): `Error: Invalid input: ` then, for each issue, its
/// path joined by `.` and its message, separated by `; `. One line instead of zod's JSON dump.
pub fn error_text(issues: &[JsValue]) -> String {
    let parts: Vec<String> = issues
        .iter()
        .map(|issue| {
            let at: Vec<String> = match issue.get("path") {
                Some(JsValue::Array(segments)) => segments
                    .iter()
                    .map(|segment| match segment {
                        JsValue::String(text) => text.clone(),
                        other => js_json::stringify(other, ""),
                    })
                    .collect(),
                _ => Vec::new(),
            };
            let message = match issue.get("message") {
                Some(JsValue::String(text)) => text.clone(),
                _ => String::new(),
            };
            if at.is_empty() {
                message
            } else {
                format!("{}: {message}", at.join("."))
            }
        })
        .collect();
    format!("Error: Invalid input: {}", parts.join("; "))
}

/// `z.number().int().nonnegative()`.
pub fn count(v: Option<&JsValue>, at: &[Seg<'_>], out: &mut Vec<JsValue>) {
    match v {
        Some(JsValue::Number(n)) => {
            if n.fract() != 0.0 {
                out.push(not_integer(at));
            }
            if *n < 0.0 {
                out.push(size("too_small", 0.0, "number", at));
            }
        }
        other => out.push(invalid_type("number", other, at)),
    }
}

/// Keys of `members` outside `known`, in input order.
pub fn extra_keys<'a>(members: &'a [(String, JsValue)], known: &[&str]) -> Vec<&'a str> {
    members
        .iter()
        .map(|(k, _)| k.as_str())
        .filter(|k| !known.contains(k))
        .collect()
}

/// `z.enum(options)` on a value that is not one of them.
pub fn invalid_enum(options: &[&str], got: Option<&JsValue>, at: &[Seg<'_>]) -> JsValue {
    let expected = options
        .iter()
        .map(|o| format!("'{o}'"))
        .collect::<Vec<_>>()
        .join(" | ");
    match got {
        Some(JsValue::String(value)) => JsValue::Object(vec![
            ("received".into(), s(value)),
            ("code".into(), s("invalid_enum_value")),
            (
                "options".into(),
                JsValue::Array(options.iter().map(|o| s(o)).collect()),
            ),
            ("path".into(), path(at)),
            (
                "message".into(),
                s(&format!(
                    "Invalid enum value. Expected {expected}, received '{value}'"
                )),
            ),
        ]),
        other => {
            let got = received(other);
            let message = if got == "undefined" {
                "Required".to_owned()
            } else {
                format!("Expected {expected}, received {got}")
            };
            JsValue::Object(vec![
                ("expected".into(), s(&expected)),
                ("received".into(), s(got)),
                ("code".into(), s("invalid_type")),
                ("path".into(), path(at)),
                ("message".into(), s(&message)),
            ])
        }
    }
}

/// `z.number().int().positive()`.
pub fn positive(v: Option<&JsValue>, at: &[Seg<'_>], out: &mut Vec<JsValue>) {
    match v {
        Some(JsValue::Number(n)) => {
            if n.fract() != 0.0 {
                out.push(not_integer(at));
            }
            if *n <= 0.0 {
                out.push(JsValue::Object(vec![
                    ("code".into(), s("too_small")),
                    ("minimum".into(), JsValue::Number(0.0)),
                    ("type".into(), s("number")),
                    ("inclusive".into(), JsValue::Bool(false)),
                    ("exact".into(), JsValue::Bool(false)),
                    ("message".into(), s("Number must be greater than 0")),
                    ("path".into(), path(at)),
                ]));
            }
        }
        other => out.push(invalid_type("number", other, at)),
    }
}
