//! Client integration, read side and operator receipts: native twins of `activeClient`,
//! `adoptionCheck` (`src/core/integration/activate.ts`), `adoptionReport`/`labelAdoption`
//! (`src/core/integration/adoption-receipts.ts`) and `instructionCost`
//! (`src/core/integration/instruction-cost.ts`) (R6 L4).
//!
//! Commands answered: `mana adoption report`, `mana adoption label <codex|claude> <id>
//! <requested|spontaneous>` and `mana doctor --context`. Activation itself (`mana activate`) is not
//! ported here: what it writes names the runtime that serves `mana mcp`, which the L8 switchover
//! decides. `--verify` asks only the local client configuration interfaces.
//!
//! Anything TypeScript would throw on (an invalid journal or receipt, a linked configuration, an
//! unknown call) delegates before any write. Contract: `benchmarks/native/integration-parity.mjs`.

mod activation;
mod doctor;

use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, JsValue};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// A client Mana can activate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Client {
    /// OpenAI Codex.
    Codex,
    /// Claude Code.
    Claude,
    /// Gemini CLI.
    Gemini,
}

impl Client {
    fn name(self) -> &'static str {
        match self {
            Client::Codex => "codex",
            Client::Claude => "claude",
            Client::Gemini => "gemini",
        }
    }
    /// `files[client]`.
    fn files(self) -> &'static [&'static str] {
        match self {
            Client::Gemini => &[".gemini/settings.json"],
            Client::Codex => &[".codex/config.toml", ".codex/hooks.json"],
            Client::Claude => &[".mcp.json", ".claude/settings.local.json"],
        }
    }
    /// `guideFile(file, client)`.
    fn guide_file(self, file: &str) -> bool {
        match self {
            Client::Claude => file == "CLAUDE.md",
            Client::Gemini => file == "GEMINI.md",
            Client::Codex => file == "AGENTS.md" || file == "AGENTS.override.md",
        }
    }
}

/// Failure that TypeScript reports by throwing: delegate.
#[derive(Debug)]
pub struct Delegate;

fn delegate<E>(_: E) -> Delegate {
    Delegate
}

/// `read(file)`: `None` when absent.
fn read(file: &Path) -> Result<Option<String>, Delegate> {
    match fs::read(file) {
        Ok(b) => Ok(Some(String::from_utf8_lossy(&b).into_owned())),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(Delegate),
    }
}

/// `journal(root, client)`.
fn journal(home: &Path, root: &Path, client: Client) -> PathBuf {
    let text = root.to_string_lossy();
    let key = if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.into_owned()
    };
    home.join("activations")
        .join(format!("{:x}", Sha256::digest(key.as_bytes())))
        .join(format!("{}.json", client.name()))
}

/// `safeFile(root, relative)`: the joined path, refused when it or its directory is a link.
fn safe_file(root: &Path, relative: &str) -> Result<PathBuf, Delegate> {
    // `path.join` normalises; a relative path that leaves the plain form is not modelled.
    if relative.is_empty()
        || relative.starts_with('/')
        || relative
            .split(['/', '\\'])
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err(Delegate);
    }
    let file = root.join(relative);
    for entry in [file.parent().unwrap_or(root), file.as_path()] {
        match fs::symlink_metadata(entry) {
            Ok(m) if m.file_type().is_symlink() => return Err(Delegate),
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(Delegate),
        }
    }
    Ok(file)
}

/// The journal as an array of objects with string `file` and `installed`.
fn changes(raw: &str) -> Result<Vec<JsValue>, Delegate> {
    match js_json::parse(raw).map_err(delegate)? {
        JsValue::Array(list) => {
            for c in &list {
                let ok = matches!(c.get("file"), Some(JsValue::String(_)))
                    && matches!(c.get("installed"), Some(JsValue::String(_)))
                    && matches!(
                        c.get("original"),
                        None | Some(JsValue::Null) | Some(JsValue::String(_))
                    );
                if !ok {
                    return Err(Delegate);
                }
            }
            Ok(list)
        }
        _ => Err(Delegate),
    }
}

fn str_of<'a>(v: &'a JsValue, k: &str) -> &'a str {
    match v.get(k) {
        Some(JsValue::String(s)) => s,
        _ => "",
    }
}

/// `installed.slice(original.length)` in UTF-16 units.
fn installed_tail(change: &JsValue) -> Result<String, Delegate> {
    let installed: Vec<u16> = str_of(change, "installed").encode_utf16().collect();
    let skip = str_of(change, "original").encode_utf16().count();
    let tail = &installed[skip.min(installed.len())..];
    String::from_utf16(tail).map_err(delegate)
}

