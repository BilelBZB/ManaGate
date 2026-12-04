//! Collect bounded Surefire and Failsafe evidence from the invocation directory.
//! Only the standalone internal operation can access files. The render worker remains data-only.
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const LIMIT: u64 = 16 * 1024 * 1024;
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    path: String,
    modified_ns: String,
    changed_ns: Option<String>,
    size: u64,
    xml_sha256: Option<String>,
    suites: Option<Vec<Value>>,
}
#[derive(Default, Serialize)]
struct Inventory {
    reports: Vec<Report>,
    unreadable: usize,
    #[serde(skip)]
    projected: usize,
}

#[cfg(windows)]
fn linked(m: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    m.file_attributes() & 0x400 != 0
}
#[cfg(not(windows))]
fn linked(m: &Metadata) -> bool {
    m.file_type().is_symlink()
}

#[cfg(windows)]
fn handle_path(f: &File) -> io::Result<PathBuf> {
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFinalPathNameByHandleW(
            h: *mut std::ffi::c_void,
            p: *mut u16,
            n: u32,
            flags: u32,
        ) -> u32;
    }
    let mut name = vec![0u16; 32768];
    // The buffer is owned and its capacity is passed in UTF-16 code units.
    let n = unsafe {
        GetFinalPathNameByHandleW(f.as_raw_handle(), name.as_mut_ptr(), name.len() as u32, 0)
    };
    if n == 0 || n as usize >= name.len() {
        return Err(io::Error::last_os_error());
    }
    Ok(std::ffi::OsString::from_wide(&name[..n as usize]).into())
}
#[cfg(target_os = "linux")]
fn handle_path(f: &File) -> io::Result<PathBuf> {
    use std::os::fd::AsRawFd;
    fs::read_link(format!("/proc/self/fd/{}", f.as_raw_fd()))
}
#[cfg(target_os = "macos")]
fn handle_path(f: &File) -> io::Result<PathBuf> {
    use std::os::{fd::AsRawFd, unix::ffi::OsStrExt};
    let mut buf = [0i8; nix::libc::PATH_MAX as usize];
    // F_GETPATH fills a PATH_MAX buffer with the NUL-terminated path for this open descriptor.
    if unsafe { nix::libc::fcntl(f.as_raw_fd(), nix::libc::F_GETPATH, buf.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let bytes = unsafe { std::ffi::CStr::from_ptr(buf.as_ptr()) }.to_bytes();
    Ok(std::ffi::OsStr::from_bytes(bytes).into())
}
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn handle_path(_: &File) -> io::Result<PathBuf> {
    Err(io::Error::other("unsupported file identity"))
}

fn modified_ns(m: &Metadata) -> Option<u128> {
    Some(
        m.modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_nanos(),
    )
}

/// Match Node's stat change timestamp, including replacement with restored length and mtime.
#[cfg(unix)]
fn changed_ns(file: &File) -> Option<i128> {
    use std::os::unix::fs::MetadataExt;
    let m = file.metadata().ok()?;
    Some(i128::from(m.ctime()) * 1_000_000_000 + i128::from(m.ctime_nsec()))
}
#[cfg(windows)]
fn changed_ns(file: &File) -> Option<i128> {
    use std::os::windows::io::AsRawHandle;
    #[repr(C)]
    struct Basic {
        created: i64,
        access: i64,
        written: i64,
        changed: i64,
        attributes: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(
            h: *mut std::ffi::c_void,
            kind: u32,
            data: *mut std::ffi::c_void,
            size: u32,
        ) -> i32;
    }
    let mut info = std::mem::MaybeUninit::<Basic>::uninit();
    // FileBasicInfo writes exactly the fixed ABI structure into this suitably aligned buffer.
    if unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            0,
            info.as_mut_ptr().cast(),
            std::mem::size_of::<Basic>() as u32,
        )
    } == 0
    {
        return None;
    }
    Some((i128::from(unsafe { info.assume_init() }.changed) - 116444736000000000) * 100)
}
#[cfg(not(any(unix, windows)))]
fn changed_ns(_: &File) -> Option<i128> {
    None
}

/// Open without following a final link. Verify the actual handle's path before reading any byte.
fn capture(file: &Path, expected: &Metadata) -> Option<(String, Option<Vec<Value>>, String)> {
    if linked(expected) || !expected.is_file() || expected.len() > LIMIT {
        return None;
    }
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(nix::libc::O_NOFOLLOW | nix::libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000).share_mode(1);
    }
    let f = options.read(true).open(file).ok()?;
    let same = |m: &Metadata| {
        !linked(m)
            && m.is_file()
            && m.len() == expected.len()
            && modified_ns(m) == modified_ns(expected)
    };
    if handle_path(&f).ok()?.as_path() != file || !same(&f.metadata().ok()?) {
        return None;
    }
    let change = changed_ns(&f)?;
    let mut bytes = Vec::new();
    (&f).take(LIMIT + 1).read_to_end(&mut bytes).ok()?;
    if changed_ns(&f) != Some(change)
        || bytes.len() as u64 != expected.len()
        || handle_path(&f).ok()?.as_path() != file
        || !same(&f.metadata().ok()?)
        || !same(&fs::symlink_metadata(file).ok()?)
    {
        return None;
    }
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let suites = std::str::from_utf8(&bytes).ok().and_then(|xml| {
        if xml
            .as_bytes()
            .windows(9)
            .any(|s| s.eq_ignore_ascii_case(b"<!DOCTYPE"))
        {
            None
        } else {
            super::xml::project(xml)
        }
    });
    Some((hash, suites, change.to_string()))
}

