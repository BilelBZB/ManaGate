//! Single-pass redaction for the laboratory CLI. A capture can switch to original streams
//! once its evidence budget is exhausted. No process is replayed.
//! A BEGIN marker opens the private-key state only when the next line looks like a key body,
//! so an error message that quotes the marker keeps the rest of its output.
use crate::filters::redact;
use regex::Regex;
use std::io::{self, Read, Write};
use std::sync::LazyLock;
const WINDOW: usize = 64 * 1024;
/// BEGIN marker ending its line (plain, RSA, EC, OPENSSH, DSA, ENCRYPTED, PGP … PRIVATE KEY [BLOCK]).
pub(crate) static BEGIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?m)-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[ \t]*\r?$").unwrap()
});
static END: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----").unwrap());
/// A PEM body line: base64 only, of any length (the parity contract includes a 780 000-character line).
static PEM_BODY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9+/=]*$").unwrap());
/// Headers that legacy encrypted PEM files place before the body.
static PEM_HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:Proc-Type|DEK-Info|Comment|Version):").unwrap());
/// An END marker is at most this long; a shorter unfinished line may still become one.
const PEM_END_MAX: usize = 128;

/// Whether the BEGIN marker ending at `end` opens a real key, judged on the next line.
/// `None` asks for more input. Same rule as the TypeScript `opensPrivateKey`.
pub(crate) fn opens_private_key(buf: &str, end: usize, done: bool) -> Option<bool> {
    let rest = &buf[end..];
    let rest = rest
        .strip_prefix("\r\n")
        .or_else(|| rest.strip_prefix('\n'))
        .unwrap_or(rest);
    match rest.find('\n') {
        None if !done => {
            let partial = rest.trim();
            if partial.len() >= 64 && PEM_BODY.is_match(partial) {
                return Some(true);
            }
            (rest.len() > PEM_END_MAX && !PEM_BODY.is_match(partial)).then_some(false)
        }
        None => Some(PEM_BODY.is_match(rest.trim())),
        Some(nl) => {
            let line = rest[..nl].trim();
            Some(
                (line.len() >= 16 && PEM_BODY.is_match(line))
                    || PEM_HEADER.is_match(line)
                    || END.is_match(line),
            )
        }
    }
}

/// Complete-text form of the private-key rule, for `filters::redact`.
///
/// Replaces every key that actually opens (judged on its next line) by the marker, discarding body
/// lines until END or the first line that cannot belong to a key. A marker quoted in a diagnostic,
/// and every line after a key, are kept: nothing is truncated from the marker onwards any more.
pub(crate) fn redact_private_keys(text: &str) -> String {
    // Cheap prefilter, kept here so no other module needs to know how a key is spelled.
    if !text.contains("-----BEGIN") {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    'scan: loop {
        for m in BEGIN.find_iter(rest) {
            if opens_private_key(rest, m.end(), true) != Some(true) {
                continue;
            }
            out.push_str(&rest[..m.start()]);
            out.push_str("[REDACTED PRIVATE KEY]");
            let mut body = &rest[m.end()..];
            loop {
                let nl = body.find('\n');
                let raw = &body[..nl.unwrap_or(body.len())];
                if let Some(end) = END.find(raw) {
                    rest = &body[end.end()..];
                    continue 'scan;
                }
                let line = raw.trim();
                match nl {
                    Some(i) if PEM_BODY.is_match(line) || PEM_HEADER.is_match(line) => {
                        body = &body[i + 1..]
                    }
                    None if PEM_BODY.is_match(line) => return out,
                    _ => {
                        out.push('\n');
                        rest = body;
                        continue 'scan;
                    }
                }
            }
        }
        out.push_str(rest);
        return out;
    }
}

