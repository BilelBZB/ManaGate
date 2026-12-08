//! A small zod v3 (3.25) interpreter for the declarative schemas whose `ZodError` the native
//! paths reproduce: strings (`trim`, `min`, `max`, `regex`, `uuid`), integers with a minimum,
//! literals, enums, arrays with bounds, strict objects, optional and defaulted fields.
//!
//! Only issues are produced, in zod's order: an object's shape keys in declaration order (each
//! value fully checked), then its `unrecognized_keys`; an array's length checks, then its
//! elements; a string's checks in declaration order, after `trim` rewrote the value. Contract:
//! `benchmarks/native/zod-mission-parity.mjs` against the real schemas.

use crate::js_json::JsValue;
use crate::zod;

/// A string check, applied in order.
pub enum Check {
    /// `.trim()`: the following checks see the trimmed value.
    Trim,
    Min(usize),
    Max(usize),
    /// `.regex(re)`: the predicate stands for the expression.
    Regex(fn(&str) -> bool),
    /// `.uuid()`.
    Uuid,
}

/// A schema node.
pub enum Schema {
    Str(Vec<Check>),
    /// `z.number()`, optionally `.int()` and `.min(n)` (`.nonnegative()` is `min(0)`).
    Num {
        int: bool,
        min: Option<f64>,
    },
    Literal(&'static str),
    Enum(&'static [&'static str]),
    Array {
        item: Box<Schema>,
        min: Option<usize>,
        max: Option<usize>,
    },
    /// `.strict()` objects only.
    Object(Vec<(&'static str, Schema)>),
    Optional(Box<Schema>),
    /// `.default(v)`: an absent value is replaced, then checked.
    Default(Box<Schema>, fn() -> JsValue),
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn at(mut issue: JsValue, path: &[JsValue]) -> JsValue {
    issue.set("path", JsValue::Array(path.to_vec()));
    issue
}

/// The issues `schema.parse(value)` reports (`value` `None` is `undefined`).
pub fn issues(schema: &Schema, value: Option<&JsValue>) -> Vec<JsValue> {
    let mut out = Vec::new();
    let mut path = Vec::new();
    check(schema, value, &mut path, &mut out);
    out
}

fn check(
    schema: &Schema,
    value: Option<&JsValue>,
    path: &mut Vec<JsValue>,
    out: &mut Vec<JsValue>,
) {
    match schema {
        Schema::Optional(inner) => {
            if value.is_some() {
                check(inner, value, path, out);
            }
        }
        Schema::Default(inner, make) => match value {
            Some(v) => check(inner, Some(v), path, out),
            None => check(inner, Some(&make()), path, out),
        },
        Schema::Str(checks) => {
            let Some(JsValue::String(text)) = value else {
                out.push(at(zod::invalid_type("string", value, &[]), path));
                return;
            };
            let mut text = text.clone();
            for c in checks {
                match c {
                    Check::Trim => text = crate::js_json::js_trim(&text).to_owned(),
                    Check::Min(n) if utf16_len(&text) < *n => {
                        out.push(at(zod::size("too_small", *n as f64, "string", &[]), path))
                    }
                    Check::Max(n) if utf16_len(&text) > *n => {
                        out.push(at(zod::size("too_big", *n as f64, "string", &[]), path))
                    }
                    Check::Regex(matches) if !matches(&text) => {
                        out.push(at(zod::invalid_string("regex", &[]), path))
                    }
                    Check::Uuid if !crate::session::is_uuid(&text) => {
                        out.push(at(zod::invalid_string("uuid", &[]), path))
                    }
                    _ => {}
                }
            }
        }
        Schema::Num { int, min } => {
            let Some(JsValue::Number(n)) = value else {
                out.push(at(zod::invalid_type("number", value, &[]), path));
                return;
            };
            if *int && n.fract() != 0.0 {
                out.push(at(zod::not_integer(&[]), path));
            }
            if let Some(m) = min {
                if n < m {
                    out.push(at(zod::size("too_small", *m, "number", &[]), path));
                }
            }
        }
        Schema::Literal(expected) => {
            if value != Some(&JsValue::String((*expected).into())) {
                // `received` is the value itself; an absent value has no key.
                let mut issue = Vec::new();
                if let Some(v) = value {
                    issue.push(("received".to_owned(), v.clone()));
                }
                issue.push(("code".to_owned(), JsValue::String("invalid_literal".into())));
                issue.push(("expected".to_owned(), JsValue::String((*expected).into())));
                issue.push(("path".to_owned(), JsValue::Array(path.clone())));
                issue.push((
                    "message".to_owned(),
                    JsValue::String(format!(
                        "Invalid literal value, expected {}",
                        crate::js_json::stringify(&JsValue::String((*expected).into()), "")
                    )),
                ));
                out.push(JsValue::Object(issue));
            }
        }
        Schema::Enum(options) => {
            let known = matches!(value, Some(JsValue::String(v)) if options.contains(&v.as_str()));
            if !known {
                out.push(at(zod::invalid_enum(options, value, &[]), path));
            }
        }
        Schema::Array { item, min, max } => {
            let Some(JsValue::Array(items)) = value else {
                out.push(at(zod::invalid_type("array", value, &[]), path));
                return;
            };
            if let Some(m) = min {
                if items.len() < *m {
                    out.push(at(zod::size("too_small", *m as f64, "array", &[]), path));
                }
            }
            if let Some(m) = max {
                if items.len() > *m {
                    out.push(at(zod::size("too_big", *m as f64, "array", &[]), path));
                }
            }
            for (i, v) in items.iter().enumerate() {
                path.push(JsValue::Number(i as f64));
                check(item, Some(v), path, out);
                path.pop();
            }
        }
        Schema::Object(shape) => {
            let Some(JsValue::Object(members)) = value else {
                out.push(at(zod::invalid_type("object", value, &[]), path));
                return;
            };
            for (key, schema) in shape {
                path.push(JsValue::String((*key).into()));
                check(schema, value.and_then(|v| v.get(key)), path, out);
                path.pop();
            }
            let known: Vec<&str> = shape.iter().map(|(k, _)| *k).collect();
            let extra = zod::extra_keys(members, &known);
            if !extra.is_empty() {
                out.push(at(zod::unrecognized(&extra, &[]), path));
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Mana Bridge schemas (`src/core/bridge/mission.ts`).

fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9'))
}

fn result_id(s: &str) -> bool {
    s.len() == 8
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn line() -> Schema {
    Schema::Str(vec![Check::Trim, Check::Min(1), Check::Max(4096)])
}

fn list(min: Option<usize>) -> Schema {
    Schema::Array {
        item: Box::new(line()),
        min,
        max: Some(128),
    }
}

fn opt(s: Schema) -> Schema {
    Schema::Optional(Box::new(s))
}

fn int(min: f64) -> Schema {
    Schema::Num {
        int: true,
        min: Some(min),
    }
}

const KINDS: &[&str] = &[
    "objective",
    "decision",
    "hypothesis",
    "proposal",
    "task",
    "state",
    "file",
    "symbol",
    "test",
    "issue",
    "criterion",
];

fn event_text() -> Schema {
    Schema::Str(vec![Check::Trim, Check::Min(1), Check::Max(512)])
}

fn events() -> Schema {
    Schema::Array {
        item: Box::new(Schema::Object(vec![
            ("kind", Schema::Enum(KINDS)),
            ("text", event_text()),
            (
                "proof",
                opt(Schema::Object(vec![
                    ("result", Schema::Str(vec![Check::Regex(result_id)])),
                    ("sha256", Schema::Str(vec![Check::Regex(digest)])),
                ])),
            ),
        ])),
        min: None,
        max: Some(64),
    }
}

/// `document` (a complete mission snapshot).
pub fn mission_document() -> Schema {
    Schema::Object(vec![
        ("schema", Schema::Literal("mana.mission.v1")),
        ("id", opt(Schema::Str(vec![Check::Uuid]))),
        (
            "version",
            Schema::Default(Box::new(int(1.0)), || JsValue::Number(1.0)),
        ),
        ("parent", opt(Schema::Str(vec![Check::Regex(digest)]))),
        (
            "spec",
            Schema::Object(vec![
                ("title", line()),
                (
                    "objective",
                    Schema::Str(vec![Check::Trim, Check::Min(1), Check::Max(12000)]),
                ),
                ("decisions", list(None)),
                ("constraints", list(None)),
                ("acceptance", list(Some(1))),
                ("instructions", list(None)),
            ]),
        ),
        ("events", opt(events())),
    ])
}

fn splice() -> Schema {
    Schema::Object(vec![
        ("at", int(0.0)),
        ("remove", int(0.0)),
        ("insert", list(None)),
    ])
}

/// `delta` (`mana.mission.delta.v1`).
pub fn mission_delta() -> Schema {
    Schema::Object(vec![
        ("schema", Schema::Literal("mana.mission.delta.v1")),
        ("id", Schema::Str(vec![Check::Uuid])),
        ("from", int(1.0)),
        ("to", int(1.0)),
        ("base", Schema::Str(vec![Check::Regex(digest)])),
        ("target", Schema::Str(vec![Check::Regex(digest)])),
        ("targetParent", Schema::Str(vec![Check::Regex(digest)])),
        ("events", opt(events())),
        (
            "changes",
            Schema::Object(vec![
                ("title", opt(line())),
                (
                    "objective",
                    opt(Schema::Str(vec![Check::Min(1), Check::Max(12000)])),
                ),
                ("decisions", opt(splice())),
                ("constraints", opt(splice())),
                ("acceptance", opt(splice())),
                ("instructions", opt(splice())),
            ]),
        ),
    ])
}

/// `eventRequest` (`mana bridge record`).
pub fn event_request() -> Schema {
    Schema::Object(vec![
        ("kind", Schema::Enum(KINDS)),
        ("text", event_text()),
        ("result", opt(Schema::Str(vec![Check::Regex(result_id)]))),
    ])
}

/// `mana internal zod-mission`: `{"schema": "document"|"delta"|"event", "value"?: …}` per line in,
/// `{"issues": […]}` out (contract `benchmarks/native/zod-mission-parity.mjs`).
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use crate::js_json;
    use std::io::{BufRead, Write};
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let request = js_json::parse(&line?)?;
        let schema = match request.get("schema") {
            Some(JsValue::String(s)) if s == "document" => mission_document(),
            Some(JsValue::String(s)) if s == "delta" => mission_delta(),
            Some(JsValue::String(s)) if s == "event" => event_request(),
            _ => return Err("unknown schema".into()),
        };
        let found = issues(&schema, request.get("value"));
        let reply = JsValue::Object(vec![("issues".to_owned(), JsValue::Array(found))]);
        writeln!(out, "{}", js_json::stringify(&reply, ""))?;
    }
    out.flush()?;
    Ok(())
}
