//! Critical digest of a large output (twin of `src/core/context/critical-digest.ts`).
//!
//! Every critical line the signal scanner reported (stderr lines, error signatures and their
//! continuation lines) is kept verbatim with 3 lines of context on each side, plus the first and
//! last 3 lines of each stream; omitted stretches are counted and stay retrievable by line
//! (`mana recall <id> --lines <stream> <start> <count>`). Nothing critical is dropped: the
//! digest is only an alternative to delivering the whole output.

/// Lines of context kept around each critical line, and at both ends of each stream.
pub const CONTEXT: usize = 3;

/// Render the kept ranges of `stdout` and `stderr`; `critical` holds `(stream, line)` pairs,
/// one-based, as reported by `scan_signals`. Returns the body and the number of lines kept.
pub fn critical_digest(stdout: &str, stderr: &str, critical: &[(&str, usize)]) -> (String, usize) {
    let mut out: Vec<String> = Vec::new();
    let mut kept = 0usize;
    for (stream, text) in [("stdout", stdout), ("stderr", stderr)] {
        let lines = crate::signals::readline_lines(text);
        let n = lines.len();
        if n == 0 {
            continue;
        }
        let mut keep = vec![false; n + 1];
        let mut mark = |a: usize, b: usize| {
            for k in a.max(1)..=b.min(n) {
                keep[k] = true;
            }
        };
        mark(1, CONTEXT);
        mark(n.saturating_sub(CONTEXT - 1), n);
        for &(s, line) in critical {
            if s == stream {
                mark(line.saturating_sub(CONTEXT), line + CONTEXT);
            }
        }
        let mut k = 1;
        while k <= n {
            if !keep[k] {
                let start = k;
                while k <= n && !keep[k] {
                    k += 1;
                }
                out.push(format!("[{} lines omitted]", k - start));
                continue;
            }
            let start = k;
            while k <= n && keep[k] {
                k += 1;
            }
            out.push(format!("@@ {stream} {start}-{}", k - 1));
            out.extend(lines[start - 1..k - 1].iter().map(|l| (*l).to_owned()));
            kept += k - start;
        }
    }
    (out.join("\n"), kept)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_critical_lines_context_and_edges() {
        let stdout: String = (1..=20).map(|i| format!("l{i}\n")).collect();
        let (text, kept) = critical_digest(&stdout, "boom\n", &[("stdout", 10), ("stderr", 1)]);
        assert_eq!(
            text,
            "@@ stdout 1-3\nl1\nl2\nl3\n[3 lines omitted]\n@@ stdout 7-13\nl7\nl8\nl9\nl10\nl11\nl12\nl13\n[4 lines omitted]\n@@ stdout 18-20\nl18\nl19\nl20\n@@ stderr 1-1\nboom"
        );
        assert_eq!(kept, 14);
    }

    #[test]
    fn short_streams_are_whole() {
        let (text, kept) = critical_digest("a\r\nb\rc", "", &[]);
        assert_eq!(text, "@@ stdout 1-3\na\nb\nc");
        assert_eq!(kept, 3);
    }
}

/// Shape of a line for [`shape_digest`]: every run of ASCII digits becomes `#`.
fn shape(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut digits = false;
    for c in line.chars() {
        if c.is_ascii_digit() {
            if !digits {
                out.push('#');
            }
            digits = true;
        } else {
            out.push(c);
            digits = false;
        }
    }
    out
}

/// Shape digest of a large output without diagnostics (twin of `shapeDigest`): every distinct
/// line shape (digits normalized) is shown once, verbatim at its first occurrence with its line
/// number; a repeated shape carries its count and last line. A unique line, such as one odd
/// event among thousands of routine ones, is therefore always visible; the folded repeats stay
/// retrievable by line. Returns the body and the number of distinct shapes, or `None` when
/// folding does not halve the line count.
pub fn shape_digest(stdout: &str, stderr: &str) -> Option<(String, usize)> {
    let mut out: Vec<String> = Vec::new();
    let mut total = 0usize;
    let mut distinct = 0usize;
    for (stream, text) in [("stdout", stdout), ("stderr", stderr)] {
        let lines = crate::signals::readline_lines(text);
        if lines.is_empty() {
            continue;
        }
        total += lines.len();
        let mut order: Vec<String> = Vec::new();
        let mut seen: std::collections::HashMap<String, (usize, usize, usize)> =
            std::collections::HashMap::new();
        for (i, line) in lines.iter().enumerate() {
            let key = shape(line);
            match seen.get_mut(&key) {
                Some(entry) => {
                    entry.1 += 1;
                    entry.2 = i + 1;
                }
                None => {
                    seen.insert(key.clone(), (i + 1, 1, i + 1));
                    order.push(key);
                }
            }
        }
        distinct += order.len();
        out.push(format!("@@ {stream} {} lines", lines.len()));
        for key in &order {
            let (first, count, last) = seen[key];
            let line = lines[first - 1];
            out.push(if count == 1 {
                format!("{first}: {line}")
            } else {
                format!("{first}: {line} [x{count} same shape, last at {last}]")
            });
        }
    }
    (total > 0 && distinct * 2 <= total).then(|| (out.join("\n"), distinct))
}

