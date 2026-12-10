//! Native `mana run`: execution, reduction and delivery of one command, twin of `runCommand` and
//! `runPassthroughCommand` (`src/core/process/runner.ts`), `executeManaCommand` and
//! `reduceExecution` (`src/core/execution/execute.ts`), `reduceLiquibase`
//! (`src/reducers/liquibase/reducer.ts`), the store primitives of `ResultStore`
//! (`create`, `writeJson`, `pruneIfDueBestEffort`) and `runCli` (`src/cli/run.ts`) (R6, lot L2).
//!
//! What is native here: session resolution, result allocation, environment normalization, the
//! spawn without shell, streaming redaction to `stdout.log`/`stderr.log` (0600), the 30-minute
//! bound with tree stop, `metadata.json`, retention, the generic and Liquibase reducers,
//! `SessionStateStore.deliver` and the CLI rendering, and the developer-tool reducers (git, rg, ls,
//! find, cat, tsc, ng, psql, npm, docker and the declarative profiles, `dev_tools.rs`).
//!
//! `--memory` (`runInMemory`), `--observe` (`recordSimulation`) and `mana reduce` outside the Alpha
//! native routes (`runCli(reduce=true)`: minimal context mode, `CaptureSink` fallback) run natively
//! as well.
//!
//! Maven runs natively too (`maven_run.rs`: batch mode, report inventory before the build, fresh
//! report archive, TypeScript renderer).
//!
//! Windows development shims (`mvn`, `npm`, `npx`, `tsc`, `ng`, `gradle`, `liquibase`, with or
//! without `.cmd`/`.bat`) are resolved and quoted as `cross-spawn` does (`win_shim.rs`).
//!
//! Still delegated to the TypeScript launcher, **before anything runs**: the opt-in
//! native Maven renderer, a shim
//! `cross-spawn` would not resolve, a shim script with a shebang, a line break in a shim argument, a declarative profile whose patterns do not
//! compile natively,
//! and any failure before the
//! child starts (the TypeScript launcher then reports it in its own words).
//!
//! Deliberate differences, all on paths TypeScript leaves unbounded or racy:
//! - the child runs in its own process group (Unix) or Job Object (Windows); at the deadline the
//!   whole tree receives SIGTERM, then SIGKILL 5 s later (TypeScript signals the leader only), and
//!   Ctrl+C stops the tree and exits 130 without publishing metadata, as an interrupted Node does;
//! - the spawn error text is `Error: spawn <executable> <ENOENT|EACCES|UNKNOWN>`, Node's wording
//!   for the two common codes.
//!
//! Contract: `benchmarks/native/run-parity.mjs`.

use crate::delivery::{self, DeliveryEnv};
use crate::exec_route;
use crate::js_json::{self, JsValue};
use crate::retention::{self, RetentionPolicy};
use crate::security::{self, SecurityClass};
use crate::session::{self, SessionEnv};
use crate::{dev_tools, file_lock, generic, lifecycle, maven_run, runtime, stream, win_shim};
use regex::Regex;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

/// `ParsedCommand`.
#[derive(Debug, Clone)]
pub struct ParsedCommand {
    /// Executable as typed.
    pub executable: String,
    /// Arguments as typed.
    pub args: Vec<String>,
    /// Working directory (`process.cwd()`).
    pub cwd: String,
}

/// `getManaHome()`: `MANA_HOME`, `XDG_CACHE_HOME/mana`, `%LOCALAPPDATA%\Mana`, `~/.cache/mana`.
pub fn mana_home() -> Option<String> {
    let var = |k| std::env::var(k).ok().filter(|v: &String| !v.is_empty());
    if let Some(h) = var("MANA_HOME") {
        return Some(h);
    }
    if let Some(x) = var("XDG_CACHE_HOME") {
        return Some(node_join(&x, &["mana"]));
    }
    if cfg!(windows) {
        if let Some(l) = var("LOCALAPPDATA") {
            return Some(node_join(&l, &["Mana"]));
        }
    }
    var(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(|h| node_join(&h, &[".cache", "mana"]))
}

/// Node `path.join(base, ...parts)`: segments joined, then normalized lexically.
pub fn node_join(base: &str, parts: &[&str]) -> String {
    let sep = if cfg!(windows) { '\\' } else { '/' };
    let mut joined = base.to_owned();
    for part in parts {
        if !joined.is_empty() {
            joined.push(sep);
        }
        joined.push_str(part);
    }
    node_normalize(&joined)
}

/// Node `path.normalize` for the host platform.
fn node_normalize(path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let is_sep = |c: char| c == '/' || (cfg!(windows) && c == '\\');
    let sep = if cfg!(windows) { "\\" } else { "/" };
    let (prefix, rest) = if cfg!(windows) && path.len() >= 2 && path.as_bytes()[1] == b':' {
        path.split_at(2)
    } else {
        ("", path)
    };
    let absolute = rest.starts_with(is_sep);
    let trailing = rest.ends_with(is_sep) && rest.len() > 1;
    let mut parts: Vec<&str> = Vec::new();
    for seg in rest.split(is_sep) {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|p| *p != "..") {
                    parts.pop();
                } else if !absolute {
                    parts.push("..");
                }
            }
            s => parts.push(s),
        }
    }
    let mut out = String::from(prefix);
    if absolute {
        out.push_str(sep);
    }
    out.push_str(&parts.join(sep));
    if out.is_empty() || out == prefix && !absolute {
        out.push('.');
    }
    if trailing && !parts.is_empty() {
        out.push_str(sep);
    }
    out
}

/// `ResultPaths`.
#[derive(Debug, Clone)]
pub struct ResultPaths {
    /// Result directory.
    pub directory: String,
    /// `stdout.log`.
    pub stdout: String,
    /// `stderr.log`.
    pub stderr: String,
    /// `metadata.json`.
    pub metadata: String,
}

/// `ResultStore.paths(session, id)`.
pub fn result_paths(home: &str, session: &str, id: &str) -> ResultPaths {
    let directory = node_join(home, &["sessions", session, "results", id]);
    ResultPaths {
        stdout: node_join(&directory, &["stdout.log"]),
        stderr: node_join(&directory, &["stderr.log"]),
        metadata: node_join(&directory, &["metadata.json"]),
        directory,
    }
}

/// `ResultStore.writeJson`: indented JSON plus a newline, written to a temporary file and renamed.
pub fn write_json(file: &str, data: &JsValue) -> io::Result<()> {
    if let Some(parent) = Path::new(file).parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = format!(
        "{file}.{}.{}.tmp",
        std::process::id(),
        js_json::number_to_string(runtime::now_ms())
    );
    fs::write(&temp, js_json::stringify(data, "  ") + "\n")?;
    fs::rename(&temp, file)
}

/// `storageDenied(error)`: the store cannot hold evidence (EACCES, EPERM, EROFS, ENOSPC, EDQUOT, ENOTDIR).
pub fn storage_denied(e: &io::Error) -> bool {
    use io::ErrorKind::*;
    matches!(
        e.kind(),
        PermissionDenied | ReadOnlyFilesystem | StorageFull | QuotaExceeded | NotADirectory
    )
}

/// `ResultStore.pruneIfDueBestEffort()` with the default one-hour interval and policy.
pub fn prune_if_due_best_effort(home: &str) {
    if let Err(e) = prune_if_due(Path::new(home), 3_600_000.0) {
        let _ =
            io::stderr().write_all(format!("[MANA storage] retention skipped: {e}\n").as_bytes());
    }
}

