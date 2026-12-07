//! File identity and timestamps from an open handle for source and skill receipts.
//! Win32 values target Node/libuv's st_dev, st_ino, st_mtim and st_ctim.
//! Windows parity must be qualified on the real host.
use std::fs::File;
use std::io;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileIdentity {
    pub dev: u64,
    pub ino: u64,
    pub size: u64,
    pub modified: (i64, i64),
    pub changed: (i64, i64),
}

impl FileIdentity {
    pub fn stamp(&self) -> String {
        let n = crate::js_json::number_to_string;
        let ms = |(s, ns): (i64, i64)| s as f64 * 1000.0 + ns as f64 / 1e6;
        [
            n(self.ino as f64),
            n(self.size as f64),
            n(ms(self.modified)),
            n(ms(self.changed)),
        ]
        .join("/")
    }
}

#[cfg(unix)]
pub fn identity(file: &File) -> io::Result<FileIdentity> {
    use std::os::unix::fs::MetadataExt;
    let m = file.metadata()?;
    if !m.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a regular file",
        ));
    }
    Ok(FileIdentity {
        dev: m.dev(),
        ino: m.ino(),
        size: m.size(),
        modified: (m.mtime(), m.mtime_nsec()),
        changed: (m.ctime(), m.ctime_nsec()),
    })
}

#[cfg(windows)]
pub fn identity(file: &File) -> io::Result<FileIdentity> {
    use std::mem::{size_of, MaybeUninit};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileBasicInfo, GetFileInformationByHandle, GetFileInformationByHandleEx,
        BY_HANDLE_FILE_INFORMATION, FILE_BASIC_INFO,
    };
    if !file.metadata()?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a regular file",
        ));
    }
    let h = file.as_raw_handle();
    let mut info = MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::zeroed();
    let mut basic = MaybeUninit::<FILE_BASIC_INFO>::zeroed();
    // SAFETY: the two output buffers have the documented sizes and are initialized by
    // successful Win32 calls on the borrowed, still-open file handle.
    let (info, basic) = unsafe {
        if GetFileInformationByHandle(h, info.as_mut_ptr()) == 0 {
            return Err(io::Error::last_os_error());
        }
        if GetFileInformationByHandleEx(
            h,
            FileBasicInfo,
            basic.as_mut_ptr().cast(),
            size_of::<FILE_BASIC_INFO>() as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        (info.assume_init(), basic.assume_init())
    };
    let join = |hi: u32, lo: u32| (u64::from(hi) << 32) | u64::from(lo);
    let unix = |ticks: i64| {
        let ticks = i128::from(ticks) - 116_444_736_000_000_000i128;
        (
            ticks.div_euclid(10_000_000) as i64,
            (ticks.rem_euclid(10_000_000) * 100) as i64,
        )
    };
    Ok(FileIdentity {
        dev: u64::from(info.dwVolumeSerialNumber),
        ino: join(info.nFileIndexHigh, info.nFileIndexLow),
        size: join(info.nFileSizeHigh, info.nFileSizeLow),
        modified: unix(basic.LastWriteTime),
        changed: unix(basic.ChangeTime),
    })
}

#[cfg(not(any(unix, windows)))]
pub fn identity(_: &File) -> io::Result<FileIdentity> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "File identity unavailable",
    ))
}

/// Check the currently named file against the original handle. A replaced file cannot
/// supply evidence even when its size is unchanged.
pub fn unchanged(file: &File, path: &std::path::Path, before: &FileIdentity) -> io::Result<bool> {
    let named = File::open(path)?;
    Ok(identity(file)? == *before && identity(&named)? == *before)
}
