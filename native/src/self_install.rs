//! Native installation, update, rollback and uninstallation — `mana self …` (roadmap R4b).
//!
//! Layout under an install root `R` (default: `%LOCALAPPDATA%\Programs\ManaGate` on Windows,
//! `$XDG_DATA_HOME/mana-gate` or `~/.local/share/mana-gate` elsewhere; `--root` overrides):
//! - `R/versions/<version>-<manifest sha256 prefix>/`: each installed package, copied whole and
//!   verified against its `MANIFEST.json` after the copy;
//! - `R/bin/`: the active package (launcher next to its `references/`, as the launcher expects),
//!   the only directory to put on `PATH`;
//! - `R/install.json`: current and previous versions, history and deferred cleanups, written
//!   through a temporary file and a rename (crash-safe).
//!
//! Guarantees:
//! - integrity: a package is accepted only if `MANIFEST.json` lists exactly its files (no extra,
//!   none missing, no absolute or `..` path, no link) with matching sizes and SHA-256, for this
//!   platform and architecture; `--sha256` pins the manifest itself to the published value (an
//!   update without it is refused unless `--allow-unpinned`);
//! - data: the Mana home (sessions, evidence, indexes) and client configurations are never
//!   touched; only `R` is written;
//! - running executable: `bin/` is updated file by file; a file that cannot be replaced in place
//!   (Windows keeps a running `mana.exe` open) is first renamed aside (`*.old-<n>`, allowed for a
//!   running image) and listed for deferred cleanup at the next `mana self` command;
//! - reversibility: the previous version stays in `versions/`; `mana self rollback` restores it the
//!   same way; uninstall removes `R` only, and only when asked with `--yes`.
//!
//! Windows specifics (PATH registration, the real behaviour of an open image) are qualified on
//! Windows; this module only uses portable file operations.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io;
use std::path::{Component, Path, PathBuf};

const STATE: &str = "install.json";
const MANIFEST: &str = "MANIFEST.json";

fn err(message: impl Into<String>) -> io::Error {
    io::Error::other(message.into())
}

fn sha256_file(path: &Path) -> io::Result<String> {
    Ok(format!("{:x}", Sha256::digest(std::fs::read(path)?)))
}

/// One verified package.
#[derive(Debug, Clone)]
pub struct Package {
    pub dir: PathBuf,
    pub version: String,
    pub manifest_sha256: String,
    pub files: Vec<(String, u64, String)>,
}

impl Package {
    /// Directory name under `versions/`.
    pub fn slot(&self) -> String {
        format!("{}-{}", self.version, &self.manifest_sha256[..12])
    }
}

fn safe_relative(path: &str) -> bool {
    let p = Path::new(path);
    !path.is_empty()
        && !path.contains('\\')
        && p.components().all(|c| matches!(c, Component::Normal(_)))
}

