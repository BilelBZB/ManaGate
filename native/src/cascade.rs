//! Adapted from SQZ cascade_compressor at 68cccfb. Age is supplied by the caller.
//! No preview implies that another model still knows the underlying evidence.
use regex::Regex;
use serde::Deserialize;
use std::sync::LazyLock;
const SIGNATURES: [&str; 13] = [
    "pub fn ",
    "fn ",
    "pub struct ",
    "struct ",
    "pub enum ",
    "impl ",
    "pub trait ",
    "class ",
    "def ",
    "function ",
    "export ",
    "import ",
    "use ",
];
static DIAGNOSTIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(error|fatal|warning|failed|conflict|sqlstate|todo|fixme|caused by)\b|\w+(Exception|Error)\b|\b(TS|NG)\d{3,}").unwrap()
});

pub fn preview(
    raw: &str,
    id: &str,
    stream: &str,
    age: u64,
    count: impl Fn(&str) -> usize,
) -> String {
    if age < 10 || stream == "stderr" {
        return raw.to_owned();
    }
    let lines = raw.lines().collect::<Vec<_>>();
    let signatures = lines
        .iter()
        .filter(|l| SIGNATURES.iter().any(|s| l.trim_start().starts_with(s)))
        .count();
    let mut selected = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let signature = SIGNATURES.iter().any(|s| line.trim_start().starts_with(s));
        let include = DIAGNOSTIC.is_match(line)
            || age < 20 && (signature || signatures == 0 && (i < 3 || i + 3 >= lines.len()));
        if include {
            selected.push(format!("{} {line}", i + 1));
        }
    }
    let mut result = format!(
        "{} lines; {} signatures; mana recall {id} {stream}",
        lines.len(),
        signatures
    );
    if age >= 30 && selected.is_empty() {
        result = format!("mana recall {id} {stream}");
    }
    if !selected.is_empty() {
        result.push('\n');
        result.push_str(&selected.join("\n"));
    }
    if count(&result) < count(raw) {
        result
    } else {
        raw.to_owned()
    }
}

#[derive(Deserialize)]
struct PreviewRequest<'a> {
    raw: std::borrow::Cow<'a, str>,
    id: String,
    stream: String,
    age: u64,
}

/// The renderer accepts data from the scoped evidence store and performs no file access.
pub fn from_bytes(data: &[u8]) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let r: PreviewRequest = serde_json::from_slice(data)?;
    if r.id.len() != 8
        || !r.id.bytes().all(|b| b.is_ascii_alphanumeric())
        || !matches!(r.stream.as_str(), "stdout" | "stderr")
        || r.raw.len() > 512 * 1024
    {
        return Err("invalid age preview".into());
    }
    // A diagnostic may depend on following lines whose syntax is not identifiable in isolation.
    if DIAGNOSTIC.is_match(&r.raw) || crate::registry::CRITICAL.is_match(&r.raw) {
        return Ok(serde_json::Value::String(r.raw.into_owned()));
    }
    Ok(serde_json::Value::String(preview(
        &r.raw,
        &r.id,
        &r.stream,
        r.age,
        crate::tokens,
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn production_preview_preserves_stderr_and_diagnostic_continuations() {
        for (stream, raw) in [
            ("stderr", "late constraint detail\n"),
            ("stdout", "SQLSTATE 42P01\nrelation invoices\n"),
        ] {
            let data = serde_json::json!({"raw":raw,"id":"ABCD1234","stream":stream,"age":35});
            assert_eq!(
                from_bytes(&serde_json::to_vec(&data).unwrap()).unwrap(),
                raw
            );
        }
    }
}