/// Discard key lines until END. `Ok(false)` asks for more input. A line that cannot belong to a key
/// ends the state without an END marker, after a line break.
fn consume_pem(
    buf: &mut String,
    state: &mut State,
    done: bool,
    out: &mut impl Write,
) -> io::Result<bool> {
    loop {
        let nl = buf.find('\n');
        let raw = &buf[..nl.unwrap_or(buf.len())];
        if let Some(m) = END.find(raw) {
            let end = m.end();
            buf.drain(..end);
            *state = State::Text;
            return Ok(true);
        }
        let line = raw.trim();
        match nl {
            None => {
                if !done && line.len() <= PEM_END_MAX {
                    return Ok(false);
                }
                if PEM_BODY.is_match(line) {
                    buf.clear();
                    return Ok(false);
                }
            }
            Some(i) => {
                if PEM_BODY.is_match(line) || PEM_HEADER.is_match(line) {
                    buf.drain(..=i);
                    continue;
                }
            }
        }
        out.write_all(b"\n")?;
        *state = State::Text;
        return Ok(true);
    }
}
static PENDING: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(\bBearer\s+|(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]\s*)$",
    )
    .unwrap()
});
static FIELD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)AKIA[0-9A-Z]{16}|(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]|\b(gh[pousr]_[A-Za-z0-9_]{20}|sk-(ant-)?[A-Za-z0-9_-]{20}|eyJ[A-Za-z0-9_-]{10})|://").unwrap()
});
#[derive(Clone, Copy, PartialEq)]
enum State {
    Text,
    Pem,
    Label,
    Bearer,
    Value,
    Credential,
    Authority,
}
fn boundary(s: &str, mut i: usize) -> usize {
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn drain(buf: &mut String, state: &mut State, done: bool, out: &mut impl Write) -> io::Result<()> {
    while !buf.is_empty() {
        if *state == State::Pem {
            if !consume_pem(buf, state, done, out)? {
                return Ok(());
            }
            continue;
        }
        if *state == State::Label || *state == State::Bearer {
            let end = buf.len() - buf.trim_start().len();
            out.write_all(&buf.as_bytes()[..end])?;
            buf.drain(..end);
            if buf.is_empty() {
                return Ok(());
            }
            if *state == State::Label && buf.starts_with('&') {
                *state = State::Text;
                continue;
            }
            out.write_all(b"[REDACTED]")?;
            *state = if *state == State::Label {
                State::Value
            } else {
                State::Credential
            };
        }
        if *state != State::Text {
            let end = buf.find(|c: char| match *state {
                State::Value => c.is_whitespace() || c == '&',
                State::Authority => c.is_whitespace() || c == '@' || c == '/',
                _ => !(c.is_ascii_alphanumeric() || "._~+/=-".contains(c)),
            });
            if let Some(i) = end {
                buf.drain(..i);
                *state = State::Text;
                continue;
            }
            buf.clear();
            return Ok(());
        }
        let mut opened = None;
        let mut waiting = false;
        for m in BEGIN.find_iter(buf) {
            match opens_private_key(buf, m.end(), done) {
                None => {
                    waiting = true;
                    break;
                }
                Some(false) => continue,
                Some(true) => {
                    opened = Some((m.start(), m.end()));
                    break;
                }
            }
        }
        if let Some((start, end)) = opened {
            out.write_all(redact(&buf[..start]).as_bytes())?;
            out.write_all(b"[REDACTED PRIVATE KEY]")?;
            buf.drain(..end);
            *state = State::Pem;
            continue;
        }
        // Hold the undecided marker until its next line arrives, unless the window is already full.
        if waiting && buf.len() <= 2 * WINDOW {
            return Ok(());
        }
        if done {
            out.write_all(redact(buf).as_bytes())?;
            buf.clear();
            return Ok(());
        }
        if buf.len() <= WINDOW {
            return Ok(());
        }
        let edge = boundary(buf, buf.len() - WINDOW);
        let prefix = &buf[..edge];
        let mut cut = prefix.rfind('\n').map(|i| i + 1).unwrap_or(0);
        if cut == 0 {
            if buf.len() <= 2 * WINDOW {
                return Ok(());
            }
            cut = prefix
                .char_indices()
                .filter(|(_, c)| c.is_whitespace())
                .last()
                .map(|(i, c)| i + c.len_utf8())
                .unwrap_or(0);
        }
        if cut > 0 {
            let text = &buf[..cut];
            if let Some(m) = PENDING.find(text) {
                out.write_all(redact(&text[..m.start()]).as_bytes())?;
                out.write_all(m.as_str().as_bytes())?;
                *state = if m.as_str().to_lowercase().starts_with("bearer") {
                    State::Bearer
                } else {
                    State::Label
                };
            } else {
                out.write_all(redact(text).as_bytes())?;
            }
            buf.drain(..cut);
            continue;
        }
        if let Some(m) = FIELD.find(buf).filter(|m| m.start() < edge) {
            out.write_all(redact(&buf[..m.start()]).as_bytes())?;
            let value = m.as_str();
            if value.starts_with("AKIA") && value.len() == 20 {
                out.write_all(b"[REDACTED]")?;
            } else if value == "://" {
                out.write_all(b"://[REDACTED]")?;
                *state = State::Authority;
            } else if value.ends_with('=') || value.ends_with(':') {
                out.write_all(value.as_bytes())?;
                *state = State::Label;
            } else {
                out.write_all(b"[REDACTED]")?;
                *state = State::Credential;
            }
            buf.drain(..m.end());
            continue;
        }
        let cut = boundary(buf, edge - 64);
        out.write_all(redact(&buf[..cut]).as_bytes())?;
        buf.drain(..cut);
    }
    Ok(())
}
pub fn copy(mut input: impl Read, target: impl Write) -> io::Result<()> {
    copy_masked(&mut input, target)
        .map_err(|error| io::Error::new(error.kind(), "output redaction failed"))
}

/// Redact a stream decoded as text, as the TypeScript `StreamingRedactor` does for `mana run`
/// evidence (`StringDecoder("utf8")`): invalid UTF-8 is written as U+FFFD, sequences split across
/// reads are joined first. Unlike [`copy`], the original bytes of invalid sequences are not kept.
pub fn copy_text(input: impl Read, target: impl Write) -> io::Result<()> {
    match crate::console_text::active_code_page() {
        Some(cp) => copy_text_code_page(input, target, cp),
        None => copy_text_utf8(input, target),
    }
}

/// [`copy_text`] when a console code page is active ([`crate::console_text`]): each complete
/// line is kept as is when it is valid UTF-8 and decoded with `cp` otherwise, then redacted by
/// the same state machine. Lines never split a UTF-8 sequence (`\n` is ASCII), so valid UTF-8
/// output is written exactly as by [`copy_text_utf8`].
pub fn copy_text_code_page(
    mut input: impl Read,
    mut target: impl Write,
    cp: u32,
) -> io::Result<()> {
    let mut chunk = [0; 16384];
    let mut line: Vec<u8> = Vec::new();
    let mut pending = String::new();
    let mut state = State::Text;
    let result = (|| {
        loop {
            let n = input.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            let mut rest = &chunk[..n];
            while let Some(end) = rest.iter().position(|b| *b == b'\n') {
                line.extend_from_slice(&rest[..=end]);
                pending.push_str(&crate::console_text::decode_line(&line, cp));
                line.clear();
                rest = &rest[end + 1..];
            }
            line.extend_from_slice(rest);
            drain(&mut pending, &mut state, false, &mut target)?;
        }
        if !line.is_empty() {
            pending.push_str(&crate::console_text::decode_line(&line, cp));
        }
        drain(&mut pending, &mut state, true, &mut target)?;
        target.flush()
    })();
    result.map_err(|error| io::Error::new(error.kind(), "output redaction failed"))
}

fn copy_text_utf8(mut input: impl Read, mut target: impl Write) -> io::Result<()> {
    let mut chunk = [0; 16384];
    let mut fragment = Vec::with_capacity(chunk.len() + 4);
    let mut pending = String::new();
    let mut state = State::Text;
    let result = (|| {
        loop {
            let n = input.read(&mut chunk)?;
            if n == 0 {
                break;
            }
            fragment.extend_from_slice(&chunk[..n]);
            let good = crate::octet::append_lossy(&fragment, false, &mut pending);
            fragment.drain(..good);
            drain(&mut pending, &mut state, false, &mut target)?;
        }
        crate::octet::append_lossy(&fragment, true, &mut pending);
        drain(&mut pending, &mut state, true, &mut target)?;
        target.flush()
    })();
    result.map_err(|error| io::Error::new(error.kind(), "output redaction failed"))
}

fn copy_masked(mut input: impl Read, target: impl Write) -> io::Result<()> {
    let mut out = crate::octet::Decode::new(target);
    let mut chunk = [0; 16384];
    let mut fragment = Vec::with_capacity(chunk.len() + 4);
    let mut pending = String::new();
    let mut state = State::Text;
    loop {
        let n = input.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        fragment.extend_from_slice(&chunk[..n]);
        let good = crate::octet::append(&fragment, false, &mut pending);
        fragment.drain(..good);
        drain(&mut pending, &mut state, false, &mut out)?;
    }
    crate::octet::append(&fragment, true, &mut pending);
    drain(&mut pending, &mut state, true, &mut out)?;
    out.flush()
}
/// Buffer at most the approved proof size; overflow switches the CLI stream to a redacted identity.
pub struct Capture<W> {
    pub bytes: Vec<u8>,
    pub streamed: bool,
    limit: usize,
    target: W,
}
impl<W: Write> Capture<W> {
    pub fn finish(mut self) -> io::Result<(String, bool)> {
        match String::from_utf8(self.bytes) {
            Ok(text) => Ok((text, self.streamed)),
            Err(binary) => {
                self.target.write_all(binary.as_bytes())?;
                Ok((String::new(), true))
            }
        }
    }
    pub fn new(target: W, limit: usize) -> Self {
        Self {
            bytes: Vec::new(),
            streamed: false,
            limit,
            target,
        }
    }
}
impl<W: Write> Write for Capture<W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if !self.streamed && self.bytes.len() + data.len() <= self.limit {
            self.bytes.extend(data);
            return Ok(data.len());
        }
        if !self.streamed {
            self.target.write_all(&self.bytes)?;
            self.bytes.clear();
            self.streamed = true;
        }
        self.target.write_all(data)?;
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.target.flush()
    }
}

