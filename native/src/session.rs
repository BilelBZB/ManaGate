//! Session resolution, native twin of `resolveSessionId` (`src/core/state/session.ts`),
//! `namedSession` (`named-session.ts`), `resolveHookSessionId`, `deriveHookSessionId` and
//! `validateExplicitSessionId` (`hook-session.ts`) and `missionSession` (`core/bridge/service.ts`)
//! (R6, lot L2).
//!
//! Order, as in TypeScript: a Bridge mission (`MANA_MISSION_ID`), a named session
//! (`MANA_SESSION_ID`), a hook session (`ECC_SESSION_ID`, then `CLAUDE_SESSION_ID`), and otherwise
//! the workspace pointer `workspaces/<key>/current-session.json`, reused for two idle hours and
//! rewritten under `.session.lock` at every resolution.
//!
//! Hook session derivation: port of affaan-m/ECC `scripts/lib/hook-session.js` (ad53d08),
//! Copyright 2026 Affaan Mustafa, MIT; see `references/upstream/snapshots/ecc/LICENSE`.
//!
//! Known limit: `Date.parse` is reproduced for ISO strings only (what Mana writes). A pointer whose
//! `lastUsedAt` is another date format TypeScript would accept starts a new session here.
//! An error is returned before anything runs, so the caller may fall back to the TypeScript
//! resolver, which reports it in its own words.
//!
//! Contract: `benchmarks/native/session-resolve-parity.mjs`.

use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, JsValue};
use crate::runtime;
use sha2::{Digest, Sha256};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Default idle period after which a workspace starts a new session (2 h).
pub const DEFAULT_IDLE_MS: f64 = 2.0 * 60.0 * 60.0 * 1000.0;

/// Environment read by the resolver.
#[derive(Debug, Clone, Default)]
pub struct SessionEnv {
    /// `MANA_MISSION_ID`.
    pub mission: Option<String>,
    /// `MANA_SESSION_ID`.
    pub named: Option<String>,
    /// `ECC_SESSION_ID`.
    pub ecc: Option<String>,
    /// `CLAUDE_SESSION_ID`.
    pub claude: Option<String>,
}

impl SessionEnv {
    /// Read the variables from the process environment. An empty value counts as unset for the
    /// mission and the named session, like `if (process.env.X)`.
    pub fn from_process() -> Self {
        let var = |k| std::env::var(k).ok();
        Self {
            mission: var("MANA_MISSION_ID"),
            named: var("MANA_SESSION_ID"),
            ecc: var("ECC_SESSION_ID"),
            claude: var("CLAUDE_SESSION_ID"),
        }
    }
}

fn sha_hex(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn js_pair(a: &str, b: &str) -> String {
    js_json::stringify(
        &JsValue::Array(vec![JsValue::String(a.into()), JsValue::String(b.into())]),
        "",
    )
}

/// Path text of a resolved workspace, lower-cased on Windows like `process.platform === "win32"`.
fn workspace_case(text: &str, windows: bool) -> String {
    if windows {
        text.to_lowercase()
    } else {
        text.to_owned()
    }
}

fn workspace_text(p: &Path) -> String {
    workspace_case(&p.to_string_lossy(), cfg!(windows))
}

/// `workspaceKey(cwd)`.
pub fn workspace_key(cwd: &Path) -> String {
    sha_hex(&workspace_text(&runtime::resolve(cwd)))[..16].to_owned()
}

/// `validateExplicitSessionId`.
pub fn validate_explicit(id: &str) -> io::Result<&str> {
    let safe = !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
    let upper = id.to_ascii_uppercase();
    let reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (upper.len() == 4
            && (upper.starts_with("COM") || upper.starts_with("LPT"))
            && matches!(upper.as_bytes()[3], b'1'..=b'9'));
    if !safe || reserved {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid MANA_SESSION_ID: use 1–128 safe characters, not a path or a reserved device name.",
        ));
    }
    Ok(id)
}

/// `deriveHookSessionId(cwd, rawId)`.
pub fn derive_hook(cwd: &Path, raw_id: &str) -> String {
    let workspace = workspace_text(&runtime::resolve(cwd));
    hook_id_from_workspace(&workspace, raw_id)
}

fn hook_id_from_workspace(workspace: &str, raw_id: &str) -> String {
    format!(
        "H{}",
        sha_hex(&js_pair(workspace, raw_id))[..32].to_ascii_uppercase()
    )
}

/// `resolveHookSessionId("")`: first of `ECC_SESSION_ID`, `CLAUDE_SESSION_ID` not blank.
fn hook_id(env: &SessionEnv) -> Option<&str> {
    [env.ecc.as_deref(), env.claude.as_deref()]
        .into_iter()
        .flatten()
        .find(|v| !js_json::js_trim(v).is_empty())
}

/// zod v3 `z.string().uuid()`: `^[0-9a-f]{8}\b-[0-9a-f]{4}\b-…-[0-9a-f]{12}$/i`.
pub fn is_uuid(id: &str) -> bool {
    let parts: Vec<&str> = id.split('-').collect();
    parts.len() == 5
        && parts
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(p, n)| p.len() == n && p.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// `missionSession(cwd, id)`.
pub fn mission_session(cwd: &Path, id: &str) -> io::Result<String> {
    if !is_uuid(id) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid mission id",
        ));
    }
    Ok(derive_hook(
        &runtime::realpath(cwd)?,
        &format!("bridge:{id}"),
    ))
}