/// `activeClient(cwd, client)` for an already resolved `root`.
pub fn active_client(home: &Path, root: &Path, client: Client) -> Result<&'static str, Delegate> {
    let Some(raw) = read(&journal(home, root, client))? else {
        return Ok("inactive");
    };
    for change in changes(&raw)? {
        let file = str_of(&change, "file");
        if !client.files().contains(&file) && !client.guide_file(file) {
            return Ok("changed");
        }
        let value = read(&safe_file(root, file)?)?;
        if client.guide_file(file) {
            let tail = installed_tail(&change)?;
            if value.as_deref().is_some_and(|v| v.contains(&tail)) {
                continue;
            }
        }
        if value.as_deref() != Some(str_of(&change, "installed")) {
            return Ok("changed");
        }
    }
    Ok("active")
}

/// `adoptionCheck(root, client)`.
pub fn adoption_check(
    home: &Path,
    root: &Path,
    client: Client,
) -> Result<Option<String>, Delegate> {
    let Some(raw) = read(&journal(home, root, client))? else {
        return Ok(None);
    };
    let list = match js_json::parse(&raw).map_err(delegate)? {
        JsValue::Array(l) => l,
        _ => return Err(Delegate),
    };
    let Some(first) = list.first() else {
        return Ok(None);
    };
    if !matches!(first, JsValue::Object(_)) {
        return Err(Delegate);
    }
    let check = match first.get("check") {
        Some(JsValue::String(c)) => c.clone(),
        None | Some(JsValue::Null) => String::new(),
        Some(_) => return Err(Delegate),
    };
    let valid = check.len() == 14
        && check.starts_with("check-")
        && check[6..]
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    Ok(
        (first.get("profile") == Some(&JsValue::String("adoption".into())) && valid)
            .then_some(check),
    )
}

const COUNTERS: [&str; 6] = [
    "schemaLists",
    "calls",
    "successful",
    "requested",
    "spontaneous",
    "guideConfirmed",
];

/// Receipt ledger location for `client` in `root`.
fn location(home: &Path, root: &Path, client: Client) -> PathBuf {
    home.join("workspaces")
        .join(crate::session::workspace_key(root))
        .join("adoption")
        .join(format!("{}.json", client.name()))
}

fn counter(doc: &JsValue, k: &str) -> f64 {
    match doc.get(k) {
        Some(JsValue::Number(x)) => *x,
        _ => f64::NAN,
    }
}

/// `read(file)` of the receipts: validated, or the empty ledger when absent.
fn read_receipts(file: &Path) -> Result<JsValue, Delegate> {
    let Some(raw) = read(file)? else {
        let mut m: Vec<(String, JsValue)> = COUNTERS
            .iter()
            .map(|k| ((*k).to_owned(), JsValue::Number(0.0)))
            .collect();
        m.push(("recent".into(), JsValue::Array(vec![])));
        return Ok(JsValue::Object(m));
    };
    let doc = js_json::parse(&raw).map_err(delegate)?;
    if !matches!(doc, JsValue::Object(_)) {
        return Err(Delegate);
    }
    for k in COUNTERS {
        let x = counter(&doc, k);
        if !(x.is_finite() && x.fract() == 0.0 && x.abs() <= 9007199254740991.0 && x >= 0.0) {
            return Err(Delegate);
        }
    }
    let c = |k: &str| counter(&doc, k);
    let JsValue::Array(recent) = doc.get("recent").cloned().unwrap_or(JsValue::Null) else {
        return Err(Delegate);
    };
    let len = recent.len() as f64;
    let rows_ok = recent.iter().enumerate().all(|(i, row)| {
        matches!(row, JsValue::Object(_))
            && row.get("id") == Some(&JsValue::Number(c("calls") - len + i as f64 + 1.0))
            && matches!(row.get("success"), Some(JsValue::Bool(_)))
            && matches!(row.get("kind"), Some(JsValue::String(k)) if ["graph", "skill", "catalog", "evidence"].contains(&k.as_str()))
            && matches!(row.get("origin"), Some(JsValue::String(o)) if ["unknown", "requested", "spontaneous"].contains(&o.as_str()))
    });
    if len != c("calls").min(64.0)
        || c("requested") + c("spontaneous") > c("calls")
        || c("successful") > c("calls")
        || c("guideConfirmed") > c("successful").min(c("requested"))
        || !rows_ok
    {
        return Err(Delegate);
    }
    Ok(doc)
}

