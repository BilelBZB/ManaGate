//! Git index fingerprint recorded after each run (`results/<id>/git-index.json`), so that result
//! reuse advice ([`crate::reuse`]) sees any staging, commit or checkout made after the run, even
//! within the same millisecond, and is not fooled by the stat-cache refresh that read-only Git
//! commands (`git status`, `git diff`) write into the index while they run.
//!
//! The digest covers only the content of each index entry — mode, object ID, flags (stage, name
//! length, extended flags) and path — never the stat fields (ctime, mtime, dev, ino, uid, gid,
//! size) that a refresh rewrites. Index versions 2 and 3 are read; version 4 (prefix-compressed
//! paths) and anything malformed give `null`, and the reuse advice then falls back to a
//! conservative timestamp rule. Same bytes as `src/core/storage/git-index.ts`.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The Git directory of the repository containing `cwd` (a `.git` directory, or the target of a
/// `.git` file as in linked worktrees), searched upwards.
pub fn find_git_dir(cwd: &Path) -> Option<PathBuf> {
    let mut dir = Some(cwd);
    while let Some(d) = dir {
        let candidate = d.join(".git");
        if candidate.is_dir() {
            return Some(candidate);
        }
        if candidate.is_file() {
            let text = std::fs::read_to_string(&candidate).ok()?;
            let target = text.lines().next()?.strip_prefix("gitdir:")?.trim();
            let path = Path::new(target);
            return Some(if path.is_absolute() {
                path.to_path_buf()
            } else {
                d.join(path)
            });
        }
        dir = d.parent();
    }
    None
}

/// Digest of the index entries' content, or `None` when the index is absent, of version 4, or
/// malformed.
pub fn digest(index: &[u8]) -> Option<String> {
    if index.len() < 12 || &index[..4] != b"DIRC" {
        return None;
    }
    let version = u32::from_be_bytes(index[4..8].try_into().ok()?);
    if version != 2 && version != 3 {
        return None;
    }
    let count = u32::from_be_bytes(index[8..12].try_into().ok()?) as usize;
    let mut hash = Sha256::new();
    hash.update(version.to_be_bytes());
    let mut at = 12usize;
    for _ in 0..count {
        let fixed = index.get(at..at + 62)?;
        let flags = u16::from_be_bytes([fixed[60], fixed[61]]);
        let extended = version == 3 && flags & 0x4000 != 0;
        let header = if extended { 64 } else { 62 };
        let name_start = at + header;
        let name_len = index.get(name_start..)?.iter().position(|b| *b == 0)?;
        hash.update(&fixed[24..28]); // mode
        hash.update(&fixed[40..60]); // object ID
        hash.update(flags.to_be_bytes());
        if extended {
            hash.update(index.get(at + 62..at + 64)?);
        }
        hash.update(&index[name_start..name_start + name_len]);
        hash.update([0u8]);
        // On-disk entry size for versions 2 and 3: header + name, NUL-padded to 8 bytes.
        at += (header + name_len + 8) & !7;
    }
    Some(format!("{:x}", hash.finalize()))
}

/// The fingerprint of the repository containing `cwd`: `Some(None)` for a repository whose
/// index cannot be fingerprinted, `None` outside any repository.
pub fn fingerprint(cwd: &Path) -> Option<Option<String>> {
    let git = find_git_dir(cwd)?;
    Some(
        std::fs::read(git.join("index"))
            .ok()
            .and_then(|b| digest(&b)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(mtime: u32, sha: u8, path: &str) -> Vec<u8> {
        let mut e = vec![0u8; 62];
        e[8..12].copy_from_slice(&mtime.to_be_bytes()); // mtime seconds: a stat field
        e[24..28].copy_from_slice(&0o100644u32.to_be_bytes());
        e[40..60].copy_from_slice(&[sha; 20]);
        e[60..62].copy_from_slice(&(path.len() as u16).to_be_bytes());
        e.extend_from_slice(path.as_bytes());
        let size = (62 + path.len() + 8) & !7;
        e.resize(size, 0);
        e
    }

    fn index(entries: &[Vec<u8>]) -> Vec<u8> {
        let mut v = b"DIRC".to_vec();
        v.extend_from_slice(&2u32.to_be_bytes());
        v.extend_from_slice(&(entries.len() as u32).to_be_bytes());
        for e in entries {
            v.extend_from_slice(e);
        }
        v.extend_from_slice(&[0u8; 20]); // trailing checksum, ignored
        v
    }

    #[test]
    fn stat_refresh_keeps_the_digest_and_staging_changes_it() {
        let base = digest(&index(&[entry(1, 1, "a.txt"), entry(1, 2, "src/b.rs")])).unwrap();
        let refreshed = digest(&index(&[entry(99, 1, "a.txt"), entry(99, 2, "src/b.rs")])).unwrap();
        assert_eq!(base, refreshed, "a stat refresh is not a change");
        let staged = digest(&index(&[entry(1, 3, "a.txt"), entry(1, 2, "src/b.rs")])).unwrap();
        assert_ne!(base, staged, "a staged content change is a change");
        let added = digest(&index(&[
            entry(1, 1, "a.txt"),
            entry(1, 2, "src/b.rs"),
            entry(1, 4, "c"),
        ]))
        .unwrap();
        assert_ne!(base, added);
        assert!(
            digest(b"DIRC\0\0\0\x04\0\0\0\0").is_none(),
            "version 4 is not fingerprinted"
        );
        assert!(digest(b"nope").is_none());
    }
}
