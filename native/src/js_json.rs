//! JavaScript-faithful JSON for files that TypeScript also reads and writes (R6, lot L1).
//!
//! Mana Gate's session ledgers, receipts and metadata are written by `JSON.stringify(value, null, 2)`.
//! While Rust and TypeScript share those files, a Rust writer must produce the same bytes, so this
//! module reproduces `JSON.parse` followed by `JSON.stringify` exactly:
//! - numbers are IEEE doubles, parsed with correct rounding and printed with ECMAScript
//!   `Number::toString` (shortest round-trip digits, exponent form outside [1e-6, 1e21), `-0` → `0`);
//! - object members keep insertion order, except array-index keys (`"0"`, `"42"`), which JavaScript
//!   enumerates first in ascending order; a duplicate key keeps its first position and last value;
//! - strings are escaped like `JSON.stringify` (short escapes, `\u00xx` lowercase for other
//!   controls, everything else verbatim, U+2028 included).
//!
//! Limits: the ordinary parser rejects lone surrogates, which cannot live in a Rust `String`.
//! A separate, lossless value parser is used only for opaque ledger counter updates; it retains
//! UTF-16 code units in values and keys without making them available to string-consuming
//! operations. Nesting depth is capped at 512.
//!
//! Contract: `benchmarks/native/js-json-parity.mjs` compares `mana internal js-json` with
//! `JSON.stringify(JSON.parse(text), null, 2)` on fixtures and generated documents.

use std::fmt::Write as _;

/// A JSON value with JavaScript semantics.
#[derive(Debug, Clone, PartialEq)]
pub enum JsonValue<S> {
    /// `null`.
    Null,
    /// `true` / `false`.
    Bool(bool),
    /// A double, as in JavaScript.
    Number(f64),
    /// A string, whose representation is selected by the parser.
    String(S),
    /// An array.
    Array(Vec<JsonValue<S>>),
    /// An object, members in JavaScript enumeration order.
    Object(Vec<(S, JsonValue<S>)>),
}

/// The ordinary JSON representation, used by all string-consuming product operations.
pub type JsValue = JsonValue<String>;

/// Opaque UTF-16 string values for count-only ledger read/write. They are a distinct type,
/// so callers cannot accidentally pass them to ordinary string-consuming operations.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct LedgerString(Vec<u16>);

impl JsValue {
    /// Member lookup on an ordinary Unicode object.
    pub fn get(&self, key: &str) -> Option<&JsValue> {
        self.get_text(key)
    }

    /// Set or append a member, following JavaScript ordering for array-index keys.
    pub fn set(&mut self, key: &str, value: JsValue) {
        self.set_text(key, value);
    }
}

impl<S> JsonValue<S> {
    /// Look up a well-formed field name without converting other keys to Unicode.
    pub(crate) fn get_text(&self, key: &str) -> Option<&JsonValue<S>>
    where
        S: JsonString,
    {
        match self {
            JsonValue::Object(members) => members
                .iter()
                .find(|(k, _)| k.matches_text(key))
                .map(|(_, v)| v),
            _ => None,
        }
    }

    /// Change one well-formed field; all other keys retain their original code units.
    pub(crate) fn set_text(&mut self, key: &str, value: JsonValue<S>)
    where
        S: JsonString,
    {
        if let JsonValue::Object(members) = self {
            if let Some(slot) = members.iter_mut().find(|(k, _)| k.matches_text(key)) {
                slot.1 = value;
            } else {
                members.push((S::from_text(key), value));
                order_keys(members);
            }
        }
    }
}

/// `Object.fromEntries`: a repeated key keeps its first position and its last value, and
/// array-index keys move first in ascending order, exactly as JavaScript enumerates them.
pub fn from_entries(entries: impl IntoIterator<Item = (String, JsValue)>) -> JsValue {
    let mut members: Vec<(String, JsValue)> = Vec::new();
    for (key, value) in entries {
        if let Some(slot) = members.iter_mut().find(|(k, _)| *k == key) {
            slot.1 = value;
        } else {
            members.push((key, value));
        }
    }
    order_keys(&mut members);
    JsValue::Object(members)
}

