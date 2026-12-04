//! Pure observations over stdio. The persistent worker accepts data and cannot launch a command.
use std::io::{self, BufRead, Read, Write};
const LIMIT: usize = 8 * 1024 * 1024;
type Error = Box<dyn std::error::Error>;
fn render(op: &str, data: &[u8]) -> Result<serde_json::Value, Error> {
    match op {
        "maven-xml" => crate::maven::xml::from_bytes(data),
        "maven-render" => crate::maven::from_bytes(data),
        "age-preview" => crate::cascade::from_bytes(data),
        "dev-render" => crate::developer::from_bytes(data),
        "liquibase-render" => crate::liquibase::from_bytes(data),
        _ => Err("unknown renderer".into()),
    }
}
pub fn run(op: &str) -> Result<(), Error> {
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    let mut bytes = Vec::new();
    if op != "render-stream" && op != "maven-stream" {
        input.take(LIMIT as u64 + 1).read_to_end(&mut bytes)?;
        if bytes.len() > LIMIT {
            return Err("observation exceeds budget".into());
        }
        serde_json::to_writer(&mut out, &render(op, &bytes)?)?;
        return Ok(());
    }
    loop {
        bytes.clear();
        if (&mut input)
            .take((LIMIT + 32) as u64)
            .read_until(b'\n', &mut bytes)?
            == 0
        {
            break;
        }
        if bytes.pop() != Some(b'\n') {
            return Err("invalid or oversized render frame".into());
        }
        let result = bytes
            .iter()
            .position(|b| *b == b'\t')
            .and_then(|i| {
                let payload = &bytes[i + 1..];
                if payload.len() > LIMIT {
                    return None;
                }
                let name = std::str::from_utf8(&bytes[..i]).ok()?;
                if op == "maven-stream" {
                    return match name {
                        "inventory" if payload == b"{}" => crate::maven::collect::snapshot().ok(),
                        "maven-render" => crate::maven::from_bytes(payload).ok(),
                        _ => None,
                    };
                }
                render(name, payload).ok()
            })
            .unwrap_or_else(|| serde_json::json!({"error":"invalid observation"}));
        serde_json::to_writer(&mut out, &result)?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}
