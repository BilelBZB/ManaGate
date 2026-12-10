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
/// A line in diagnostic form: a severity prefix (`ERROR`, `[WARN]`, `fatal:`) or `error:`,
/// `Exception:`, `failure:` (optionally `error[E0382]:`).
static DIAGNOSTIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i-u)^[ \t]*\[?(?:error|fatal|critical|severe|warn|warning)\]?(?:[ \t:]|$)|\b(?:error|exception|failure)(?:\[[A-Za-z0-9]+\])?:")
        .expect("static pattern")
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

/// Runs of ASCII digits, in order (used to compare an edit's numbers in diffs).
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

/// Numeric values of a line: a signed decimal with optional exponent and unit (`-12.5`, `3e4`,
/// `20ms`, `45%`), standing alone (after the start, a space, `=`, `,`, `(`, `[`, `{` or a
/// quote, and followed by the end, a space or one of `,;)]}` and quotes). Digits inside
/// identifiers, paths, versions, addresses, dates and times (`worker-3`, `/cart/5001`,
/// `v0.3.2`, `10.0.3.77`, `00:42:00`) are not values. Each value: (text, number, unit).
fn values(line: &str) -> Vec<(String, f64, String)> {
    let b = line.as_bytes();
    let left = |i: usize| {
        i == 0
            || matches!(
                b[i - 1],
                b' ' | b'\t' | b'=' | b',' | b'(' | b'[' | b'{' | b'"' | b'\''
            )
    };
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let signed = b[i] == b'-' && b.get(i + 1).is_some_and(u8::is_ascii_digit);
        if !(b[i].is_ascii_digit() || signed) || !left(i) {
            i += 1;
            continue;
        }
        let start = i;
        if signed {
            i += 1;
        }
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i + 1 < b.len() && b[i] == b'.' && b[i + 1].is_ascii_digit() {
            i += 1;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
        }
        if i < b.len() && matches!(b[i], b'e' | b'E') {
            let mut j = i + 1;
            if j < b.len() && matches!(b[j], b'+' | b'-') {
                j += 1;
            }
            if j < b.len() && b[j].is_ascii_digit() {
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
                i = j;
            }
        }
        let end = i;
        // A compound such as a version, an address, a date or a time: not a value.
        if i + 1 < b.len() && matches!(b[i], b'.' | b':' | b'-' | b'/') && b[i + 1].is_ascii_digit()
        {
            while i < b.len()
                && (b[i].is_ascii_digit() || matches!(b[i], b'.' | b':' | b'-' | b'/'))
            {
                i += 1;
            }
            continue;
        }
        let unit_start = i;
        while i < b.len() && i - unit_start < 3 && (b[i].is_ascii_alphabetic() || b[i] == b'%') {
            i += 1;
        }
        let right = i == b.len()
            || matches!(
                b[i],
                b' ' | b'\t' | b',' | b';' | b')' | b']' | b'}' | b'"' | b'\''
            );
        if right {
            if let Ok(n) = line[start..end].parse::<f64>() {
                if n.is_finite() {
                    out.push((line[start..i].to_owned(), n, line[unit_start..i].to_owned()));
                }
            }
        } else {
            // Part of an identifier: skip the rest of the word.
            while i < b.len() && !matches!(b[i], b' ' | b'\t') {
                i += 1;
            }
        }
    }
    out
}

/// Header line stating what numeric extremes compare.
pub const NUMBERS_NOTE: &str = "numbers: signed decimals with exponent and unit are compared; digits inside identifiers, paths, versions, addresses, dates and times are not";
/// Extreme fields shown per shape, and those of them shown with their original lines.
const FIELD_LINES: usize = 3;

struct Group {
    first: usize,
    count: usize,
    last: usize,
    /// Per numeric value field: (min text, min, its line, max text, max, its line, unit).
    extremes: Vec<(String, f64, usize, String, f64, usize, String)>,
}