/// `Number.parseInt(text.trim(), 10)`, `NaN` when no digit starts the text.
fn parse_int(text: &str) -> f64 {
    let t = js_json::js_trim(text);
    let (sign, digits) = match t.strip_prefix('-') {
        Some(rest) => (-1.0, rest),
        None => (1.0, t.strip_prefix('+').unwrap_or(t)),
    };
    let n: String = digits.chars().take_while(char::is_ascii_digit).collect();
    if n.is_empty() {
        f64::NAN
    } else {
        sign * n.parse::<f64>().unwrap_or(f64::NAN)
    }
}

fn prune_if_due(home: &Path, interval_ms: f64) -> io::Result<()> {
    let marker = home.join(".last-prune");
    let last = || fs::read_to_string(&marker).map_or(0.0, |t| parse_int(&t));
    let due = |last: f64| !(last.is_finite() && runtime::now_ms() - last < interval_ms);
    if !due(last()) {
        return Ok(());
    }
    file_lock::with_file_lock(
        &home.join(".prune.lock"),
        file_lock::LockOptions::default(),
        || {
            if !due(last()) {
                return Ok(());
            }
            retention::prune_mana_store(home, RetentionPolicy::default())?;
            fs::create_dir_all(home)?;
            fs::write(
                &marker,
                format!("{}\n", js_json::number_to_string(runtime::now_ms())),
            )
        },
    )
}

/// `launcher(command, "cli")` of `runner.ts`: the plain argv, or the `cross-spawn` plan computed
/// by [`win_shim::parse`] for a Windows development shim (`cmd.exe` with verbatim arguments).
pub(crate) fn launcher(command: &ParsedCommand, plan: Option<&win_shim::Plan>) -> Command {
    match plan {
        Some(p) if p.verbatim => {
            let mut launch = Command::new(&p.command);
            raw_args(&mut launch, &p.args);
            launch
        }
        Some(p) => {
            let mut launch = Command::new(&p.command);
            launch.args(&p.args);
            launch
        }
        None => {
            let mut launch = Command::new(&command.executable);
            launch.args(&command.args);
            launch
        }
    }
}

/// `windowsVerbatimArguments`: each argument is appended as is, separated by one space.
#[cfg(windows)]
fn raw_args(launch: &mut Command, args: &[String]) {
    use std::os::windows::process::CommandExt;
    for a in args {
        launch.raw_arg(a);
    }
}
#[cfg(not(windows))]
fn raw_args(launch: &mut Command, args: &[String]) {
    launch.args(args);
}

/// The `cross-spawn` plan for a Windows shim, `Err(())` when the native path must delegate,
/// `Ok(None)` when no shim is involved (any platform other than Windows, or another executable).
pub(crate) fn shim_plan(command: &ParsedCommand) -> Result<Option<win_shim::Plan>, ()> {
    if !cfg!(windows) || !win_shim::is_shim(&command.executable) {
        return Ok(None);
    }
    let vars: Vec<(String, String)> = std::env::vars_os()
        .map(|(k, v)| {
            (
                k.to_string_lossy().into_owned(),
                v.to_string_lossy().into_owned(),
            )
        })
        .collect();
    win_shim::parse(
        &command.executable,
        &command.args,
        &command.cwd,
        &win_shim::ShimEnv::from_vars(&vars),
        &win_shim::RealFiles,
    )
    .map(Some)
    .ok_or(())
}

/// Resolve an already allow-listed Maven invocation for MCP without enabling general shell
/// execution. Revalidate the actual selected wrapper after PATH/PATHEXT resolution: an
/// extensionless name can resolve to a different file than the one the root check saw.
pub(crate) fn mcp_maven_shim_plan(
    command: &ParsedCommand,
    root: &Path,
) -> Result<Option<win_shim::Plan>, ()> {
    if !cfg!(windows) {
        return Ok(None);
    }
    if !security::allowed_via_mcp(&command.executable, &command.args) {
        return Err(());
    }
    let mut plan = shim_plan(command)?.ok_or(())?;
    let target = runtime::realpath(Path::new(&plan.resolved_file)).map_err(|_| ())?;
    let base = command.executable.rsplit(['/', '\\']).next().unwrap_or("");
    let wrapper = command.executable.contains(['/', '\\']) || !base.eq_ignore_ascii_case("mvn");
    if wrapper && !security::is_path_within_root(root, &target) {
        return Err(());
    }
    let file = target.to_str().ok_or(())?.to_owned();
    let extension = target
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "cmd" | "bat" if plan.verbatim => {
            // Do not trust an arbitrary COMSPEC or a relative cmd.exe found in the workspace.
            let system_root = std::env::var_os("SystemRoot")
                .map(PathBuf::from)
                .ok_or(())?;
            if !system_root.is_absolute() {
                return Err(());
            }
            let shell =
                runtime::realpath(&system_root.join("System32").join("cmd.exe")).map_err(|_| ())?;
            Ok(Some(
                win_shim::checked_batch_plan(
                    file,
                    &command.args,
                    shell.to_str().ok_or(())?.to_owned(),
                )
                .ok_or(())?,
            ))
        }
        "exe" | "com" if !plan.verbatim => {
            plan.command = file.clone();
            plan.resolved_file = file;
            Ok(Some(plan))
        }
        // Never reinterpret .js, shebang, extensionless or unresolved programs as shell code.
        _ => Err(()),
    }
}

/// `normalizeEnvironment`: `LC_ALL=C`, `NO_COLOR=1`, `TERM=dumb` when absent. Returns what was applied.
fn normalize_environment(command: &mut Command) -> Vec<(&'static str, &'static str)> {
    let mut applied = Vec::new();
    for (key, value) in [("LC_ALL", "C"), ("NO_COLOR", "1"), ("TERM", "dumb")] {
        if std::env::var_os(key).is_none() {
            command.env(key, value);
            applied.push((key, value));
        }
    }
    applied
}

/// `CommandExecution` (the fields `metadata.json` holds).
#[derive(Debug, Clone)]
pub struct Execution {
    /// Result ID.
    pub id: String,
    /// Session.
    pub session: String,
    /// `cli`, `mcp` or `internal`.
    pub source: &'static str,
    /// Executable as typed.
    pub executable: String,
    /// Redacted arguments.
    pub args: Vec<String>,
    /// Working directory.
    pub cwd: String,
    /// Exit code, `None` when killed by a signal or never started.
    pub exit_code: Option<i64>,
    /// Signal name (`SIGTERM`).
    pub signal: Option<String>,
    /// Rounded milliseconds.
    pub duration_ms: f64,
    /// ISO start.
    pub started_at: String,
    /// ISO end.
    pub finished_at: String,
    /// Paths of the redacted streams.
    pub paths: ResultPaths,
    /// Environment defaults applied.
    pub normalized: Vec<(&'static str, &'static str)>,
    /// Security class.
    pub security: SecurityClass,
    /// The deadline stopped the command.
    pub timed_out: bool,
    /// `captureOrigin: "client"` for an observation reported by an approved client shell.
    pub client: bool,
    /// `consumerId`: the client conversation that reported a hook observation.
    pub consumer_id: Option<String>,
}

