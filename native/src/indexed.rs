//! Exact ordinary-token fast path over Mana's immutable, sorted o200k merge ranks.
//! The caller uses the full encoder for Unicode and expensive pieces.
use std::collections::HashMap;

const DATA: &[u8] = include_bytes!("../../dist/core/metrics/o200k-ranks.bin");

fn word(pos: usize) -> usize {
    u32::from_le_bytes(DATA[pos..pos + 4].try_into().unwrap()) as usize
}

fn rank(key: &[u8]) -> usize {
    let count = word(4);
    let mut lo = 0;
    let mut hi = count;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let pos = 12 + mid * 8;
        let end = if mid + 1 == count {
            DATA.len() - 32
        } else {
            word(pos + 8)
        };
        match DATA[word(pos)..end].cmp(key) {
            std::cmp::Ordering::Equal => return word(pos + 4),
            std::cmp::Ordering::Less => lo = mid + 1,
            std::cmp::Ordering::Greater => hi = mid,
        }
    }
    usize::MAX
}

const BOM: &[u8] = &[0xef, 0xbb, 0xbf];

fn piece_count(piece: &[u8], budget: &mut usize, ecmascript: bool) -> Option<usize> {
    let pair_rank = |bytes: &[u8]| {
        // gpt-tokenizer converts valid UTF-8 merge keys with TextDecoder. It drops a
        // leading BOM before consulting its string ranks, even though its binary
        // table contains the original BOM-prefixed entries.
        if ecmascript && bytes.starts_with(BOM) && std::str::from_utf8(bytes).is_ok() {
            let suffix = &bytes[BOM.len()..];
            return if suffix.is_empty() || suffix.starts_with(BOM) {
                usize::MAX
            } else {
                rank(suffix)
            };
        }
        rank(bytes)
    };
    if piece.len() == 1 || !(ecmascript && piece.starts_with(BOM)) && rank(piece) != usize::MAX {
        return Some(1);
    }
    // Store ranks on neighboring spans. A merge invalidates only the two touching pairs.
    let mut edges = vec![0usize; piece.len() + 1];
    let mut ranks = vec![usize::MAX; piece.len()];
    let mut n = piece.len();
    for (i, edge) in edges[..=n].iter_mut().enumerate() {
        *edge = i;
    }
    for i in 0..n - 1 {
        ranks[i] = pair_rank(&piece[i..i + 2]);
    }
    while n > 1 {
        *budget = budget.checked_sub(n - 1)?;
        let i = (0..n - 1).min_by_key(|&j| ranks[j])?;
        if ranks[i] == usize::MAX {
            break;
        }
        edges.copy_within(i + 2..=n, i + 1);
        ranks.copy_within(i + 1..n - 1, i);
        n -= 1;
        if i > 0 {
            ranks[i - 1] = pair_rank(&piece[edges[i - 1]..edges[i + 1]]);
        }
        if i + 1 < n {
            ranks[i] = pair_rank(&piece[edges[i]..edges[i + 2]]);
        }
    }
    Some(n)
}

fn space(b: u8) -> bool {
    b.is_ascii_whitespace() || b == 11
}
fn punctuation(b: u8) -> bool {
    !b.is_ascii_alphanumeric() && !space(b)
}
fn newline(b: u8) -> bool {
    matches!(b, b'\n' | b'\r')
}

// ASCII specialization of O200K_TOKEN_SPLIT_REGEX, in its original alternative order.
fn next_piece(s: &[u8]) -> usize {
    let a = s[0];
    let prefix = usize::from(!a.is_ascii_alphanumeric() && !newline(a));
    if s.get(prefix).is_some_and(u8::is_ascii_alphabetic) {
        let mut i = prefix;
        while s.get(i).is_some_and(u8::is_ascii_uppercase) {
            i += 1;
        }
        while s.get(i).is_some_and(u8::is_ascii_lowercase) {
            i += 1;
        }
        if s.get(i) == Some(&b'\'') {
            for suffix in [b"ll".as_slice(), b"ve", b"re", b"s", b"d", b"m", b"t"] {
                if s.get(i + 1..i + 1 + suffix.len())
                    .is_some_and(|v| v.eq_ignore_ascii_case(suffix))
                {
                    return i + 1 + suffix.len();
                }
            }
        }
        return i;
    }
    if a.is_ascii_digit() {
        return s.iter().take(3).take_while(|b| b.is_ascii_digit()).count();
    }
    let i = usize::from(a == b' ');
    if s.get(i).is_some_and(|&b| punctuation(b)) {
        let end = i + s[i..].iter().take_while(|&&b| punctuation(b)).count();
        return end
            + s[end..]
                .iter()
                .take_while(|&&b| newline(b) || b == b'/')
                .count();
    }
    let end = s.iter().take_while(|&&b| space(b)).count();
    if let Some(i) = s[..end].iter().rposition(|&b| newline(b)) {
        return i + 1;
    }
    if end > 1 && end < s.len() {
        end - 1
    } else {
        end
    }
}