/// One entry per distinct shape among `picked` lines (one-based), in first-occurrence order.
fn shapes(lines: &[&str], picked: impl Iterator<Item = usize>) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Group> = HashMap::new();
    for k in picked {
        let line = lines[k - 1];
        let key = shape(line);
        let found = values(line);
        match groups.get_mut(&key) {
            Some(g) => {
                g.count += 1;
                g.last = k;
                for (slot, (text, n, _)) in g.extremes.iter_mut().zip(found) {
                    if n < slot.1 {
                        slot.0 = text.clone();
                        slot.1 = n;
                        slot.2 = k;
                    }
                    if n > slot.4 {
                        slot.3 = text;
                        slot.4 = n;
                        slot.5 = k;
                    }
                }
            }
            None => {
                let extremes = found
                    .into_iter()
                    .map(|(text, n, unit)| (text.clone(), n, k, text, n, k, unit))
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
        let differing: Vec<(usize, &(String, f64, usize, String, f64, usize, String))> = g
            .extremes
            .iter()
            .enumerate()
            .filter(|(_, e)| e.1 != e.4)
            .collect();
        for (shown, (field, (min, _, at_min, max, _, at_max, unit))) in
            differing.iter().take(EXTREMES).enumerate()
        {
            let unit = if unit.is_empty() {
                String::new()
            } else {
                format!(" ({unit})")
            };
            out.push(format!(
                "  value {}{unit}: min {min} at {at_min}, max {max} at {at_max}",
                field + 1
            ));
            // The original lines of the extremes, for the first fields.
            if shown < FIELD_LINES {
                for at in [*at_min, *at_max] {
                    if at != g.first {
                        out.push(format!("    {at}: {}", lines[at - 1]));
                    }
                }
            }
        }
        if differing.len() > EXTREMES {
            out.push(format!(
                "  [{} more numeric fields differ, not shown]",
                differing.len() - EXTREMES
            ));
        }
    }
    out
}

/// Render one stream: kept ranges, then the other lines by shape.
fn render(
    stream: &str,
    lines: &[&str],
    keep: &[bool],
    limits: &[String],
    out: &mut Vec<String>,
) -> (usize, usize) {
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
    if !limits.is_empty() {
        out.push(format!("@@ {stream} limits"));
        out.extend(limits.iter().cloned());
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
        // Last occurrence of each repeated shape, for recurring diagnostics.
        let mut last_of: HashMap<String, usize> = HashMap::new();
        for &k in &at {
            last_of.insert(shape(lines[k - 1]), k);
        }
        let mut first_of: HashMap<String, usize> = HashMap::new();
        let mut limits: Vec<String> = Vec::new();
        for &k in &at {
            let line = lines[k - 1];
            let key = shape(line);
            let repeated =
                counts[&key] >= FOLD_MIN && !COORDINATE.is_match(line) && !FRAME.is_match(line);
            if repeated {
                let first = *first_of.entry(key.clone()).or_insert(k);
                let last = last_of[&key];
                if DIAGNOSTIC.is_match(line) {
                    // A recurring diagnostic: its first and last occurrences stay in place with
                    // their context; the others are counted in the shape listing.
                    if k == first || k == last {
                        mark(&mut keep, k.saturating_sub(CONTEXT), k + CONTEXT);
                    }
                    if k == first {
                        limits.push(format!(
                            "recurring diagnostic x{}: first at {first} and last at {last} kept in place, the others counted below",
                            counts[&key]
                        ));
                    }
                } else if k == first {
                    // An ordinary occurrence (a reported word in prose): first one in place.
                    mark(&mut keep, k, k);
                    limits.push(format!(
                        "repeated reported line x{} without diagnostic form: first at {first} kept in place, the others counted below",
                        counts[&key]
                    ));
                }
                continue;
            }
            mark(&mut keep, k.saturating_sub(CONTEXT), k + CONTEXT);
            let mut frames = 0;
            let window = (k + FRAME_SCAN).min(n);
            for j in k + 1..=window {
                if FRAME.is_match(lines[j - 1]) {
                    if frames == FRAMES {
                        limits.push(format!(
                            "causal chain after line {k} truncated: {FRAMES} frames kept, more from line {j}"
                        ));
                        break;
                    }
                    mark(&mut keep, j, j);
                    frames += 1;
                }
            }
        }
        kept += render(stream, &lines, &keep, &limits, &mut out).0;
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
        // (shape listing only: no limits beyond the explicit counts and extremes)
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
    out.push("changes (each distinct change once; folded edits keep every number unchanged and list their files; an edit that changes a value is shown alone):".into());
    for key in &order {
        let c = &changes[key];
        let name = &files[c.file].name;
        out.push(if c.count == 1 {
            format!("{name} {}", c.hunk)
        } else {
            {
                let names: Vec<&str> = c
                    .files
                    .iter()
                    .take(8)
                    .map(|f| files[*f].name.as_str())
                    .collect();
                let more = c.files.len().saturating_sub(8);
                format!(
                    "{name} {} [x{} same edit in {} files: {}{}]",
                    c.hunk,
                    c.count,
                    c.files.len(),
                    names.join(", "),
                    if more > 0 {
                        format!(", +{more} more")
                    } else {
                        String::new()
                    }
                )
            }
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
            "@@ stdout 1-3\nl1\nl2\nl3\n[3 lines omitted]\n@@ stdout 7-13\nl7\nl8\nl9\nl10\nl11\nl12\nl13\n[4 lines omitted]\n@@ stdout 18-20\nl18\nl19\nl20\n@@ stdout other lines by shape (7 lines, 1 shapes)\n4: l4 [x7 same shape, last at 17]\n@@ stderr 1-1\nboom"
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
        assert!(text.contains("[x2 same edit in 2 files: a.ts, b.ts]\n-line 1\n+line 1 renamed"));
        assert!(text.contains("+export const LIMIT = 0;"));
        assert_eq!(diff_digest("not a diff\n"), None);
    }

    #[test]
    fn values_are_numbers_not_identifiers() {
        let v: Vec<(String, f64, String)> =
            values("t=-12.5 a 3e4 20ms 45% worker-3 /cart/5001 v0.3.2 10.0.3.77 00:42:00 x9 (7)");
        let texts: Vec<&str> = v.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(texts, ["-12.5", "3e4", "20ms", "45%", "7"]);
        assert_eq!(v[2].2, "ms");
        assert_eq!(v[1].1, 30000.0);
    }

    #[test]
    fn recurring_diagnostics_keep_first_and_last() {
        let mut text = String::new();
        for i in 0..25 {
            text.push_str(&format!("ERROR connection refused to db (attempt {i})\n"));
            text.push_str("ok\n");
        }
        let at: Vec<(&str, usize)> = (0..25).map(|i| ("stdout", 2 * i + 1)).collect();
        let (body, _) = critical_digest(&text, "", &at);
        assert!(body.contains("ERROR connection refused to db (attempt 24)"));
        assert!(body.contains("recurring diagnostic x25"));
    }

    #[test]
    fn short_streams_are_whole() {
        let (text, kept) = critical_digest("a\r\nb\rc", "", &[]);
        assert_eq!(text, "@@ stdout 1-3\na\nb\nc");
        assert_eq!(kept, 3);
    }
}