impl Execution {
    /// The metadata object, keys in `runCommand` order (`treeKillFailed` is never set natively),
    /// or in `observe` order for a client capture.
    pub fn to_js(&self) -> JsValue {
        let s = |v: &str| JsValue::String(v.to_owned());
        if self.client {
            return JsValue::Object(
                vec![
                    ("executable".into(), s(&self.executable)),
                    (
                        "args".into(),
                        JsValue::Array(self.args.iter().map(|a| s(a)).collect()),
                    ),
                    ("cwd".into(), s(&self.cwd)),
                    ("id".into(), s(&self.id)),
                    ("sessionId".into(), s(&self.session)),
                ]
                .into_iter()
                .chain(
                    self.consumer_id
                        .as_deref()
                        .map(|c| ("consumerId".to_owned(), s(c))),
                )
                .chain([
                    ("captureOrigin".into(), s("client")),
                    ("source".into(), s(self.source)),
                    (
                        "signal".into(),
                        self.signal.as_deref().map_or(JsValue::Null, s),
                    ),
                    (
                        "exitCode".into(),
                        self.exit_code
                            .map_or(JsValue::Null, |c| JsValue::Number(c as f64)),
                    ),
                    ("timedOut".into(), JsValue::Bool(self.timed_out)),
                    ("startedAt".into(), s(&self.started_at)),
                    ("finishedAt".into(), s(&self.finished_at)),
                    ("durationMs".into(), JsValue::Number(self.duration_ms)),
                    ("stdoutPath".into(), s(&self.paths.stdout)),
                    ("stderrPath".into(), s(&self.paths.stderr)),
                    ("normalizedEnvironment".into(), JsValue::Object(Vec::new())),
                    ("securityClass".into(), s(self.security.as_str())),
                ])
                .collect(),
            );
        }
        JsValue::Object(vec![
            ("id".into(), s(&self.id)),
            ("sessionId".into(), s(&self.session)),
            ("source".into(), s(self.source)),
            ("executable".into(), s(&self.executable)),
            (
                "args".into(),
                JsValue::Array(self.args.iter().map(|a| s(a)).collect()),
            ),
            ("cwd".into(), s(&self.cwd)),
            (
                "exitCode".into(),
                self.exit_code
                    .map_or(JsValue::Null, |c| JsValue::Number(c as f64)),
            ),
            (
                "signal".into(),
                self.signal.as_deref().map_or(JsValue::Null, s),
            ),
            ("durationMs".into(), JsValue::Number(self.duration_ms)),
            ("startedAt".into(), s(&self.started_at)),
            ("finishedAt".into(), s(&self.finished_at)),
            ("stdoutPath".into(), s(&self.paths.stdout)),
            ("stderrPath".into(), s(&self.paths.stderr)),
            (
                "normalizedEnvironment".into(),
                JsValue::Object(
                    self.normalized
                        .iter()
                        .map(|(k, v)| ((*k).to_owned(), s(v)))
                        .collect(),
                ),
            ),
            ("securityClass".into(), s(self.security.as_str())),
            ("timedOut".into(), JsValue::Bool(self.timed_out)),
        ])
    }
}

/// Failure of the native path, split by whether the child may already have run.
#[derive(Debug)]
pub enum RunError {
    /// Nothing ran: the caller may hand the whole command to the TypeScript launcher.
    BeforeSpawn(io::Error),
    /// The streams are complete but could not be published (`UnpublishedExecution`).
    Unpublished(Box<Execution>, io::Error),
    /// Any other failure after the child ran.
    After(io::Error),
    /// `UnpublishedExecution` with `streamed`: in minimal mode, evidence storage failed while the
    /// command ran and the named streams (`stdout`, `stderr`) went to the terminal instead.
    Streamed(Box<Execution>, bool, bool),
}