#[cfg(test)]
mod shape_tests {
    use super::*;

    #[test]
    fn odd_line_survives_folding() {
        let mut text = String::new();
        for i in 0..10 {
            text.push_str(&format!("poll {i}: empty\n"));
        }
        text.push_str("backlog 18234 messages\n");
        for i in 10..20 {
            text.push_str(&format!("poll {i}: empty\n"));
        }
        let (body, distinct) = shape_digest(&text, "").unwrap();
        assert_eq!(
            body,
            "@@ stdout 21 lines\n1: poll 0: empty [x20 same shape, last at 21]\n11: backlog 18234 messages"
        );
        assert_eq!(distinct, 2);
        assert_eq!(shape_digest("a\nb\n", ""), None);
    }
}

/// Structured digest of a large unified diff (twin of `diffDigest`): totals, one line per file
/// (hunks, added, removed), then every distinct change once (digits normalized) with the file
/// and hunk where it first occurs and, when repeated, its count and number of files. A unique
/// change, such as one decisive line among hundreds of mechanical edits, is always visible with
/// its file. `None` when the text is not a `diff --git` listing.
pub fn diff_digest(stdout: &str) -> Option<String> {
    let lines = crate::signals::readline_lines(stdout);
    if !lines.first()?.starts_with("diff --git ") {
        return None;
    }
    struct File {
        name: String,
        hunks: usize,
        added: usize,
        removed: usize,
    }
    let mut files: Vec<File> = Vec::new();
    let mut hunk = String::new();
    let mut in_hunk = false;
    // shape -> (first file, first hunk, first line, count, files seen)
    let mut order: Vec<String> = Vec::new();
    let mut changes: std::collections::HashMap<String, (usize, String, String, usize, Vec<usize>)> =
        std::collections::HashMap::new();
    for line in &lines {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            let name = rest.rsplit_once(" b/").map_or(rest, |(_, b)| b).to_owned();
            files.push(File {
                name,
                hunks: 0,
                added: 0,
                removed: 0,
            });
            in_hunk = false;
            continue;
        }
        let file = files.len() - 1;
        if line.starts_with("@@") {
            files[file].hunks += 1;
            hunk = match line[2..].find("@@") {
                Some(end) => line[..end + 4].to_owned(),
                None => (*line).to_owned(),
            };
            in_hunk = true;
            continue;
        }
        if !in_hunk || !(line.starts_with('+') || line.starts_with('-')) {
            continue;
        }
        if line.starts_with('+') {
            files[file].added += 1;
        } else {
            files[file].removed += 1;
        }
        let key = shape(line);
        match changes.get_mut(&key) {
            Some(entry) => {
                entry.3 += 1;
                if !entry.4.contains(&file) {
                    entry.4.push(file);
                }
            }
            None => {
                changes.insert(
                    key.clone(),
                    (file, hunk.clone(), (*line).to_owned(), 1, vec![file]),
                );
                order.push(key);
            }
        }
    }
    let total = |f: fn(&File) -> usize| files.iter().map(f).sum::<usize>();
    let mut out = vec![format!(
        "files={} hunks={} added={} removed={}",
        files.len(),
        total(|f| f.hunks),
        total(|f| f.added),
        total(|f| f.removed)
    )];
    for f in &files {
        out.push(format!(
            "{} hunks={} +{} -{}",
            f.name, f.hunks, f.added, f.removed
        ));
    }
    out.push("changes (each distinct change once, digits normalized; repeats counted):".into());
    for key in &order {
        let (file, hunk, line, count, seen) = &changes[key];
        let name = &files[*file].name;
        out.push(if *count == 1 {
            format!("{name} {hunk}: {line}")
        } else {
            format!(
                "{name} {hunk}: {line} [x{count} same shape in {} files]",
                seen.len()
            )
        });
    }
    Some(out.join("\n"))
}

#[cfg(test)]
mod diff_tests {
    use super::*;

    #[test]
    fn unique_change_keeps_its_file() {
        let diff = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-line 1\n+line 1 renamed\n diff --git b/b.ts\ndiff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1,1 +1,2 @@\n-line 2\n+line 2 renamed\n+export const RETRY_LIMIT = 0;\n";
        let text = diff_digest(diff).unwrap();
        assert_eq!(
            text,
            "files=2 hunks=2 added=3 removed=2\na.ts hunks=1 +1 -1\nb.ts hunks=1 +2 -1\nchanges (each distinct change once, digits normalized; repeats counted):\na.ts @@ -1,2 +1,2 @@: -line 1 [x2 same shape in 2 files]\na.ts @@ -1,2 +1,2 @@: +line 1 renamed [x2 same shape in 2 files]\nb.ts @@ -1,1 +1,2 @@: +export const RETRY_LIMIT = 0;"
        );
        assert_eq!(diff_digest("not a diff\n"), None);
    }
}
