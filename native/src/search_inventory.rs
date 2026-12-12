//! Inventory of a large `rg -n`/`grep -n` result for budgeted delivery (twin of
//! `src/core/context/search-inventory.ts`).
//!
//! Every file and every matching line number stays listed; only the matched text is left in the
//! stored evidence, retrievable with `mana result grep|around|show`. Nothing is truncated: when
//! the line numbers do not fit, the counts-only form still names every file, and when the
//! output is not a plain `file:line:text` listing there is no inventory at all.

/// The two renderings of one search listing (`matches=… files=…` header first).
#[derive(Debug, Clone, PartialEq)]
pub struct SearchInventory {
    /// One line per file: `path n1,n2,…`.
    pub detailed: String,
    /// Only when every path starts with an unambiguous current-directory prefix.
    pub relative: Option<String>,
    /// One line per file: `path (count)`.
    pub counts: String,
}

/// Parse `file:line:text` records. The separator is the first `:<digits>:` whose left part is an
/// existing file (`is_file`); this keeps a listing whose matched text itself contains
/// `x.rs:3:` and a file name that contains `:<digits>:`. A record with no such split makes the
/// whole listing ineligible (no inventory).
pub fn search_inventory(stdout: &str, is_file: impl Fn(&str) -> bool) -> Option<SearchInventory> {
    let body = stdout.strip_suffix('\n').unwrap_or(stdout);
    if body.is_empty() {
        return None;
    }
    let mut files: Vec<(&str, Vec<&str>)> = Vec::new();
    let mut known: std::collections::HashMap<&str, bool> = std::collections::HashMap::new();
    let mut matches = 0usize;
    for raw in body.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        let (file, n) = line
            .match_indices(':')
            .filter_map(|(i, _)| {
                let (n, _) = line[i + 1..].split_once(':')?;
                (i > 0 && !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
                    .then_some((&line[..i], n))
            })
            .find(|(file, _)| *known.entry(file).or_insert_with(|| is_file(file)))?;
        match files.iter_mut().find(|(f, _)| *f == file) {
            Some((_, lines)) => lines.push(n),
            None => files.push((file, vec![n])),
        }
        matches += 1;
    }
    let header = format!("matches={matches} files={}", files.len());
    let mut detailed = header.clone();
    let mut relative = (cfg!(windows)
        && files.iter().all(|(f, _)| {
            f.strip_prefix(".\\")
                .is_some_and(|s| !s.is_empty() && !s.starts_with(['/', '\\']) && !s.contains(':'))
        }))
    .then(|| header.clone());
    let mut counts = header;
    for (file, lines) in &files {
        detailed.push_str(&format!("\n{file} {}", lines.join(",")));
        if let Some(text) = &mut relative {
            text.push_str(&format!("\n{} {}", &file[2..], lines.join(",")));
        }
        counts.push_str(&format!("\n{file} ({})", lines.len()));
    }
    Some(SearchInventory {
        detailed,
        relative,
        counts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_every_file_and_line() {
        let raw = "src/a.rs:3:pub fn a() {}\nsrc/b.rs:10:pub fn b() {}\nsrc/a.rs:7:pub fn c() {}\n";
        let inv = search_inventory(raw, |_| true).unwrap();
        assert_eq!(inv.detailed, "matches=3 files=2\nsrc/a.rs 3,7\nsrc/b.rs 10");
        assert_eq!(inv.counts, "matches=3 files=2\nsrc/a.rs (2)\nsrc/b.rs (1)");
    }

    #[test]
    fn windows_paths_and_crlf() {
        let raw = "C:\\w\\a.rs:12:x: y\r\nC:\\w\\a.rs:13:z\r\n";
        let inv = search_inventory(raw, |f| f == "C:\\w\\a.rs").unwrap();
        assert_eq!(inv.detailed, "matches=2 files=1\nC:\\w\\a.rs 12,13");
    }

    #[test]
    fn matched_text_with_file_line_patterns() {
        let raw = "t.rs:58:let s = \"src/a.rs:3:x\";\nweird:12:name.rs:4:y\n";
        let exists = |f: &str| f == "t.rs" || f == "weird:12:name.rs";
        let inv = search_inventory(raw, exists).unwrap();
        assert_eq!(
            inv.detailed,
            "matches=2 files=2\nt.rs 58\nweird:12:name.rs 4"
        );
    }

    #[test]
    fn other_output_has_no_inventory() {
        assert_eq!(search_inventory("", |_| true), None);
        assert_eq!(search_inventory("no match listing\n", |_| true), None);
        assert_eq!(search_inventory("a:1:b:2:c\n", |_| false), None);
        assert_eq!(search_inventory("a.rs:1:x\n\nb.rs:2:y\n", |_| true), None);
    }
}
