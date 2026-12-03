//! Adapted from SQZ cascade_compressor at 68cccfb. Age is supplied by the caller.
//! No preview implies that another model still knows the underlying evidence.
use regex::Regex;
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
    if age < 10 {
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
        "{} lines; {} signatures; recall {id} {stream}",
        lines.len(),
        signatures
    );
    if age >= 30 && selected.is_empty() {
        result = format!("recall {id} {stream}");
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
