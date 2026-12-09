//! Age-based evidence previews with a reference back to the full retained result.
use regex::Regex;
use serde::Deserialize;
use std::fmt::Write as _;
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
    let lines: Vec<_> = raw
        .lines()
        .map(|line| {
            let declaration = SIGNATURES.iter().any(|prefix| line.trim_start().starts_with(prefix));
            (line, declaration)
        })
        .collect();
    let total = lines.len();
    let declarations = lines
        .iter()
        .filter(|(_, declaration)| *declaration)
        .count();
    let mut excerpts = String::new();
    for (index, (line, declaration)) in lines.into_iter().enumerate() {
        let edge = index < 3 || index >= total.saturating_sub(3);
        let recent_context = age < 20 && (declaration || declarations == 0 && edge);
        if recent_context || DIAGNOSTIC.is_match(line) {
            write!(excerpts, "\n{} {line}", index + 1).expect("writing to a String");
        }
    }
    let recall = format!("mana recall {id} {stream}");
    let preview = if age >= 30 && excerpts.is_empty() {
        recall
    } else {
        format!("{total} lines; {declarations} signatures; {recall}{excerpts}")
    };
    if count(&preview) < count(raw) { preview } else { raw.to_owned() }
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