/// Length of a string in UTF-16 code units, which is what JavaScript's `length` counts.
pub fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// ECMAScript `\s` (WhiteSpace and LineTerminator), identical with or without the `u` flag.
pub fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}'..='\u{d}'
            | ' '
            | '\u{a0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200a}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202f}'
            | '\u{205f}'
            | '\u{3000}'
            | '\u{feff}'
    )
}

/// Parse error. Callers treat any error as "leave this file to TypeScript".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError(pub String);

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for ParseError {}

/// ECMAScript array index: canonical decimal below 2^32 - 1.
fn array_index(key: &str) -> Option<u32> {
    key.parse::<u32>()
        .ok()
        .filter(|n| *n != u32::MAX && n.to_string() == key)
}

/// Integer-index keys first in ascending order, then the others in insertion order.
fn order_keys<S: JsonString>(members: &mut [(S, JsonValue<S>)]) {
    members.sort_by(|(a, _), (b, _)| match (a.key_index(), b.key_index()) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal, // stable sort keeps insertion order
    });
}

pub(crate) struct Parser<'a> {
    text: &'a str,
    pos: usize,
    depth: usize,
}

/// Internal representation choice. Only the ledger counter path uses `LedgerString`.
pub(crate) trait JsonString: Clone + PartialEq {
    fn parse_string(parser: &mut Parser<'_>) -> Result<Self, ParseError>;
    fn from_text(text: &str) -> Self;
    fn quote_string(&self, out: &mut String);
    fn matches_text(&self, text: &str) -> bool;
    fn key_index(&self) -> Option<u32>;
}

impl JsonString for String {
    fn parse_string(parser: &mut Parser<'_>) -> Result<Self, ParseError> {
        parser.string()
    }
    fn from_text(text: &str) -> Self {
        text.to_owned()
    }
    fn quote_string(&self, out: &mut String) {
        quote(self, out);
    }
    fn matches_text(&self, text: &str) -> bool {
        self == text
    }
    fn key_index(&self) -> Option<u32> {
        array_index(self)
    }
}

impl JsonString for LedgerString {
    fn parse_string(parser: &mut Parser<'_>) -> Result<Self, ParseError> {
        parser.string_units().map(Self)
    }
    fn from_text(text: &str) -> Self {
        Self(text.encode_utf16().collect())
    }
    fn quote_string(&self, out: &mut String) {
        quote_utf16(&self.0, out);
    }
    fn matches_text(&self, text: &str) -> bool {
        self.0.iter().copied().eq(text.encode_utf16())
    }
    fn key_index(&self) -> Option<u32> {
        // Array-index keys are canonical ASCII decimals. No conversion of arbitrary UTF-16
        // to replacement characters; such a key is never an array index.
        if self.0.is_empty() || (self.0.len() > 1 && self.0[0] == u16::from(b'0')) {
            return None;
        }
        let n = self.0.iter().try_fold(0u32, |n, &unit| {
            let digit = unit.checked_sub(u16::from(b'0')).filter(|d| *d <= 9)?;
            n.checked_mul(10)?.checked_add(u32::from(digit))
        })?;
        (n != u32::MAX).then_some(n)
    }
}

/// `JSON.parse`, restricted to Unicode strings usable by ordinary Rust operations.
pub fn parse(text: &str) -> Result<JsValue, ParseError> {
    parse_as::<String>(text)
}

/// Count-only callers choose `LedgerString` explicitly for both values and keys.
pub(crate) fn parse_as<S: JsonString>(text: &str) -> Result<JsonValue<S>, ParseError> {
    let mut p = Parser {
        text,
        pos: 0,
        depth: 0,
    };
    p.ws();
    let value = p.value()?;
    p.ws();
    if p.pos != text.len() {
        return Err(p.err("trailing characters"));
    }
    Ok(value)
}

impl Parser<'_> {
    fn err(&self, what: &str) -> ParseError {
        ParseError(format!("{what} at byte {}", self.pos))
    }
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.pos).copied()
    }
    fn ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }
    fn eat(&mut self, literal: &str) -> Result<(), ParseError> {
        if self.text[self.pos..].starts_with(literal) {
            self.pos += literal.len();
            Ok(())
        } else {
            Err(self.err("unexpected token"))
        }
    }
    fn value<S: JsonString>(&mut self) -> Result<JsonValue<S>, ParseError> {
        match self.peek() {
            Some(b'n') => self.eat("null").map(|()| JsonValue::Null),
            Some(b't') => self.eat("true").map(|()| JsonValue::Bool(true)),
            Some(b'f') => self.eat("false").map(|()| JsonValue::Bool(false)),
            Some(b'"') => S::parse_string(self).map(JsonValue::String),
            Some(b'[') => self.array(),
            Some(b'{') => self.object(),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(self.err("unexpected token")),
        }
    }
    fn nest(&mut self) -> Result<(), ParseError> {
        self.depth += 1;
        if self.depth > 512 {
            return Err(self.err("nesting too deep"));
        }
        Ok(())
    }
    fn array<S: JsonString>(&mut self) -> Result<JsonValue<S>, ParseError> {
        self.nest()?;
        self.pos += 1;
        let mut items = Vec::new();
        self.ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            self.depth -= 1;
            return Ok(JsonValue::Array(items));
        }
        loop {
            self.ws();
            items.push(self.value()?);
            self.ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Ok(JsonValue::Array(items));
                }
                _ => return Err(self.err("expected , or ]")),
            }
        }
    }
    fn object<S: JsonString>(&mut self) -> Result<JsonValue<S>, ParseError> {
        self.nest()?;
        self.pos += 1;
        let mut members: Vec<(S, JsonValue<S>)> = Vec::new();
        self.ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            self.depth -= 1;
            return Ok(JsonValue::Object(members));
        }
        loop {
            self.ws();
            if self.peek() != Some(b'"') {
                return Err(self.err("expected key"));
            }
            let key = S::parse_string(self)?;
            self.ws();
            self.eat(":")?;
            self.ws();
            let value = self.value()?;
            // Duplicate key: the first position stays, the last value wins.
            if let Some(slot) = members.iter_mut().find(|(k, _)| *k == key) {
                slot.1 = value;
            } else {
                members.push((key, value));
            }
            self.ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    self.depth -= 1;
                    order_keys(&mut members);
                    return Ok(JsonValue::Object(members));
                }
                _ => return Err(self.err("expected , or }")),
            }
        }
    }
    fn number<S: JsonString>(&mut self) -> Result<JsonValue<S>, ParseError> {
        let start = self.pos;
        let b = self.text.as_bytes();
        let mut i = self.pos;
        if b.get(i) == Some(&b'-') {
            i += 1;
        }
        match b.get(i) {
            Some(b'0') => i += 1,
            Some(b'1'..=b'9') => {
                while matches!(b.get(i), Some(b'0'..=b'9')) {
                    i += 1;
                }
            }
            _ => return Err(self.err("invalid number")),
        }
        if b.get(i) == Some(&b'.') {
            i += 1;
            let digits = i;
            while matches!(b.get(i), Some(b'0'..=b'9')) {
                i += 1;
            }
            if i == digits {
                return Err(self.err("invalid number"));
            }
        }
        if matches!(b.get(i), Some(b'e' | b'E')) {
            i += 1;
            if matches!(b.get(i), Some(b'+' | b'-')) {
                i += 1;
            }
            let digits = i;
            while matches!(b.get(i), Some(b'0'..=b'9')) {
                i += 1;
            }
            if i == digits {
                return Err(self.err("invalid number"));
            }
        }
        self.pos = i;
        // Rust's float parsing is correctly rounded, like JavaScript's; overflow gives infinity.
        let value: f64 = self.text[start..i]
            .parse()
            .map_err(|_| self.err("invalid number"))?;
        Ok(JsonValue::Number(value))
    }
    fn hex4(&mut self) -> Result<u32, ParseError> {
        let s = self
            .text
            .get(self.pos..self.pos + 4)
            .ok_or_else(|| self.err("bad escape"))?;
        if !s.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(self.err("bad escape"));
        }
        self.pos += 4;
        u32::from_str_radix(s, 16).map_err(|_| self.err("bad escape"))
    }
    /// Same JSON string grammar, but keep UTF-16 code units until the whole value is read.
    fn string_units(&mut self) -> Result<Vec<u16>, ParseError> {
        self.pos += 1;
        let mut units = Vec::new();
        loop {
            let rest = &self.text[self.pos..];
            let stop = rest
                .find(|c: char| c == '"' || c == '\\' || (c as u32) < 0x20)
                .ok_or_else(|| self.err("unterminated string"))?;
            units.extend(rest[..stop].encode_utf16());
            self.pos += stop;
            match self.peek() {
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(units);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    let escape = self.peek().ok_or_else(|| self.err("bad escape"))?;
                    self.pos += 1;
                    let unit = match escape {
                        b'"' | b'\\' | b'/' => u16::from(escape),
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => 10,
                        b'r' => 13,
                        b't' => 9,
                        b'u' => self.hex4()? as u16,
                        _ => return Err(self.err("bad escape")),
                    };
                    units.push(unit);
                }
                _ => return Err(self.err("control character in string")),
            }
        }
    }

    fn string(&mut self) -> Result<String, ParseError> {
        self.pos += 1;
        let mut out = String::new();
        loop {
            let rest = &self.text[self.pos..];
            let stop = rest
                .find(|c: char| c == '"' || c == '\\' || (c as u32) < 0x20)
                .ok_or_else(|| self.err("unterminated string"))?;
            out.push_str(&rest[..stop]);
            self.pos += stop;
            match self.peek() {
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    let c = self.peek().ok_or_else(|| self.err("bad escape"))?;
                    self.pos += 1;
                    match c {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let first = self.hex4()?;
                            let code = if (0xd800..0xdc00).contains(&first) {
                                if !self.text[self.pos..].starts_with("\\u") {
                                    return Err(self.err("lone surrogate"));
                                }
                                self.pos += 2;
                                let second = self.hex4()?;
                                if !(0xdc00..0xe000).contains(&second) {
                                    return Err(self.err("lone surrogate"));
                                }
                                0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00)
                            } else if (0xdc00..0xe000).contains(&first) {
                                return Err(self.err("lone surrogate"));
                            } else {
                                first
                            };
                            out.push(char::from_u32(code).ok_or_else(|| self.err("bad escape"))?);
                        }
                        _ => return Err(self.err("bad escape")),
                    }
                }
                _ => return Err(self.err("control character in string")),
            }
        }
    }
}