/// The first line TypeScript prints when `read(file)` throws on these receipts (which
/// [`read_receipts`] refused): `None` when it cannot be stated exactly.
fn receipt_error(file: &Path) -> Option<String> {
    let raw = read(file).ok()??;
    let doc = match js_json::parse(&raw) {
        Ok(doc) => doc,
        Err(_) => {
            return crate::v8_json::printable_parse_error(&raw).map(|m| format!("SyntaxError: {m}"))
        }
    };
    Some(match doc {
        JsValue::Null => "TypeError: Cannot read properties of null (reading 'schemaLists')".into(),
        _ => "Error: Invalid adoption receipt".into(),
    })
}

/// `adoption report`: both receipts are read concurrently (`Promise.all`), so a refusal is
/// stated only when the two clients cannot disagree on which error surfaces first.
fn report_error(home: &Path, cwd: &Path) -> Option<String> {
    let root = crate::runtime::realpath(cwd).ok()?;
    let mut errors = Vec::new();
    for client in [Client::Codex, Client::Claude] {
        let file = location(home, &root, client);
        if read_receipts(&file).is_err() {
            errors.push(receipt_error(&file)?);
        }
    }
    match errors.as_slice() {
        [one] => Some(one.clone()),
        [a, b] if a == b => Some(a.clone()),
        _ => None,
    }
}

/// `adoptionReport(cwd, false)`.
pub fn adoption_report(home: &Path, cwd: &Path) -> Result<JsValue, Delegate> {
    adoption_report_inner(home, cwd, false)
}

fn adoption_report_inner(home: &Path, cwd: &Path, verify: bool) -> Result<JsValue, Delegate> {
    let root = crate::runtime::realpath(cwd).map_err(delegate)?;
    let mut clients = Vec::new();
    for client in [Client::Codex, Client::Claude] {
        let doc = read_receipts(&location(home, &root, client))?;
        let installed = active_client(home, &root, client)?;
        let enabled = installed == "active" && adoption_check(home, &root, client)?.is_some();
        let observed = counter(&doc, "schemaLists") != 0.0 || counter(&doc, "calls") != 0.0;
        let mut entry = JsValue::Object(vec![
            ("client".into(), JsValue::String(client.name().into())),
            ("installed".into(), JsValue::String(installed.into())),
            ("adoptionEnabled".into(), JsValue::Bool(enabled)),
        ]);
        if verify {
            let binary = doctor::host_client(&root, client);
            let (fields, _) =
                doctor::client_status(home, &root, client, installed, binary.as_deref());
            for (key, value) in fields {
                entry.set(&key, value);
            }
        }
        entry.set(
            "status",
            JsValue::String(if observed { "observed" } else { "no-data" }.into()),
        );
        if let JsValue::Object(members) = &doc {
            for (k, v) in members {
                entry.set(k, v.clone());
            }
        }
        let unattributed =
            counter(&doc, "calls") - counter(&doc, "requested") - counter(&doc, "spontaneous");
        entry.set("unattributed", JsValue::Number(unattributed));
        clients.push(entry);
    }
    Ok(JsValue::Object(vec![
        (
            "project".into(),
            JsValue::String(crate::session::workspace_key(&root)),
        ),
        ("clients".into(), JsValue::Array(clients)),
    ]))
}

