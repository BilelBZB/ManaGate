//! Bound the lifetime of an owned process tree, including descendants that inherit the pipes.
use process_wrap::std::{ChildWrapper, CommandWrap};
use std::io::{self, Read};
use std::process::{Command, ExitStatus};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

static CANCEL: AtomicBool = AtomicBool::new(false);
static HANDLER: OnceLock<Result<(), String>> = OnceLock::new();

pub fn deadline() -> io::Result<Instant> {
    HANDLER
        .get_or_init(|| {
            ctrlc::set_handler(|| CANCEL.store(true, Ordering::SeqCst)).map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|s| io::Error::other(s.clone()))?;
    if CANCEL.load(Ordering::SeqCst) {
        return Err(io::Error::other("capture cancelled"));
    }
    let ms = match std::env::var("MANA_NATIVE_TIMEOUT_MS") {
        Ok(value) => value
            .parse::<u64>()
            .ok()
            .filter(|n| (1..=86400000).contains(n))
            .ok_or_else(|| io::Error::other("invalid capture timeout"))?,
        Err(std::env::VarError::NotPresent) => 1800000,
        Err(e) => return Err(io::Error::other(e)),
    };
    Ok(Instant::now() + Duration::from_millis(ms))
}

/// Whether Ctrl+C (or the platform termination signal) was received since [`deadline`] armed it.
pub fn cancelled() -> bool {
    CANCEL.load(Ordering::SeqCst)
}

pub fn spawn(command: Command) -> io::Result<Box<dyn ChildWrapper>> {
    let mut wrapped = CommandWrap::from(command);
    #[cfg(unix)]
    wrapped.wrap(process_wrap::std::ProcessGroup::leader());
    #[cfg(windows)]
    wrapped.wrap(process_wrap::std::JobObject);
    wrapped.spawn()
}

/// Poll the child pipe together with a private wakeup descriptor. The capture controller
/// closes the peer after finish(), including on error. Both readers then finalize the
/// already-captured prefix and drop their pipe handles, even if a writer escaped the group.
#[cfg(unix)]
struct PipeReader<'a, R> {
    input: R,
    wake: &'a std::os::unix::net::UnixStream,
}

#[cfg(unix)]
impl<R: Read + std::os::fd::AsFd> Read for PipeReader<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        use nix::errno::Errno;
        use nix::poll::{poll, PollFd, PollFlags, PollTimeout};
        use std::os::fd::AsFd;

        if buf.is_empty() {
            return Ok(0);
        }
        loop {
            let mut watched = [
                PollFd::new(self.wake.as_fd(), PollFlags::POLLIN),
                PollFd::new(self.input.as_fd(), PollFlags::POLLIN),
            ];
            match poll(&mut watched, PollTimeout::NONE) {
                Err(Errno::EINTR) => continue,
                Err(error) => return Err(error.into()),
                Ok(_) if watched[0].any() != Some(false) => return Ok(0),
                Ok(_) => match self.input.read(buf) {
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    result => return result,
                },
            }
        }
    }
}

/// Own the child, its two pipe readers and their shutdown order for one capture.
pub(crate) fn capture_pipes<A: Send, B: Send>(
    command: Command,
    arm_deadline: impl FnOnce() -> Instant,
    read_stdout: impl FnOnce(&mut dyn Read) -> A + Send,
    read_stderr: impl FnOnce(&mut dyn Read) -> B + Send,
) -> io::Result<(A, B, Completion)> {
    #[cfg(unix)]
    let (signal, wake) = std::os::unix::net::UnixStream::pair()?;
    crate::trace::mark("spawn-start");
    let mut child = spawn(command)?;
    crate::trace::mark("spawn-end");
    let stdout = child.stdout().take().expect("piped stdout");
    let stderr = child.stderr().take().expect("piped stderr");
    #[cfg(unix)]
    let (stdout, stderr) = (
        PipeReader {
            input: stdout,
            wake: &wake,
        },
        PipeReader {
            input: stderr,
            wake: &wake,
        },
    );
    let (sent, closed) = std::sync::mpsc::channel();
    let other = sent.clone();
    std::thread::scope(|scope| {
        let out = scope.spawn(move || {
            let mut pipe = stdout;
            let result = read_stdout(&mut pipe);
            let _ = sent.send(());
            result
        });
        let err = scope.spawn(move || {
            let mut pipe = stderr;
            let result = read_stderr(&mut pipe);
            let _ = other.send(());
            result
        });
        let completion = finish(child.as_mut(), closed, arm_deadline());
        #[cfg(unix)]
        drop(signal);
        Ok((out.join().unwrap(), err.join().unwrap(), completion?))
    })
}