/// JavaScript `String.prototype.trim` (ECMAScript whitespace and line terminators, BOM included).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| {
        matches!(
            c,
            '\u{9}'..='\u{d}'
                | ' '
                | '\u{a0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
        )
    })
}

/// ECMAScript `Number::toString(10)`.
pub fn number_to_string(value: f64) -> String {
    if value.is_nan() {
        return "NaN".into();
    }
    if value == 0.0 {
        return "0".into();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    // `{:e}` gives the shortest round-trip digits with the closest choice, as JavaScript requires.
    let (digits, n) = shortest_digits(value.abs());
    let k = digits.len() as i32;
    let mut out = String::new();
    if value < 0.0 {
        out.push('-');
    }
    if k <= n && n <= 21 {
        out.push_str(&digits);
        out.extend(std::iter::repeat_n('0', (n - k) as usize));
    } else if 0 < n && n <= 21 {
        out.push_str(&digits[..n as usize]);
        out.push('.');
        out.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        out.extend(std::iter::repeat_n('0', (-n) as usize));
        out.push_str(&digits);
    } else {
        out.push_str(&digits[..1]);
        if k > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        let e = n - 1;
        let _ = write!(out, "e{}{}", if e >= 0 { "+" } else { "-" }, e.abs());
    }
    out
}

/// Shortest round-trip decimal digits and decimal exponent `n` (value = 0.d1d2… × 10^n).
///
/// Rust's `{:e}` already gives the shortest digits; ECMAScript adds a rule for an exact tie
/// between two shortest candidates: pick the even last digit (`1000000000000000.25` prints
/// `…0.2`, where Rust prints `…0.3`). The tie is detected on the exact decimal expansion.
fn shortest_digits(abs: f64) -> (String, i32) {
    let split = |sci: &str| -> (String, i32) {
        let (mantissa, exp) = sci.split_once('e').unwrap_or((sci, "0"));
        let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
        let digits = digits.trim_end_matches('0').to_owned();
        let digits = if digits.is_empty() {
            "0".to_owned()
        } else {
            digits
        };
        (digits, exp.parse::<i32>().unwrap_or(0) + 1)
    };
    let (digits, n) = split(&format!("{abs:e}"));
    // Exact expansion: 1100 fractional digits cover every finite double.
    let (exact, exact_n) = split(&format!("{abs:.1100e}"));
    if exact_n == n && exact.len() == digits.len() + 1 && exact.ends_with('5') {
        let truncated = &exact[..digits.len()];
        let mut candidates = vec![truncated.to_owned()];
        // truncated + 1 in the last place, with carry.
        let mut up: Vec<u8> = truncated.bytes().collect();
        let mut i = up.len();
        loop {
            if i == 0 {
                up.insert(0, b'1');
                break;
            }
            i -= 1;
            if up[i] == b'9' {
                up[i] = b'0';
            } else {
                up[i] += 1;
                break;
            }
        }
        candidates.push(String::from_utf8(up).unwrap_or_default());
        for candidate in candidates {
            let even = candidate
                .bytes()
                .last()
                .is_some_and(|d| (d - b'0') % 2 == 0);
            let carry = candidate.len() > truncated.len();
            let text = format!("0.{candidate}e{}", if carry { n + 1 } else { n });
            if even && text.parse::<f64>().ok() == Some(abs) {
                return (
                    candidate.trim_end_matches('0').to_owned(),
                    if carry { n + 1 } else { n },
                );
            }
        }
    }
    (digits, n)
}

/// `JSON.stringify` string quoting.
pub fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        quote_char(c, out);
    }
    out.push('"');
}