/// `namedSession(cwd, home, raw)`: the scoped name, unless an older unscoped session's surviving
/// evidence all belongs to this workspace.
pub fn named_session(cwd: &Path, home: &Path, raw: &str) -> io::Result<String> {
    let name = validate_explicit(raw)?;
    let normalize = |p: &Path| workspace_text(&runtime::resolve(p));
    let root = normalize(&runtime::realpath(cwd)?);
    let short: String = name.chars().take(32).collect();
    let scoped = format!("{short}_{}", &sha_hex(&js_pair(&root, name))[..32]);
    let legacy = home.join("sessions").join(name).join("results");
    let legacy_owned = || -> Option<bool> {
        let entries: Vec<PathBuf> = fs::read_dir(&legacy)
            .ok()?
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .map(|e| e.path())
            .collect();
        if entries.is_empty() {
            return Some(false);
        }
        for entry in entries {
            let text = fs::read_to_string(entry.join("metadata.json")).ok()?;
            let record = js_json::parse(&text).ok()?;
            let Some(JsValue::String(dir)) = record.get("cwd") else {
                return Some(false);
            };
            if normalize(&runtime::realpath(Path::new(dir)).ok()?) != root {
                return Some(false);
            }
        }
        Some(true)
    };
    Ok(if legacy_owned() == Some(true) {
        name.to_owned()
    } else {
        scoped
    })
}

/// JavaScript truthiness of a parsed JSON value.
fn truthy(v: &JsValue) -> bool {
    match v {
        JsValue::Null | JsValue::Bool(false) => false,
        JsValue::Number(n) => *n != 0.0 && !n.is_nan(),
        JsValue::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// `resolveSessionId(cwd, home, idleMs, "")`.
pub fn resolve_session_id(
    cwd: &Path,
    home: &Path,
    idle_ms: f64,
    env: &SessionEnv,
    now: &dyn Fn() -> f64,
) -> io::Result<String> {
    if let Some(mission) = env.mission.as_deref().filter(|m| !m.is_empty()) {
        return mission_session(cwd, mission);
    }
    if let Some(named) = env.named.as_deref().filter(|m| !m.is_empty()) {
        return named_session(cwd, home, named);
    }
    if let Some(hook) = hook_id(env) {
        return Ok(derive_hook(cwd, hook));
    }
    let resolved = runtime::resolve(cwd);
    let resolved_text = resolved.to_string_lossy().into_owned();
    let workspace_dir = home.join("workspaces").join(workspace_key(&resolved));
    fs::create_dir_all(&workspace_dir)?;
    let pointer = workspace_dir.join("current-session.json");
    let lock = workspace_dir.join(".session.lock");
    with_file_lock(&lock, LockOptions::default(), || {
        let current = fs::read_to_string(&pointer)
            .ok()
            .and_then(|t| js_json::parse(&t).ok())
            .filter(truthy);
        let at = now();
        let reusable_id = match &current {
            None => None,
            Some(value) => {
                let Some(JsValue::String(dir)) = value.get("cwd") else {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "Corrupted session pointer: cwd is not a string",
                    ));
                };
                let last = match value.get("lastUsedAt") {
                    Some(JsValue::String(s)) => runtime::parse_iso(s),
                    _ => f64::NAN,
                };
                let same = runtime::resolve(Path::new(dir)).to_string_lossy() == resolved_text;
                if same && last.is_finite() && at - last <= idle_ms {
                    match value.get("id") {
                        Some(JsValue::String(id)) => Some(validate_explicit(id)?.to_owned()),
                        _ => {
                            return Err(io::Error::new(
                                io::ErrorKind::InvalidData,
                                "Corrupted session pointer: id is not a string",
                            ))
                        }
                    }
                } else {
                    None
                }
            }
        };
        let id = reusable_id.unwrap_or_else(|| format!("S{}", runtime::short_id(7)));
        let next = JsValue::Object(vec![
            ("id".into(), JsValue::String(id.clone())),
            ("cwd".into(), JsValue::String(resolved_text.clone())),
            ("lastUsedAt".into(), JsValue::String(runtime::iso(at))),
        ]);
        let temp = PathBuf::from(format!("{}.{}.tmp", pointer.display(), std::process::id()));
        fs::write(&temp, js_json::stringify(&next, "  ") + "\n")?;
        fs::rename(&temp, &pointer)?;
        Ok(id)
    })
}

