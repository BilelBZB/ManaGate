//! Fixture-only helper for l8-os-lock-contract.mjs. Never use against a production store.
#[path = "../src/l8_os_lock.rs"]
mod l8_os_lock;
use std::io::{self, Write};
use std::path::Path;
use std::time::Duration;
fn run() -> io::Result<()> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let [op, dir, rounds] = a.as_slice() else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "usage: l8_lock_probe <inc|hold|try> <fixture-dir> <rounds>",
        ));
    };
    let root = Path::new(dir);
    if !root.join("mana-l8-fixture.marker").is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a synthetic lock fixture",
        ));
    }
    let lock = root.join("counter.oslock");
    let counter = root.join("counter.txt");
    let retry = Duration::from_millis(5);
    match op.as_str() {
        "inc" => {
            let n = rounds
                .parse::<usize>()
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "rounds"))?;
            for _ in 0..n {
                l8_os_lock::with_os_lock(&lock, Duration::from_secs(30), retry, || {
                    let current = std::fs::read_to_string(&counter)?
                        .trim()
                        .parse::<u64>()
                        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "counter"))?;
                    std::thread::sleep(Duration::from_millis(1));
                    std::fs::write(&counter, format!("{}\n", current + 1))
                })?;
            }
        }
        "hold" => {
            let _guard = l8_os_lock::OsFileLock::acquire(&lock, Duration::from_secs(5), retry)?;
            println!("READY");
            io::stdout().flush()?;
            std::thread::sleep(Duration::from_secs(60));
        }
        "try" => match l8_os_lock::OsFileLock::acquire(&lock, Duration::from_millis(100), retry) {
            Ok(_) => println!("ACQUIRED"),
            Err(e) if e.kind() == io::ErrorKind::TimedOut => println!("BUSY"),
            Err(e) => return Err(e),
        },
        _ => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Unknown fixture operation",
            ))
        }
    }
    Ok(())
}
fn main() {
    if let Err(e) = run() {
        eprintln!("{e}");
        std::process::exit(1);
    }
}
