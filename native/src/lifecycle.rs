//! Bound the lifetime of an owned process tree, including descendants that inherit the pipes.
use process_wrap::std::{ChildWrapper, CommandWrap};
use std::io;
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

pub fn spawn(command: Command) -> io::Result<Box<dyn ChildWrapper>> {
    let mut wrapped = CommandWrap::from(command);
    #[cfg(unix)]
    wrapped.wrap(process_wrap::std::ProcessGroup::leader());
    #[cfg(windows)]
    wrapped.wrap(process_wrap::std::JobObject);
    wrapped.spawn()
}

pub struct Completion {
    pub status: ExitStatus,
    pub interrupted: Option<i32>,
}

pub fn finish(
    child: &mut dyn ChildWrapper,
    closed: Receiver<()>,
    deadline: Instant,
) -> io::Result<Completion> {
    let mut streams = 2;
    loop {
        if streams == 0 {
            if let Some(status) = child.try_wait()? {
                return Ok(Completion {
                    status,
                    interrupted: None,
                });
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        let cancel = CANCEL.load(Ordering::SeqCst);
        if cancel || remaining.is_zero() {
            child.start_kill()?;
            return Ok(Completion {
                status: child.wait()?,
                interrupted: Some(if cancel { 130 } else { 124 }),
            });
        }
        if streams == 0 {
            std::thread::sleep(remaining.min(Duration::from_millis(1)));
        } else {
            match closed.recv_timeout(remaining.min(Duration::from_millis(20))) {
                Ok(()) => streams -= 1,
                Err(RecvTimeoutError::Disconnected) => streams = 0,
                Err(RecvTimeoutError::Timeout) => (),
            }
        }
    }
}