/// `CaptureSink` (`src/core/process/capture-sink.ts`): evidence goes to the file; when storage
/// is denied mid-run (`storageDenied`), the prefix already written is copied from the file to the
/// terminal and the rest of the stream follows there.
struct CaptureSink<W: Write> {
    file: File,
    fallback: W,
    written: u64,
    streamed: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl<W: Write> CaptureSink<W> {
    fn copy_prefix(&mut self) -> io::Result<()> {
        use std::io::{Read, Seek, SeekFrom};
        let mut reader = self.file.try_clone()?;
        reader.seek(SeekFrom::Start(0))?;
        let mut left = self.written;
        let mut page = vec![0u8; 32768];
        while left > 0 {
            let size = page.len().min(usize::try_from(left).unwrap_or(usize::MAX));
            let n = reader.read(&mut page[..size])?;
            if n == 0 {
                return Err(io::Error::other(
                    "Captured evidence became unreadable before fallback",
                ));
            }
            self.fallback.write_all(&page[..n])?;
            left -= n as u64;
        }
        Ok(())
    }
}

impl<W: Write> Write for CaptureSink<W> {
    fn write(&mut self, chunk: &[u8]) -> io::Result<usize> {
        use std::sync::atomic::Ordering;
        let mut offset = 0;
        while !self.streamed.load(Ordering::SeqCst) && offset < chunk.len() {
            match self.file.write(&chunk[offset..]) {
                Ok(0) => return Err(io::Error::other("Evidence write made no progress")),
                Ok(n) => {
                    self.written += n as u64;
                    offset += n;
                }
                Err(e) if storage_denied(&e) => {
                    self.streamed.store(true, Ordering::SeqCst);
                    self.copy_prefix()?;
                }
                Err(e) => return Err(e),
            }
        }
        if self.streamed.load(Ordering::SeqCst) && offset < chunk.len() {
            self.fallback.write_all(&chunk[offset..])?;
        }
        Ok(chunk.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        if self.streamed.load(std::sync::atomic::Ordering::SeqCst) {
            self.fallback.flush()
        } else {
            self.file.flush()
        }
    }
}

pub(crate) fn create_private(path: &str, read: bool) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).read(read).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// `MANA_TEST_RESULT_ID`: identifier of the first allocation attempt, for the differential
/// contract only (the TypeScript side receives the same identifier through a preload that feeds
/// `createShortId`). Ignored unless it is 8 characters of the ID alphabet; a collision still
/// falls back to random identifiers, so it can never overwrite evidence.
fn requested_id() -> Option<String> {
    let valid = |v: &str| v.len() == 8 && v.bytes().all(|b| runtime::ID_ALPHABET.contains(&b));
    // `MANA_TEST_RESULT_IDS=A,B,…`: one identifier per allocation of this process (long-lived
    // servers in the differential contracts), then random identifiers.
    if let Ok(list) = std::env::var("MANA_TEST_RESULT_IDS") {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let i = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        return list
            .split(',')
            .nth(i)
            .filter(|v| valid(v))
            .map(str::to_owned);
    }
    std::env::var("MANA_TEST_RESULT_ID")
        .ok()
        .filter(|v| valid(v))
}

/// `store.create` with ten attempts on an ID collision.
pub(crate) fn allocate(home: &str, session: &str) -> io::Result<(String, ResultPaths)> {
    let mut requested = requested_id();
    for _ in 0..10 {
        let id = requested.take().unwrap_or_else(|| runtime::short_id(8));
        let paths = result_paths(home, session, &id);
        if let Some(parent) = Path::new(&paths.directory).parent() {
            fs::create_dir_all(parent)?;
        }
        match fs::create_dir(&paths.directory) {
            Ok(()) => return Ok((id, paths)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::other(
        "Unable to allocate a unique Mana result ID after 10 attempts.",
    ))
}

/// Node's `close` event arguments for an exit status.
fn exit_parts(status: &ExitStatus) -> (Option<i64>, Option<String>) {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(sig) = status.signal() {
            let name = nix::sys::signal::Signal::try_from(sig)
                .map(|s| s.as_str().to_owned())
                .unwrap_or_else(|_| format!("SIG{sig}"));
            return (None, Some(name));
        }
    }
    (status.code().map(i64::from), None)
}

/// Node's message for a failed spawn.
fn spawn_error_text(executable: &str, e: &io::Error) -> String {
    let code = match e.kind() {
        io::ErrorKind::NotFound => "ENOENT",
        io::ErrorKind::PermissionDenied => "EACCES",
        _ => "UNKNOWN",
    };
    format!("Error: spawn {executable} {code}\n")
}

/// Stop the owned tree at the deadline: SIGTERM to the group, SIGKILL after `grace` (Unix); the
/// Job Object is terminated at once on Windows.
fn stop_tree(child: &mut dyn process_wrap::std::ChildWrapper, first: bool) {
    #[cfg(unix)]
    if first {
        use nix::sys::signal::{killpg, Signal};
        use nix::unistd::Pid;
        if let Ok(pid) = i32::try_from(child.id()) {
            let _ = killpg(Pid::from_raw(pid), Signal::SIGTERM);
            return;
        }
    }
    let _ = first;
    let _ = child.start_kill();
}

/// `runCommand(command, {sessionId, source: "cli"})`: run once, redacting both streams to disk.
pub fn run_command(
    command: &ParsedCommand,
    session: &str,
    home: &str,
    plan: Option<&win_shim::Plan>,
) -> Result<Execution, RunError> {
    run_command_from(command, session, home, plan, "cli")
}

/// `runCommand` with an explicit `source` (`cli` or `mcp`). Only the CLI streams to the terminal
/// in minimal mode.
pub fn run_command_from(
    command: &ParsedCommand,
    session: &str,
    home: &str,
    plan: Option<&win_shim::Plan>,
    source: &'static str,
) -> Result<Execution, RunError> {
    let started_clock = Instant::now();
    let (id, paths) = allocate(home, session).map_err(RunError::BeforeSpawn)?;
    crate::trace::mark("allocate");
    let security = security::classify(&command.executable, &command.args);
    let started_at = runtime::iso(runtime::now_ms());
    // `canStream`: CLI in minimal mode (`mana reduce`) opens the logs read-write ("wx+") so a
    // storage failure can fall back to the terminal.
    let can_stream =
        source == "cli" && std::env::var("MANA_CONTEXT_MODE").as_deref() == Ok("minimal");
    let out_file = create_private(&paths.stdout, can_stream).map_err(RunError::BeforeSpawn)?;
    let err_file = create_private(&paths.stderr, can_stream).map_err(RunError::BeforeSpawn)?;
    let streamed_out = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let streamed_err = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let deadline = lifecycle::deadline().map_err(RunError::BeforeSpawn)?;
    let mut launch = launcher(command, plan);
    launch
        .current_dir(&command.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let normalized = normalize_environment(&mut launch);
    let mut timed_out = false;
    let (exit_code, signal) = match lifecycle::spawn(launch) {
        Err(e) => {
            stream::copy_text(io::empty(), &out_file).map_err(RunError::After)?;
            let text = spawn_error_text(&command.executable, &e);
            stream::copy_text(text.as_bytes(), &err_file).map_err(RunError::After)?;
            (None, None)
        }
        Ok(mut child) => {
            let stdout = child.stdout().take().expect("piped stdout");
            let stderr = child.stderr().take().expect("piped stderr");
            let (done, finished) = std::sync::mpsc::channel::<io::Result<()>>();
            let other = done.clone();
            let out_writer = out_file.try_clone().map_err(RunError::After)?;
            let err_writer = err_file.try_clone().map_err(RunError::After)?;
            if can_stream {
                let (so, se) = (streamed_out.clone(), streamed_err.clone());
                std::thread::spawn(move || {
                    let sink = CaptureSink {
                        file: out_writer,
                        fallback: io::stdout(),
                        written: 0,
                        streamed: so,
                    };
                    let _ = done.send(stream::copy_text(stdout, sink));
                });
                std::thread::spawn(move || {
                    let sink = CaptureSink {
                        file: err_writer,
                        fallback: io::stderr(),
                        written: 0,
                        streamed: se,
                    };
                    let _ = other.send(stream::copy_text(stderr, sink));
                });
            } else {
                std::thread::spawn(move || {
                    let _ = done.send(stream::copy_text(stdout, out_writer));
                });
                std::thread::spawn(move || {
                    let _ = other.send(stream::copy_text(stderr, err_writer));
                });
            }
            let mut open = 2;
            let mut status: Option<ExitStatus> = None;
            let mut escalate: Option<Instant> = None;
            let mut failure: Option<io::Error> = None;
            loop {
                if status.is_none() {
                    status = child.try_wait().map_err(RunError::After)?;
                }
                if open == 0 && status.is_some() {
                    break;
                }
                if lifecycle::cancelled() {
                    stop_tree(child.as_mut(), false);
                    let _ = child.wait();
                    std::process::exit(130);
                }
                let now = Instant::now();
                if !timed_out && now >= deadline && status.is_none() {
                    timed_out = true;
                    stop_tree(child.as_mut(), true);
                    escalate = Some(now + Duration::from_millis(5_000));
                }
                if escalate.is_some_and(|at| now >= at) {
                    escalate = None;
                    stop_tree(child.as_mut(), false);
                }
                if open > 0 {
                    match finished.recv_timeout(Duration::from_millis(10)) {
                        Ok(result) => {
                            open -= 1;
                            if let Err(e) = result {
                                failure.get_or_insert(e);
                            }
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => open = 0,
                    }
                } else {
                    std::thread::sleep(Duration::from_millis(2));
                }
            }
            if let Some(e) = failure {
                return Err(RunError::After(e));
            }
            exit_parts(&status.expect("exited"))
        }
    };
    crate::trace::mark("process-drained");
    drop(out_file);
    drop(err_file);
    let execution = Execution {
        id,
        session: session.to_owned(),
        source,
        executable: command.executable.clone(),
        args: security::redact_command_args(&command.args),
        cwd: command.cwd.clone(),
        exit_code,
        signal,
        duration_ms: (started_clock.elapsed().as_secs_f64() * 1000.0).round(),
        started_at,
        finished_at: runtime::iso(runtime::now_ms()),
        paths,
        normalized,
        security,
        timed_out,
        client: false,
        consumer_id: None,
    };
    {
        use std::sync::atomic::Ordering;
        let (o, e) = (
            streamed_out.load(Ordering::SeqCst),
            streamed_err.load(Ordering::SeqCst),
        );
        if o || e {
            return Err(RunError::Streamed(Box::new(execution), o, e));
        }
    }
    if let Err(e) = write_json(&execution.paths.metadata, &execution.to_js()) {
        return Err(if storage_denied(&e) {
            RunError::Unpublished(Box::new(execution), e)
        } else {
            RunError::After(e)
        });
    }
    crate::trace::mark("metadata");
    // Best effort: the Git index fingerprint for reuse advice (never fails the run).
    if let Some(index) = crate::git_index::fingerprint(Path::new(&execution.cwd)) {
        let record = JsValue::Object(vec![
            ("format".into(), JsValue::String("mana.git-index.v1".into())),
            ("index".into(), index.map_or(JsValue::Null, JsValue::String)),
        ]);
        let _ = write_json(
            &node_join(&execution.paths.directory, &["git-index.json"]),
            &record,
        );
    }
    crate::trace::mark("git-index");
    prune_if_due_best_effort(home);
    Ok(execution)
}

/// `runPassthroughCommand`: inherited terminal, empty streams, metadata only. No deadline.
pub fn run_passthrough(
    command: &ParsedCommand,
    session: &str,
    home: &str,
    plan: Option<&win_shim::Plan>,
) -> Result<Execution, RunError> {
    let started_clock = Instant::now();
    let (id, paths) = allocate(home, session).map_err(RunError::BeforeSpawn)?;
    let started_at = runtime::iso(runtime::now_ms());
    let mut launch = launcher(command, plan);
    launch.current_dir(&command.cwd);
    let normalized = normalize_environment(&mut launch);
    // A failed spawn rejects in TypeScript before any file is written: nothing ran.
    let mut child = launch.spawn().map_err(RunError::BeforeSpawn)?;
    let status = child.wait().map_err(RunError::After)?;
    let (exit_code, signal) = exit_parts(&status);
    fs::write(&paths.stdout, "").map_err(RunError::After)?;
    fs::write(&paths.stderr, "").map_err(RunError::After)?;
    let execution = Execution {
        id,
        session: session.to_owned(),
        source: "cli",
        executable: command.executable.clone(),
        args: security::redact_command_args(&command.args),
        cwd: command.cwd.clone(),
        exit_code,
        signal,
        duration_ms: (started_clock.elapsed().as_secs_f64() * 1000.0).round(),
        started_at,
        finished_at: runtime::iso(runtime::now_ms()),
        paths,
        normalized,
        security: security::classify(&command.executable, &command.args),
        timed_out: false,
        client: false,
        consumer_id: None,
    };
    write_json(&execution.paths.metadata, &execution.to_js()).map_err(RunError::After)?;
    Ok(execution)
}

// ---------------------------------------------------------------------------------------------
// Liquibase reducer (`reduceLiquibase`, TypeScript path).
// ---------------------------------------------------------------------------------------------

/// ECMAScript `\s`.
const WS: &str = r"[\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]";
/// ECMAScript `\S`.
const NWS: &str = r"[^\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]";

fn ci(word: &str) -> String {
    word.chars()
        .map(|c| {
            if c.is_ascii_alphabetic() {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            } else {
                regex::escape(&c.to_string())
            }
        })
        .collect()
}

/// `NOISE` of `src/reducers/liquibase/compact.ts`, with ECMAScript `\s`/`\S`.
static LIQUIBASE_NOISE: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        format!(r"^{WS}*$"),
        r"^Starting Liquibase at".to_owned(),
        r"^Liquibase (?:Community|Open Source)".to_owned(),
        r"^Liquibase Home:".to_owned(),
        r"^Java Home".to_owned(),
        r"^Libraries:".to_owned(),
        format!(r"^{WS}*-{WS}+{NWS}+\.jar"),
        r"^INFO \[liquibase\.integration\]".to_owned(),
        r"^INFO \[liquibase\.core\] Reading resource".to_owned(),
        r"^INFO \[liquibase\.core\] Parsing".to_owned(),
        format!(r"^(?:\[?INFO\]?{WS}*)?#+$"),
        format!(r"^{WS}*##"),
    ]
    .iter()
    .map(|p| Regex::new(p).expect("liquibase noise"))
    .collect()
});

/// `CRITICAL`: ASCII `\b`, ASCII `\d`, ASCII-only `/i`.
static LIQUIBASE_CRITICAL: LazyLock<Regex> = LazyLock::new(|| {
    let alts = [
        ci("ERROR"),
        ci("ERREUR"),
        ci("FATAL"),
        format!("{}(?:{}|{})?", ci("FAIL"), ci("ED"), ci("URE")),
        ci("Exception"),
        format!("{}(?:{})?", ci("WARN"), ci("ING")),
        ci("SQLSTATE"),
        ci("checksum"),
        ci("rollback"),
        format!("{}(?:{})?", ci("lock"), ci("ed")),
        ci("Caused by"),
        format!("{}[0-9]+", ci("ORA-")),
    ];
    Regex::new(&format!(r"(?-u:\b)(?:{})(?-u:\b)", alts.join("|"))).expect("liquibase critical")
});

static ANSI_CSI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1B\[[0-?]*[ -/]*[@-~]").expect("ansi"));

/// `text.split(/\r?\n/)`.
pub fn js_split_lines(text: &str) -> Vec<&str> {
    let mut pieces: Vec<&str> = text.split('\n').collect();
    let last = pieces.len() - 1;
    for p in &mut pieces[..last] {
        *p = p.strip_suffix('\r').unwrap_or(p);
    }
    pieces
}

/// Fields of the `ManaResult` a reducer builds, before the observation fields are added.
#[derive(Debug, Clone)]
pub struct Reduced {
    /// `GENERIC`, `LIQUIBASE`.
    pub kind: &'static str,
    /// `PASS`, `FAIL` or `UNKNOWN`.
    pub status: &'static str,
    /// Delivered text.
    pub text: String,
    /// Tokens of the raw streams.
    pub raw_tokens: usize,
    /// Tokens of `text`.
    pub returned_tokens: usize,
    /// Lines were dropped.
    pub lossy: bool,
}

/// `reduceLiquibase` (TypeScript renderer, the default).
pub fn reduce_liquibase(
    stdout: &str,
    stderr: &str,
    exit_code: Option<i64>,
    timed_out: bool,
    id: &str,
    count: impl Fn(&str) -> usize,
) -> Reduced {
    let status = if timed_out || exit_code.is_none() {
        "UNKNOWN"
    } else if exit_code != Some(0) {
        "FAIL"
    } else if !js_json::js_trim(stdout).is_empty() || !js_json::js_trim(stderr).is_empty() {
        "PASS"
    } else {
        "UNKNOWN"
    };
    let failed = status != "PASS";
    let normalized = ANSI_CSI.replace_all(stdout, "");
    let mut lines = js_split_lines(&normalized);
    if lines.last() == Some(&"") {
        lines.pop();
    }
    let mut retained = Vec::new();
    let mut omitted = 0usize;
    for (index, text) in lines.iter().enumerate() {
        if !failed
            && !LIQUIBASE_CRITICAL.is_match(text)
            && LIQUIBASE_NOISE.iter().any(|p| p.is_match(text))
        {
            omitted += 1;
        } else {
            retained.push(format!("stdout:{}: {text}", index + 1));
        }
    }
    let compact_stderr = ANSI_CSI.replace_all(stderr, "");
    let exit_text = exit_code.map_or_else(|| "unknown".to_owned(), |c| c.to_string());
    let frame = |omitted: usize, body: &str, err: &str| {
        let parts = [
            format!("[MANA LIQUIBASE] status={status} exit_code={exit_text}"),
            format!("omitted_stdout_lines={omitted} timed_out={timed_out}"),
            body.to_owned(),
            if err.is_empty() {
                String::new()
            } else {
                format!("stderr (complete):\n{err}")
            },
            format!("result={id}"),
        ];
        parts
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    };
    let candidate = frame(omitted, &retained.join("\n"), &compact_stderr);
    let raw_text = frame(0, stdout, stderr);
    let candidate_tokens = count(&candidate);
    let raw_framed = count(&raw_text);
    let use_reduced = omitted > 0 && candidate_tokens < raw_framed;
    Reduced {
        kind: "LIQUIBASE",
        status,
        text: if use_reduced { candidate } else { raw_text },
        raw_tokens: count(&format!("{stdout}\n{stderr}")),
        returned_tokens: if use_reduced {
            candidate_tokens
        } else {
            raw_framed
        },
        lossy: use_reduced,
    }
}

/// Reducer `reduceExecution` picks for an execution record.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reducer {
    /// `reduceGeneric`.
    Generic,
    /// `reduceLiquibase`.
    Liquibase,
    /// `reduceDeveloperTool` (TypeScript renderer).
    Developer,
    /// `reduceMaven` (TypeScript renderer), after `prepareMaven` and `reportFiles`.
    Maven,
}

/// Which reducer `reduceExecution` would pick, or `None` when it is not native yet.
pub fn native_reducer(command: &ParsedCommand) -> Option<Reducer> {
    let name = exec_route::executable_name(&command.executable);
    if maven_run::is_maven(&command.executable) {
        return Some(Reducer::Maven);
    }
    // `isLiquibase`: last segment, lower case, exactly liquibase[.bat|.cmd|.exe].
    if name == "liquibase" {
        return Some(Reducer::Liquibase);
    }
    // `reduceExecution` routes the execution record, whose arguments are already redacted.
    let filters = std::env::var("MANA_FILTERS").ok();
    let args = security::redact_command_args(&command.args);
    let route = exec_route::command_route(
        &command.executable,
        &args,
        cfg!(windows),
        filters.as_deref(),
    );
    if !route.recognized {
        return Some(Reducer::Generic);
    }
    if let Some(profile) = &route.profile {
        if !dev_tools::profile_supported(profile) {
            return None;
        }
    }
    Some(Reducer::Developer)
}

fn native_developer_observation(
    execution: &Execution,
    kind: &str,
    stdout: &str,
    stderr: &str,
) -> Option<JsValue> {
    const INPUT_LIMIT: usize = 8 * 1024 * 1024;
    if stdout.len().saturating_add(stderr.len()) > INPUT_LIMIT {
        return None;
    }
    let input = serde_json::to_vec(&serde_json::json!({
        "kind": kind, "id": execution.id, "stdout": stdout, "stderr": stderr,
        "exit": execution.exit_code, "timedOut": execution.timed_out,
        "table": !dev_tools::psql_machine_format(&execution.args),
    }))
    .ok()?;
    if input.len() > INPUT_LIMIT {
        return None;
    }
    let output = crate::developer::from_bytes(&input).ok()?;
    let field = |key| js_json::parse(&output.get(key)?.to_string()).ok();
    let mut members = vec![
        ("kind".into(), JsValue::String(kind.to_owned())),
        ("status".into(), field("status")?),
        (
            "sessionId".into(),
            JsValue::String(execution.session.clone()),
        ),
        ("resultId".into(), JsValue::String(execution.id.clone())),
        ("text".into(), field("text")?),
        ("rawTokenEstimate".into(), field("rawTokens")?),
        ("returnedTokenEstimate".into(), field("sentTokens")?),
        ("lossy".into(), field("lossy")?),
        ("retrievable".into(), JsValue::Bool(true)),
    ];
    if let Some(diagnostics) = field("diagnostics") {
        members.push(("diagnostics".into(), diagnostics));
    }
    members.push(("parseStatus".into(), field("parseStatus")?));
    Some(JsValue::Object(members))
}

/// `reduceExecution(execution, store)`: reduce, add the observation fields, then deliver.
pub fn reduce_execution(
    execution: &Execution,
    home: &str,
    reducer: Reducer,
    maven_before: Option<&maven_run::Scan>,
    observe: bool,
) -> io::Result<JsValue> {
    let reducer_started = Instant::now();
    let read = |p: &str| fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned());
    let stdout = read(&execution.paths.stdout)?;
    let stderr = read(&execution.paths.stderr)?;
    crate::trace::mark("read-logs");
    let s = |v: &str| JsValue::String(v.to_owned());
    let mut result = match reducer {
        Reducer::Maven => {
            let empty = maven_run::Scan::default();
            let results_dir = Path::new(&execution.paths.stdout)
                .parent()
                .unwrap_or(Path::new("."));
            let evidence = maven_run::collect_reports(
                Path::new(&execution.cwd),
                results_dir,
                maven_before.unwrap_or(&empty),
                execution.client,
            )?;
            let input = maven_run::MavenInput {
                stdout: &stdout,
                stderr: &stderr,
                exit_code: execution.exit_code,
                timed_out: execution.timed_out,
                signal: execution.signal.as_deref(),
                id: &execution.id,
                session: &execution.session,
            };
            maven_run::native_renderer_requested()
                .then(|| {
                    maven_run::reduce_maven_native(
                        &input,
                        &execution.executable,
                        &execution.args,
                        false,
                        &evidence,
                        crate::tokens,
                    )
                })
                .flatten()
                .unwrap_or_else(|| maven_run::reduce_maven(&input, &evidence, crate::tokens))
        }
        Reducer::Developer => {
            let filters = std::env::var("MANA_FILTERS").ok();
            let route = exec_route::command_route(
                &execution.executable,
                &execution.args,
                cfg!(windows),
                filters.as_deref(),
            );
            let native_renderer = std::env::var("MANA_RENDERER").as_deref() == Ok("native")
                && route.profile.is_none()
                && matches!(
                    route.family.as_str(),
                    "NPM" | "ANGULAR" | "TYPESCRIPT" | "POSTGRESQL"
                );
            native_renderer
                .then(|| native_developer_observation(execution, &route.family, &stdout, &stderr))
                .flatten()
                .unwrap_or_else(|| {
                    dev_tools::reduce_developer_tool(
                        &dev_tools::DevInput {
                            stdout: &stdout,
                            stderr: &stderr,
                            exit_code: execution.exit_code,
                            timed_out: execution.timed_out,
                            id: &execution.id,
                            args: &execution.args,
                        },
                        &route.family,
                        &route,
                        crate::tokens,
                    )
                    .to_js(&execution.id, &execution.session)
                })
        }
        Reducer::Liquibase | Reducer::Generic => {
            let reduced = if reducer == Reducer::Liquibase {
                reduce_liquibase(
                    &stdout,
                    &stderr,
                    execution.exit_code,
                    execution.timed_out,
                    &execution.id,
                    crate::tokens,
                )
            } else {
                let g = generic::reduce_generic(
                    &stdout,
                    &stderr,
                    execution.exit_code,
                    execution.timed_out,
                    &execution.id,
                    crate::tokens,
                );
                Reduced {
                    kind: "GENERIC",
                    status: g.status,
                    text: g.text,
                    raw_tokens: g.raw_tokens,
                    returned_tokens: g.returned_tokens,
                    lossy: g.lossy,
                }
            };
            JsValue::Object(vec![
                ("resultId".into(), s(&execution.id)),
                ("sessionId".into(), s(&execution.session)),
                ("kind".into(), s(reduced.kind)),
                ("status".into(), s(reduced.status)),
                ("text".into(), s(&reduced.text)),
                (
                    "rawTokenEstimate".into(),
                    JsValue::Number(reduced.raw_tokens as f64),
                ),
                (
                    "returnedTokenEstimate".into(),
                    JsValue::Number(reduced.returned_tokens as f64),
                ),
                ("lossy".into(), JsValue::Bool(reduced.lossy)),
                ("retrievable".into(), JsValue::Bool(true)),
            ])
        }
    };
    let process_status = if execution.timed_out {
        "timed_out"
    } else if execution.signal.is_some() {
        "signaled"
    } else if execution.exit_code.is_some() {
        "exited"
    } else {
        "unknown"
    };
    let reducer_ms = (reducer_started.elapsed().as_secs_f64() * 1000.0 * 10.0).round() / 10.0;
    crate::trace::mark("reducer");
    if let JsValue::Object(members) = &mut result {
        members.extend([
            ("observationVersion".into(), JsValue::Number(2.0)),
            ("processStatus".into(), s(process_status)),
            (
                "exitCode".into(),
                execution
                    .exit_code
                    .map_or(JsValue::Null, |c| JsValue::Number(c as f64)),
            ),
            ("timedOut".into(), JsValue::Bool(execution.timed_out)),
            ("reducerMs".into(), JsValue::Number(reducer_ms)),
        ]);
    }
    let env = DeliveryEnv::from_process();
    let consumer = runtime::process_uuid().to_owned();
    if observe {
        return delivery::record_simulation(
            Path::new(home),
            &result,
            &execution.to_js(),
            &env,
            &consumer,
            &runtime::now_ms,
            Path::new(&node_join(&execution.paths.directory, &["reduced.json"])),
        );
    }
    delivery::deliver(
        Path::new(home),
        &result,
        &execution.to_js(),
        &env,
        &consumer,
        &runtime::now_ms,
    )
}

