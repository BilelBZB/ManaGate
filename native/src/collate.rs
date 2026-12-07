//! `String.prototype.localeCompare` (ICU root collation, Node's default locale) for printable
//! ASCII text such as file paths (R6, lot L2).
//!
//! The primary order below was read from Node 22 (`localeCompare` over 0x20..0x7E, grouped at
//! `sensitivity: "base"`): space, then punctuation in ICU's order, then digits, then letters with
//! case ignored. Ties at the primary level are broken at the tertiary level, lowercase first.
//! Punctuation is not ignorable (`alternate: non-ignorable`, the ICU root default).
//!
//! Scope: when either string holds a character outside printable ASCII, the comparison falls
//! back to code-point order. Mana uses this for report paths under one working directory, where
//! only the suffixes differ.

use std::cmp::Ordering;

const PRIMARY: &str = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz";

fn weight(c: char) -> Option<(u8, u8)> {
    if !(' '..='~').contains(&c) {
        return None;
    }
    let lower = c.to_ascii_lowercase();
    let primary = PRIMARY.find(lower)? as u8;
    Some((primary, u8::from(c.is_ascii_uppercase())))
}

/// `a.localeCompare(b)`.
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    let weights = |s: &str| s.chars().map(weight).collect::<Option<Vec<_>>>();
    match (weights(a), weights(b)) {
        (Some(x), Some(y)) => x
            .iter()
            .map(|w| w.0)
            .cmp(y.iter().map(|w| w.0))
            .then_with(|| x.iter().map(|w| w.1).cmp(y.iter().map(|w| w.1))),
        _ => a.cmp(b),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icu_order() {
        assert_eq!(locale_compare("a", "A"), Ordering::Less);
        assert_eq!(locale_compare("ab", "Aa"), Ordering::Greater);
        assert_eq!(locale_compare("a-b", "ab"), Ordering::Less);
        assert_eq!(locale_compare("TEST-b.xml", "TEST-B.xml"), Ordering::Less);
        assert_eq!(locale_compare("x/a_b", "x/a.b"), Ordering::Less);
    }
}
