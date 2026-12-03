//! RTK psql_cmd and Mana's structured output rules. Preserve all rows and verbatim unknown sections.
use regex::Regex;
use std::sync::LazyLock;
static FOOTER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\((\d+) rows?\)$").unwrap());
static RECORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^-\[ RECORD (\d+) \]-+$").unwrap());
static NOTICE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(error|warning|fatal|sqlstate|notice|detail|hint|context):").unwrap()
});
fn group(lines: &[&str]) -> Option<String> {
    let first = lines.iter().position(|l| !l.trim().is_empty())?;
    let mut group = &lines[first..];
    let last = FOOTER.captures(group.last()?.trim());
    let expected = last
        .as_ref()
        .map(|m| m[1].parse::<usize>())
        .transpose()
        .ok()?;
    if expected.is_some() {
        group = &group[..group.len() - 1];
    }
    if group.is_empty() || group.iter().any(|l| NOTICE.is_match(l)) {
        return None;
    }
    if RECORD.is_match(group[0].trim()) {
        let mut rows = Vec::new();
        let mut number = None;
        let mut fields = Vec::new();
        for l in group {
            let line = l.trim();
            if let Some(record) = RECORD.captures(line) {
                if let Some(n) = number {
                    if fields.is_empty() {
                        return None;
                    }
                    rows.push(format!("[{n}] {}", fields.join(" ")));
                    fields.clear();
                }
                number = Some(record.get(1)?.as_str());
            } else if !line.is_empty() {
                let (key, value) = line.split_once('|')?;
                if key.trim().is_empty() {
                    return None;
                }
                fields.push(format!("{}={}", key.trim(), value.trim()));
            }
        }
        if fields.is_empty() {
            return None;
        }
        rows.push(format!("[{}] {}", number?, fields.join(" ")));
        if expected.is_some_and(|count| count != rows.len()) {
            return None;
        }
        return Some(rows.join("\n"));
    }
    let columns: Vec<_> = group.get(1)?.trim().split('+').collect();
    if columns.len() < 2
        || columns
            .iter()
            .any(|s| s.is_empty() || !s.bytes().all(|b| b == b'-'))
    {
        return None;
    }
    let mut rows = Vec::new();
    for (i, line) in group.iter().enumerate() {
        if i == 1 {
            continue;
        }
        let values: Vec<_> = line.split('|').map(str::trim).collect();
        if line.contains('\t') || values.len() != columns.len() {
            return None;
        }
        rows.push(values.join("\t"));
    }
    if expected.is_some_and(|count| count != rows.len() - 1) {
        return None;
    }
    Some(rows.join("\n"))
}
pub fn compact(raw: &str) -> Option<String> {
    let lines: Vec<_> = raw.trim_end().lines().collect();
    let mut start = 0;
    let mut converted = false;
    let mut sections = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if i + 1 < lines.len() && !FOOTER.is_match(line.trim()) {
            continue;
        }
        let segment = &lines[start..=i];
        sections.push(if let Some(packed) = group(segment) {
            converted = true;
            packed
        } else {
            segment.join("\n")
        });
        start = i + 1;
    }
    converted.then(|| sections.join("\n"))
}
