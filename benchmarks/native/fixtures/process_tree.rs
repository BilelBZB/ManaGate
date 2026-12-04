//! Local lifecycle fixture standing in for gcc --version.
use std::fs::{self,OpenOptions};
use std::io::{self,Write};
use std::process::{Command,Stdio};
use std::time::Duration;
fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref()==Some("descendant") {
        writeln!(io::stderr().lock(),"SQLSTATE 42P01 token=synthetic-secret")?;
        fs::write(std::env::var_os("READY").unwrap(),"1")?;
        if let Some(armed)=std::env::var_os("ARMED") {
            let end=std::time::Instant::now()+Duration::from_secs(35);
            while !std::path::Path::new(&armed).is_file() {
                if std::time::Instant::now()>=end { return Err(io::Error::other("fixture did not arm")); }
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        // DESCENDANT_MS lets a probe choose whether the descendant outlives the drain grace.
        let ms=std::env::var("DESCENDANT_MS").ok().and_then(|v|v.parse().ok()).unwrap_or(2600);
        std::thread::sleep(Duration::from_millis(ms));
        return fs::write(std::env::var_os("LATE").unwrap(),"orphan");
    }
    let mut started=OpenOptions::new().create(true).append(true).open(std::env::var_os("STARTED").unwrap())?;
    started.write_all(b"x")?;
    let mut command=Command::new(std::env::current_exe()?);
    command.arg("descendant").stdin(Stdio::null()).stdout(Stdio::inherit()).stderr(Stdio::inherit());
    // ESCAPE asks the descendant to leave the owned tree while keeping the inherited pipes, which
    // is what a stop cannot reach. Whether the platform allows it is the point of the probe.
    if std::env::var("ESCAPE").as_deref()==Ok("1") {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
            command.creation_flags(CREATE_BREAKAWAY_FROM_JOB);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // The fixture is compiled with plain rustc. setsid is async-signal-safe after fork.
            unsafe extern "C" { fn setsid() -> i32; }
            unsafe {
                command.pre_exec(|| {
                    if setsid() == -1 { Err(io::Error::last_os_error()) } else { Ok(()) }
                });
            }
        }
    }
    let mut child=match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            writeln!(io::stderr().lock(),"ESCAPE_REFUSED {error}")?;
            return Err(error);
        }
    };
    if std::env::var("EARLY").as_deref()!=Ok("1") { child.wait()?; }
    Ok(())
}
