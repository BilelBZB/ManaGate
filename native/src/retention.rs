//! Proof store retention, native twin of `src/core/storage/retention.ts` (R6, lot L1).
//!
//! Same policy, under the same `.proof-retention.lock` as TypeScript:
//! 1. per session, list result directories first, then leases (`<ID>.<13-digit expiry ms>`);
//!    expired lease markers are deleted, live ones protect their result and count its size;
//! 2. results older than `max_age` are removed; the others are sized;
//! 3. while the total (live leases included) exceeds `max_size`, remove the least recently
//!    modified result (stable order on equal mtimes, like `Array.prototype.sort`);
//! 4. remove empty `results` and session directories, best effort;
//! 5. then `pruneEngineCosts`: `workspaces/<16 hex>/engine-cost.json` untouched for 14 days.
//!
//! Contract: `benchmarks/native/retention-parity.mjs` prunes identical synthetic stores with both
//! implementations and compares the remaining trees.

use crate::file_lock::{with_file_lock, LockOptions};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// `RetentionPolicy` (TypeScript default: 14 days, 2 GiB).
#[derive(Debug, Clone, Copy)]
pub struct RetentionPolicy {
    /// Maximum age of an unleased result.
    pub max_age: Duration,
    /// Size budget across all sessions.
    pub max_size_bytes: u64,
}

impl Default for RetentionPolicy {
    fn default() -> Self {
        Self {
            max_age: Duration::from_secs(14 * 86_400),
            max_size_bytes: 2 * 1024 * 1024 * 1024,
        }
    }
}

/// Engine feedback files older than this are removed (`MAX_AGE` in `engine-cost.ts`).
const ENGINE_COST_MAX_AGE: Duration = Duration::from_secs(14 * 86_400);

fn not_found(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::NotFound
}

fn ms(t: SystemTime) -> f64 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_secs_f64() * 1000.0,
        Err(e) => -(e.duration().as_secs_f64() * 1000.0),
    }
}

/// Recursive size; entries vanishing during the walk no longer count.
fn directory_size(dir: &Path) -> io::Result<u64> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(0);
    };
    let mut size = 0;
    for entry in entries.flatten() {
        let full = entry.path();
        match entry.file_type() {
            Ok(t) if t.is_dir() => size += directory_size(&full)?,
            Ok(_) => match fs::metadata(&full) {
                Ok(m) => size += m.len(),
                Err(e) if not_found(&e) => {}
                Err(e) => return Err(e),
            },
            Err(e) if not_found(&e) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(size)
}

fn dirs(path: &Path) -> Vec<fs::DirEntry> {
    fs::read_dir(path)
        .map(|it| {
            it.flatten()
                .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
                .collect()
        })
        .unwrap_or_default()
}

/// Lease marker name `<8 chars of [0-9A-Z]>.<13 digits>`.
fn lease_fields(name: &str) -> Option<(&str, f64)> {
    let (id, expiry) = name.split_once('.')?;
    let ok_id = id.len() == 8
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || b.is_ascii_uppercase());
    let ok_expiry = expiry.len() == 13 && expiry.bytes().all(|b| b.is_ascii_digit());
    (ok_id && ok_expiry).then(|| (id, expiry.parse().unwrap_or(0.0)))
}

struct Stored {
    path: PathBuf,
    mtime: f64,
    size: u64,
}

/// `pruneManaStore(home, policy)`.
pub fn prune_mana_store(home: &Path, policy: RetentionPolicy) -> io::Result<()> {
    with_file_lock(
        &home.join(".proof-retention.lock"),
        LockOptions::default(),
        || prune_unlocked(home, policy),
    )?;
    prune_engine_costs(home);
    Ok(())
}