fn walk(dir: &Path, base: &Path, out: &mut Vec<String>) -> io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let path = entry.path();
        if kind.is_symlink() {
            return Err(err(format!("link in package: {}", path.display())));
        }
        if kind.is_dir() {
            walk(&path, base, out)?;
        } else {
            let relative = path
                .strip_prefix(base)
                .map_err(|_| err("path outside package"))?;
            out.push(relative.to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}

/// Verify `dir` against its `MANIFEST.json`, and the manifest against `pinned` when given.
pub fn verify(dir: &Path, pinned: Option<&str>) -> io::Result<Package> {
    let manifest_path = dir.join(MANIFEST);
    let manifest_sha256 =
        sha256_file(&manifest_path).map_err(|_| err("no MANIFEST.json in the package"))?;
    if let Some(expected) = pinned {
        if !expected.eq_ignore_ascii_case(&manifest_sha256) {
            return Err(err(format!(
                "MANIFEST.json SHA-256 {manifest_sha256} does not match the pinned {expected}"
            )));
        }
    }
    let manifest: Value = serde_json::from_slice(&std::fs::read(&manifest_path)?)
        .map_err(|_| err("MANIFEST.json is not JSON"))?;
    if manifest.get("format").and_then(Value::as_str) != Some("mana.native-package.v1") {
        return Err(err("unknown package format"));
    }
    let platform = match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    if manifest.get("platform").and_then(Value::as_str) != Some(platform)
        || manifest.get("arch").and_then(Value::as_str) != Some(arch)
    {
        return Err(err(format!("package is not for {platform}-{arch}")));
    }
    let version = manifest
        .get("version")
        .and_then(Value::as_str)
        .filter(|v| {
            !v.is_empty()
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b".-+_".contains(&b))
        })
        .ok_or_else(|| err("invalid package version"))?
        .to_owned();
    let mut files = Vec::new();
    for f in manifest
        .get("files")
        .and_then(Value::as_array)
        .ok_or_else(|| err("no file list"))?
    {
        let path = f.get("path").and_then(Value::as_str).unwrap_or("");
        let size = f
            .get("size")
            .and_then(Value::as_u64)
            .ok_or_else(|| err("missing size"))?;
        let sha = f
            .get("sha256")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_ascii_lowercase();
        if !safe_relative(path) || path == MANIFEST || sha.len() != 64 {
            return Err(err(format!("invalid manifest entry: {path}")));
        }
        files.push((path.to_owned(), size, sha));
    }
    let mut listed: Vec<&str> = files.iter().map(|(p, _, _)| p.as_str()).collect();
    listed.sort();
    if listed.windows(2).any(|w| w[0] == w[1]) {
        return Err(err("duplicate manifest entry"));
    }
    let mut present = Vec::new();
    walk(dir, dir, &mut present)?;
    present.retain(|p| p != MANIFEST);
    present.sort();
    if present != listed {
        let extra: Vec<_> = present
            .iter()
            .filter(|p| !listed.contains(&p.as_str()))
            .take(3)
            .collect();
        return Err(err(format!(
            "package files differ from MANIFEST.json (extra: {extra:?})"
        )));
    }
    for (path, size, sha) in &files {
        let full = dir.join(path);
        if std::fs::metadata(&full)?.len() != *size || &sha256_file(&full)? != sha {
            return Err(err(format!("integrity check failed: {path}")));
        }
    }
    let launcher = if cfg!(windows) { "mana.exe" } else { "mana" };
    if !files.iter().any(|(p, _, _)| p == launcher) {
        return Err(err("package has no launcher"));
    }
    Ok(Package {
        dir: dir.to_path_buf(),
        version,
        manifest_sha256,
        files,
    })
}

