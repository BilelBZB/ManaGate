//! Single-pass redaction for the laboratory CLI. A capture can switch to original streams
//! once its evidence budget is exhausted. No process is replayed.
use crate::filters::redact;
use regex::Regex;
use std::io::{self, Read, Write};
use std::sync::LazyLock;
const WINDOW: usize = 64 * 1024;
static BEGIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----").unwrap());
static END: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-----END (RSA |EC |OPENSSH )?PRIVATE KEY-----").unwrap());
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
            if let Some(m) = END.find(buf) {
                buf.drain(..m.end());
                *state = State::Text;
                continue;
            }
            if buf.len() > 128 {
                buf.drain(..boundary(buf, buf.len() - 128));
            }
            return Ok(());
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
        if let Some(m) = BEGIN.find(buf) {
            out.write_all(redact(&buf[..m.start()]).as_bytes())?;
            out.write_all(b"[REDACTED PRIVATE KEY]")?;
            buf.drain(..m.end());
            *state = State::Pem;
            continue;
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