/// The JavaScript and native whitespace sets differ on BOM and NEXT LINE.
pub(crate) fn needs_ecmascript_whitespace(text: &str) -> bool {
    text.contains(['\u{feff}', '\u{85}'])
}

/// Count the affected inputs with ECMAScript pre-tokenization and the same merge ranks.
/// The indexed work budget still applies, so callers needing parity can defer an oversized piece.
/// Length of the next ECMAScript o200k pre-token of `tail` (gpt-tokenizer's pattern, whose
/// `\s` includes U+FEFF and excludes U+0085).
fn ecmascript_split(tail: &str) -> usize {
    use std::sync::LazyLock;
    static PREFIX: LazyLock<regex::Regex> = LazyLock::new(|| {
        let first = r"[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+";
        let second =
            r"[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*";
        let suffix = r"(?:'(?:[sS]|[tT]|[rR][eE]|[vV][eE]|[mM]|[lL][lL]|[dD]))?";
        let space = crate::js_regex::JS_SPACE;
        regex::Regex::new(&format!(
            r"\A(?:{first}{suffix}|{second}{suffix}|\p{{N}}{{1,3}}| ?[^{space}\p{{L}}\p{{N}}]+[\r\n/]*|[{space}]*[\r\n]+|[{space}]+)"
        )).expect("ECMAScript o200k pre-token pattern")
    });
    let whitespace = |ch: char| {
        let mut encoded = [0; 4];
        crate::js_json::js_trim(ch.encode_utf8(&mut encoded)).is_empty()
    };

    let Some(piece) = PREFIX.find(tail) else {
        return 0;
    };
    let raw = piece.as_str();
    // These pieces matched the last alternative. For the (?!\S) branch in the
    // JavaScript pattern, a following nonspace makes the last space join the next piece.
    if piece.end() < tail.len() && !raw.ends_with(['\r', '\n']) && raw.chars().all(whitespace) {
        if let Some((last, _)) = raw.char_indices().last() {
            if last > 0 {
                return last;
            }
        }
    }
    piece.end()
}

pub(crate) fn count_ecmascript_whitespace(text: &str) -> Option<usize> {
    count_split(text, true, ecmascript_split)
}

/// Exact gpt-tokenizer count for any text that needs the ECMAScript whitespace rules, without
/// the indexed size and work bounds: ECMAScript pre-tokenization, the BOM-aware merge rules for
/// pieces that contain a BOM, plain o200k byte-pair merges otherwise.
pub fn count_ecmascript(text: &str) -> usize {
    let mut remaining = text;
    let mut total = 0;
    let mut cache: HashMap<&str, usize> = HashMap::new();
    while !remaining.is_empty() {
        let size = match ecmascript_split(remaining) {
            0 => remaining
                .chars()
                .next()
                .map_or(remaining.len(), char::len_utf8),
            n => n,
        };
        let (piece, tail) = remaining.split_at(size);
        let n = match cache.get(piece) {
            Some(n) => *n,
            None => {
                let n = if piece.contains(['\u{feff}', '\u{85}']) {
                    let mut budget = usize::MAX;
                    piece_count(piece.as_bytes(), &mut budget, true).unwrap_or(0)
                } else {
                    // A piece without either character pre-tokenizes to itself in both patterns.
                    crate::plain_tokens(piece)
                };
                if cache.len() < 4096 {
                    cache.insert(piece, n);
                }
                n
            }
        };
        total += n;
        remaining = tail;
    }
    total
}

pub fn count(text: &str) -> Option<usize> {
    if !text.is_ascii() {
        return None;
    }
    count_split(text, false, |tail| next_piece(tail.as_bytes()))
}