pub struct Tee<'a, W> {
    pub output: &'a mut W,
    pub evidence: Option<&'a mut crate::proof::Channel>,
}
impl<W: Write> Write for Tee<'_, W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let n = self.output.write(data)?;
        if let Some(channel) = self.evidence.as_mut() {
            channel.record(&data[..n]);
        }
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.output.flush()
    }
}

#[cfg(test)]
mod pem_tests {
    use super::*;

    #[test]
    fn redaction_io_failure_never_exports_the_input_or_error_payload() {
        struct Broken(bool);
        impl Read for Broken {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                let text = b"password=synthetic-f14-marker";
                if self.0 {
                    return Err(io::Error::other("synthetic-f14-marker"));
                }
                self.0 = true;
                buf[..text.len()].copy_from_slice(text);
                Ok(text.len())
            }
        }
        let mut output = Vec::new();
        let err = copy(Broken(false), &mut output).unwrap_err();
        assert!(!err.to_string().contains("synthetic-f14-marker"));
        assert!(!String::from_utf8_lossy(&output).contains("synthetic-f14-marker"));
    }

    /// Feed `text` through `copy` in fixed-size reads, as a pipe would deliver it.
    fn run(text: &str, size: usize) -> String {
        struct Chunked<'a> {
            data: &'a [u8],
            size: usize,
        }
        impl Read for Chunked<'_> {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                let n = self.size.min(buf.len()).min(self.data.len());
                buf[..n].copy_from_slice(&self.data[..n]);
                self.data = &self.data[n..];
                Ok(n)
            }
        }
        let mut out = Vec::new();
        copy(
            Chunked {
                data: text.as_bytes(),
                size,
            },
            &mut out,
        )
        .unwrap();
        String::from_utf8(out).unwrap()
    }
    const BODY: &str = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\nqWZ2c3VwZXJzZWNyZXRrZXltYXRlcmlhbA==\n";

    #[test]
    fn quoted_marker_keeps_the_following_output() {
        let mut log = String::from(
            "ERROR Invalid key: expected a PEM block starting with -----BEGIN PRIVATE KEY-----\n",
        );
        for i in 0..50 {
            log.push_str(&format!("ERROR cause detail {i}\n"));
        }
        log.push_str(
            "BUILD FAILURE: Caused by: java.security.InvalidKeyException: bad key length\n",
        );
        for size in [1, 7, 4096] {
            assert_eq!(run(&log, size), log, "chunk {size}");
        }
        assert_eq!(redact_private_keys(&log), log);
    }

    #[test]
    fn keys_of_every_flavour_are_redacted_across_chunks() {
        for kind in ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED ", "DSA "] {
            let key = format!(
                "before\n-----BEGIN {kind}PRIVATE KEY-----\n{BODY}-----END {kind}PRIVATE KEY-----\nafter\n"
            );
            for size in [1, 5, 64, 100_000] {
                assert_eq!(
                    run(&key, size),
                    "before\n[REDACTED PRIVATE KEY]\nafter\n",
                    "{kind} {size}"
                );
            }
        }
    }

    #[test]
    fn a_marker_in_mid_line_opens_the_key_and_keeps_its_prefix() {
        let key = format!(
            "ssl error: -----BEGIN PRIVATE KEY-----\n{BODY}-----END PRIVATE KEY-----\ndone\n"
        );
        assert_eq!(run(&key, 7), "ssl error: [REDACTED PRIVATE KEY]\ndone\n");
    }

    #[test]
    fn unterminated_indented_and_giant_keys_stay_redacted() {
        assert_eq!(
            run("-----BEGIN PRIVATE KEY-----\nabc", 7),
            "[REDACTED PRIVATE KEY]"
        );
        let giant = format!(
            "p\n-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----\nz",
            "q".repeat(780_000)
        );
        assert_eq!(run(&giant, 65_536), "p\n[REDACTED PRIVATE KEY]\nz");
        assert!(!run(&giant, 65_536).contains("qqqq"));
        let yaml = format!(
            "key: |\n    -----BEGIN PRIVATE KEY-----\n    {}\n    -----END PRIVATE KEY-----\nnext: 1\n",
            BODY.trim_end().replace('\n', "\n    ")
        );
        let out = run(&yaml, 7);
        assert!(
            !out.contains("MIIEvQIBADAN") && out.ends_with("next: 1\n"),
            "{out}"
        );
    }

    #[test]
    fn a_key_interrupted_by_prose_keeps_the_diagnostic_after_it() {
        let prose =
            format!("-----BEGIN PRIVATE KEY-----\n{BODY}Caused by: java.io.EOFException\nend\n");
        for size in [7, 4096] {
            let out = run(&prose, size);
            assert!(!out.contains("MIIEvQIBADAN"), "{out}");
            assert!(
                out.ends_with("\nCaused by: java.io.EOFException\nend\n"),
                "{out}"
            );
        }
        assert!(redact_private_keys(&prose).ends_with("\nCaused by: java.io.EOFException\nend\n"));
    }

    #[test]
    fn the_policy_tokens_are_redacted_in_the_same_stream() {
        let log = "line one\nAuthorization: Basic YXBwOlN1cDNyUzNjcmV0IQ==\nSLACK=xoxb-123456789012-123456789012-AbCdEfGhIjKl\nkey=AIzaSyA1234567890abcdefghijklmnopqrstuv\n{\"password\":\"zz top\"}\nlast\n";
        for size in [1, 3, 64] {
            let out = run(log, size);
            assert!(!out.contains("YXBwOlN1"), "basic {size} {out}");
            assert!(!out.contains("AbCdEfGhIjKl"), "slack {size} {out}");
            assert!(!out.contains("AIzaSyA1234567890"), "google {size} {out}");
            assert!(
                out.starts_with("line one\n") && out.ends_with("\nlast\n"),
                "{out}"
            );
        }
    }
}

