//! Digests of large outputs (twin of `src/core/context/critical-digest.ts`).
//!
//! - [`critical_digest`]: every line the signal scanner reported is kept verbatim with 3 lines of
//!   context, the next stack frames of each kept line (up to 5 within 20 lines: causal chains
//!   and first relevant frames, whatever their distance), and the first and last 3 lines of each
//!   stream. A reported line whose shape (digits normalized) repeats 20 times or more and that
//!   carries no source coordinate or frame is an ordinary occurrence (for example the word
//!   "error" in prose): only its first occurrence is kept in place. Every other line is then
//!   listed once per distinct shape, with its count, last line and numeric extremes.
//! - [`shape_digest`]: the same shape listing for an output without diagnostics.
//! - [`diff_digest`]: a unified diff by file and hunk, folding only identical edits.
//!
//! Numeric extremes: for a repeated shape, each numeric field whose values differ shows its
//! minimum and maximum with their lines, so an anomaly (a 9 875 ms latency among 20 ms ones)
//! stays visible. Omitted lines stay retrievable by line number.

use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

/// Lines of context kept around each critical line, and at both ends of each stream.
pub const CONTEXT: usize = 3;
const FRAMES: usize = 5;
const FRAME_SCAN: usize = 20;
const FOLD_MIN: usize = 20;
const EXTREMES: usize = 6;

/// A source position such as `Order.java:42`, `a.ts(12,5)` or `handler.go:40`.
static COORDINATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"[A-Za-z0-9_./\\-]+\.[A-Za-z]{1,5}[:(][0-9]+").expect("static pattern")
});
/// A stack frame or causal line (Java, Go, Python, Node, Rust, .NET…).
static FRAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"^[ \t]*(?:at[ \t]|goroutine[ \t][0-9]|Caused by:|File "|[0-9]+:[ \t]+0x)|\.(?:java|kt|scala|go|py|ts|tsx|js|mjs|cjs|rs|cs|rb|php|c|cc|cpp|h|swift)[:(][0-9]+|\+0x[0-9a-f]+$"#)
        .expect("static pattern")
});

/// Shape of a line: every run of ASCII digits becomes `#`.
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

/// Runs of ASCII digits, in order.
fn numbers(line: &str) -> Vec<&str> {
    let bytes = line.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            out.push(&line[start..i]);
        } else {
            i += 1;
        }
    }
    out
}

/// Numeric order of two digit runs, without overflow.
fn numeric_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

struct Group {
    first: usize,
    count: usize,
    last: usize,
    /// Per numeric field: (min value, its line, max value, its line).
    extremes: Vec<(String, usize, String, usize)>,
}

/// One entry per distinct shape among `picked` lines (one-based), in first-occurrence order.
fn shapes(lines: &[&str], picked: impl Iterator<Item = usize>) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Group> = HashMap::new();
    for k in picked {
        let line = lines[k - 1];
        let key = shape(line);
        let values = numbers(line);
        match groups.get_mut(&key) {
            Some(g) => {
                g.count += 1;
                g.last = k;
                for (slot, v) in g.extremes.iter_mut().zip(values) {
                    if numeric_cmp(v, &slot.0).is_lt() {
                        slot.0 = v.to_owned();
                        slot.1 = k;
                    }
                    if numeric_cmp(v, &slot.2).is_gt() {
                        slot.2 = v.to_owned();
                        slot.3 = k;
                    }
                }
            }
            None => {
                let extremes = values
                    .iter()
                    .map(|v| ((*v).to_owned(), k, (*v).to_owned(), k))
                    .collect();
                groups.insert(
                    key.clone(),
                    Group {
                        first: k,
                        count: 1,
                        last: k,
                        extremes,
                    },
                );
                order.push(key);
            }
        }
    }
    let mut out = Vec::new();
    for key in &order {
        let g = &groups[key];
        let line = lines[g.first - 1];
        if g.count == 1 {
            out.push(format!("{}: {line}", g.first));
            continue;
        }
        out.push(format!(
            "{}: {line} [x{} same shape, last at {}]",
            g.first, g.count, g.last
        ));
        for (field, (min, at_min, max, at_max)) in g
            .extremes
            .iter()
            .enumerate()
            .filter(|(_, e)| e.0 != e.2)
            .take(EXTREMES)
        {
            out.push(format!(
                "  value {}: min {min} at {at_min}, max {max} at {at_max}",
                field + 1
            ));
        }
    }
    out
}

/// Render one stream: kept ranges, then the other lines by shape.
fn render(stream: &str, lines: &[&str], keep: &[bool], out: &mut Vec<String>) -> (usize, usize) {
    let n = lines.len();
    let mut kept = 0;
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
    let others: Vec<usize> = (1..=n).filter(|k| !keep[*k]).collect();
    let mut distinct = 0;
    if !others.is_empty() {
        let listed = shapes(lines, others.iter().copied());
        distinct = listed.iter().filter(|l| !l.starts_with("  ")).count();
        out.push(format!(
            "@@ {stream} other lines by shape ({} lines, {distinct} shapes)",
            others.len()
        ));
        out.extend(listed);
    }
    (kept, distinct)
}