/// Exact plain o200k count for non-ASCII text that contains neither U+FEFF nor U+0085, over the
/// same sorted merge ranks, without building the full encoder (about 50 ms per process, paid
/// by every `mana run` whose output had a single accented character).
///
/// Pre-tokenization uses [`ecmascript_split`]: without U+FEFF and U+0085 the ECMAScript `\s`
/// and the Unicode `\s` of the Rust pattern are the same set, so both split identically, and
/// gpt-tokenizer (the TypeScript side) is the reference. Unlike [`count`], the text length is
/// not bounded (pieces are counted one by one); a piece over 128 bytes or over the merge budget
/// returns `None`, and the caller keeps the full encoder for the whole text.
pub fn count_unicode(text: &str) -> Option<usize> {
    if text.contains(['\u{feff}', '\u{85}']) {
        return None;
    }
    let mut remaining = text;
    let mut total = 0;
    let mut cache: HashMap<&str, usize> = HashMap::new();
    while !remaining.is_empty() {
        let size = ecmascript_split(remaining);
        if size == 0 || size > 128 {
            return None;
        }
        let (piece, tail) = remaining.split_at(size);
        total += match cache.get(piece) {
            Some(n) => *n,
            None => {
                let mut budget = 65536usize;
                let n = piece_count(piece.as_bytes(), &mut budget, false)?;
                if cache.len() < 4096 {
                    cache.insert(piece, n);
                }
                n
            }
        };
        remaining = tail;
    }
    Some(total)
}

fn count_split(
    mut remaining: &str,
    ecmascript: bool,
    split: impl Fn(&str) -> usize,
) -> Option<usize> {
    if remaining.len() > 131072 {
        return None;
    }
    let mut cache = HashMap::new();
    let mut budget = 65536usize;
    let mut total = 0;
    while !remaining.is_empty() {
        let size = split(remaining);
        if size == 0 || size > 128 {
            return None;
        }
        let (piece, tail) = remaining.split_at(size);
        let tokens = if let Some(n) = cache.get(piece) {
            *n
        } else {
            let n = piece_count(piece.as_bytes(), &mut budget, ecmascript)?;
            if cache.len() < 4096 {
                cache.insert(piece, n);
            }
            n
        };
        total += tokens;
        remaining = tail;
    }
    Some(total)
}

/// `mana internal token-count`: one JSON string per stdin line, one count per stdout line, with
/// the shipped counter ([`crate::tokens`]). Used by `benchmarks/native/token-unicode-parity.mjs`
/// to compare the binary itself with gpt-tokenizer.
pub fn run_token_count() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let text: String = serde_json::from_str(&line?)?;
        writeln!(out, "{}", crate::tokens(&text))?;
    }
    out.flush()?;
    Ok(())
}

#[cfg(all(test, feature = "prebuilt"))]
mod unicode_tests {
    use super::count_unicode;

    // Values checked against gpt-tokenizer (o200k_base) as well; the full encoder agrees on
    // text without U+FEFF and U+0085 (benchmarks: 61 994 non-ASCII cases, 0 difference).
    #[test]
    fn unicode_fast_path_matches_the_full_encoder() {
        let samples = [
            "Accès refusé.\r\n",
            "[INFO] ÉCHEC DE LA CONSTRUCTION — voir le rapport « surefire »",
            "Caused by: java.lang.IllegalStateException: état invalide à l'étape 3",
            "中文 日本語 한국어 🦀👍🏽 émoji",
            "x\u{00a0}y\u{3000}z\u{2028}w  \u{2009}v",
            "it'ſ Kelvin ǅungla ﬁnal 𝒜𝐀",
            "١٢٣ Ⅻ ² ½ 1234567 ab'LL Ab'S",
            "trailing spaces é   ",
            "é\n\n\n   \t\r\n",
        ];
        let full = bpe_openai::o200k_base();
        for text in samples {
            assert_eq!(count_unicode(text), Some(full.count(text)), "{text:?}");
        }
    }

    #[test]
    fn unicode_fast_path_leaves_ecmascript_whitespace_to_its_own_rules() {
        assert_eq!(count_unicode("a\u{feff}é"), None);
        assert_eq!(count_unicode("a\u{85}é"), None);
    }

    #[test]
    fn unicode_fast_path_defers_long_pieces() {
        assert_eq!(count_unicode(&"é".repeat(100)), None);
    }
}