#[cfg(test)]
mod text_tests {
    use super::{copy_text_code_page, copy_text_utf8};

    #[test]
    fn code_page_lines_are_decoded_utf8_kept_and_still_redacted() {
        let mut out = Vec::new();
        let mut input = b"Acc\x8as refus\x82.\r\n".to_vec();
        input.extend_from_slice("d\u{e9}j\u{e0} UTF-8\n".as_bytes());
        input.extend_from_slice(b"token=ghp_0123456789abcdefghijklmnopqrstuvwxyzAB\n");
        input.extend_from_slice(b"no newline \x82");
        copy_text_code_page(&input[..], &mut out, 850).unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(
            text.starts_with("Acc\u{e8}s refus\u{e9}.\r\nd\u{e9}j\u{e0} UTF-8\n"),
            "{text}"
        );
        assert!(
            !text.contains("ghp_0123456789"),
            "redaction still applies: {text}"
        );
        assert!(text.ends_with("no newline \u{e9}"), "{text}");
        // Valid UTF-8 output is byte-identical to the UTF-8 path.
        let utf8 = "ligne \u{e9}\npas de fin \u{2713}".as_bytes();
        let (mut a, mut b) = (Vec::new(), Vec::new());
        copy_text_code_page(utf8, &mut a, 850).unwrap();
        copy_text_utf8(utf8, &mut b).unwrap();
        assert_eq!(a, b);
    }

