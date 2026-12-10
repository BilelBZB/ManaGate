//! Token count probe for differential checks: one JSON string per stdin line, prints
//! `<mana_core::tokens> <full o200k encoder>` per line (prebuilt feature).
use std::io::{BufRead, Write};

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line.expect("stdin");
        let text: String = serde_json::from_str(&line).expect("one JSON string per line");
        #[cfg(feature = "prebuilt")]
        let full = bpe_openai::o200k_base().count(text.as_str());
        #[cfg(not(feature = "prebuilt"))]
        let full = 0usize;
        writeln!(out, "{} {}", mana_core::tokens(&text), full).unwrap();
    }
}