fn visit(root: &Path, dir: &Path, depth: usize, inventory: &mut Inventory) -> io::Result<()> {
    if fs::canonicalize(dir).ok().as_deref() != Some(dir) {
        inventory.unreadable += 1;
        return Ok(());
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => {
            inventory.unreadable += 1;
            return Ok(());
        }
    };
    for entry in entries {
        let Ok(entry) = entry else {
            inventory.unreadable += 1;
            continue;
        };
        let p = entry.path();
        let Ok(kind) = entry.file_type() else {
            inventory.unreadable += 1;
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            inventory.unreadable += 1;
            continue;
        };
        let parent = dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let in_reports = matches!(parent, "surefire-reports" | "failsafe-reports")
            && dir
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|s| s == "target");
        if !kind.is_dir() && !in_reports {
            continue;
        }
        let Ok(m) = fs::symlink_metadata(&p) else {
            inventory.unreadable += 1;
            continue;
        };
        if linked(&m) {
            continue;
        }
        if in_reports {
            let lower = name.to_ascii_lowercase();
            if !m.is_file() || !lower.starts_with("test-") || !lower.ends_with(".xml") {
                continue;
            }
            if inventory.reports.len() >= 4096 {
                return Err(io::Error::other("report inventory limit"));
            }
            let (xml_sha256, suites, changed_ns) = capture(&p, &m)
                .map_or((None, None, None), |(sha, s, change)| {
                    (Some(sha), s, Some(change))
                });
            if let Some(ref s) = suites {
                inventory.projected = inventory
                    .projected
                    .saturating_add(serde_json::to_vec(s)?.len());
            }
            if inventory.projected > 8 * 1024 * 1024 {
                return Err(io::Error::other("report projection limit"));
            }
            let rel = p.strip_prefix(root).map_err(io::Error::other)?;
            let relative = rel
                .iter()
                .map(|x| x.to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            inventory.reports.push(Report {
                path: relative,
                modified_ns: modified_ns(&m).map_or_else(String::new, |v| v.to_string()),
                size: m.len(),
                changed_ns,
                xml_sha256,
                suites,
            });
        } else if m.is_dir()
            && !name.starts_with('.')
            && !matches!(name, "node_modules" | "dist" | "build" | "out" | "coverage")
        {
            if parent == "target" && !matches!(name, "surefire-reports" | "failsafe-reports") {
                continue;
            }
            if depth >= 24 && parent != "target" && name != "target" {
                inventory.unreadable += 1;
                continue;
            }
            visit(root, &p, depth + 1, inventory)?;
        }
    }
    Ok(())
}

/// Emit only redacted projections, digests and relative report paths for this working tree.
pub(crate) fn snapshot() -> Result<Value, Box<dyn std::error::Error>> {
    let root = fs::canonicalize(".")?;
    let mut inventory = Inventory::default();
    visit(&root, &root, 0, &mut inventory)?;
    Ok(serde_json::to_value(inventory)?)
}

/// Standalone inventory for installation diagnostics.
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    serde_json::to_writer(io::stdout().lock(), &snapshot()?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn report_reader_checks_identity_limits_malformed_xml_and_both_lanes() {
        let scratch = std::env::temp_dir().join(format!(
            "mana-p1-reports-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&scratch).unwrap();
        let root = scratch.canonicalize().unwrap();
        let dir = root.join("orders/target/failsafe-reports");
        fs::create_dir_all(&dir).unwrap();
        let xml = dir.join("TEST-X.xml");
        fs::write(
            &xml,
            "<testsuite tests='1'><testcase name='ok'/></testsuite>",
        )
        .unwrap();
        let previous = fs::metadata(&xml).unwrap();
        let (hash, suites, _) = capture(&xml, &previous).unwrap();
        assert_eq!(hash.len(), 64);
        assert_eq!(suites.unwrap()[0]["tests"], 1);
        fs::write(&xml, "<bad>").unwrap();
        assert!(capture(&xml, &previous).is_none());
        assert!(capture(&xml, &fs::metadata(&xml).unwrap())
            .unwrap()
            .1
            .is_none());
        let giant = dir.join("TEST-large.xml");
        File::create(&giant).unwrap().set_len(LIMIT + 1).unwrap();
        assert!(capture(&giant, &fs::metadata(&giant).unwrap()).is_none());
        let dir2 = root.join("users/target/surefire-reports");
        fs::create_dir_all(&dir2).unwrap();
        fs::write(dir2.join("TEST-B.xml"), "<testsuite tests='0'/>").unwrap();
        let outside = root.join("other");
        fs::create_dir(&outside).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&dir2, outside.join("link")).unwrap();
        #[cfg(windows)]
        {
            let junction = outside.join("linked-module");
            let output = std::process::Command::new("cmd.exe")
                .args(["/d", "/c", "mklink", "/J"])
                .arg(&junction)
                .arg(root.join("users"))
                .output()
                .unwrap();
            assert!(output.status.success());
        }
        let mut inventory = Inventory::default();
        visit(&root, &root, 0, &mut inventory).unwrap();
        assert_eq!(inventory.reports.len(), 3);
        assert!(inventory
            .reports
            .iter()
            .all(|r| !r.path.contains("linked-module")));
    }
}
