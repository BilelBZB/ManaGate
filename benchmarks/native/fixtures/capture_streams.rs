//! Synthetic stream producer for one-shot capture tests. Compiled only on hosted runners.
use std::fs::OpenOptions;
use std::io::{self,Write};

fn main() -> io::Result<()> {
    OpenOptions::new().create(true).append(true).open("counter")?.write_all(b"x")?;
    let mut out=io::stdout().lock();
    let mut err=io::stderr().lock();
    if let Ok(limit)=std::env::var("FIXTURE_CAP"){
        let mut block=[b'q';16384]; block[16383]=b'\n';
        for _ in 0..4096 { out.write_all(&block)?; }
        if limit=="over" { out.write_all(b"!")?; }
    } else if std::env::var("FIXTURE_LARGE").as_deref()==Ok("1"){
        for _ in 0..70 { out.write_all("plain row\n".repeat(1000).as_bytes())?; }
        if std::env::var("FIXTURE_BOTH").as_deref()==Ok("1") {
            for _ in 0..70 { err.write_all("noisy err\n".repeat(1000).as_bytes())?; }
        }
        err.write_all(b"SQLSTATE 42P01 token=synthetic-secret\n")?;
    } else {
        out.write_all("make[1]: Entering directory /fixture\n".repeat(100).as_bytes())?;
        out.write_all(b"keep this diagnostic: ERROR ORD-42\n")?;
    }
    out.flush()?;err.flush()?;
    std::process::exit(std::env::var("FIXTURE_EXIT").ok().and_then(|n|n.parse().ok()).unwrap_or(0));
}