/// The persisted installation state.
pub fn read_state(root: &Path) -> Value {
    std::fs::read(root.join(STATE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| json!({"format": "mana.install-state.v1", "current": null, "previous": null, "history": [], "cleanup": []}))
}

fn write_state(root: &Path, state: &Value) -> io::Result<()> {
    let tmp = root.join(format!("{STATE}.tmp-{}", std::process::id()));
    std::fs::write(&tmp, serde_json::to_vec_pretty(state)?)?;
    std::fs::rename(&tmp, root.join(STATE))
}

fn copy_tree(from: &Path, to: &Path, files: &[(String, u64, String)]) -> io::Result<()> {
    for (path, _, _) in files {
        let target = to.join(path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(from.join(path), &target)?;
    }
    std::fs::copy(from.join(MANIFEST), to.join(MANIFEST))?;
    Ok(())
}

/// Copy a verified package into `versions/`, then verify the copy. Idempotent.
fn stage(root: &Path, package: &Package) -> io::Result<PathBuf> {
    let slot = root.join("versions").join(package.slot());
    if slot.is_dir() && verify(&slot, Some(&package.manifest_sha256)).is_ok() {
        return Ok(slot);
    }
    let tmp = root.join("versions").join(format!(
        ".staging-{}-{}",
        package.slot(),
        std::process::id()
    ));
    std::fs::create_dir_all(&tmp)?;
    copy_tree(&package.dir, &tmp, &package.files)?;
    verify(&tmp, Some(&package.manifest_sha256))?;
    if slot.exists() {
        // An earlier, damaged copy: moved aside, never trusted.
        std::fs::rename(
            &slot,
            root.join("versions").join(format!(
                ".damaged-{}-{}",
                package.slot(),
                std::process::id()
            )),
        )?;
    }
    std::fs::rename(&tmp, &slot)?;
    Ok(slot)
}

/// Replace one file of `bin/`, renaming the old one aside when it cannot be overwritten
/// (a running Windows image). Returns the aside path to clean later, if any.
fn replace_file(source: &Path, target: &Path, counter: &mut u32) -> io::Result<Option<PathBuf>> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let incoming = target.with_extension(format!(
        "{}new",
        target
            .extension()
            .map(|e| format!("{}.", e.to_string_lossy()))
            .unwrap_or_default()
    ));
    std::fs::copy(source, &incoming)?;
    let mut aside = None;
    if target.exists() && std::fs::rename(&incoming, target).is_err() {
        *counter += 1;
        let moved = PathBuf::from(format!(
            "{}.old-{}-{}",
            target.display(),
            std::process::id(),
            counter
        ));
        std::fs::rename(target, &moved)?;
        aside = Some(moved);
        std::fs::rename(&incoming, target)?;
    } else if !target.exists() {
        std::fs::rename(&incoming, target)?;
    }
    Ok(aside)
}

/// Make `slot` the content of `bin/`: every listed file replaced, files of the previous version
/// that the new one lacks removed (or set aside), then verified.
fn activate(root: &Path, slot: &Path, state: &mut Value) -> io::Result<()> {
    let package = verify(slot, None)?;
    let bin = root.join("bin");
    std::fs::create_dir_all(&bin)?;
    let mut counter = 0;
    let mut cleanup: Vec<Value> = state["cleanup"].as_array().cloned().unwrap_or_default();
    for (path, _, _) in &package.files {
        if let Some(aside) = replace_file(&slot.join(path), &bin.join(path), &mut counter)? {
            cleanup.push(json!(aside.to_string_lossy()));
        }
    }
    if let Some(aside) = replace_file(&slot.join(MANIFEST), &bin.join(MANIFEST), &mut counter)? {
        cleanup.push(json!(aside.to_string_lossy()));
    }
    let mut present = Vec::new();
    walk(&bin, &bin, &mut present)?;
    for stale in present.iter().filter(|p| {
        p.as_str() != MANIFEST
            && !package.files.iter().any(|(f, _, _)| f == *p)
            && !p.contains(".old-")
    }) {
        let full = bin.join(stale);
        if std::fs::remove_file(&full).is_err() {
            counter += 1;
            let moved = PathBuf::from(format!(
                "{}.old-{}-{}",
                full.display(),
                std::process::id(),
                counter
            ));
            std::fs::rename(&full, &moved)?;
            cleanup.push(json!(moved.to_string_lossy()));
        }
    }
    state["cleanup"] = Value::Array(cleanup);
    verify_bin(&bin)?;
    Ok(())
}

/// `bin/` must match its own manifest, ignoring set-aside files.
fn verify_bin(bin: &Path) -> io::Result<()> {
    let manifest: Value = serde_json::from_slice(&std::fs::read(bin.join(MANIFEST))?)
        .map_err(|_| err("bin manifest"))?;
    for f in manifest["files"].as_array().into_iter().flatten() {
        let path = f["path"].as_str().unwrap_or("");
        if sha256_file(&bin.join(path))? != f["sha256"].as_str().unwrap_or("") {
            return Err(err(format!(
                "bin/{path} does not match the active manifest"
            )));
        }
    }
    Ok(())
}

/// Delete the files set aside by earlier operations, keeping those still in use.
pub fn cleanup(root: &Path) -> io::Result<usize> {
    let mut state = read_state(root);
    let pending: Vec<Value> = state["cleanup"].as_array().cloned().unwrap_or_default();
    let mut kept = Vec::new();
    let mut removed = 0;
    for p in pending {
        let path = PathBuf::from(p.as_str().unwrap_or(""));
        // Only files set aside inside this installation's bin/.
        if !path.starts_with(root.join("bin")) || !path.to_string_lossy().contains(".old-") {
            continue;
        }
        if !path.exists() || std::fs::remove_file(&path).is_ok() {
            removed += 1;
        } else {
            kept.push(p);
        }
    }
    if removed > 0 {
        state["cleanup"] = Value::Array(kept);
        write_state(root, &state)?;
    }
    Ok(removed)
}

fn entry(package: &Package, slot: &Path) -> Value {
    json!({"version": package.version, "slot": slot.file_name().map(|n| n.to_string_lossy().to_string()), "manifestSha256": package.manifest_sha256})
}

/// Install or update from an extracted package directory. Returns the new state.
pub fn install(
    root: &Path,
    package_dir: &Path,
    pinned: Option<&str>,
    require_pin: bool,
) -> io::Result<Value> {
    if require_pin && pinned.is_none() {
        return Err(err(
            "an update needs --sha256 <MANIFEST.json SHA-256> (or --allow-unpinned)",
        ));
    }
    let package = verify(package_dir, pinned)?;
    std::fs::create_dir_all(root.join("versions"))?;
    let _ = cleanup(root);
    let mut state = read_state(root);
    let slot = stage(root, &package)?;
    let current = state["current"].clone();
    if current["manifestSha256"].as_str() == Some(package.manifest_sha256.as_str()) {
        return Ok(json!({"action": "unchanged", "state": state}));
    }
    activate(root, &slot, &mut state)?;
    state["previous"] = current.clone();
    state["current"] = entry(&package, &slot);
    let mut history = state["history"].as_array().cloned().unwrap_or_default();
    history.push(json!({"at": crate::runtime::iso(crate::runtime::now_ms()), "action": if current.is_null() {"install"} else {"update"}, "version": package.version, "manifestSha256": package.manifest_sha256}));
    state["history"] = Value::Array(history);
    write_state(root, &state)?;
    Ok(json!({"action": if current.is_null() {"installed"} else {"updated"}, "state": state}))
}

/// Return to the previous version.
pub fn rollback(root: &Path) -> io::Result<Value> {
    let mut state = read_state(root);
    let previous = state["previous"].clone();
    let slot_name = previous["slot"]
        .as_str()
        .ok_or_else(|| err("no previous version to roll back to"))?;
    let slot = root.join("versions").join(slot_name);
    let package = verify(&slot, previous["manifestSha256"].as_str())?;
    activate(root, &slot, &mut state)?;
    let current = state["current"].clone();
    state["current"] = entry(&package, &slot);
    state["previous"] = current;
    let mut history = state["history"].as_array().cloned().unwrap_or_default();
    history.push(json!({"at": crate::runtime::iso(crate::runtime::now_ms()), "action": "rollback", "version": package.version, "manifestSha256": package.manifest_sha256}));
    state["history"] = Value::Array(history);
    write_state(root, &state)?;
    Ok(json!({"action": "rolled-back", "state": state}))
}

/// Remove the installation root `R` (bin, versions, state). The Mana home and client
/// configurations are not part of it and are kept.
pub fn uninstall(root: &Path) -> io::Result<Value> {
    let state = read_state(root);
    if state["current"].is_null() && !root.join("bin").exists() {
        return Err(err("no Mana Gate installation under this root"));
    }
    // A running launcher in bin/ cannot be deleted on Windows: the root is renamed aside first,
    // then removed; what remains is reported for the user to delete after exit.
    let aside = root.with_file_name(format!(
        "{}.removed-{}",
        root.file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        std::process::id()
    ));
    let target = if std::fs::rename(root, &aside).is_ok() {
        aside
    } else {
        root.to_path_buf()
    };
    let complete = std::fs::remove_dir_all(&target).is_ok();
    Ok(
        json!({"action": "uninstalled", "removed": complete, "left": if complete { Value::Null } else { json!(target.to_string_lossy()) },
        "kept": ["the Mana home (sessions, evidence, indexes)", "client configurations: run `mana deactivate <client>` in each project first"]}),
    )
}

/// The default install root for this platform.
pub fn default_root() -> Option<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("ManaGate"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share"))
            })
            .map(|d| d.join("mana-gate"))
    }
}

