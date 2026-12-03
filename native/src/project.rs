//! Resolve the shared session before starting a command. The TypeScript resolver owns rotation and locking.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::Command,
};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

#[derive(Deserialize)]
pub struct Scope {
    pub home: PathBuf,
    pub session: String,
}
pub fn home() -> Option<PathBuf> {
    let var = |key| {
        env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    var("MANA_HOME")
        .or_else(|| var("XDG_CACHE_HOME").map(|p| p.join("mana")))
        .or_else(|| {
            if cfg!(windows) {
                var("LOCALAPPDATA").map(|p| p.join("Mana"))
            } else {
                None
            }
        })
        .or_else(|| {
            var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|p| p.join(".cache/mana"))
        })
}
fn cached() -> Option<Scope> {
    if ["MANA_MISSION_ID", "MANA_SESSION_ID"]
        .iter()
        .any(|k| env::var_os(k).is_some())
    {
        return None;
    }
    let home = std::path::absolute(home()?).ok()?;
    let now = OffsetDateTime::now_utc();
    let age = now.unix_timestamp_nanos() / 1_000_000
        - fs::read_to_string(home.join(".last-prune"))
            .ok()?
            .trim()
            .parse::<i128>()
            .ok()?;
    if !(0..3_600_000).contains(&age) {
        return None;
    }
    let cwd = env::current_dir().ok()?;
    let raw = cwd.to_str()?;
    let key = if cfg!(windows) {
        raw.to_lowercase()
    } else {
        raw.to_owned()
    };
    let hook = ["ECC_SESSION_ID", "CLAUDE_SESSION_ID"]
        .into_iter()
        .filter_map(|k| env::var(k).ok())
        .find(|v| !v.trim().is_empty());
    let session = if let Some(hook) = hook {
        let json = serde_json::to_string(&[&key, &hook]).ok()?;
        format!(
            "H{}",
            &format!("{:X}", Sha256::digest(json.as_bytes()))[..32]
        )
    } else {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Pointer {
            id: String,
            cwd: String,
            last_used_at: String,
        }
        let hash = format!("{:x}", Sha256::digest(key.as_bytes()));
        let path = home
            .join("workspaces")
            .join(&hash[..16])
            .join("current-session.json");
        let p: Pointer = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        let used = OffsetDateTime::parse(&p.last_used_at, &Rfc3339).ok()?;
        if p.cwd != raw
            || !(0..3600).contains(&(now - used).whole_seconds())
            || p.id.len() != 8
            || !p.id.starts_with('S')
            || !p.id.bytes().all(|c| c.is_ascii_alphanumeric())
        {
            return None;
        }
        p.id
    };
    Some(Scope { home, session })
}
pub fn scope(package: &Path) -> Result<Option<Scope>, Box<dyn std::error::Error>> {
    if let Some(s) = cached() {
        return Ok(Some(s));
    }
    let r = Command::new("node")
        .arg(package.join("dist/cli/native-context.js"))
        .output()?;
    if r.status.code() == Some(73) {
        return Ok(None);
    }
    if !r.status.success() {
        return Err(io::Error::other(String::from_utf8_lossy(&r.stderr)).into());
    }
    Ok(Some(serde_json::from_slice(&r.stdout)?))
}
