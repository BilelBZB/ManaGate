//! Synthetic executable used only as a stand-in for gcc --version on hosted runners.
use std::fs::{self,OpenOptions};
use std::io::{self,Write};
use std::process::{Command,Stdio};
use std::time::Duration;
fn main() -> io::Result<()> {
    if std::env::args().nth(1).as_deref()==Some("descendant") {
        writeln!(io::stderr().lock(),"SQLSTATE 42P01 token=synthetic-secret")?;
        fs::write(std::env::var_os("READY").unwrap(),"1")?;
        // DESCENDANT_MS lets a probe choose whether the descendant outlives the drain grace.
        let ms=std::env::var("DESCENDANT_MS").ok().and_then(|v|v.parse().ok()).unwrap_or(2600);
        std::thread::sleep(Duration::from_millis(ms));
        return fs::write(std::env::var_os("LATE").unwrap(),"orphan");
    }
    let mut started=OpenOptions::new().create(true).append(true).open(std::env::var_os("STARTED").unwrap())?;
    started.write_all(b"x")?;
    let mut child=Command::new(std::env::current_exe()?).arg("descendant")
        .stdin(Stdio::null()).stdout(Stdio::inherit()).stderr(Stdio::inherit()).spawn()?;
    if std::env::var("EARLY").as_deref()!=Ok("1") { child.wait()?; }
    Ok(())
}