fn quote_char(c: char, out: &mut String) {
    match c {
        '"' => out.push_str("\\\""),
        '\\' => out.push_str("\\\\"),
        '\u{8}' => out.push_str("\\b"),
        '\u{c}' => out.push_str("\\f"),
        '\n' => out.push_str("\\n"),
        '\r' => out.push_str("\\r"),
        '\t' => out.push_str("\\t"),
        c if (c as u32) < 0x20 => {
            let _ = write!(out, "\\u{:04x}", c as u32);
        }
        c => out.push(c),
    }
}

/// Well-formed JSON.stringify: pairs become their Unicode character, isolated units are escaped.
fn quote_utf16(units: &[u16], out: &mut String) {
    out.push('"');
    for c in char::decode_utf16(units.iter().copied()) {
        match c {
            Ok(c) => quote_char(c, out),
            Err(e) => {
                let _ = write!(out, "\\u{:04x}", e.unpaired_surrogate());
            }
        }
    }
    out.push('"');
}

fn write_value<S: JsonString>(value: &JsonValue<S>, indent: &str, level: usize, out: &mut String) {
    match value {
        JsonValue::Null => out.push_str("null"),
        JsonValue::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        JsonValue::Number(n) if n.is_finite() => out.push_str(&number_to_string(*n)),
        JsonValue::Number(_) => out.push_str("null"),
        JsonValue::String(s) => s.quote_string(out),
        JsonValue::Array(items) if items.is_empty() => out.push_str("[]"),
        JsonValue::Object(members) if members.is_empty() => out.push_str("{}"),
        JsonValue::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(indent, level + 1, out);
                write_value(item, indent, level + 1, out);
            }
            newline(indent, level, out);
            out.push(']');
        }
        JsonValue::Object(members) => {
            out.push('{');
            for (i, (k, v)) in members.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(indent, level + 1, out);
                k.quote_string(out);
                out.push(':');
                if !indent.is_empty() {
                    out.push(' ');
                }
                write_value(v, indent, level + 1, out);
            }
            newline(indent, level, out);
            out.push('}');
        }
    }
}