pub struct Completion {
    pub status: ExitStatus,
    pub interrupted: Option<i32>,
}

/// Time granted to the pipe readers once the process-tree leader has exited.
///
/// A descendant that ends within this delay keeps the leader's status and the complete streams,
/// exactly as before. One that outlives it has the tree stopped under it and the capture is
/// reported interrupted (124), because the streams are then incomplete. The value trades latency
/// against completeness: it bounds a wait that previously lasted until the capture deadline
/// (30 minutes by default). 250 ms proved too aggressive for ordinary build tool children.
const DRAIN_GRACE_MS: u64 = 2_000;

/// Grace after the leader exits, from `MANA_NATIVE_DRAIN_MS` (0..=60000) or the default.
/// An unparsable or out-of-range value falls back to the default rather than failing a capture.
fn drain_grace() -> Duration {
    let ms = std::env::var("MANA_NATIVE_DRAIN_MS")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|n| *n <= 60_000)
        .unwrap_or(DRAIN_GRACE_MS);
    Duration::from_millis(ms)
}

/// Wait for both pipe readers and for the process-tree leader, bounding the descendants.
///
/// The leader is polled from the first iteration, not only once both pipes are closed, so a
/// descendant that inherited stdout or stderr can no longer hold the capture until the deadline.
/// Once the leader has exited and the grace has elapsed, the remaining tree is stopped **once**
/// (Job Object on Windows, process group on Unix, as `spawn` set up) and the loop keeps draining
/// until EOF or the absolute deadline. capture_pipes wakes Unix readers before joining them.
///
/// Contract kept from `benchmarks/native/lifecycle-contract.mjs`: a descendant still holding a
/// pipe when the leader is gone yields exit 124; a short descendant inside the grace keeps the
/// leader's own status.
///
/// **The grace bounds the drain only while the stop can reach the tree.** A descendant that left
/// the group or the job object, or a stop that fails, keeps the pipes open, and the capture then
/// falls back to its deadline — minutes, not seconds. On Windows this cannot happen through the
/// obvious route: the Job Object `spawn` installs refuses `CREATE_BREAKAWAY_FROM_JOB` with
/// ERROR_ACCESS_DENIED, which the contract's `escape` probe pins so a looser job would be noticed.
/// On Unix `setsid` does detach, so there the bound is conditional and the deadline is the real
/// ceiling; the unix test below measures that fallback rather than pretending the grace holds.
pub fn finish(
    child: &mut dyn ChildWrapper,
    closed: Receiver<()>,
    deadline: Instant,
) -> io::Result<Completion> {
    let grace = drain_grace();
    let mut streams = 2;
    let mut exited: Option<(ExitStatus, Instant)> = None;
    let mut descendants_stopped = false;
    loop {
        if exited.is_none() {
            exited = child.try_wait()?.map(|status| (status, Instant::now()));
        }
        if let Some((status, at)) = exited {
            if streams == 0 {
                return Ok(Completion {
                    status,
                    interrupted: descendants_stopped.then_some(124),
                });
            }
            if !descendants_stopped && at.elapsed() >= grace {
                descendants_stopped = true;
                // Best effort: the leader is already reaped, so only the descendants remain.
                let _ = child.start_kill();
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let cancel = CANCEL.load(Ordering::SeqCst);
        if cancel || remaining.is_zero() {
            let status = match child.start_kill() {
                Ok(()) => match exited {
                    Some((status, _)) => status,
                    None => child.wait()?,
                },
                // killpg can find an empty group when the last writer has called setsid.
                // Recheck the leader if it exited between the poll and the signal.
                #[cfg(unix)]
                Err(e) if e.raw_os_error() == Some(nix::errno::Errno::ESRCH as i32) => match exited
                {
                    Some((status, _)) => status,
                    None => child.try_wait()?.ok_or(e)?,
                },
                Err(e) => return Err(e),
            };
            return Ok(Completion {
                status,
                interrupted: Some(if cancel { 130 } else { 124 }),
            });
        }
        // Poll faster once the grace is running, so the bound is respected to within a few ms.
        let tick = remaining.min(Duration::from_millis(if exited.is_some() { 5 } else { 20 }));
        if streams == 0 {
            std::thread::sleep(tick.min(Duration::from_millis(1)));
        } else {
            match closed.recv_timeout(tick) {
                Ok(()) => streams -= 1,
                Err(RecvTimeoutError::Disconnected) => streams = 0,
                Err(RecvTimeoutError::Timeout) => (),
            }
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::Stdio;

    /// Run `script` under the real lifecycle, returning its completion and the wall-clock cost.
    fn run(script: &str, deadline: Duration) -> (Completion, Duration) {
        let mut command = Command::new("sh");
        command
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let started = Instant::now();
        let (out, err, done) = capture_pipes(
            command,
            || started + deadline,
            |pipe| io::copy(pipe, &mut io::sink()),
            |pipe| io::copy(pipe, &mut io::sink()),
        )
        .unwrap();
        out.unwrap();
        err.unwrap();
        (done, started.elapsed())
    }

    #[test]
    fn descendant_holding_the_pipes_is_stopped_after_the_grace_not_the_deadline() {
        let (done, elapsed) = run("sleep 5 & echo hi", Duration::from_secs(30));
        assert_eq!(done.interrupted, Some(124));
        assert!(elapsed < Duration::from_secs(3), "{elapsed:?}");
    }

    #[test]
    fn short_descendant_within_the_grace_keeps_the_leader_status() {
        let (done, elapsed) = run("(sleep 0.3; echo late) & echo hi", Duration::from_secs(30));
        assert!(done.status.success());
        assert_eq!(done.interrupted, None);
        assert!(elapsed < Duration::from_secs(2), "{elapsed:?}");
    }

    #[test]
    fn ordinary_command_keeps_its_status_and_is_not_interrupted() {
        let (done, elapsed) = run("echo hi; exit 3", Duration::from_secs(30));
        assert_eq!(done.status.code(), Some(3));
        assert_eq!(done.interrupted, None);
        assert!(elapsed < Duration::from_secs(2));
    }

    #[test]
    fn running_leader_still_reaches_the_deadline() {
        let (done, elapsed) = run("sleep 5", Duration::from_millis(300));
        assert_eq!(done.interrupted, Some(124));
        assert!(elapsed < Duration::from_secs(3));
    }

    /// A descendant that left the process group keeps the pipes, and the stop cannot reach it.
    ///
    /// The grace is then not the bound: the capture waits for its deadline. This test states that
    /// fallback rather than asserting a grace the platform cannot enforce, so the conditional
    /// nature of the bound is measured instead of assumed.
    #[test]
    fn a_descendant_outside_the_group_falls_back_to_the_deadline() {
        let (done, elapsed) = run("setsid sleep 5 & echo hi", Duration::from_millis(900));
        assert_eq!(done.interrupted, Some(124));
        // This deadline precedes the default grace and the escaped writer keeps both pipes.
        assert!(elapsed >= Duration::from_millis(800), "{elapsed:?}");
        assert!(elapsed < Duration::from_millis(1650), "{elapsed:?}");
    }

    /// A stop that cannot be delivered must not turn into a hang either.
    #[test]
    fn a_stop_that_changes_nothing_still_ends_at_the_deadline() {
        // Keep the reader notifications open even though the entire process group is gone.
        // This exercises ESRCH both after the default grace and at the absolute deadline.
        let mut command = Command::new("sh");
        command.args(["-c", "exit 7"]);
        let mut child = spawn(command).unwrap();
        let (writers, closed) = std::sync::mpsc::channel();
        let started = Instant::now();
        let done = finish(
            child.as_mut(),
            closed,
            started + Duration::from_millis(2400),
        )
        .unwrap();
        drop(writers);
        assert_eq!(done.status.code(), Some(7));
        assert_eq!(done.interrupted, Some(124));
        let elapsed = started.elapsed();
        assert!(
            elapsed >= Duration::from_millis(2400) && elapsed < Duration::from_millis(3150),
            "{elapsed:?}"
        );
    }
}
