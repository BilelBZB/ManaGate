//! Restricted experiment, never installed as an agent tool. Argv stays separate, with no shell.
use crate::{explore, filters, lifecycle, proof, stream};
use regex::Regex;
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::LazyLock;
type Error = Box<dyn std::error::Error>;
const LIMIT: usize = 512 * 1024;
pub fn recover(root: &Path, id: &str, stream: &str) -> Result<String, Error> {
    let mut text = String::new();
    proof::verified(root, id, stream)?
        .take((LIMIT + 1) as u64)
        .read_to_string(&mut text)?;
    if text.len() > LIMIT {
        return Err("preview exceeds memory budget; use recall".into());
    }
    Ok(text)
}
fn status_body(raw: &str) -> Option<String> {
    let lines = raw.split('\n').collect::<Vec<_>>();
    let start = lines.iter().position(|l| *l == "Untracked files:")?;
    let first = (start + 1..lines.len()).find(|&i| lines[i].starts_with('\t'))?;
    if lines[start + 1..first]
        .iter()
        .any(|l| !l.trim().is_empty() && !l.trim_start().starts_with('('))
    {
        return None;
    }
    let n = lines[first..]
        .iter()
        .take_while(|l| l.starts_with('\t'))
        .count();
    if n < 4 {
        return None;
    }
    let header = format!("Untracked files ({n}; first and last shown):");
    Some(
        [
            &lines[..start],
            &[header.as_str(), lines[first], lines[first + n - 1]],
            &lines[first + n..],
        ]
        .concat()
        .join("\n"),
    )
}
static HUNK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@").unwrap());
static CRITICAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(conflict|warning|error|fatal|fixes|reverts|breaking change|sqlstate)\b")
        .unwrap()
});
fn diff(raw: &str) -> Option<String> {
    let lines = raw.split('\n').collect::<Vec<_>>();
    let mut out = Vec::new();
    let (mut i, mut old, mut new) = (0, 0usize, 0usize);
    let mut hunk = false;
    let mut folded = false;
    while i < lines.len() {
        let line = lines[i];
        if let Some(cap) = HUNK.captures(line) {
            old = cap[1].parse().ok()?;
            new = cap[2].parse().ok()?;
            hunk = true;
        } else if line.starts_with("diff ") || line.starts_with("@@@") {
            hunk = false;
        } else if hunk && line.starts_with(' ') {
            let n = lines[i..].iter().take_while(|l| l.starts_with(' ')).count();
            if n > 3 && !lines[i..i + n].iter().any(|l| CRITICAL.is_match(l)) {
                out.push(line.to_string());
                out.push(format!(
                    "[context {} lines old {} new {}; raw {}..{}]",
                    n - 2,
                    old + 1,
                    new + 1,
                    i + 2,
                    i + n - 1
                ));
                out.push(lines[i + n - 1].to_string());
                folded = true;
            } else {
                out.extend(lines[i..i + n].iter().map(|l| l.to_string()));
            }
            i += n;
            old += n;
            new += n;
            continue;
        } else if hunk && line.starts_with('+') {
            new += 1;
        } else if hunk && line.starts_with('-') {
            old += 1;
        }
        out.push(line.to_string());
        i += 1;
    }
    folded.then(|| out.join("\n"))
}
#[derive(serde::Serialize)]
pub struct Observation {
    pub stdout: String,
    pub stderr: String,
    pub exit: i32,
}
fn collect(
    input: impl Read,
    target: impl Write,
    limit: usize,
    evidence: Option<&mut proof::Channel>,
) -> io::Result<(String, bool)> {
    let mut buffer = stream::Capture::new(target, limit);
    let mut tee = stream::Tee {
        output: &mut buffer,
        evidence,
    };
    stream::copy(input, &mut tee)?;
    Ok((
        String::from_utf8(buffer.bytes).map_err(|_| io::Error::other("invalid UTF-8"))?,
        buffer.streamed,
    ))
}
pub fn run(
    args: &[String],
    count: impl Fn(&str) -> usize,
    cli: bool,
) -> Result<Observation, Error> {
    let [policy, command, sub, extra @ ..] = args else {
        return Err("expected capture memory|auto|store COMMAND ARGS".into());
    };
    let search = matches!(command.as_str(), "rg" | "grep")
        && sub == "-nH"
        && matches!(extra, [literal, sep, _, path] if literal == "-F" && sep == "--" && !path.is_empty());
    let git = command == "git"
        && match sub.as_str() {
            "diff" | "status" => extra.is_empty(),
            "log" => {
                extra.is_empty()
                    || matches!(extra,[n] if n.strip_prefix("--max-count=").is_some_and(|v| !v.is_empty() && v.bytes().all(|c| c.is_ascii_digit())))
            }
            "ls-tree" => {
                matches!(extra,[rev] if rev == "HEAD")
                    || matches!(extra,[opt, rev] if opt == "-r" && rev == "HEAD")
            }
            _ => false,
        };
    let profile =
        if ["make", "gcc"].contains(&command.as_str()) && sub == "--version" && extra.is_empty() {
            filters::route(command, std::slice::from_ref(sub))
        } else {
            None
        };
    if (!git && !search && profile.is_none())
        || !matches!(policy.as_str(), "memory" | "auto" | "store")
    {
        return Err("unsupported native laboratory command".into());
    }
    let session = proof::session()?;
    let root = std::env::var_os("MANA_HOME");
    let id = proof::id();
    let open = || {
        root.as_ref()
            .and_then(|r| proof::Pending::open(Path::new(r), &session, &id).ok())
    };
    let deadline = lifecycle::deadline()?;
    let mut launch = Command::new(command);
    launch.args(&args[2..]).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = lifecycle::spawn(launch)?;
    let out = child.stdout().take().unwrap();
    let err = child.stderr().take().unwrap();
    let explicit = if policy == "store" { open() } else { None };
    let (ticket, mut left, mut right) = match explicit {
        Some((t, a, b)) => (Some(t), Some(a), Some(b)),
        None => (None, None, None),
    };
    let limit = if cli && policy == "memory" { 0 } else { LIMIT };
    let (sent, closed) = std::sync::mpsc::channel();
    let (a, b, exit) = std::thread::scope(|scope| {
        let a = scope.spawn(|| {
            let result = if cli {
                collect(out, io::stdout().lock(), limit, left.as_mut())
            } else {
                collect(out, io::sink(), limit, left.as_mut())
            };
            let _ = sent.send(());
            result
        });
        let b = scope.spawn(|| {
            let result = if cli {
                collect(err, io::stderr().lock(), limit, right.as_mut())
            } else {
                collect(err, io::sink(), limit, right.as_mut())
            };
            let _ = sent.send(());
            result
        });
        let exit = lifecycle::finish(child.as_mut(), closed, deadline);
        (a.join().unwrap(), b.join().unwrap(), exit)
    });
    let (out, streamed_out) = a?;
    let (err, streamed_err) = b?;
    let completion = exit?;
    let status = completion.status;
    #[cfg(unix)]
    let code = {
        use std::os::unix::process::ExitStatusExt;
        status
            .code()
            .unwrap_or_else(|| 128 + status.signal().unwrap_or(1))
    };
    #[cfg(not(unix))]
    let code = status.code().unwrap_or(1);
    let code = completion.interrupted.unwrap_or(code);
    let mut committed = match (ticket, left, right) {
        (Some(t), Some(a), Some(b)) => t.commit(a, b, code, completion.interrupted, command, &args[2..]).is_ok(),
        _ => false,
    };
    if streamed_out || streamed_err {
        if !cli {
            return Err("batch observation exceeds budget; request original CLI streams".into());
        }
        return Ok(Observation {
            stdout: out,
            stderr: err,
            exit: code,
        });
    }
    let can_reduce = policy != "memory"
        && root.is_some()
        && code == 0
        && err.is_empty()
        && (policy != "store" || committed);
    let body = if !can_reduce {
        None
    } else if let Some(name) = profile {
        filters::protected(&out, &filters::POLICY.profiles[name]).ok()
    } else if search {
        explore::search(&out)
    } else {
        match sub.as_str() {
            "status" => status_body(&out),
            "diff" => diff(&out),
            "log" => explore::log(&out),
            "ls-tree" => explore::tree(&out),
            _ => None,
        }
    };
    // Exact comparison includes the actual receipt. Avoid BPE entirely for identical/passthrough bodies.
    let candidate = body.filter(|s| s != &out).and_then(|body| {
        let family = command.to_uppercase();
        let packed = format!(
            "[{family}] process_status=PASS exit_code=0 timed_out=false\n{body}\nresult={id}\n"
        );
        (count(&packed) < count(&out)).then_some(packed)
    });
    if policy == "auto"
        && (candidate.is_some() || code != 0 || !err.is_empty() || CRITICAL.is_match(&out))
    {
        if let Some((t, mut a, mut b)) = open() {
            a.record(out.as_bytes());
            b.record(err.as_bytes());
            committed = t.commit(a, b, code, completion.interrupted, command, &args[2..]).is_ok();
        }
    }
    Ok(Observation {
        stdout: candidate.filter(|_| committed).unwrap_or(out),
        stderr: err,
        exit: code,
    })
}