fn newline(indent: &str, level: usize, out: &mut String) {
    if !indent.is_empty() {
        out.push('\n');
        for _ in 0..level {
            out.push_str(indent);
        }
    }
}

/// `JSON.stringify(value, null, indent)` with `indent` given as the literal indentation string
/// (`""` for compact output, `"  "` for the two-space form used by Mana Gate files).
pub fn stringify(value: &JsValue, indent: &str) -> String {
    stringify_as(value, indent)
}

pub(crate) fn stringify_as<S: JsonString>(value: &JsonValue<S>, indent: &str) -> String {
    let mut out = String::new();
    write_value(value, indent, 0, &mut out);
    out
}

/// `mana internal js-json`: one JSON document per stdin line (the line is a JSON string holding
/// the document text); answers one line: `{"ok":"<stringified, indent 2>"}` or `{"error":"…"}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let answer = match parse(&line)
            .map_err(|e| e.0)
            .and_then(|wrapper| match wrapper {
                JsValue::String(text) => parse(&text).map_err(|e| e.0),
                _ => Err("request must be a JSON string".into()),
            }) {
            Ok(value) => JsValue::Object(vec![(
                "ok".into(),
                JsValue::String(stringify(&value, "  ")),
            )]),
            Err(e) => JsValue::Object(vec![("error".into(), JsValue::String(e))]),
        };
        out.write_all(stringify(&answer, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_like_javascript() {
        for (v, s) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (0.5, "0.5"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (1e-7, "1e-7"),
            (1e-6, "0.000001"),
            (123.456, "123.456"),
            (1000000000000000.3, "1000000000000000.2"),
            (562949953421312.3, "562949953421312.2"),
            (9007199254740993.0, "9007199254740992"),
            (-1.5e-9, "-1.5e-9"),
            (5e-324, "5e-324"),
            (1.7976931348623157e308, "1.7976931348623157e+308"),
        ] {
            assert_eq!(number_to_string(v), s, "{v}");
        }
    }

    #[test]
    fn opaque_ledger_values_preserve_isolated_units() {
        let source =
            r#"{"goal":"\uD800a\uDC00\ud83d\ude00�\\\"","nested":["\ud800\ud800","\udc00\ud800"]}"#;
        let value = parse_as::<LedgerString>(source).unwrap();
        assert_eq!(
            stringify_as(&value, ""),
            r#"{"goal":"\ud800a\udc00😀�\\\"","nested":["\ud800\ud800","\udc00\ud800"]}"#
        );
        assert!(parse(source).is_err());
        // The general string-consuming parser remains strict, including object keys.
        assert!(parse(r#"{"\ud800":1}"#).is_err());
        assert!(parse_as::<LedgerString>(r#""\ud800\uXX00""#).is_err());
    }

    #[test]
    fn opaque_ledger_keys_preserve_units_order_and_identity() {
        let source = r#"{"\uD800":1,"2":3,"\ud800":4,"01":5,"\udc00":6,"\ud83d\ude00":7,"😀":8,"\ufffd":9,"4294967294":10,"4294967295":11}"#;
        let mut value = parse_as::<LedgerString>(source).unwrap();
        assert_eq!(
            stringify_as(&value, ""),
            r#"{"2":3,"4294967294":10,"\ud800":4,"01":5,"\udc00":6,"😀":8,"�":9,"4294967295":11}"#
        );
        assert_eq!(value.get_text("�"), Some(&JsonValue::Number(9.0)));
        assert_eq!(value.get_text("😀"), Some(&JsonValue::Number(8.0)));
        value.set_text("1", JsonValue::Number(12.0));
        value.set_text("�", JsonValue::Number(13.0));
        assert_eq!(
            stringify_as(&value, ""),
            r#"{"1":12,"2":3,"4294967294":10,"\ud800":4,"01":5,"\udc00":6,"😀":8,"�":13,"4294967295":11}"#
        );
        assert!(parse(source).is_err());
    }

    #[test]
    fn round_trip_like_json_stringify() {
        let v = parse(r#"{"b":1,"2":true,"a":[1.50,{"x":null}],"1":" \u0001é","b":3}"#).unwrap();
        assert_eq!(
            stringify(&v, "  "),
            "{\n  \"1\": \"\u{2028}\\u0001é\",\n  \"2\": true,\n  \"b\": 3,\n  \"a\": [\n    1.5,\n    {\n      \"x\": null\n    }\n  ]\n}"
        );
        assert!(parse(r#""\ud800""#).is_err());
        assert_eq!(
            stringify(&parse("[[],{}]").unwrap(), "  "),
            "[\n  [],\n  {}\n]"
        );
    }
}
