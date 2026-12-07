//! Shared argv-based capture. The platform launcher selects qualified Git memory routes.
use crate::{lifecycle, proof, registry, stream};
use std::io::{self, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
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
pub(crate) fn status_body(raw: &str) -> Option<String> {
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
#[derive(serde::Serialize)]
pub struct Observation {
    pub stdout: String,
    pub stderr: String,
    pub exit: i32,
}
use crate::reservation::{Overflow, Reservation};

pub(crate) struct Selection {
    pub text: String,
    pub raw: usize,
    pub sent: usize,
    pub envelope: usize,
}

fn collect(
    input: impl Read,
    target: impl Write,
    limit: usize,
    mut evidence: Option<proof::Channel>,
    spill: Option<(&Reservation<'_>, usize)>,
) -> io::Result<(String, bool, Option<proof::Channel>)> {
    let mut overflow = Overflow {
        output: target,
        reservation: spill,
        channel: None,
    };
    let mut buffer = stream::Capture::new(&mut overflow, limit);
    let mut tee = stream::Tee {
        output: &mut buffer,
        evidence: evidence.as_mut(),
    };
    stream::copy(input, &mut tee)?;
    let (text, streamed) = buffer.finish()?;
    Ok((text, streamed, evidence.or(overflow.channel)))
}
pub fn run(
    args: &[String],
    count: impl Fn(&str) -> usize,
    cli: bool,
) -> Result<Observation, Error> {
    let session = if args.first().is_some_and(|p| p != "memory") {
        proof::session()?
    } else {
        String::new()
    };
    let home = std::env::var_os("MANA_HOME");
    run_scoped(args, count, cli, home.as_deref().map(Path::new), &session)
}
pub fn run_scoped(
    args: &[String],
    count: impl Fn(&str) -> usize,
    cli: bool,
    root: Option<&Path>,
    session: &str,
) -> Result<Observation, Error> {
    run_with_deadline(args, count, cli, root, session, |deadline| deadline)
}

/// The laboratory can arm the test clock after its synthetic descendant announces itself.
/// All distributed callers retain the original absolute deadline established before spawn.
#[doc(hidden)]
pub fn run_with_deadline(
    args: &[String],
    count: impl Fn(&str) -> usize,
    cli: bool,
    root: Option<&Path>,
    session: &str,
    arm: impl FnOnce(std::time::Instant) -> std::time::Instant,
) -> Result<Observation, Error> {
    let started = time::OffsetDateTime::now_utc();
    let [policy, command, argv @ ..] = args else {
        return Err("expected capture mode, executable and arguments".into());
    };
    let route = registry::classify(command, argv).ok_or("unsupported native laboratory command")?;
    if !matches!(policy.as_str(), "memory" | "auto" | "store") {
        return Err("unsupported capture policy".into());
    }
    #[cfg(windows)]
    if matches!(route, registry::Route::Build) {
        return Err("Windows development shims require the TypeScript launcher".into());
    }
    let id = proof::id();
    let deadline = lifecycle::deadline()?;
    let reservation = Reservation::new(root, session, &id, deadline);
    let mut launch = Command::new(command);
    launch
        .args(&args[2..])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let spill = (policy == "auto").then_some(&reservation);
    let limit = if cli && policy == "memory" { 0 } else { LIMIT };
    let (a, b, completion) = lifecycle::capture_pipes(
        launch,
        || arm(deadline),
        |out| {
            let left = (policy == "store").then(|| reservation.take(0)).flatten();
            if cli {
                collect(out, io::stdout().lock(), limit, left, spill.map(|r| (r, 0)))
            } else {
                collect(out, io::sink(), limit, left, spill.map(|r| (r, 0)))
            }
        },
        |err| {
            let right = (policy == "store").then(|| reservation.take(1)).flatten();
            if cli {
                collect(
                    err,
                    io::stderr().lock(),
                    limit,
                    right,
                    spill.map(|r| (r, 1)),
                )
            } else {
                collect(err, io::sink(), limit, right, spill.map(|r| (r, 1)))
            }
        },
    )?;
    crate::trace::mark("wait-and-drain-end");
    let (out, streamed_out, mut left) = a?;
    let (err, streamed_err, mut right) = b?;
    let code = exit_code(&completion);
    // When just one channel spills, join the other channel from its complete memory buffer.
    if policy == "auto" && (streamed_out || streamed_err) {
        if !streamed_out {
            left = reservation.take(0);
            if let Some(ch) = left.as_mut() {
                ch.record(out.as_bytes());
            }
        }
        if !streamed_err {
            right = reservation.take(1);
            if let Some(ch) = right.as_mut() {
                ch.record(err.as_bytes());
            }
        }
    }
    let mut committed = match (reservation.ticket(), left, right) {
        (Some(t), Some(a), Some(b)) => t
            .commit(
                a,
                b,
                code,
                completion.interrupted,
                command,
                argv,
                started,
                None,
            )
            .is_ok(),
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
    crate::trace::mark("reduce-start");
    let body = can_reduce.then(|| registry::reduce(&route, &out)).flatten();
    crate::trace::mark("reduce-end");
    // Exact comparison includes the actual receipt. Avoid BPE entirely for identical/passthrough bodies.
    let candidate = body
        .filter(|s| {
            s != &out
                && (!matches!(
                    route,
                    registry::Route::Status
                        | registry::Route::Diff
                        | registry::Route::Profile(_)
                        | registry::Route::Postgres
                ) || out
                    .lines()
                    .filter(|l| registry::CRITICAL.is_match(l))
                    .all(|l| s.contains(l.trim())))
        })
        .and_then(|body| {
            let family = command.to_uppercase();
            let packed = format!(
                "[{family}] process_status=PASS exit_code=0 timed_out=false\n{body}\nresult={id}\n"
            );
            crate::trace::mark("bpe-start");
            let raw = count(&out);
            let sent = count(&packed);
            let selection = (sent < raw).then(|| Selection {
                text: packed,
                raw,
                sent,
                envelope: sent.saturating_sub(count(&body)),
            });
            crate::trace::mark("bpe-end");
            selection
        });
    if policy == "auto"
        && (candidate.is_some()
            || code != 0
            || !err.is_empty()
            || registry::CRITICAL.is_match(&out))
    {
        if let (Some(mut a), Some(mut b), Some(t)) = (
            reservation.take(0),
            reservation.take(1),
            reservation.ticket(),
        ) {
            crate::trace::mark("persist-start");
            a.record(out.as_bytes());
            b.record(err.as_bytes());
            committed = t
                .commit(
                    a,
                    b,
                    code,
                    completion.interrupted,
                    command,
                    argv,
                    started,
                    candidate.as_ref(),
                )
                .is_ok();
            crate::trace::mark("persist-end");
        }
    }
    Ok(Observation {
        stdout: candidate
            .filter(|_| committed)
            .map(|p| p.text)
            .unwrap_or(out),
        stderr: err,
        exit: code,
    })
}

/// Keep the same exit contract across specialized capture and final-stream shell capture.
fn exit_code(completion: &lifecycle::Completion) -> i32 {
    let status = &completion.status;
    #[cfg(unix)]
    let code = {
        use std::os::unix::process::ExitStatusExt;
        status
            .code()
            .unwrap_or_else(|| 128 + status.signal().unwrap_or(1))
    };
    #[cfg(not(unix))]
    let code = status.code().unwrap_or(1);
    completion.interrupted.unwrap_or(code)
}

/// Execute the explicitly selected shell once. Classification never supplies the program text.
/// No form currently qualifies for default compaction, so both streams use the bounded,
/// byte-preserving redactor. Nothing is omitted and no reference needs to be persisted.
pub fn shell_final(dialect: &str, body: &std::ffi::OsStr) -> Result<i32, Error> {
    let mut launch = match dialect {
        "bash" => {
            #[cfg(windows)]
            let binary = std::env::var_os("ProgramFiles")
                .map(std::path::PathBuf::from)
                .map(|p| p.join("Git/bin/bash.exe"))
                .filter(|p| p.is_file())
                .unwrap_or_else(|| "bash".into());
            #[cfg(not(windows))]
            let binary = "bash";
            let mut bash = Command::new(binary);
            bash.arg("-c");
            bash
        }
        "powershell" => {
            #[cfg(windows)]
            let binary = std::path::PathBuf::from(
                std::env::var_os("SystemRoot").ok_or("missing SystemRoot")?,
            )
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
            #[cfg(not(windows))]
            let binary = "pwsh";
            let mut ps = Command::new(binary);
            ps.args(["-NoProfile", "-Command"]);
            ps
        }
        _ => return Err("expected powershell or bash".into()),
    };
    launch
        .arg(body)
        .stdin(Stdio::inherit())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let deadline = lifecycle::deadline()?;
    let (out, err, completion) = lifecycle::capture_pipes(
        launch,
        || deadline,
        |input| stream::copy(input, io::stdout().lock()),
        |input| stream::copy(input, io::stderr().lock()),
    )?;
    out?;
    err?;
    Ok(exit_code(&completion))
}