/// Critical digest; `critical` holds `(stream, line)` pairs, one-based, as reported by
/// `scan_signals`. Returns the body and the number of lines kept in place.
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
        let mut mark = |keep: &mut Vec<bool>, a: usize, b: usize| {
            for k in a.max(1)..=b.min(n) {
                keep[k] = true;
            }
        };
        mark(&mut keep, 1, CONTEXT);
        mark(&mut keep, n.saturating_sub(CONTEXT - 1), n);
        let mut at: Vec<usize> = critical
            .iter()
            .filter(|(s, line)| *s == stream && (1..=n).contains(line))
            .map(|(_, line)| *line)
            .collect();
        at.sort_unstable();
        at.dedup();
        let mut counts: HashMap<String, usize> = HashMap::new();
        for &k in &at {
            *counts.entry(shape(lines[k - 1])).or_insert(0) += 1;
        }
        let mut first_of: HashMap<String, usize> = HashMap::new();
        for &k in &at {
            let line = lines[k - 1];
            let key = shape(line);
            let ordinary =
                counts[&key] >= FOLD_MIN && !COORDINATE.is_match(line) && !FRAME.is_match(line);
            if ordinary {
                // Only the first ordinary occurrence of a shape stays in place.
                if first_of.insert(key, k).is_none() {
                    mark(&mut keep, k, k);
                }
                continue;
            }
            mark(&mut keep, k.saturating_sub(CONTEXT), k + CONTEXT);
            let mut frames = 0;
            for j in k + 1..=(k + FRAME_SCAN).min(n) {
                if FRAME.is_match(lines[j - 1]) {
                    mark(&mut keep, j, j);
                    frames += 1;
                    if frames == FRAMES {
                        break;
                    }
                }
            }
        }
        kept += render(stream, &lines, &keep, &mut out).0;
    }
    (out.join("\n"), kept)
}

/// Shape digest of an output without diagnostics: every distinct line shape once, with counts
/// and numeric extremes. `None` when folding does not halve the line count.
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
        let listed = shapes(&lines, 1..=lines.len());
        let d = listed.iter().filter(|l| !l.starts_with("  ")).count();
        distinct += d;
        out.push(format!("@@ {stream} {} lines, {d} shapes", lines.len()));
        out.extend(listed);
    }
    (total > 0 && distinct * 2 <= total).then(|| (out.join("\n"), distinct))
}