/// Record only tool kind, origin and counters. Queries themselves never enter the receipt.
pub fn record_adoption(
    home: &Path,
    cwd: &Path,
    name: Option<&str>,
    event: Option<(&str, &str, bool)>,
) -> Result<(), Delegate> {
    let client = match name {
        Some("codex-mcp-client") => Client::Codex,
        Some("claude-code" | "claude-ai") => Client::Claude,
        _ => return Ok(()),
    };
    let root = crate::runtime::realpath(cwd).map_err(delegate)?;
    let Some(check) = adoption_check(home, &root, client)? else {
        return Ok(());
    };
    if active_client(home, &root, client)? != "active" {
        return Ok(());
    }
    let file = location(home, &root, client);
    let lock = PathBuf::from(format!("{}.lock", file.display()));
    with_file_lock(&lock, LockOptions::default(), || {
        let mut doc = read_receipts(&file).map_err(|_| io::Error::other("receipt"))?;
        let bump = |doc: &mut JsValue, key: &str| -> io::Result<()> {
            let next = counter(doc, key) + 1.0;
            if !next.is_finite() || next > 9007199254740991.0 {
                return Err(io::Error::other("Adoption counter overflow"));
            }
            doc.set(key, JsValue::Number(next));
            Ok(())
        };
        match event {
            None => bump(&mut doc, "schemaLists")?,
            Some((kind, query, success)) => {
                if !["graph", "skill", "catalog", "evidence"].contains(&kind) {
                    return Err(io::Error::other("Unknown lookup kind"));
                }
                let requested = kind == "skill" && query == format!("springboot-tdd {check}");
                bump(&mut doc, "calls")?;
                if success {
                    bump(&mut doc, "successful")?;
                }
                if requested {
                    bump(&mut doc, "requested")?;
                    if success {
                        bump(&mut doc, "guideConfirmed")?;
                    }
                }
                let calls = counter(&doc, "calls");
                let Some(JsValue::Array(mut recent)) = doc.get("recent").cloned() else {
                    return Err(io::Error::other("receipt"));
                };
                recent.push(JsValue::Object(vec![
                    ("id".into(), JsValue::Number(calls)),
                    ("kind".into(), JsValue::String(kind.into())),
                    ("success".into(), JsValue::Bool(success)),
                    (
                        "origin".into(),
                        JsValue::String(if requested { "requested" } else { "unknown" }.into()),
                    ),
                ]));
                if recent.len() > 64 {
                    recent.remove(0);
                }
                doc.set("recent", JsValue::Array(recent));
            }
        }
        let tmp = PathBuf::from(format!(
            "{}.{}.tmp",
            file.display(),
            crate::runtime::uuid_v4()
        ));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut handle = options.open(&tmp)?;
        handle.write_all(js_json::stringify(&doc, "").as_bytes())?;
        handle.sync_all()?;
        drop(handle);
        fs::rename(&tmp, &file)
    })
    .map_err(delegate)
}

/// `labelAdoption(cwd, client, id, origin)`.
pub fn label_adoption(
    home: &Path,
    cwd: &Path,
    client: Client,
    id: f64,
    origin: &str,
) -> Result<(), Result<String, Delegate>> {
    let root = crate::runtime::realpath(cwd).map_err(|_| Err(Delegate))?;
    if adoption_check(home, &root, client).map_err(Err)?.is_none()
        || active_client(home, &root, client).map_err(Err)? != "active"
    {
        return Err(Ok("Error: Enable project adoption first".into()));
    }
    let file = location(home, &root, client);
    let lock = PathBuf::from(format!("{}.lock", file.display()));
    let outcome = with_file_lock(&lock, LockOptions::default(), || {
        let mut doc = read_receipts(&file).map_err(|_| io::Error::other("receipt refused"))?;
        let JsValue::Object(members) = &mut doc else {
            return Err(io::Error::other("receipt"));
        };
        let recent = members
            .iter_mut()
            .find(|(k, _)| k == "recent")
            .and_then(|(_, v)| match v {
                JsValue::Array(a) => Some(a),
                _ => None,
            })
            .ok_or_else(|| io::Error::other("receipt"))?;
        let row = recent
            .iter_mut()
            .find(|r| r.get("id") == Some(&JsValue::Number(id)))
            .ok_or_else(|| io::Error::other("Unknown or expired call ID"))?;
        let current = match row.get("origin") {
            Some(JsValue::String(o)) => o.clone(),
            _ => return Err(io::Error::other("receipt")),
        };
        if current != origin {
            if current != "unknown" {
                return Err(io::Error::other("Call already attributed"));
            }
            row.set("origin", JsValue::String(origin.into()));
            let next = counter(&doc, origin) + 1.0;
            doc.set(origin, JsValue::Number(next));
        }
        let tmp = PathBuf::from(format!(
            "{}.{}.tmp",
            file.display(),
            crate::runtime::process_uuid()
        ));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options
            .open(&tmp)?
            .write_all(js_json::stringify(&doc, "").as_bytes())?;
        fs::rename(&tmp, &file)
    });
    // What TypeScript throws inside the lock (released either way); anything else is delegated.
    outcome.map_err(|e| match e.to_string().as_str() {
        "Unknown or expired call ID" => Ok("Error: Unknown or expired call ID".into()),
        "Call already attributed" => Ok("Error: Call already attributed".into()),
        "receipt refused" => receipt_error(&file).ok_or(Delegate),
        _ => Err(Delegate),
    })
}