/// `mana session hook`: JSON on stdin, the scoped session ID on stdout
/// (`resolveSessionId(cwd, home, idle, input)`, `resolveHookSessionId`). The stdin bytes are kept in
/// `replay` so a delegation can hand them to TypeScript (input over 64 KiB, invalid UTF-8, an
/// invalid explicit session ID).
pub fn hook_cli(args: &[String], replay: &mut Option<Vec<u8>>) -> Option<i32> {
    use std::io::{Read, Write};
    if args.first().map(String::as_str) != Some("session")
        || args.get(1).map(String::as_str) != Some("hook")
    {
        return None;
    }
    let mut input = Vec::new();
    std::io::stdin()
        .take(64 * 1024 + 1)
        .read_to_end(&mut input)
        .ok()?;
    *replay = Some(input.clone());
    // Node's streaming UTF-8 decoder replaces each maximal invalid subpart with U+FFFD, as
    // `from_utf8_lossy` does; TypeScript sums the decoded byte lengths. A replacement is never
    // shorter than what it replaces, so input cut past the limit is still over it once decoded.
    let text = String::from_utf8_lossy(&input);
    if text.len() > 64 * 1024 {
        return Some(crate::error_exit("Hook input too large"));
    }
    let stdin_id = match js_json::parse(&text) {
        Ok(v @ JsValue::Object(_)) => match v.get("session_id") {
            Some(JsValue::String(id)) if !js_json::js_trim(id).is_empty() => Some(id.clone()),
            _ => None,
        },
        _ => None,
    };
    let mut env = SessionEnv::from_process();
    if stdin_id.is_some() {
        env.ecc = stdin_id;
    }
    let cwd = std::env::current_dir().ok()?;
    let home = std::path::PathBuf::from(crate::execute::mana_home()?);
    let id = match resolve_session_id(&cwd, &home, DEFAULT_IDLE_MS, &env, &runtime::now_ms) {
        Ok(id) => id,
        // `validateExplicitSessionId` throws a plain Error; a bad mission ID is a zod dump.
        Err(e) if e.to_string().starts_with("Invalid MANA_SESSION_ID") => {
            return Some(crate::error_exit(&e.to_string()));
        }
        Err(e) if e.to_string() == "Invalid mission id" => return Some(crate::zod_uuid_exit()),
        Err(_) => return None,
    };
    let mut out = std::io::stdout().lock();
    Some(
        match out
            .write_all(format!("{id}\n").as_bytes())
            .and_then(|()| out.flush())
        {
            Ok(()) => 0,
            Err(_) => 1,
        },
    )
}

/// `mana internal session-resolve`: one `{cwd, home, idleMs?, now?, env}` request per line; the
/// reply is `{id}` or `{error}`.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = io::stdin().lock();
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let reply = match js_json::parse(&line) {
            Ok(req) => {
                let text = |v: Option<&JsValue>| match v {
                    Some(JsValue::String(s)) => Some(s.clone()),
                    _ => None,
                };
                let e = req.get("env");
                let env = SessionEnv {
                    mission: text(e.and_then(|e| e.get("MANA_MISSION_ID"))),
                    named: text(e.and_then(|e| e.get("MANA_SESSION_ID"))),
                    ecc: text(e.and_then(|e| e.get("ECC_SESSION_ID"))),
                    claude: text(e.and_then(|e| e.get("CLAUDE_SESSION_ID"))),
                };
                let idle = match req.get("idleMs") {
                    Some(JsValue::Number(n)) => *n,
                    _ => DEFAULT_IDLE_MS,
                };
                let fixed = match req.get("now") {
                    Some(JsValue::Number(n)) => Some(*n),
                    _ => None,
                };
                let clock = move || fixed.unwrap_or_else(runtime::now_ms);
                match resolve_session_id(
                    Path::new(&text(req.get("cwd")).unwrap_or_default()),
                    Path::new(&text(req.get("home")).unwrap_or_default()),
                    idle,
                    &env,
                    &clock,
                ) {
                    Ok(id) => JsValue::Object(vec![("id".into(), JsValue::String(id))]),
                    Err(e) => {
                        JsValue::Object(vec![("error".into(), JsValue::String(e.to_string()))])
                    }
                }
            }
            Err(e) => JsValue::Object(vec![("error".into(), JsValue::String(e.0))]),
        };
        out.write_all(js_json::stringify(&reply, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_unicode_hook_identity_matches_node() {
        // Node 22.23.5: JSON.stringify([resolved.toLowerCase(), rawId]).
        // Include contextual final sigma, multi-code-point casing and an astral letter.
        let resolved = r"C:\Projet É\İ\ΟΣ\𐐀";
        let workspace = workspace_case(resolved, true);
        assert_eq!(workspace, "c:\\projet é\\i\u{307}\\ος\\𐐨");
        assert_eq!(
            hook_id_from_workspace(&workspace, "é😀"),
            "HFDBF141D24EA4B24376E02BFFE20BE3A"
        );
    }

    #[test]
    fn explicit_ids() {
        assert!(validate_explicit("abc_D-9").is_ok());
        assert!(validate_explicit("com1").is_err());
        assert!(validate_explicit("COM0").is_ok());
        assert!(validate_explicit("a/b").is_err());
        assert!(validate_explicit("").is_err());
    }

    #[test]
    fn uuid_shape() {
        assert!(is_uuid("123e4567-e89b-12d3-a456-426614174000"));
        assert!(!is_uuid("123e4567e89b-12d3-a456-426614174000"));
    }
}
