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