/// Outcome of [`run_cli`].
pub enum CliOutcome {
    /// Exit with this code: the command ran natively.
    Exit(i32),
    /// Nothing ran: hand the original argv to the TypeScript launcher.
    Delegate,
}

fn emit_streams(execution: &Execution) -> io::Result<()> {
    io::stdout().write_all(&fs::read(&execution.paths.stdout)?)?;
    io::stderr().write_all(&fs::read(&execution.paths.stderr)?)?;
    io::stdout().flush()
}

fn exit_of(code: Option<i64>) -> i32 {
    code.and_then(|c| i32::try_from(c).ok()).unwrap_or(1)
}

/// Flags of `mana run` accepted natively.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RunFlags {
    /// `--memory` or `MANA_STORAGE=memory`: stream redacted output, store nothing.
    pub memory: bool,
    /// `--observe`: run, simulate the delivery, print the raw streams.
    pub observe: bool,
    /// `mana reduce`: `MANA_CONTEXT_MODE=minimal`, native routes streamed in memory.
    pub reduce: bool,
}

/// `runInMemory(command)`: redacted streams straight to the terminal, nothing stored, the
/// 30-minute bound unless the command is interactive or streaming. `None` when the spawn fails
/// (nothing ran: the TypeScript launcher reports it).
pub fn run_memory(command: &ParsedCommand) -> Option<i32> {
    let security = security::classify(&command.executable, &command.args);
    let plan = shim_plan(command).ok()?;
    let mut launch = launcher(command, plan.as_ref());
    launch
        .current_dir(&command.cwd)
        .stdin(Stdio::inherit())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Same process group as Mana (as Node spawns it): an interactive child keeps the terminal.
    // A launch failure ends like Node's unhandled spawn error in memory mode (its message on
    // stderr, exit code 1), without the JavaScript stack trace: no Node fallback is needed.
    let mut child = match launch.spawn() {
        Ok(child) => child,
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ) =>
        {
            eprint!("{}", spawn_error_text(&command.executable, &e));
            return Some(1);
        }
        Err(_) => return None,
    };
    if security == SecurityClass::Destructive {
        eprintln!("[MANA WARNING] destructive command: CLI execution is explicit and remains the user's responsibility.");
    }
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let out = std::thread::spawn(move || stream::copy_text(stdout, io::stdout()));
    let err = std::thread::spawn(move || stream::copy_text(stderr, io::stderr()));
    let bounded = !matches!(
        security,
        SecurityClass::Interactive | SecurityClass::Streaming
    );
    let deadline = Instant::now() + Duration::from_millis(30 * 60 * 1000);
    let mut escalate: Option<Instant> = None;
    let status = loop {
        if let Ok(Some(status)) = child.try_wait() {
            break status;
        }
        let now = Instant::now();
        if bounded && escalate.is_none() && now >= deadline {
            // `processTimeout`: SIGTERM, then a forced kill 5 s later.
            #[cfg(unix)]
            {
                use nix::sys::signal::{kill, Signal};
                use nix::unistd::Pid;
                if let Ok(pid) = i32::try_from(child.id()) {
                    let _ = kill(Pid::from_raw(pid), Signal::SIGTERM);
                }
            }
            #[cfg(not(unix))]
            {
                let _ = child.kill();
            }
            escalate = Some(now + Duration::from_millis(5_000));
        }
        if escalate.is_some_and(|at| now >= at) {
            let _ = child.kill();
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let _ = out.join();
    let _ = err.join();
    let _ = io::stdout().flush();
    Some(status.code().unwrap_or(1))
}

/// `mana run [--memory|--observe] -- <command…>` (`runCli(command, reduce=false, memory, observe)`).
pub fn run_cli(command: ParsedCommand, flags: RunFlags) -> CliOutcome {
    if flags.reduce {
        // `runCli(reduce=true)`: the whole process runs in minimal context mode.
        std::env::set_var("MANA_CONTEXT_MODE", "minimal");
    }
    if flags.memory {
        crate::trace::disable_profile_file();
        return match run_memory(&command) {
            Some(code) => CliOutcome::Exit(code),
            None => CliOutcome::Delegate,
        };
    }
    crate::trace::mark("run-cli");
    let security = security::classify(&command.executable, &command.args);
    crate::trace::mark("classify");
    if flags.reduce && security == SecurityClass::Normal {
        // A recognised route in `native` mode has nothing to reduce: stream it in memory.
        let filters = std::env::var("MANA_FILTERS").ok();
        let route = exec_route::command_route(
            &command.executable,
            &command.args,
            cfg!(windows),
            filters.as_deref(),
        );
        if route.recognized && route.mode == exec_route::Mode::Native {
            crate::trace::disable_profile_file();
            return match run_memory(&command) {
                Some(code) => CliOutcome::Exit(code),
                None => CliOutcome::Delegate,
            };
        }
    }
    let passthrough = matches!(
        security,
        SecurityClass::Interactive | SecurityClass::Streaming
    );
    let kind = if passthrough {
        None
    } else {
        native_reducer(&command)
    };
    crate::trace::mark("reducer-route");
    if !passthrough && kind.is_none() {
        return CliOutcome::Delegate;
    }
    let Some(home) = mana_home() else {
        return CliOutcome::Delegate;
    };
    crate::trace::mark("dispatch");
    let session = match session::resolve_session_id(
        Path::new(&command.cwd),
        Path::new(&home),
        session::DEFAULT_IDLE_MS,
        &SessionEnv::from_process(),
        &runtime::now_ms,
    ) {
        Ok(s) => s,
        Err(_) => return CliOutcome::Delegate,
    };
    crate::trace::mark("session");
    if security == SecurityClass::Destructive {
        eprintln!("[MANA WARNING] destructive command: CLI execution is explicit and remains the user's responsibility.");
    }
    if passthrough {
        let Ok(plan) = shim_plan(&command) else {
            return CliOutcome::Delegate;
        };
        return match run_passthrough(&command, &session, &home, plan.as_ref()) {
            Ok(execution) => {
                if !flags.observe && !flags.reduce {
                    eprintln!("[MANA passthrough] interactive/streaming command was not reduced.");
                }
                CliOutcome::Exit(exit_of(execution.exit_code))
            }
            Err(RunError::BeforeSpawn(_)) => CliOutcome::Delegate,
            Err(RunError::Unpublished(_, e) | RunError::After(e)) => {
                eprintln!("{e}");
                CliOutcome::Exit(1)
            }
            Err(RunError::Streamed(execution, ..)) => {
                CliOutcome::Exit(exit_of(execution.exit_code))
            }
        };
    }
    // `executeManaCommand`: Maven runs in batch mode, and its reports are inventoried first.
    let maven = kind == Some(Reducer::Maven);
    let prepared = if maven {
        ParsedCommand {
            args: maven_run::prepare_args(&command.args),
            ..command.clone()
        }
    } else {
        command.clone()
    };
    let before = maven.then(|| maven_run::report_files(Path::new(&command.cwd)));
    let Ok(plan) = shim_plan(&prepared) else {
        return CliOutcome::Delegate;
    };
    crate::trace::mark("shim-plan");
    let execution = match run_command(&prepared, &session, &home, plan.as_ref()) {
        Ok(e) => e,
        Err(RunError::BeforeSpawn(_)) => return CliOutcome::Delegate,
        Err(RunError::Unpublished(execution, _)) => {
            if let Err(e) = emit_streams(&execution) {
                eprintln!("{e}");
                return CliOutcome::Exit(1);
            }
            return CliOutcome::Exit(exit_of(execution.exit_code));
        }
        Err(RunError::After(e)) => {
            eprintln!("{e}");
            return CliOutcome::Exit(1);
        }
        Err(RunError::Streamed(execution, out, err)) => {
            // The streams that reached the terminal are not printed again.
            let print = || -> io::Result<()> {
                if !out {
                    io::stdout().write_all(&fs::read(&execution.paths.stdout)?)?;
                }
                if !err {
                    io::stderr().write_all(&fs::read(&execution.paths.stderr)?)?;
                }
                io::stdout().flush()
            };
            if let Err(e) = print() {
                eprintln!("{e}");
                return CliOutcome::Exit(1);
            }
            return CliOutcome::Exit(exit_of(execution.exit_code));
        }
    };
    let reduced = reduce_execution(
        &execution,
        &home,
        kind.unwrap_or(Reducer::Generic),
        before.as_ref(),
        flags.observe,
    );
    crate::trace::mark("deliver");
    if flags.observe {
        // `observedStreams`: the redacted logs, as captured; an observation that cannot be
        // recorded is reported as unpublished (the streams are still printed).
        return match reduced.and_then(|_| emit_streams(&execution)) {
            Ok(()) => CliOutcome::Exit(exit_of(execution.exit_code)),
            Err(_) => match emit_streams(&execution) {
                Ok(()) => CliOutcome::Exit(exit_of(execution.exit_code)),
                Err(e) => {
                    eprintln!("{e}");
                    CliOutcome::Exit(1)
                }
            },
        };
    }
    match reduced {
        Ok(result) => {
            let printed = match result.get("rawStreams") {
                Some(raw @ JsValue::Object(_)) => {
                    let part = |k| match raw.get(k) {
                        Some(JsValue::String(s)) => s.clone(),
                        _ => String::new(),
                    };
                    io::stdout()
                        .write_all(part("stdout").as_bytes())
                        .and_then(|()| io::stderr().write_all(part("stderr").as_bytes()))
                }
                _ => {
                    let text = match result.get("text") {
                        Some(JsValue::String(s)) => s.clone(),
                        _ => String::new(),
                    };
                    io::stdout().write_all(format!("{text}\n").as_bytes())
                }
            };
            if let Err(e) = printed.and_then(|()| io::stdout().flush()) {
                eprintln!("{e}");
                return CliOutcome::Exit(1);
            }
            CliOutcome::Exit(exit_of(execution.exit_code))
        }
        Err(e) if storage_denied(&e) => {
            if let Err(e) = emit_streams(&execution) {
                eprintln!("{e}");
                return CliOutcome::Exit(1);
            }
            CliOutcome::Exit(exit_of(execution.exit_code))
        }
        Err(e) => {
            eprintln!("{e}");
            CliOutcome::Exit(1)
        }
    }
}

/// Parse `run [flags] -- <command…>` as `src/cli/index.ts` does. `--memory` and `--observe` are
/// accepted; `--observe` only alone and without `MANA_STORAGE=memory`. Anything else (unknown
/// flag, missing command) is left to the TypeScript usage message.
pub fn parse_run(rest: &[String]) -> Option<(ParsedCommand, RunFlags)> {
    parse_cli(rest, false)
}

/// `run` or `reduce` argument parsing; `reduce` refuses `--observe` (TypeScript usage).
pub fn parse_cli(rest: &[String], reduce: bool) -> Option<(ParsedCommand, RunFlags)> {
    let separator = rest.iter().position(|a| a == "--");
    let (flags, tail) = match separator {
        Some(i) => (&rest[..i], &rest[i + 1..]),
        None => (&rest[..0], rest),
    };
    let storage_memory = std::env::var("MANA_STORAGE").as_deref() == Ok("memory");
    let observe = flags.iter().any(|f| f == "--observe");
    if flags.iter().any(|f| f != "--memory" && f != "--observe")
        || (observe && (reduce || flags.len() != 1 || storage_memory))
    {
        return None;
    }
    let (executable, args) = tail.split_first()?;
    if executable.is_empty() {
        return None;
    }
    let cwd = std::env::current_dir().ok()?.to_str()?.to_owned();
    Some((
        ParsedCommand {
            executable: executable.clone(),
            args: args.to_vec(),
            cwd,
        },
        RunFlags {
            memory: flags.iter().any(|f| f == "--memory") || storage_memory,
            observe,
            reduce,
        },
    ))
}

/// `mana internal liquibase-reduce`: one `{stdout, stderr, exitCode, timedOut, id}` per line.
pub fn run_internal_liquibase() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::BufRead;
    let stdin = io::stdin().lock();
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in stdin.lines() {
        let req = js_json::parse(&line?).map_err(|e| e.0)?;
        let text = |k| match req.get(k) {
            Some(JsValue::String(s)) => s.clone(),
            _ => String::new(),
        };
        let exit = match req.get("exitCode") {
            Some(JsValue::Number(n)) => Some(*n as i64),
            _ => None,
        };
        let r = reduce_liquibase(
            &text("stdout"),
            &text("stderr"),
            exit,
            matches!(req.get("timedOut"), Some(JsValue::Bool(true))),
            &text("id"),
            crate::tokens,
        );
        let reply = JsValue::Object(vec![
            ("status".into(), JsValue::String(r.status.into())),
            ("text".into(), JsValue::String(r.text)),
            (
                "rawTokenEstimate".into(),
                JsValue::Number(r.raw_tokens as f64),
            ),
            (
                "returnedTokenEstimate".into(),
                JsValue::Number(r.returned_tokens as f64),
            ),
            ("lossy".into(), JsValue::Bool(r.lossy)),
        ]);
        out.write_all(js_json::stringify(&reply, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn join_normalizes_like_node() {
        assert_eq!(node_join("/a//b/", &["sessions", "S1"]), "/a/b/sessions/S1");
        assert_eq!(node_join("a/../b", &["x"]), "b/x");
        assert_eq!(node_join("../a", &["./x"]), "../a/x");
        assert_eq!(node_join("", &["x"]), "x");
    }

    #[test]
    fn split_like_javascript() {
        assert_eq!(js_split_lines("a\r\nb\rc\n"), vec!["a", "b\rc", ""]);
        assert_eq!(js_split_lines(""), vec![""]);
    }

    #[test]
    fn parse_int_like_javascript() {
        assert_eq!(parse_int(" 1700000000000\n"), 1_700_000_000_000.0);
        assert!(parse_int("x1").is_nan());
        assert_eq!(parse_int("12abc"), 12.0);
    }

    #[test]
    fn liquibase_noise_and_critical() {
        assert!(LIQUIBASE_NOISE.iter().any(|p| p.is_match("  - lib/x.jar")));
        assert!(LIQUIBASE_CRITICAL.is_match("ora-00942 table"));
        assert!(!LIQUIBASE_CRITICAL.is_match("ſqlstate"));
    }
}

#[cfg(all(test, target_os = "linux"))]
mod capture_sink_tests {
    use super::*;

    /// A full device makes the evidence write fail with ENOSPC: the stream switches to the
    /// terminal fallback, as `CaptureSink` does.
    #[test]
    fn storage_full_falls_back_to_the_terminal() {
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .open("/dev/full")
            .expect("/dev/full");
        let streamed = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let mut sink = CaptureSink {
            file,
            fallback: Vec::new(),
            written: 0,
            streamed: streamed.clone(),
        };
        stream::copy_text(&b"abc\x82\n"[..], &mut sink).unwrap();
        assert!(streamed.load(std::sync::atomic::Ordering::SeqCst));
        assert_eq!(sink.fallback, "abc\u{FFFD}\n".as_bytes());
    }
}
