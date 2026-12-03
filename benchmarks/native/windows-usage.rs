//! Windows companion to GNU time in the local benchmark. Preserve the observed command's streams.
use std::env;
use std::ffi::c_void;
use std::fs;
use std::io;
use std::mem::size_of;
use std::os::windows::io::AsRawHandle;
use std::process::{self, Command};
use std::thread;
use std::time::Duration;

#[repr(C)]
#[derive(Default)]
struct FileTime {
    low: u32,
    high: u32,
}
impl FileTime {
    fn ticks(self) -> u64 {
        (u64::from(self.high) << 32) | u64::from(self.low)
    }
}
#[repr(C)]
#[derive(Default)]
struct MemoryCounters {
    cb: u32,
    faults: u32,
    peak_working_set: usize,
    working_set: usize,
    peak_paged: usize,
    paged: usize,
    peak_nonpaged: usize,
    nonpaged: usize,
    pagefile: usize,
    peak_pagefile: usize,
}
#[link(name = "kernel32")]
extern "system" {
    fn GetProcessTimes(
        handle: *mut c_void,
        created: *mut FileTime,
        ended: *mut FileTime,
        kernel: *mut FileTime,
        user: *mut FileTime,
    ) -> i32;
    fn K32GetProcessMemoryInfo(
        handle: *mut c_void,
        counters: *mut MemoryCounters,
        bytes: u32,
    ) -> i32;
}
fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let output = args.next().ok_or(io::ErrorKind::InvalidInput)?;
    let executable = args.next().ok_or(io::ErrorKind::InvalidInput)?;
    let mut child = Command::new(executable).args(args).spawn()?;
    let handle = child.as_raw_handle();
    let mut peak = 0;
    let status = loop {
        let bytes = size_of::<MemoryCounters>() as u32;
        let mut counters = MemoryCounters {
            cb: bytes,
            ..Default::default()
        };
        // The owned Child keeps the process handle valid through the final CPU query.
        if unsafe { K32GetProcessMemoryInfo(handle, &mut counters, bytes) } != 0 {
            peak = peak.max(counters.peak_working_set);
        }
        if let Some(status) = child.try_wait()? {
            break status;
        }
        thread::sleep(Duration::from_millis(2));
    };
    let (mut created, mut ended, mut kernel, mut user) = (
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
        FileTime::default(),
    );
    if unsafe { GetProcessTimes(handle, &mut created, &mut ended, &mut kernel, &mut user) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let cpu_ms = (kernel.ticks() + user.ticks()) as f64 / 10_000.;
    fs::write(output, format!("{cpu_ms} {peak}"))?;
    process::exit(status.code().unwrap_or(1));
}
