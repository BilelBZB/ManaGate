//! The `SyntaxError` message V8 (Node 22) gives for `JSON.parse(text)`.
//!
//! TypeScript prints `error.stack`, whose first line is `SyntaxError: <message>`. This module
//! replays V8's JSON scanner on UTF-16 code units only to find the first error and phrase it the
//! same way; it never builds values. `None` means V8 would parse the text, so the caller has a
//! different reason to fail (a native limit, a schema) and must not invent a syntax error.
//!
//! Wording and positions were checked against Node 22 by `benchmarks/native/v8-json-parity.mjs`.

/// Sources shorter than this are quoted whole in "Unexpected token" messages.
const MIN_SOURCE_FOR_CONTEXT: usize = 21;
/// Code units quoted on each side of the unexpected token in longer sources.
const CONTEXT: usize = 10;

enum Error {
    /// End of input where a value or token was expected.
    End,
    /// A character no rule expects: phrased by its token kind.
    Token(usize),
    /// A fixed message, reported with its position.
    At(&'static str, usize),
    /// Text after a complete top-level value.
    Trailing(usize),
}

struct Scanner<'a> {
    units: &'a [u16],
    pos: usize,
}

impl Scanner<'_> {
    fn peek(&self) -> Option<u16> {
        self.units.get(self.pos).copied()
    }

    fn ws(&mut self) {
        while matches!(self.peek(), Some(0x20 | 0x09 | 0x0a | 0x0d)) {
            self.pos += 1;
        }
    }

    fn digits(&mut self) {
        while matches!(self.peek(), Some(0x30..=0x39)) {
            self.pos += 1;
        }
    }

    fn literal(&mut self, word: &[u8]) -> Result<(), Error> {
        for &expected in &word[1..] {
            self.pos += 1;
            match self.peek() {
                None => return Err(Error::End),
                Some(c) if c != u16::from(expected) => return Err(Error::Token(self.pos)),
                Some(_) => {}
            }
        }
        self.pos += 1;
        Ok(())
    }

    fn number(&mut self) -> Result<(), Error> {
        if self.peek() == Some(u16::from(b'-')) {
            self.pos += 1;
        }
        match self.peek() {
            Some(0x30) => {
                self.pos += 1;
                if matches!(self.peek(), Some(0x30..=0x39)) {
                    return Err(Error::Token(self.pos));
                }
            }
            Some(0x31..=0x39) => self.digits(),
            _ => return Err(Error::At("No number after minus sign in JSON", self.pos)),
        }
        if self.peek() == Some(u16::from(b'.')) {
            self.pos += 1;
            if !matches!(self.peek(), Some(0x30..=0x39)) {
                return Err(Error::At(
                    "Unterminated fractional number in JSON",
                    self.pos,
                ));
            }
            self.digits();
        }
        if matches!(self.peek(), Some(0x45 | 0x65)) {
            self.pos += 1;
            if matches!(self.peek(), Some(0x2b | 0x2d)) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(0x30..=0x39)) {
                return Err(Error::At(
                    "Exponent part is missing a number in JSON",
                    self.pos,
                ));
            }
            self.digits();
        }
        Ok(())
    }

    fn string(&mut self) -> Result<(), Error> {
        self.pos += 1;
        loop {
            match self.peek() {
                None => return Err(Error::At("Unterminated string in JSON", self.pos)),
                Some(0x22) => {
                    self.pos += 1;
                    return Ok(());
                }
                Some(c) if c < 0x20 => {
                    return Err(Error::At(
                        "Bad control character in string literal in JSON",
                        self.pos,
                    ))
                }
                Some(0x5c) => {
                    self.pos += 1;
                    match self.peek() {
                        None => return Err(Error::End),
                        Some(0x22 | 0x5c | 0x2f | 0x62 | 0x66 | 0x6e | 0x72 | 0x74) => {
                            self.pos += 1;
                        }
                        Some(0x75) => {
                            for _ in 0..4 {
                                self.pos += 1;
                                match self.peek() {
                                    Some(c) if c < 0x80 && (c as u8).is_ascii_hexdigit() => {}
                                    _ => {
                                        return Err(Error::At(
                                            "Bad Unicode escape in JSON",
                                            self.pos,
                                        ))
                                    }
                                }
                            }
                            self.pos += 1;
                        }
                        // V8 phrases only Latin-1 escapes; any other unit is an unexpected token.
                        Some(c) if c >= 0x100 => return Err(Error::Token(self.pos)),
                        Some(_) => {
                            return Err(Error::At("Bad escaped character in JSON", self.pos))
                        }
                    }
                }
                Some(_) => self.pos += 1,
            }
        }
    }

    /// One scalar, or the opening of a container (pushed on `stack`).
    fn value(&mut self, stack: &mut Vec<u8>) -> Result<bool, Error> {
        self.ws();
        match self.peek() {
            None => Err(Error::End),
            Some(0x22) => self.string().map(|()| false),
            Some(0x2d | 0x30..=0x39) => self.number().map(|()| false),
            Some(0x74) => self.literal(b"true").map(|()| false),
            Some(0x66) => self.literal(b"false").map(|()| false),
            Some(0x6e) => self.literal(b"null").map(|()| false),
            Some(0x7b) => {
                self.pos += 1;
                self.ws();
                match self.peek() {
                    Some(0x7d) => {
                        self.pos += 1;
                        Ok(false)
                    }
                    Some(0x22) => {
                        self.key()?;
                        stack.push(b'{');
                        Ok(true)
                    }
                    _ => Err(Error::At("Expected property name or '}' in JSON", self.pos)),
                }
            }
            Some(0x5b) => {
                self.pos += 1;
                self.ws();
                if self.peek() == Some(0x5d) {
                    self.pos += 1;
                    return Ok(false);
                }
                stack.push(b'[');
                Ok(true)
            }
            Some(_) => Err(Error::Token(self.pos)),
        }
    }

    /// A property name and its colon.
    fn key(&mut self) -> Result<(), Error> {
        self.string()?;
        self.ws();
        if self.peek() != Some(0x3a) {
            return Err(Error::At(
                "Expected ':' after property name in JSON",
                self.pos,
            ));
        }
        self.pos += 1;
        Ok(())
    }

    fn document(&mut self) -> Result<(), Error> {
        let mut stack: Vec<u8> = Vec::new();
        // Each turn parses one value, then closes or continues the enclosing containers.
        loop {
            if self.value(&mut stack)? {
                continue;
            }
            loop {
                self.ws();
                match stack.last() {
                    None => {
                        return match self.peek() {
                            None => Ok(()),
                            Some(_) => Err(Error::Trailing(self.pos)),
                        }
                    }
                    Some(b'{') => match self.peek() {
                        Some(0x2c) => {
                            self.pos += 1;
                            self.ws();
                            if self.peek() != Some(0x22) {
                                return Err(Error::At(
                                    "Expected double-quoted property name in JSON",
                                    self.pos,
                                ));
                            }
                            self.key()?;
                            break;
                        }
                        Some(0x7d) => {
                            self.pos += 1;
                            stack.pop();
                        }
                        _ => {
                            return Err(Error::At(
                                "Expected ',' or '}' after property value in JSON",
                                self.pos,
                            ))
                        }
                    },
                    Some(_) => match self.peek() {
                        Some(0x2c) => {
                            self.pos += 1;
                            break;
                        }
                        Some(0x5d) => {
                            self.pos += 1;
                            stack.pop();
                        }
                        _ => {
                            return Err(Error::At(
                                "Expected ',' or ']' after array element in JSON",
                                self.pos,
                            ))
                        }
                    },
                }
            }
        }
    }
}

