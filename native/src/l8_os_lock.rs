//! R6/L8 candidate: persistent OS-managed lock, Rust >= 1.89.
//! NOT connected to the existing PID-file protocol. The application must switch all
//! participants atomically at L8; old/hybrid binaries must never use the same writable store.
//! Lock files are stable identities and must NEVER be unlinked/replaced to release a lock.
//! std::fs::File::try_lock: https://doc.rust-lang.org/std/fs/struct.File.html#method.try_lock
use std::fs::{File, OpenOptions, TryLockError};
use std::io;
use std::path::Path;
use std::time::{Duration, Instant};

/// Held until dropped. The handle is private and is not cloned or exposed to child processes.
pub struct OsFileLock {
    _file: File,
}
impl OsFileLock {
    /// Acquire a stable lock in an already verified private storage directory.
    /// Only distinct *.oslock identities are accepted during development to prevent accidental
    /// mixing with the old .lock protocol. A caller must establish the L8 storage epoch first.
    /// No parent creation, truncation, PID parsing, forced reclaim or unlink.
    pub fn acquire(path: &Path, timeout: Duration, retry: Duration) -> io::Result<Self> {
        if path.extension().and_then(|v| v.to_str()) != Some("oslock") {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Expected a dedicated .oslock identity",
            ));
        }
        if retry.is_zero() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Lock retry must be positive",
            ));
        }
        match std::fs::symlink_metadata(path) {
            Ok(m) if !m.file_type().is_file() => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Lock must be a regular file",
                ))
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        // The parent directory must be private and stable. The precheck is not a filesystem sandbox.
        let file = options.open(path)?;
        if !file.metadata()?.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Lock must be a regular file",
            ));
        }
        let started = Instant::now();
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Self { _file: file }),
                Err(TryLockError::Error(e)) => return Err(e),
                Err(TryLockError::WouldBlock) => {
                    let elapsed = started.elapsed();
                    if elapsed >= timeout {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            format!("Timed out waiting for lock: {}", path.display()),
                        ));
                    }
                    std::thread::sleep(retry.min(timeout - elapsed));
                }
            }
        }
    }
}
/// Run a synchronous protected operation. Closing the guard releases the OS lock on return
/// or unwind. The OS also closes the handle if the process terminates unexpectedly.
pub fn with_os_lock<T>(
    path: &Path,
    timeout: Duration,
    retry: Duration,
    operation: impl FnOnce() -> io::Result<T>,
) -> io::Result<T> {
    let _guard = OsFileLock::acquire(path, timeout, retry)?;
    operation()
}
