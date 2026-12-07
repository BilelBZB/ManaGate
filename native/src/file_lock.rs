//! Cross-process file lock, native twin of `src/core/locking/file-lock.ts` (R6, lot L1).
//!
//! Same protocol, so Rust and TypeScript processes can hold the same locks during the migration:
//! - acquire by creating the lock file exclusively (`wx` / `create_new`) and writing `"<pid>\n"`;
//! - release by closing and unlinking it, whatever the operation returned;
//! - a lock whose recorded owner is a dead process is reclaimed once older than
//!   [`DEAD_OWNER_GRACE`]; a lock without a valid PID only once older than `stale`; a live owner is
//!   never broken, however long its critical section takes. Before the unlink, the lock must still
//!   hold the content and modification time read at first: an owner that released and exited
//!   normally must never cost the next owner its lock;
//! - on Windows, access-denied or busy errors while the previous owner's lock is delete-pending
//!   are retried for at most 250 ms, before the protected operation starts;
//! - waiting stops with an error after `timeout`.
//!
//! `benchmarks/native/file-lock-parity.mjs` runs TypeScript and Rust contenders on one lock and
//! checks that no increment is lost, plus the stale, malformed and timeout cases.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::thread::sleep;
use std::time::{Duration, Instant, SystemTime};

/// Options mirroring `FileLockOptions` (defaults: 5 s timeout, 25 ms retry, 30 s stale).
#[derive(Debug, Clone, Copy)]
pub struct LockOptions {
    /// Give up waiting after this long.
    pub timeout: Duration,
    /// Pause between attempts.
    pub retry: Duration,
    /// Age after which a lock without a valid owner PID is reclaimed.
    pub stale: Duration,
}

impl Default for LockOptions {
    fn default() -> Self {
        Self {
            timeout: Duration::from_millis(5_000),
            retry: Duration::from_millis(25),
            stale: Duration::from_millis(30_000),
        }
    }
}

/// True when a process with this PID still appears to exist (`process.kill(pid, 0)` semantics).
pub fn process_appears_alive(pid: i64) -> bool {
    if pid <= 0 || pid > i64::from(u32::MAX) {
        return false;
    }
    alive(pid as u32)
}

#[cfg(unix)]
fn alive(pid: u32) -> bool {
    use nix::errno::Errno;
    use nix::sys::signal::kill;
    use nix::unistd::Pid;
    let Ok(raw) = i32::try_from(pid) else {
        return false;
    };
    match kill(Pid::from_raw(raw), None) {
        Ok(()) => true,
        // EPERM: the process exists but cannot be signalled.
        Err(Errno::EPERM) => true,
        Err(_) => false,
    }
}

#[cfg(windows)]
fn alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ACCESS_DENIED};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;
    // SAFETY: plain Win32 calls on a handle we own and close.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return GetLastError() == ERROR_ACCESS_DENIED;
        }
        let mut code = 0u32;
        let ok = GetExitCodeProcess(handle, &mut code) != 0;
        CloseHandle(handle);
        !ok || code == STILL_ACTIVE
    }
}

#[cfg(not(any(unix, windows)))]
fn alive(_pid: u32) -> bool {
    true
}

/// A dead owner's lock is reclaimed only once at least this old (`DEAD_OWNER_GRACE_MS`).
///
/// Owners hold the lock for milliseconds. Without it, a contender could read the PID of an owner
/// that then releases and exits, see it dead, and delete the lock a new owner has just created:
/// two processes in the critical section (lost updates, reproduced on Linux and Windows).
pub const DEAD_OWNER_GRACE: Duration = Duration::from_millis(1_000);

/// Best-effort cleanup of a lock left by a crashed process. `true` means "try again now".
fn clear_stale_lock(lock: &Path, stale: Duration) -> bool {
    let meta = match fs::metadata(lock) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return true,
        Err(_) => return false,
    };
    let content = fs::read_to_string(lock).unwrap_or_default();
    let pid = parse_int_prefix(content.trim());
    let valid_pid = pid.is_some_and(|p| p > 0);
    let too_old = meta
        .modified()
        .ok()
        .and_then(|m| SystemTime::now().duration_since(m).ok())
        .is_some_and(|age| age > stale);
    if valid_pid && process_appears_alive(pid.unwrap_or(0)) {
        return false;
    }
    if !valid_pid && !too_old {
        return false;
    }
    // The owner read above may have released and exited meanwhile, and a new owner taken the lock.
    let again = match fs::metadata(lock) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return true,
        Err(_) => return false,
    };
    let current = fs::read_to_string(lock).ok();
    let unchanged = current.as_deref() == Some(content.as_str())
        && again.modified().ok() == meta.modified().ok();
    let aged = again
        .modified()
        .ok()
        .and_then(|m| SystemTime::now().duration_since(m).ok())
        .is_some_and(|age| age > DEAD_OWNER_GRACE);
    if !unchanged || !aged {
        return false;
    }
    let _ = fs::remove_file(lock);
    true
}

