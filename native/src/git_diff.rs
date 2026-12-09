//! Compact ordinary context in two-way Git patches.
//!
//! The previous implementation used RTK v0.49.0 for range and marker accounting.
//! This implementation validates each whole hunk against Git's unified-patch
//! format before it emits a compacted hunk. Historical notices remain in the
//! repository; the output markers remain compatible with existing consumers.
use std::ops::Range;

fn coordinates(field: &str, sign: char) -> Option<Range<usize>> {
    let coordinate = field.strip_prefix(sign)?;
    let (first, length) = coordinate.split_once(',').unwrap_or((coordinate, "1"));
    let first = first.parse::<usize>().ok()?;
    let end = first.checked_add(length.parse().ok()?)?;
    Some(first..end)
}

fn hunk_coordinates(line: &str) -> Option<(Range<usize>, Range<usize>)> {
    let (coordinates_text, _) = line.strip_prefix("@@ ")?.split_once(" @@")?;
    let mut fields = coordinates_text.split_ascii_whitespace();
    let before = coordinates(fields.next()?, '-')?;
    let after = coordinates(fields.next()?, '+')?;
    if fields.next().is_some() {
        return None;
    }
    Some((before, after))
}

/// Return compacted text only when a validated hunk contains foldable context.
/// Output coordinates are one-based positions in the original input.
pub fn compact(raw: &str, critical: &regex::Regex) -> Option<String> {
    let lines: Vec<_> = raw.split('\n').collect();
    let mut output = Vec::new();
    let mut cursor = 0;
    let mut changed = false;
    while let Some(&line) = lines.get(cursor) {
        output.push(line.to_owned());
        cursor += 1;
        let Some((mut before, mut after)) = hunk_coordinates(line) else {
            continue;
        };
        let mut pending = Vec::new();
        while !before.is_empty() || !after.is_empty() {
            let &row = lines.get(cursor)?;
            let marker = row.as_bytes().first().copied()?;
            if marker == b' ' && !critical.is_match(row) {
                pending.push((cursor, before.next()?, after.next()?));
            } else {
                changed |= flush_context(&lines, &mut pending, &mut output);
                match marker {
                    b' ' => {
                        before.next()?;
                        after.next()?;
                    }
                    b'-' => { before.next()?; }
                    b'+' => { after.next()?; }
                    b'\\' if row.starts_with("\\ No newline") => {}
                    _ => return None,
                }
                output.push(row.to_owned());
            }
            cursor += 1;
        }
        changed |= flush_context(&lines, &mut pending, &mut output);
    }
    changed.then(|| output.join("\n"))
}

fn flush_context(
    lines: &[&str],
    pending: &mut Vec<(usize, usize, usize)>,
    output: &mut Vec<String>,
) -> bool {
    if let [first, skipped, .., last] = pending.as_slice() {
        if pending.len() >= 4 {
            output.push(lines[first.0].to_owned());
            output.push(format!(
                "[context {} lines old {} new {}; raw {}..{}]",
                pending.len() - 2,
                skipped.1,
                skipped.2,
                skipped.0 + 1,
                last.0
            ));
            output.push(lines[last.0].to_owned());
            pending.clear();
            return true;
        }
    }
    output.extend(pending.drain(..).map(|(index, _, _)| lines[index].to_owned()));
    false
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
    #[test]
    fn truncated_hunk_keeps_raw_input() {
        let critical = regex::Regex::new("SQLSTATE").unwrap();
        let raw = "@@ -1,5 +1,5 @@\n a\n b\n c\n d";
        assert!(compact(raw, &critical).is_none());
    }
}
