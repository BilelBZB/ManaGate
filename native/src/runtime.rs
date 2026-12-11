//! Small runtime helpers shared by the native execution path (R6, lot L2): random identifiers,
//! the JavaScript clock and `Date#toISOString`, and Node's `path.resolve`.
//!
//! Randomness: the crate has no `getrandom` dependency (offline Windows build, no new crate). Each
//! draw hashes with SHA-256 a key from the standard library's `RandomState` (seeded by the
//! operating system once per process), the process ID, a nanosecond clock and a counter. The
//! output only needs to be unpredictable enough to avoid collisions between concurrent commands;
//! `store.create` is exclusive, so a collision is retried, never overwritten.

use sha2::{Digest, Sha256};
use std::hash::{BuildHasher, Hasher};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Alphabet of `createShortId`: no `0`, `1`, `I` or `O`.
pub const ID_ALPHABET: &[u8; 32] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/// 32 random bytes.
pub fn random_bytes() -> [u8; 32] {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut seed = std::collections::hash_map::RandomState::new().build_hasher();
    seed.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut hash = Sha256::new();
    hash.update(seed.finish().to_le_bytes());
    hash.update(std::process::id().to_le_bytes());
    hash.update(nanos.to_le_bytes());
    hash.finalize().into()
}

/// `createShortId(length)`: `length` characters of [`ID_ALPHABET`] (at most 32).
pub fn short_id(length: usize) -> String {
    random_bytes()
        .iter()
        .take(length)
        .map(|b| ID_ALPHABET[usize::from(*b) % ID_ALPHABET.len()] as char)
        .collect()
}

/// `crypto.randomUUID()`: version 4, variant 10.
pub fn uuid_v4() -> String {
    let mut b = random_bytes();
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b[..16].iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

/// `Date.now()`.
pub fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

/// `new Date(ms).toISOString()` for years 0000 to 9999.
pub fn iso(ms: f64) -> String {
    let ms = ms.floor() as i64;
    let (days, rem) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    )
}

/// `Date.parse` for the ISO strings Mana writes (`toISOString`, or RFC 3339 with an offset).
/// Other formats yield `NaN`, as a corrupted pointer would in TypeScript most of the time.
pub fn parse_iso(text: &str) -> f64 {
    use time::format_description::well_known::Rfc3339;
    time::OffsetDateTime::parse(text, &Rfc3339)
        .map_or(f64::NAN, |t| (t.unix_timestamp_nanos() / 1_000_000) as f64)
}

/// Node `path.resolve(p)` against the current directory, without touching the file system.
/// POSIX: `.`, `..` and repeated separators are folded lexically. Windows: `std::path::absolute`
/// (`GetFullPathNameW`), which folds them the same way.
pub fn resolve(p: &Path) -> PathBuf {
    let absolute = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(p)
    };
    if cfg!(windows) {
        return std::path::absolute(&absolute).unwrap_or(absolute);
    }
    let mut out = PathBuf::from("/");
    for c in absolute.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(n) => out.push(n),
            _ => {}
        }
    }
    out
}

/// `fs.realpath`, with the Windows verbatim prefix (`\\?\`, `\\?\UNC\`) removed as Node does.
pub fn realpath(p: &Path) -> std::io::Result<PathBuf> {
    let real = std::fs::canonicalize(p)?;
    #[cfg(windows)]
    {
        let s = real.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return Ok(PathBuf::from(format!(r"\\{rest}")));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return Ok(PathBuf::from(rest));
        }
    }
    Ok(real)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_matches_javascript() {
        assert_eq!(iso(0.0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_796_650_000_123.0), "2026-12-07T13:26:40.123Z");
        assert_eq!(iso(951_782_400_000.0), "2000-02-29T00:00:00.000Z");
        assert_eq!(parse_iso("2026-12-07T13:26:40.123Z"), 1_796_650_000_123.0);
    }

    #[test]
    fn ids_use_the_alphabet() {
        let id = short_id(8);
        assert_eq!(id.len(), 8);
        assert!(id.bytes().all(|b| ID_ALPHABET.contains(&b)));
        assert_ne!(short_id(8), short_id(8));
        let u = uuid_v4();
        assert_eq!(u.len(), 36);
        assert_eq!(&u[14..15], "4");
    }

    #[cfg(unix)]
    #[test]
    fn resolve_folds_dots() {
        assert_eq!(
            resolve(Path::new("/a/./b/../c//d")),
            PathBuf::from("/a/c/d")
        );
        assert_eq!(resolve(Path::new("/..")), PathBuf::from("/"));
    }
}

/// The per-process random UUID of `delivery.ts` (`consumerKey()` without a context ID): one value
/// for the whole process, as a TypeScript module constant.
pub fn process_uuid() -> &'static str {
    static ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    ID.get_or_init(uuid_v4)
}

/// `fs.readdir(dir, {withFileTypes: true})` order: libuv sorts the names byte-wise (`strcmp`) on
/// Unix; on Windows it keeps the directory's own enumeration order, as `read_dir` does.
pub fn node_readdir(dir: &Path) -> std::io::Result<Vec<std::fs::DirEntry>> {
    let entries: Vec<std::fs::DirEntry> =
        std::fs::read_dir(dir)?.collect::<std::io::Result<_>>()?;
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let mut entries = entries;
        entries.sort_by(|a, b| a.file_name().as_bytes().cmp(b.file_name().as_bytes()));
        Ok(entries)
    }
    #[cfg(not(unix))]
    Ok(entries)
}

/// Marker file that makes a package hybrid: written by the hybrid alpha packaging
/// (`benchmarks/native/alpha-package.mjs`) next to the launcher, never by the native package.
pub const HYBRID_MARKER: &str = ".mana-hybrid";

/// The historical TypeScript entry the launcher may delegate to, only in a package explicitly
/// marked hybrid (`.mana-hybrid` next to the launcher) that also ships `dist/cli/index.js`.
///
/// Rust is the only maintained engine: a `dist` folder or a Node installation that merely
/// happens to be present never changes the product's behaviour.
pub fn hybrid_entry(package: &std::path::Path) -> Option<std::path::PathBuf> {
    let entry = package.join("dist").join("cli").join("index.js");
    (package.join(HYBRID_MARKER).is_file() && entry.is_file()).then_some(entry)
}

/// [`hybrid_entry`] for the running launcher.
pub fn current_hybrid_entry() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    hybrid_entry(exe.parent()?)
}