/// `mana self <status|verify|install|update|rollback|uninstall|cleanup> …`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "self" {
        return None;
    }
    let (op, rest) = rest.split_first()?;
    let mut root = None;
    let mut pinned = None;
    let mut unpinned = false;
    let mut yes = false;
    let mut positional = Vec::new();
    let mut i = 0;
    while i < rest.len() {
        match rest[i].as_str() {
            "--root" => {
                root = rest.get(i + 1).map(PathBuf::from);
                i += 1;
            }
            "--sha256" => {
                pinned = rest.get(i + 1).cloned();
                i += 1;
            }
            "--allow-unpinned" => unpinned = true,
            "--yes" => yes = true,
            other if other.starts_with("--") => return Some(crate::usage_exit()),
            other => positional.push(other.to_owned()),
        }
        i += 1;
    }
    let Some(root) = root.or_else(default_root) else {
        return Some(crate::error_exit(
            "No install root: pass --root <directory>",
        ));
    };
    let result = match (op.as_str(), positional.as_slice()) {
        ("status", []) => Ok(json!({"root": root.to_string_lossy(), "state": read_state(&root)})),
        ("verify", [dir]) => verify(Path::new(dir), pinned.as_deref()).map(|p| {
            json!({"verified": true, "version": p.version, "manifestSha256": p.manifest_sha256, "files": p.files.len()})
        }),
        ("install", [dir]) => install(&root, Path::new(dir), pinned.as_deref(), false),
        ("update", [dir]) => install(&root, Path::new(dir), pinned.as_deref(), !unpinned),
        ("rollback", []) => rollback(&root),
        ("cleanup", []) => cleanup(&root).map(|n| json!({"removed": n})),
        ("uninstall", []) if yes => uninstall(&root),
        ("uninstall", []) => Err(err("uninstall removes the installation root; confirm with --yes")),
        _ => return Some(crate::usage_exit()),
    };
    match result {
        Ok(v) => {
            println!("{v}");
            Some(0)
        }
        Err(e) => Some(crate::error_exit(&e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn package(dir: &Path, version: &str, launcher_bytes: &[u8], extra: &[(&str, &str)]) -> String {
        std::fs::create_dir_all(dir.join("references")).unwrap();
        let launcher = if cfg!(windows) { "mana.exe" } else { "mana" };
        std::fs::write(dir.join(launcher), launcher_bytes).unwrap();
        let mut files = vec![(launcher.to_owned(), launcher_bytes.to_vec())];
        for (p, body) in extra {
            let full = dir.join(p);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(&full, body).unwrap();
            files.push((p.to_string(), body.as_bytes().to_vec()));
        }
        let platform = match std::env::consts::OS {
            "windows" => "win32",
            "macos" => "darwin",
            o => o,
        };
        let arch = match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            a => a,
        };
        let list: Vec<Value> = files
            .iter()
            .map(|(p, b)| json!({"path": p, "size": b.len(), "sha256": format!("{:x}", Sha256::digest(b))}))
            .collect();
        let m = json!({"format": "mana.native-package.v1", "name": "t", "version": version, "platform": platform, "arch": arch, "nodeRequired": false, "files": list});
        let bytes = serde_json::to_vec_pretty(&m).unwrap();
        std::fs::write(dir.join(MANIFEST), &bytes).unwrap();
        format!("{:x}", Sha256::digest(&bytes))
    }

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("mana-self-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn install_update_rollback_uninstall_keep_integrity() {
        let t = temp("cycle");
        let (p1, p2, root) = (t.join("p1"), t.join("p2"), t.join("root"));
        let h1 = package(
            &p1,
            "1.0.0",
            b"one",
            &[("references/a.md", "a"), ("references/old.md", "o")],
        );
        let h2 = package(&p2, "1.1.0", b"two", &[("references/a.md", "A")]);
        let launcher = root
            .join("bin")
            .join(if cfg!(windows) { "mana.exe" } else { "mana" });
        let r = install(&root, &p1, Some(&h1), false).unwrap();
        assert_eq!(r["action"], "installed");
        assert_eq!(std::fs::read(&launcher).unwrap(), b"one");
        // An update needs a pin; a wrong pin is refused and changes nothing.
        assert!(install(&root, &p2, None, true).is_err());
        assert!(install(&root, &p2, Some(&h1), true).is_err());
        assert_eq!(std::fs::read(&launcher).unwrap(), b"one");
        let r = install(&root, &p2, Some(&h2), true).unwrap();
        assert_eq!(r["action"], "updated");
        assert_eq!(std::fs::read(&launcher).unwrap(), b"two");
        assert!(
            !root.join("bin/references/old.md").exists(),
            "files the new version lacks are removed"
        );
        assert_eq!(
            install(&root, &p2, Some(&h2), true).unwrap()["action"],
            "unchanged"
        );
        let r = rollback(&root).unwrap();
        assert_eq!(r["state"]["current"]["version"], "1.0.0");
        assert_eq!(std::fs::read(&launcher).unwrap(), b"one");
        assert_eq!(
            std::fs::read(root.join("bin/references/old.md")).unwrap(),
            b"o"
        );
        let r = uninstall(&root).unwrap();
        assert_eq!(r["removed"], true);
        assert!(!root.exists());
        assert!(
            p1.join(MANIFEST).exists(),
            "the source package is never touched"
        );
    }

    #[test]
    fn tampered_or_foreign_packages_are_refused() {
        let t = temp("tamper");
        let p = t.join("p");
        let h = package(&p, "1.0.0", b"one", &[("references/a.md", "a")]);
        assert!(verify(&p, Some(&h)).is_ok());
        std::fs::write(p.join("references/a.md"), "changed").unwrap();
        assert!(verify(&p, None)
            .unwrap_err()
            .to_string()
            .contains("integrity"));
        std::fs::write(p.join("references/a.md"), "a").unwrap();
        std::fs::write(p.join("references/extra.md"), "x").unwrap();
        assert!(verify(&p, None).unwrap_err().to_string().contains("differ"));
        std::fs::remove_file(p.join("references/extra.md")).unwrap();
        assert!(
            !safe_relative("../x")
                && !safe_relative("/abs")
                && !safe_relative("a\\b")
                && safe_relative("a/b")
        );
        let mut m: Value =
            serde_json::from_slice(&std::fs::read(p.join(MANIFEST)).unwrap()).unwrap();
        m["arch"] = json!("other-arch");
        std::fs::write(p.join(MANIFEST), serde_json::to_vec(&m).unwrap()).unwrap();
        assert!(verify(&p, None)
            .unwrap_err()
            .to_string()
            .contains("not for"));
    }

    #[test]
    fn a_file_that_cannot_be_overwritten_is_set_aside_and_cleaned_later() {
        // Portable simulation of a busy target: a directory where a file is expected cannot be
        // replaced by rename on any platform, so the aside path is used.
        let t = temp("aside");
        let source = t.join("new");
        std::fs::write(&source, "x").unwrap();
        let target = t.join("busy");
        std::fs::create_dir_all(target.join("inner")).unwrap();
        let mut n = 0;
        let aside = replace_file(&source, &target, &mut n).unwrap();
        assert!(aside.is_some());
        assert_eq!(std::fs::read(&target).unwrap(), b"x");
    }
}