/// Structured digest of a large unified diff (twin of `diffDigest`): totals, one line per file
/// (hunks, added, removed), then every distinct change once with the file and hunk where it
/// first occurs. Only identical edits are folded: removed and added lines pair up in order as
/// edits (the surplus of either side stands alone); an edit is folded with others only when both lines have the same shape AND the edit keeps every
/// number unchanged (`line 3 of module 7` -> `line 3 of module 7 renamed`); an edit that changes
/// a value (`RETRY_LIMIT = 3` -> `RETRY_LIMIT = 0`) and any lone added or removed line are folded
/// only with exactly identical text. `None` when the text is not a `diff --git` listing.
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
    struct Change {
        file: usize,
        hunk: String,
        text: Vec<String>,
        count: usize,
        files: Vec<usize>,
    }
    let mut files: Vec<File> = Vec::new();
    let mut order: Vec<String> = Vec::new();
    let mut changes: HashMap<String, Change> = HashMap::new();
    let mut add =
        |key: String, file: usize, hunk: &str, text: Vec<String>| match changes.get_mut(&key) {
            Some(c) => {
                c.count += 1;
                if !c.files.contains(&file) {
                    c.files.push(file);
                }
            }
            None => {
                changes.insert(
                    key.clone(),
                    Change {
                        file,
                        hunk: hunk.to_owned(),
                        text,
                        count: 1,
                        files: vec![file],
                    },
                );
                order.push(key);
            }
        };
    let mut hunk = String::new();
    let mut i = 0;
    let mut in_hunk = false;
    while i < lines.len() {
        let line = lines[i];
        if let Some(rest) = line.strip_prefix("diff --git ") {
            let name = rest.rsplit_once(" b/").map_or(rest, |(_, b)| b).to_owned();
            files.push(File {
                name,
                hunks: 0,
                added: 0,
                removed: 0,
            });
            in_hunk = false;
            i += 1;
            continue;
        }
        let file = files.len() - 1;
        if line.starts_with("@@") {
            files[file].hunks += 1;
            hunk = match line[2..].find("@@") {
                Some(end) => line[..end + 4].to_owned(),
                None => line.to_owned(),
            };
            in_hunk = true;
            i += 1;
            continue;
        }
        if !in_hunk || !(line.starts_with('-') || line.starts_with('+')) {
            i += 1;
            continue;
        }
        // A run of removed lines, then a run of added lines.
        let start = i;
        while i < lines.len() && lines[i].starts_with('-') {
            i += 1;
        }
        let minus = &lines[start..i];
        let plus_start = i;
        while i < lines.len() && lines[i].starts_with('+') {
            i += 1;
        }
        let plus = &lines[plus_start..i];
        files[file].removed += minus.len();
        files[file].added += plus.len();
        // Removed and added lines pair up in order; the surplus of either side stands alone.
        let pairs = minus.len().min(plus.len());
        for (old, new) in minus.iter().zip(plus).take(pairs) {
            let key = if numbers(old) == numbers(new) {
                format!("E\0{}\0{}", shape(old), shape(new))
            } else {
                format!("X\0{old}\0{new}")
            };
            add(key, file, &hunk, vec![(*old).to_owned(), (*new).to_owned()]);
        }
        for l in minus[pairs..].iter().chain(&plus[pairs..]) {
            add(format!("L\0{l}"), file, &hunk, vec![(*l).to_owned()]);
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
    out.push("changes (each distinct change once; only identical edits folded):".into());
    for key in &order {
        let c = &changes[key];
        let name = &files[c.file].name;
        out.push(if c.count == 1 {
            format!("{name} {}", c.hunk)
        } else {
            format!(
                "{name} {} [x{} same edit in {} files]",
                c.hunk,
                c.count,
                c.files.len()
            )
        });
        out.extend(c.text.iter().cloned());
    }
    Some(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_critical_lines_context_edges_and_other_shapes() {
        let stdout: String = (1..=20).map(|i| format!("l{i}\n")).collect();
        let (text, kept) = critical_digest(&stdout, "boom\n", &[("stdout", 10), ("stderr", 1)]);
        assert_eq!(
            text,
            "@@ stdout 1-3\nl1\nl2\nl3\n[3 lines omitted]\n@@ stdout 7-13\nl7\nl8\nl9\nl10\nl11\nl12\nl13\n[4 lines omitted]\n@@ stdout 18-20\nl18\nl19\nl20\n@@ stdout other lines by shape (7 lines, 1 shapes)\n4: l4 [x7 same shape, last at 17]\n  value 1: min 4 at 4, max 17 at 17\n@@ stderr 1-1\nboom"
        );
        assert_eq!(kept, 14);
    }

    #[test]
    fn frames_follow_their_exception_beyond_the_context() {
        let mut lines = vec!["panic: index out of range".to_owned(), String::new()];
        for i in 0..6 {
            lines.push(format!("goroutine {i} [running]:"));
            lines.push(format!("main.h{i}()"));
            lines.push(format!("\t/app/h.go:{} +0x1d", 40 + i));
        }
        let text = lines.join("\n");
        let (body, _) = critical_digest(&text, "", &[("stdout", 1)]);
        assert!(body.contains("\t/app/h.go:40 +0x1d"));
    }

    #[test]
    fn ordinary_occurrences_fold_and_unique_lines_stay() {
        let mut text: String = (0..30)
            .map(|i| format!("doc {i}: an error chapter\n"))
            .collect();
        text.push_str("quota exceeded (limit 20, requested 24)\n");
        let at: Vec<(&str, usize)> = (1..=30).map(|k| ("stdout", k)).collect();
        let (body, _) = critical_digest(&text, "", &at);
        assert!(body.contains("quota exceeded (limit 20, requested 24)"));
        assert!(body.contains("[x"));
        assert!(!body.contains("doc 15: an error chapter\n"));
    }

    #[test]
    fn numeric_anomaly_keeps_its_line() {
        let mut text: String = (0..40)
            .map(|i| format!("{},/api,{}\n", 1000 + i, 20 + i % 5))
            .collect();
        text.push_str("1040,/api,9875\n");
        let (body, _) = shape_digest(&text, "").unwrap();
        assert!(body.contains("max 9875 at 41"));
    }

    #[test]
    fn diff_folds_identical_edits_only() {
        let diff = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n-line 1\n+line 1 renamed\n-RETRY = 3\n+RETRY = 0\ndiff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1,1 +1,2 @@\n-line 2\n+line 2 renamed\n+export const LIMIT = 0;\n";
        let text = diff_digest(diff).unwrap();
        assert!(text.contains("RETRY = 3\n+RETRY = 0"));
        assert!(text.contains("[x2 same edit in 2 files]\n-line 1\n+line 1 renamed"));
        assert!(text.contains("+export const LIMIT = 0;"));
        assert_eq!(diff_digest("not a diff\n"), None);
    }

    #[test]
    fn short_streams_are_whole() {
        let (text, kept) = critical_digest("a\r\nb\rc", "", &[]);
        assert_eq!(text, "@@ stdout 1-3\na\nb\nc");
        assert_eq!(kept, 3);
    }
}
