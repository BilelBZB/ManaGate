//! Native human-readable Git output. Unrecognized or explicitly formatted output stays intact.
use std::fmt::Write;

pub fn log(raw: &str) -> Option<String> {
    let first = raw
        .lines()
        .next()?
        .strip_prefix("commit ")?
        .split([' ', '('])
        .next()?;
    if !matches!(first.len(), 40 | 64) || !first.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mut lines = raw.lines().peekable();
    let mut compact = String::new();
    while let Some(line) = lines.next() {
        if let Some(author) = line.strip_prefix("Author: ") {
            if let Some(date) = lines.peek().and_then(|next| next.strip_prefix("Date:")) {
                writeln!(compact, "{author} | {}", date.trim_start()).ok()?;
                lines.next();
                continue;
            }
        }
        if !line.is_empty() {
            writeln!(compact, "{}", line.strip_prefix("    ").unwrap_or(line)).ok()?;
        }
    }
    Some(compact)
}

// Default ls-tree records carry mode, object type, full object ID and a tab-delimited path.
// Group only consecutive identical prefixes. Git quoting, mode changes and path order survive.
pub fn tree(raw: &str) -> Option<String> {
    let mut compact = String::new();
    let mut previous = "";
    let mut repeated = false;
    for line in raw.lines() {
        let (entry, path) = line.split_once('\t')?;
        let (prefix, object) = entry.rsplit_once(' ')?;
        if path.is_empty()
            || !matches!(object.len(), 40 | 64)
            || !object.bytes().all(|c| c.is_ascii_hexdigit())
            || !matches!(
                prefix,
                "100644 blob" | "100755 blob" | "120000 blob" | "040000 tree" | "160000 commit"
            )
        {
            return None;
        }
        if prefix == previous {
            repeated = true;
        } else {
            writeln!(compact, "{prefix}").ok()?;
            previous = prefix;
        }
        writeln!(compact, "{object}\t{path}").ok()?;
    }
    repeated.then_some(compact)
}

pub fn search(raw: &str) -> Option<String> {
    let mut compact = String::new();
    let mut previous = "";
    let mut repeated = false;
    for line in raw.lines() {
        // A filename may itself contain a colon and digits. Ambiguous records stay native.
        let mut positions = line.match_indices(':').filter_map(|(i, _)| {
            let (n, body) = line[i + 1..].split_once(':')?;
            (!n.is_empty() && n.bytes().all(|c| c.is_ascii_digit())).then_some((
                &line[..i],
                n,
                body,
            ))
        });
        let (file, n, body) = positions.next()?;
        if file.is_empty() || positions.next().is_some() {
            return None;
        }
        if file == previous {
            repeated = true;
        } else {
            writeln!(compact, "{file}").ok()?;
            previous = file;
        }
        writeln!(compact, "{n}:{body}").ok()?;
    }
    repeated.then_some(compact)
}

pub fn paths(raw: &str) -> Option<String> {
    let mut previous = "";
    let mut compact = String::new();
    let mut repeated = false;
    for line in raw.lines() {
        if line.is_empty() || line.contains(['\0', '\t', '\r', '"']) {
            return None;
        }
        let pos = line.rfind(['/', '\\']).map_or(0, |i| i + 1);
        let (prefix, name) = line.split_at(pos);
        if name.is_empty() {
            return None;
        }
        if prefix != previous {
            writeln!(compact, "{}", if prefix.is_empty() { "./" } else { prefix }).ok()?;
            previous = prefix;
        } else if !prefix.is_empty() {
            repeated = true;
        }
        writeln!(compact, "{name}").ok()?;
    }
    repeated.then_some(compact)
}
