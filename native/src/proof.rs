//! Redacted stream pairs share the TypeScript evidence layout. Metadata is the commit marker.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type Error = Box<dyn std::error::Error>;
const DISK_LIMIT: usize = 64 * 1024 * 1024;

pub fn session() -> Result<String, Error> {
    let name = std::env::var("MANA_NATIVE_SESSION").unwrap_or_else(|_| "LAB".to_string());
    if name.is_empty()
        || name.len() > 64
        || !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err("invalid native session".into());
    }
    Ok(name)
}
pub fn id() -> String {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!(
        "{:x}",
        Sha256::digest(format!("{}-{time}", std::process::id()).as_bytes())
    )[..8]
        .to_ascii_uppercase()
}
fn directory(root: &Path, session: &str, id: &str) -> PathBuf {
    root.join("sessions").join(session).join("results").join(id)
}
fn create(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
pub struct Channel {
    file: File,
    digest: Sha256,
    size: usize,
    failed: bool,
}
impl Channel {
    fn new(path: PathBuf) -> io::Result<Self> {
        Ok(Self {
            file: create(&path)?,
            digest: Sha256::new(),
            size: 0,
            failed: false,
        })
    }
    pub fn record(&mut self, data: &[u8]) {
        if self.failed {
            return;
        }
        if data.len() > DISK_LIMIT - self.size || self.file.write_all(data).is_err() {
            self.failed = true;
        } else {
            self.size += data.len();
            self.digest.update(data);
        }
    }
    fn finish(self) -> io::Result<String> {
        if self.failed {
            return Err(io::Error::other("incomplete evidence"));
        }
        self.file.sync_all()?;
        Ok(format!("{:x}", self.digest.finalize()))
    }
}
pub struct Pending {
    dir: PathBuf,
    id: String,
    session: String,
}
impl Pending {
    pub fn open(
        root: &Path,
        session: &str,
        id: &str,
        deadline: Instant,
    ) -> io::Result<(Self, Channel, Channel)> {
        let dir = directory(root, session, id);
        fs::create_dir_all(dir.parent().unwrap())?;
        // Publish the immutable lease before the result directory becomes visible to retention.
        let lease_dir = root.join("sessions").join(session).join("leases");
        fs::create_dir_all(&lease_dir)?;
        let expires = SystemTime::now()
            + deadline.saturating_duration_since(Instant::now())
            + Duration::from_secs(2 * 60 * 60);
        let expiry_ms = expires
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_millis();
        create(&lease_dir.join(format!("{id}.{expiry_ms}")))?.sync_all()?;
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&dir)?;
        let stdout = Channel::new(dir.join("stdout.log"))?;
        let stderr = Channel::new(dir.join("stderr.log"))?;
        Ok((
            Self {
                dir,
                id: id.into(),
                session: session.into(),
            },
            stdout,
            stderr,
        ))
    }
    pub fn commit(
        self,
        out: Channel,
        err: Channel,
        code: i32,
        interrupted: Option<i32>,
        command: &str,
        args: &[String],
    ) -> Result<(), Error> {
        let digest = combine(&out.finish()?, &err.finish()?);
        let args = args
            .iter()
            .enumerate()
            .map(|(i, arg)| {
                if matches!(command, "rg" | "grep") && i == 3 {
                    "[search pattern]".into()
                } else {
                    crate::filters::redact(arg)
                }
            })
            .collect::<Vec<_>>();
        let meta = json!({"timedOut":interrupted==Some(124),"cancelled":interrupted==Some(130),"id":self.id,"sessionId":self.session,"executable":command,"args":args,"exitCode":code,"rawSha256":digest});
        let stage = self.dir.join("metadata.pending");
        let mut file = create(&stage)?;
        serde_json::to_writer(&mut file, &meta)?;
        file.sync_all()?;
        drop(file);
        fs::rename(stage, self.dir.join("metadata.json"))?;
        Ok(())
    }
}
fn combine(out: &str, err: &str) -> String {
    format!("{:x}", Sha256::digest(format!("{out}:{err}").as_bytes()))
}

pub fn verified(root: &Path, id: &str, stream: &str) -> Result<File, Error> {
    if id.len() != 8
        || !id.bytes().all(|b| b.is_ascii_hexdigit())
        || !matches!(stream, "stdout" | "stderr")
    {
        return Err("invalid native reference".into());
    }
    let session = session()?;
    let dir = directory(root, &session, id);
    let meta: Value = serde_json::from_reader(File::open(dir.join("metadata.json"))?.take(65536))?;
    let mut out = File::open(dir.join("stdout.log"))?;
    let mut err = File::open(dir.join("stderr.log"))?;
    fn digest(file: &mut File) -> io::Result<String> {
        let mut digest = Sha256::new();
        if io::copy(&mut file.take(DISK_LIMIT as u64 + 1), &mut digest)? > DISK_LIMIT as u64 {
            return Err(io::Error::other("oversize evidence"));
        }
        Ok(format!("{:x}", digest.finalize()))
    }
    if meta["sessionId"] != session
        || meta["id"] != id
        || meta["rawSha256"] != combine(&digest(&mut out)?, &digest(&mut err)?)
    {
        return Err("evidence integrity mismatch".into());
    }
    let mut chosen = if stream == "stdout" { out } else { err };
    chosen.rewind()?;
    Ok(chosen)
}
