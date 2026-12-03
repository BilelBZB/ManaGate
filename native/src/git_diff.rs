//! Range and marker accounting adapted from RTK v0.49.0 parse_hunk_header/compact_diff.
//! Mana keeps changed lines, combined diffs and diagnostic context. Only ordinary context can fold.
use std::borrow::Cow;

#[derive(Clone, Copy)]
struct Range {
    line: usize,
    left: usize,
}
impl Range {
    fn parse(field: &str, sign: char) -> Option<Self> {
        let field = field.strip_prefix(sign)?;
        let (start, count) = field.split_once(',').unwrap_or((field, "1"));
        let line: usize = start.parse().ok()?;
        let left: usize = count.parse().ok()?;
        line.checked_add(left)?;
        Some(Self { line, left })
    }
    fn advance(&mut self, n: usize) -> Option<()> {
        self.left = self.left.checked_sub(n)?;
        self.line += n;
        Some(())
    }
}
fn header(line: &str) -> Option<(Range, Range)> {
    let (ranges, _) = line.strip_prefix("@@ ")?.split_once(" @@")?;
    let (old, new) = ranges.split_once(' ')?;
    Some((Range::parse(old, '-')?, Range::parse(new, '+')?))
}

pub fn compact(raw: &str, critical: &regex::Regex) -> Option<String> {
    let lines: Vec<_> = raw.split('\n').collect();
    let mut output: Vec<Cow<'_, str>> = Vec::new();
    let mut hunk: Option<(Range, Range)> = None;
    let mut i = 0;
    let mut folded = false;
    while i < lines.len() {
        let line = lines[i];
        if line.starts_with("@@") || line.starts_with("diff ") {
            // Unknown/combined headers terminate the preceding hunk and retain all following lines.
            hunk = header(line);
        } else if let Some((old, new)) = &mut hunk {
            if old.left == 0 && new.left == 0 {
                hunk = None;
            } else if line.starts_with(' ') {
                let cap = old.left.min(new.left);
                if cap == 0 {
                    return None;
                }
                let n = lines[i..]
                    .iter()
                    .take(cap)
                    .take_while(|l| l.starts_with(' ') && !critical.is_match(l))
                    .count()
                    .max(1); // A diagnostic is a one-line span and always stays visible.
                if n > 3 {
                    output.push(Cow::Borrowed(line));
                    output.push(Cow::Owned(format!(
                        "[context {} lines old {} new {}; raw {}..{}]",
                        n - 2,
                        old.line + 1,
                        new.line + 1,
                        i + 2,
                        i + n - 1
                    )));
                    output.push(Cow::Borrowed(lines[i + n - 1]));
                    folded = true;
                } else {
                    output.extend(lines[i..i + n].iter().map(|l| Cow::Borrowed(*l)));
                }
                old.advance(n)?;
                new.advance(n)?;
                i += n;
                continue;
            } else if line.starts_with('+') {
                new.advance(1)?;
            } else if line.starts_with('-') {
                old.advance(1)?;
            } else if !line.starts_with("\\ No newline") {
                // Unexpected records, including output from an external diff driver, stay raw.
                return None;
            }
        }
        output.push(Cow::Borrowed(line));
        i += 1;
    }
    folded.then(|| output.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folds_only_inside_declared_range() {
        let raw =
            "@@ -20,4 +8,4 @@ fn billing\n a\n b\n c\n d\n outside\n signature\n context\n tail";
        let result = compact(raw, &regex::Regex::new("SQLSTATE").unwrap()).unwrap();
        assert_eq!(result,"@@ -20,4 +8,4 @@ fn billing\n a\n[context 2 lines old 21 new 9; raw 3..4]\n d\n outside\n signature\n context\n tail");
    }
    #[test]
    fn folds_on_both_sides_of_a_critical_line() {
        let raw =
            "@@ -10,11 +20,11 @@\n a\n b\n c\n d\n SQLSTATE 40001\n u\n v\n w\n x\n y\n-old\n+new";
        let compacted = compact(raw, &regex::Regex::new("SQLSTATE").unwrap()).unwrap();
        assert!(compacted.contains(" d\n SQLSTATE 40001\n u"));
        assert!(compacted.contains("old 11 new 21; raw 3..4"));
        assert!(compacted.contains("old 16 new 26; raw 8..10"));
        assert!(compacted.ends_with("-old\n+new"));
    }
    #[test]
    fn preserves_critical_context_combined_markers_and_overflowing_headers() {
        let critical = regex::Regex::new("SQLSTATE").unwrap();
        for raw in [
            "@@@ -1,3 -5,4 +1,5 @@@\n a\n b\n c\n d\n -second parent",
            "@@ -1,4 +1,4 @@\n a\n SQLSTATE 40001\n c\n d",
            "@@ -18446744073709551615,5 +0,5 @@\n a\n b\n c\n d",
        ] {
            assert!(compact(raw, &critical).is_none());
        }
    }
}