/// `Number.parseInt(text, 10)` restricted to what a lock file can hold: optional sign, digits.
fn parse_int_prefix(text: &str) -> Option<i64> {
    let (sign, rest) = match text.as_bytes().first() {
        Some(b'-') => (-1, &text[1..]),
        Some(b'+') => (1, &text[1..]),
        _ => (1, text),
    };
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<i64>().ok().map(|v| sign * v)
}

/// Windows reports access denied or busy while a deleted lock is still pending.
fn sharing_error(e: &io::Error) -> bool {
    cfg!(windows)
        && (e.kind() == io::ErrorKind::PermissionDenied
            || matches!(e.raw_os_error(), Some(32) | Some(33)))
}

/// Run `operation` while holding the lock at `lock_path`, then release it.
pub fn with_file_lock<T>(
    lock_path: &Path,
    options: LockOptions,
    operation: impl FnOnce() -> io::Result<T>,
) -> io::Result<T> {
    let deadline = Instant::now() + options.timeout;
    if let Some(parent) = lock_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut sharing_since: Option<Instant> = None;
    loop {
        let mut file = match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(lock_path)
        {
            Ok(f) => f,
            Err(e) => {
                if sharing_error(&e) {
                    let since = *sharing_since.get_or_insert_with(Instant::now);
                    if since.elapsed() < Duration::from_millis(250) && Instant::now() < deadline {
                        sleep(options.retry);
                        continue;
                    }
                }
                if e.kind() != io::ErrorKind::AlreadyExists {
                    return Err(e);
                }
                sharing_since = None;
                if clear_stale_lock(lock_path, options.stale) {
                    continue;
                }
                if Instant::now() >= deadline {
                    return Err(io::Error::new(
                        io::ErrorKind::TimedOut,
                        format!("Timed out waiting for lock: {}", lock_path.display()),
                    ));
                }
                sleep(options.retry);
                continue;
            }
        };
        let result = file
            .write_all(format!("{}\n", std::process::id()).as_bytes())
            .and_then(|()| operation());
        drop(file);
        let _ = fs::remove_file(lock_path);
        return result;
    }
}

/// `mana internal lock-increment <lock> <counter> <times>`: contention probe for the contract.
/// Each round takes the lock, reads the integer in `counter` (missing = 0), sleeps 1 ms and
/// writes it back plus one. Lost updates would show as a final count below the expected total.
pub fn run_increment(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let [lock, counter, times] = args else {
        return Err("usage: internal lock-increment <lock> <counter> <times>".into());
    };
    let times: usize = times.parse()?;
    for _ in 0..times {
        with_file_lock(Path::new(lock), LockOptions::default(), || {
            let current: u64 = fs::read_to_string(counter)
                .ok()
                .and_then(|s| s.trim().parse().ok())
                .unwrap_or(0);
            sleep(Duration::from_millis(1));
            fs::write(counter, format!("{}\n", current + 1))
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reclaims_dead_owner_and_keeps_young_malformed_lock() {
        let dir = std::env::temp_dir().join(format!("mana-lock-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let lock = dir.join(".lock");
        fs::write(&lock, "999999999\n").unwrap();
        let fresh = LockOptions {
            timeout: Duration::from_millis(100),
            ..LockOptions::default()
        };
        assert_eq!(
            with_file_lock(&lock, fresh, || Ok(())).unwrap_err().kind(),
            io::ErrorKind::TimedOut,
            "a fresh dead-owner lock may have just been recreated by a live owner"
        );
        let old = SystemTime::now() - 2 * DEAD_OWNER_GRACE;
        fs::File::options()
            .write(true)
            .open(&lock)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let fast = LockOptions {
            timeout: Duration::from_millis(200),
            ..LockOptions::default()
        };
        assert_eq!(with_file_lock(&lock, fast, || Ok(7)).unwrap(), 7);
        assert!(!lock.exists());
        fs::write(&lock, "garbage").unwrap();
        let err = with_file_lock(&lock, fast, || Ok(())).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::TimedOut);
        assert!(
            lock.exists(),
            "a young lock without owner PID is never broken"
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn parses_like_parse_int() {
        assert_eq!(parse_int_prefix("123\n"), Some(123));
        assert_eq!(parse_int_prefix("12abc"), Some(12));
        assert_eq!(parse_int_prefix("abc"), None);
        assert_eq!(parse_int_prefix("-4"), Some(-4));
        assert!(process_appears_alive(i64::from(std::process::id())));
        assert!(!process_appears_alive(0));
    }
}