/// `instructionCost(cwd)`: root instruction files, their o200k cost and exact duplicates.
pub fn instruction_cost(cwd: &Path) -> Result<JsValue, Delegate> {
    let root = crate::runtime::realpath(cwd).map_err(delegate)?;
    let mut files = Vec::new();
    let mut skipped = Vec::new();
    let mut fingerprints: Vec<(String, String)> = Vec::new();
    for file in ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md", "GEMINI.md"] {
        let full = root.join(file);
        let stat = match fs::symlink_metadata(&full) {
            Ok(s) => s,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(_) => return Err(Delegate),
        };
        let skip = |reason: &str| {
            JsValue::Object(vec![
                ("file".into(), JsValue::String(file.into())),
                ("reason".into(), JsValue::String(reason.into())),
            ])
        };
        if !stat.is_file() || crate::runtime::realpath(&full).map_err(delegate)? != full {
            skipped.push(skip("linked-or-nonregular"));
            continue;
        }
        if stat.len() > 1024 * 1024 {
            skipped.push(skip("file-size"));
            continue;
        }
        let text = String::from_utf8_lossy(&fs::read(&full).map_err(delegate)?).into_owned();
        let tokens = crate::tokens(&text);
        let normalized: Vec<&str> = crate::js_regex::split_lines(&text)
            .into_iter()
            .map(crate::js_regex::trim_end)
            .filter(|l| !l.is_empty())
            .collect();
        let sha = format!("{:x}", Sha256::digest(normalized.join("\n").as_bytes()));
        let duplicate = fingerprints
            .iter()
            .find(|(h, _)| *h == sha)
            .map(|(_, f)| f.clone());
        if duplicate.is_none() {
            fingerprints.push((sha, file.to_owned()));
        }
        let mut entry = vec![
            ("file".to_owned(), JsValue::String(file.into())),
            ("tokens".to_owned(), JsValue::Number(tokens as f64)),
        ];
        if let Some(d) = duplicate {
            entry.push(("duplicateOf".into(), JsValue::String(d)));
        }
        files.push(JsValue::Object(entry));
    }
    Ok(JsValue::Object(vec![
        (
            "scope".into(),
            JsValue::String("workspace-root-files".into()),
        ),
        ("encoding".into(), JsValue::String("o200k_base".into())),
        ("files".into(), JsValue::Array(files)),
        ("skipped".into(), JsValue::Array(skipped)),
    ]))
}

fn print(text: &str) -> i32 {
    let mut out = io::stdout().lock();
    match out
        .write_all(format!("{text}\n").as_bytes())
        .and_then(|()| out.flush())
    {
        Ok(()) => 0,
        Err(_) => 1,
    }
}

/// `mana doctor --context`, `mana adoption report`, `mana adoption label …`: `Some(exit)` when
/// answered natively.
pub fn run_cli(args: &[String]) -> Option<i32> {
    if let Some(code) = activation::run_cli(args) {
        return Some(code);
    }
    if let Some(code) = doctor::run_cli(args) {
        return Some(code);
    }
    let cwd = std::env::current_dir().ok()?;
    match args {
        [doctor, context, ..] if doctor == "doctor" && context == "--context" => Some(print(
            &js_json::stringify(&instruction_cost(&cwd).ok()?, ""),
        )),
        [adoption, report] if adoption == "adoption" && report == "report" => {
            let home = PathBuf::from(crate::execute::mana_home()?);
            match adoption_report(&home, &cwd) {
                Ok(value) => Some(print(&js_json::stringify(&value, ""))),
                Err(Delegate) => {
                    let line = report_error(&home, &cwd)?;
                    eprintln!("{}", crate::filters::redact(&line));
                    Some(1)
                }
            }
        }
        [adoption, report, verify]
            if adoption == "adoption" && report == "report" && verify == "--verify" =>
        {
            let home = PathBuf::from(crate::execute::mana_home()?);
            Some(print(&js_json::stringify(
                &adoption_report_inner(&home, &cwd, true).ok()?,
                "",
            )))
        }
        [adoption, label, client, id, origin] if adoption == "adoption" && label == "label" => {
            // `usage()` for any other client, ID or origin.
            let client = match client.as_str() {
                "codex" => Client::Codex,
                "claude" => Client::Claude,
                _ => return Some(crate::usage_exit()),
            };
            let valid_id =
                !id.is_empty() && !id.starts_with('0') && id.bytes().all(|b| b.is_ascii_digit());
            if !valid_id || (origin != "requested" && origin != "spontaneous") {
                return Some(crate::usage_exit());
            }
            let home = PathBuf::from(crate::execute::mana_home()?);
            match label_adoption(&home, &cwd, client, crate::delivery::js_number(id), origin) {
                Ok(()) => Some(0),
                Err(Ok(line)) => {
                    eprintln!("{}", crate::filters::redact(&line));
                    Some(1)
                }
                Err(Err(Delegate)) => None,
            }
        }
        _ => None,
    }
}