/// `"(line L column C)"` of a UTF-16 position; `\r\n`, `\n` and `\r` end lines.
fn location(units: &[u16], pos: usize) -> String {
    let (mut line, mut start, mut i) = (1, 0, 0);
    while i < pos.min(units.len()) {
        match units[i] {
            0x0d if units.get(i + 1) == Some(&0x0a) && i + 1 < pos => {
                i += 2;
                line += 1;
                start = i;
            }
            0x0a | 0x0d => {
                i += 1;
                line += 1;
                start = i;
            }
            _ => i += 1,
        }
    }
    format!("(line {line} column {})", pos - start + 1)
}

/// The message of the `SyntaxError` `JSON.parse(text)` throws, `None` when it parses.
pub fn parse_error(text: &str) -> Option<String> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut scanner = Scanner {
        units: &units,
        pos: 0,
    };
    let error = match scanner.document() {
        Ok(()) => return None,
        Err(e) => e,
    };
    let at = |what: &str, pos: usize| format!("{what} at position {pos} {}", location(&units, pos));
    Some(match error {
        Error::End => "Unexpected end of JSON input".to_owned(),
        Error::At(what, pos) => at(what, pos),
        Error::Trailing(pos) => at("Unexpected non-whitespace character after JSON", pos),
        Error::Token(pos) => match units[pos] {
            0x22 => at("Unexpected string in JSON", pos),
            0x2d | 0x30..=0x39 => at("Unexpected number in JSON", pos),
            unit => {
                if matches!(text, "NaN" | "Infinity" | "undefined" | "[object Object]") {
                    return Some(format!("\"{text}\" is not valid JSON"));
                }
                let token = String::from_utf16_lossy(&[unit]);
                let quoted = |from: usize, to: usize| String::from_utf16_lossy(&units[from..to]);
                let len = units.len();
                let source = if len < MIN_SOURCE_FOR_CONTEXT {
                    format!("\"{}\"", quoted(0, len))
                } else if pos < CONTEXT {
                    format!("\"{}\"...", quoted(0, pos + CONTEXT))
                } else if pos < len - CONTEXT {
                    format!("...\"{}\"...", quoted(pos - CONTEXT, pos + CONTEXT))
                } else {
                    format!("...\"{}\"", quoted(pos - CONTEXT, len))
                };
                format!("Unexpected token '{token}', {source} is not valid JSON")
            }
        },
    })
}

/// [`parse_error`] for printing: a message that quotes the source (`Unexpected token …, "…"
/// is not valid JSON`) is withheld (`None`) when the source holds anything the redactor would
/// mask, since a quoted span may cut a secret short of what the redactor recognises.
pub fn printable_parse_error(text: &str) -> Option<String> {
    let message = parse_error(text)?;
    let quotes_source = message.ends_with("is not valid JSON");
    if quotes_source && crate::filters::redact(text) != text {
        return None;
    }
    Some(message)
}

/// `mana internal v8-json`: one `{"text": …}` per line in, `{"error": message | null}` out
/// (contract `benchmarks/native/v8-json-parity.mjs`).
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use crate::js_json::{self, JsValue};
    use std::io::{BufRead, Write};
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let request = js_json::parse(&line?)?;
        let answer = match request.get("text") {
            Some(JsValue::String(text)) => match parse_error(text) {
                Some(message) => JsValue::String(message),
                None => JsValue::Null,
            },
            _ => return Err("expected {\"text\": string}".into()),
        };
        let reply = JsValue::Object(vec![("error".to_owned(), answer)]);
        writeln!(out, "{}", js_json::stringify(&reply, ""))?;
    }
    out.flush()?;
    Ok(())
}