fn prune_unlocked(home: &Path, policy: RetentionPolicy) -> io::Result<()> {
    let sessions_root = home.join("sessions");
    let sessions = dirs(&sessions_root);
    let now = ms(SystemTime::now());
    let max_age_ms = policy.max_age.as_secs_f64() * 1000.0;
    let mut results: Vec<Stored> = Vec::new();
    let mut leased_bytes = 0u64;
    for session in &sessions {
        let results_root = session.path().join("results");
        let entries = dirs(&results_root);
        let lease_dir = session.path().join("leases");
        let mut leases = std::collections::HashSet::new();
        let markers = match fs::read_dir(&lease_dir) {
            Ok(it) => it.flatten().collect::<Vec<_>>(),
            Err(e) if not_found(&e) => vec![],
            Err(e) => return Err(e),
        };
        for marker in markers {
            let name = marker.file_name().to_string_lossy().into_owned();
            let is_file = marker.file_type().map(|t| t.is_file()).unwrap_or(false);
            let Some((id, expiry)) = lease_fields(&name).filter(|_| is_file) else {
                continue;
            };
            if expiry > now {
                leases.insert(id.to_owned());
            } else if let Err(e) = fs::remove_file(marker.path()) {
                if !not_found(&e) {
                    return Err(e);
                }
            }
        }
        for entry in entries {
            let full = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if leases.contains(&name) {
                leased_bytes += directory_size(&full)?;
                continue;
            }
            let meta = match fs::metadata(&full) {
                Ok(m) => m,
                Err(e) if not_found(&e) => continue,
                Err(e) => return Err(e),
            };
            let mtime = ms(meta.modified()?);
            if now - mtime > max_age_ms {
                let _ = fs::remove_dir_all(&full);
                continue;
            }
            results.push(Stored {
                size: directory_size(&full)?,
                path: full,
                mtime,
            });
        }
    }
    let mut total = results.iter().map(|r| r.size).sum::<u64>() + leased_bytes;
    results.sort_by(|a, b| a.mtime.total_cmp(&b.mtime));
    for item in &results {
        if total <= policy.max_size_bytes {
            break;
        }
        let _ = fs::remove_dir_all(&item.path);
        total = total.saturating_sub(item.size);
    }
    for session in &sessions {
        let dir = session.path();
        let results_root = dir.join("results");
        let empty = fs::read_dir(&results_root)
            .map(|mut it| it.next().is_none())
            .unwrap_or(true);
        if empty {
            let _ = fs::remove_dir(&results_root);
            if fs::read_dir(&dir)
                .map(|mut it| it.next().is_none())
                .unwrap_or(true)
            {
                let _ = fs::remove_dir(&dir);
            }
        }
    }
    Ok(())
}

/// `pruneEngineCosts(home)`: failures are ignored, like the TypeScript `.catch`.
pub fn prune_engine_costs(home: &Path) {
    let root = home.join("workspaces");
    let Ok(entries) = fs::read_dir(&root) else {
        return;
    };
    let old = |file: &Path| {
        fs::metadata(file)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok())
            .is_some_and(|age| age >= ENGINE_COST_MAX_AGE)
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let hex = name.len() == 16 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        if !hex {
            continue;
        }
        let file = root.join(&name).join("engine-cost.json");
        if !old(&file) {
            continue;
        }
        let lock = PathBuf::from(format!("{}.lock", file.display()));
        let _ = with_file_lock(&lock, LockOptions::default(), || {
            if old(&file) {
                fs::remove_file(&file)?;
            }
            Ok(())
        });
    }
}

/// `mana internal prune <home> <maxAgeDays> <maxSizeBytes>`, for the parity contract.
pub fn run_internal(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let [home, days, bytes] = args else {
        return Err("usage: internal prune <home> <maxAgeDays> <maxSizeBytes>".into());
    };
    let days: f64 = days.parse()?;
    prune_mana_store(
        Path::new(home),
        RetentionPolicy {
            max_age: Duration::from_secs_f64(days * 86_400.0),
            max_size_bytes: bytes.parse()?,
        },
    )?;
    Ok(())
}