    /// Invalid UTF-8 bytes become U+FFFD exactly as Node's `StringDecoder` writes
    /// them, including sequences split across reads and an incomplete tail.
    #[test]
    fn invalid_utf8_like_string_decoder() {
        struct Trickle<'a>(&'a [u8]);
        impl std::io::Read for Trickle<'_> {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                let n = self.0.len().min(1).min(buf.len());
                buf[..n].copy_from_slice(&self.0[..n]);
                self.0 = &self.0[n..];
                Ok(n)
            }
        }
        for (input, want) in [
            (&b"\x82\r\n"[..], "\u{FFFD}\r\n"),
            (b"caf\xc3\xa9 \xe2\x82\xac\n", "caf\u{e9} \u{20ac}\n"),
            (b"\xe2\x82A\xf0\x9f", "\u{FFFD}A\u{FFFD}"),
            (
                b"\xed\xa0\x80x\xc0\xff",
                "\u{FFFD}\u{FFFD}\u{FFFD}x\u{FFFD}\u{FFFD}",
            ),
            (b"\xee\x80\x80", "\u{E000}"),
        ] {
            let mut out = Vec::new();
            // Select the UTF-8 branch explicitly, independent of console or process settings.
            copy_text_utf8(Trickle(input), &mut out).unwrap();
            assert_eq!(String::from_utf8(out).unwrap(), want, "{input:?}");
            assert_eq!(String::from_utf8_lossy(input), want);
        }
        // Byte-preserving path, unchanged for the other Rust routes.
        let mut kept = Vec::new();
        super::copy(&b"\x82\r\n"[..], &mut kept).unwrap();
        assert_eq!(kept, b"\x82\r\n");
    }
}
