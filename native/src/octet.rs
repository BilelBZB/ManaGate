//! Carry undecodable bytes through the text redactor without interpreting them as a secret boundary.
//! Surviving markers decode to the original bytes. Genuine private-use characters are escaped.
use std::io::{self, Write};

const BASE: u32 = 0xE000;
const ESC: char = '\u{E100}';
fn marked(c: char) -> bool {
    (BASE..=ESC as u32).contains(&(c as u32))
}

fn append_valid(text: &str, pending: &mut String) {
    if !text.contains(marked) {
        pending.push_str(text);
        return;
    }
    for c in text.chars() {
        if marked(c) {
            pending.push(ESC);
        }
        pending.push(c);
    }
}
pub fn append(input: &[u8], final_chunk: bool, pending: &mut String) -> usize {
    let mut i = 0;
    while i < input.len() {
        match std::str::from_utf8(&input[i..]) {
            Ok(valid) => {
                append_valid(valid, pending);
                return input.len();
            }
            Err(error) => {
                let end = i + error.valid_up_to();
                append_valid(std::str::from_utf8(&input[i..end]).unwrap(), pending);
                i = end;
                let invalid = match error.error_len() {
                    Some(len) => len,
                    None if final_chunk => input.len() - i,
                    None => return i,
                };
                for &byte in &input[i..i + invalid] {
                    pending.push(char::from_u32(BASE + u32::from(byte)).unwrap());
                }
                i += invalid;
            }
        }
    }
    i
}

/// Decode like Node's `StringDecoder("utf8")` (WHATWG): each maximal invalid subpart becomes one
/// U+FFFD, and an incomplete sequence at the end of the stream becomes one U+FFFD. Valid text is
/// appended as is (no private-use escaping: nothing is restored afterwards). Returns how many
/// bytes were consumed; an incomplete tail of a non-final chunk is left for the next one.
pub fn append_lossy(input: &[u8], final_chunk: bool, pending: &mut String) -> usize {
    let mut i = 0;
    while i < input.len() {
        match std::str::from_utf8(&input[i..]) {
            Ok(valid) => {
                pending.push_str(valid);
                return input.len();
            }
            Err(error) => {
                let end = i + error.valid_up_to();
                pending.push_str(std::str::from_utf8(&input[i..end]).unwrap());
                i = end;
                match error.error_len() {
                    Some(len) => {
                        pending.push('\u{FFFD}');
                        i += len;
                    }
                    None if final_chunk => {
                        pending.push('\u{FFFD}');
                        return input.len();
                    }
                    None => return i,
                }
            }
        }
    }
    i
}

pub struct Decode<W> {
    output: W,
    escaped: bool,
}
impl<W: Write> Decode<W> {
    pub fn new(output: W) -> Self {
        Self {
            output,
            escaped: false,
        }
    }
}
impl<W: Write> Write for Decode<W> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let text = std::str::from_utf8(data).map_err(io::Error::other)?;
        if !self.escaped && !text.contains(marked) {
            self.output.write_all(data)?;
            return Ok(data.len());
        }
        let mut start = 0;
        for (i, c) in text.char_indices() {
            if self.escaped {
                self.escaped = false;
            } else if marked(c) {
                self.output.write_all(&data[start..i])?;
                if c == ESC {
                    self.escaped = true;
                } else {
                    self.output.write_all(&[(c as u32 - BASE) as u8])?;
                }
                start = i + c.len_utf8();
            }
        }
        self.output.write_all(&data[start..])?;
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.output.flush()
    }
}
