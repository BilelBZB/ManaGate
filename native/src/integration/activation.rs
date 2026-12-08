//! R6 L8: explicit, reversible native activation. The existing journal format and hybrid
//! lock are retained until every participant has switched to the OS-lock storage epoch.
//! Port of src/core/integration/{activate,minimal}.ts. Never starts an agent or grants trust.
use super::{changes, journal, str_of, Client};
use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, JsValue};
use regex::Regex;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Profile {
    Standard,
    Minimal,
    MinimalMcp,
    Observe,
    Adoption,
}

fn err(s: impl std::fmt::Display) -> io::Error {
    io::Error::other(s.to_string())
}
fn s(x: &str) -> JsValue {
    JsValue::String(x.into())
}
fn object() -> JsValue {
    JsValue::Object(vec![])
}
fn string(v: Option<&JsValue>) -> Option<&str> {
    match v {
        Some(JsValue::String(s)) => Some(s),
        _ => None,
    }
}
fn quote(x: &str) -> String {
    js_json::stringify(&s(x), "")
}

fn same(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().replace('/', "\\").to_lowercase()
            == b.to_string_lossy().replace('/', "\\").to_lowercase()
    } else {
        a == b
    }
}
fn linked(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    false
}
fn checked_file(root: &Path, relative: &str) -> io::Result<PathBuf> {
    if relative.is_empty()
        || relative.contains(['\\', ':', '\0'])
        || relative
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err(err("Invalid client configuration path"));
    }
    let file = root.join(relative);
    let parent = file
        .parent()
        .ok_or_else(|| err("Invalid client configuration path"))?;
    for (p, dir) in [(parent, true), (file.as_path(), false)] {
        match fs::symlink_metadata(p) {
            Ok(m) => {
                if linked(&m) || (if dir { !m.is_dir() } else { !m.is_file() }) {
                    return Err(err(format!(
                        "Linked or nonregular client configuration: {relative}"
                    )));
                }
                if !same(&crate::runtime::realpath(p)?, p) {
                    return Err(err("Client configuration changed physical path"));
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(file)
}
fn read_text(file: &Path) -> io::Result<Option<String>> {
    use std::io::Read;
    let handle = match fs::File::open(file) {
        Ok(handle) => handle,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    const MAX_CONFIG: u64 = 16 * 1024 * 1024;
    let meta = handle.metadata()?;
    if !meta.is_file() || meta.len() > MAX_CONFIG {
        return Err(err("Client configuration is not a bounded regular file"));
    }
    let mut bytes = Vec::new();
    handle.take(MAX_CONFIG + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_CONFIG {
        return Err(err("Client configuration exceeds size limit"));
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| err("Client configuration is not UTF-8; refusing lossy restoration"))
}
fn atomic_write(file: &Path, text: &str) -> io::Result<()> {
    let parent = file
        .parent()
        .ok_or_else(|| err("Missing configuration parent"))?;
    fs::create_dir_all(parent)?;
    let tmp = PathBuf::from(format!(
        "{}.{}.tmp",
        file.display(),
        crate::runtime::uuid_v4()
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut handle = options.open(&tmp)?;
    handle.write_all(text.as_bytes())?;
    handle.sync_all()?;
    drop(handle);
    fs::rename(&tmp, file)
}
fn ensure_object(doc: &mut JsValue, key: &str) -> io::Result<JsValue> {
    match doc.get(key) {
        None | Some(JsValue::Null) => Ok(object()),
        Some(v @ JsValue::Object(_)) => Ok(v.clone()),
        _ => Err(err(format!("Invalid {key}"))),
    }
}
fn markers(client: Client) -> (String, String) {
    (
        format!("<!-- mana:{}-minimal -->", client.name()),
        format!("<!-- /mana:{}-minimal -->", client.name()),
    )
}
const MINIMAL:&str="Standalone git status/diff/log, rg -n, Maven/npm tests: \u{60}mana reduce --\u{60}. Recall: \u{60}mana recall <id> --grep <text>\u{60}. Read-only: add --memory before --. Keep pipelines, explicit formats and other commands native; preserve approvals.";
const ADOPTION:&str="Use mana_lookup with kind graph for unfamiliar components, evidence for earlier results, skill for specialist workflows. For large output use mana run -- or mana reduce --. Resume with mana state resume; hand off with mana bridge handoff. Keep small reads, interactive and unsupported commands native. Respect permission denials.";
fn add_guide(original: Option<&str>, client: Client, check: Option<&str>) -> io::Result<String> {
    let (begin, end) = markers(client);
    let old = original.unwrap_or("");
    if old.contains(&begin) {
        return Err(err("Existing unmanaged Mana instructions"));
    }
    let eol = if old.contains("\r\n") { "\r\n" } else { "\n" };
    let body = check.map_or_else(
        || MINIMAL.to_owned(),
        |c| format!("{ADOPTION} Guide check: {c}."),
    );
    Ok(format!(
        "{old}{}{begin}{eol}{body}{eol}{end}{eol}",
        if old.is_empty() {
            String::new()
        } else {
            eol.repeat(2)
        }
    ))
}
fn remove_guide(
    current: Option<&str>,
    original: Option<&str>,
    installed: &str,
    client: Client,
) -> io::Result<Option<String>> {
    if current == Some(installed) {
        return Ok(original.map(str::to_owned));
    }
    let Some(value) = current else {
        return Ok(None);
    };
    let (begin, end) = markers(client);
    if !value.contains(&begin) {
        if value.contains(&end) {
            return Err(err("Mana instructions were edited"));
        }
        return Ok(Some(value.into()));
    }
    let b = installed
        .find(&begin)
        .ok_or_else(|| err("Invalid activation journal"))?;
    let e = installed[b..]
        .find(&end)
        .map(|p| b + p + end.len())
        .ok_or_else(|| err("Invalid activation journal"))?;
    let block = &installed[b..e];
    let at = value
        .find(block)
        .ok_or_else(|| err("Mana instructions were edited"))?;
    if value[at + begin.len()..].contains(&begin) {
        return Err(err("Mana instructions were edited"));
    }
    let tail = installed
        .strip_prefix(original.unwrap_or(""))
        .ok_or_else(|| err("Invalid activation journal"))?;
    let (a, n) = if let Some(p) = value.find(tail) {
        (p, tail.len())
    } else {
        (at, block.len())
    };
    Ok(Some(format!("{}{}", &value[..a], &value[a + n..])))
}
fn add_hook(
    hooks: &mut JsValue,
    event: &str,
    matcher: Option<&str>,
    command: &str,
) -> io::Result<()> {
    let mut list = match hooks.get(event) {
        None | Some(JsValue::Null) => vec![],
        Some(JsValue::Array(a)) => a.clone(),
        _ => return Err(err(format!("Invalid {event} hook list"))),
    };
    if list.iter().any(|entry| {
        matches!(entry.get("hooks"),Some(JsValue::Array(a)) if
        a.iter().any(|h|string(h.get("command"))==Some(command)))
    }) {
        return Ok(());
    }
    let mut item = object();
    if let Some(m) = matcher {
        item.set("matcher", s(m));
    }
    item.set(
        "hooks",
        JsValue::Array(vec![JsValue::Object(vec![
            ("type".into(), s("command")),
            ("command".into(), s(command)),
        ])]),
    );
    list.push(item);
    hooks.set(event, JsValue::Array(list));
    Ok(())
}
fn config_name(client: Client) -> &'static str {
    match client {
        Client::Codex => ".codex/config.toml",
        Client::Claude => ".mcp.json",
        Client::Gemini => ".gemini/settings.json",
    }
}
fn hook_name(client: Client) -> &'static str {
    match client {
        Client::Codex => ".codex/hooks.json",
        Client::Claude => ".claude/settings.local.json",
        Client::Gemini => ".gemini/settings.json",
    }
}
fn continuity(doc: &JsValue, client: Client) -> Vec<String> {
    let command = format!("mana hook {}", client.name());
    if client == Client::Gemini {
        return vec![];
    }
    ["SessionStart","UserPromptSubmit"].into_iter().filter(|event|{
        matches!(doc.get("hooks").and_then(|h|h.get(event)),Some(JsValue::Array(a)) if a.iter().any(|x|
            matches!(x.get("hooks"),Some(JsValue::Array(h)) if h.iter().any(|h|string(h.get("command"))==Some(command.as_str())))))
    }).map(str::to_owned).collect()
}
fn installed_continuity(root: &Path, client: Client) -> io::Result<Vec<String>> {
    let Some(raw) = read_text(&checked_file(root, hook_name(client))?)? else {
        return Ok(vec![]);
    };
    Ok(js_json::parse(raw.trim_start_matches('\u{feff}'))
        .map_or_else(|_| vec![], |d| continuity(&d, client)))
}
fn install(
    file: &str,
    old: Option<&str>,
    client: Client,
    bin: &str,
    root: &str,
    profile: Profile,
    prompt: bool,
) -> io::Result<String> {
    let adopting = profile == Profile::Adoption;
    if file.ends_with(".toml") {
        let conflict=Regex::new(r#"(?m)^\s*\[\s*["']?mcp_servers["']?(?:\s*\]|\s*\.\s*["']?mana["']?\s*[.\]])|^\s*mcp_servers\s*[.=]"#).map_err(err)?;
        if conflict.is_match(old.unwrap_or("")) {
            return Err(err("Existing MCP configuration needs an explicit merge"));
        }
        let mut out = format!(
            "{}\n[mcp_servers.mana]\ncommand = {}\nargs = [\"mcp\"]\n",
            old.unwrap_or(""),
            quote(bin)
        );
        if matches!(profile, Profile::MinimalMcp | Profile::Adoption) {
            out.push_str("[mcp_servers.mana.env]\nMANA_MCP_PROFILE = \"context\"\n");
            if adopting {
                out.push_str(&format!(
                    "MANA_ADOPTION_RECEIPTS = \"1\"\nMANA_MCP_ROOT = {}\n",
                    quote(root)
                ));
            }
        }
        return Ok(out);
    }
    let mut doc = match old {
        None => object(),
        Some(t) => js_json::parse(t.trim_start_matches('\u{feff}')).map_err(err)?,
    };
    if !matches!(doc, JsValue::Object(_)) {
        return Err(err("Invalid client settings"));
    }
    if file == ".mcp.json" || client == Client::Gemini {
        let mut servers = ensure_object(&mut doc, "mcpServers")?;
        if servers.get("mana").is_some() {
            return Err(err("Existing MCP server named mana"));
        }
        let mut mana = JsValue::Object(vec![
            ("command".into(), s(bin)),
            ("args".into(), JsValue::Array(vec![s("mcp")])),
        ]);
        if adopting || client == Client::Gemini {
            let mut env = JsValue::Object(vec![("MANA_MCP_PROFILE".into(), s("context"))]);
            if adopting {
                env.set("MANA_ADOPTION_RECEIPTS", s("1"));
                env.set("MANA_MCP_ROOT", s(root));
            }
            mana.set("env", env);
        }
        servers.set("mana", mana);
        doc.set("mcpServers", servers);
    }
    if file != ".mcp.json" {
        let mut hooks = ensure_object(&mut doc, "hooks")?;
        let command = format!(
            "mana hook {}{}",
            client.name(),
            if profile == Profile::Observe {
                " --observe"
            } else {
                ""
            }
        );
        if profile == Profile::Observe {
            add_hook(&mut hooks, "PostToolUse", Some("Bash"), &command)?;
        } else {
            add_hook(
                &mut hooks,
                if client == Client::Gemini {
                    "PreCompress"
                } else {
                    "PreCompact"
                },
                None,
                &command,
            )?;
            if client == Client::Claude {
                add_hook(&mut hooks, "PostToolUse", Some("Bash"), &command)?;
            }
            if client != Client::Gemini {
                add_hook(
                    &mut hooks,
                    "SessionStart",
                    (client == Client::Claude).then_some("compact|resume"),
                    &command,
                )?;
                if prompt {
                    add_hook(&mut hooks, "UserPromptSubmit", None, &command)?;
                }
            }
        }
        doc.set("hooks", hooks);
    }
    Ok(js_json::stringify(&doc, "  ") + "\n")
}
fn guide_name(root: &Path, client: Client, profile: Profile) -> io::Result<&'static str> {
    Ok(match client {
        Client::Claude => "CLAUDE.md",
        Client::Gemini => "GEMINI.md",
        Client::Codex
            if profile != Profile::Standard
                && read_text(&checked_file(root, "AGENTS.override.md")?)?
                    .is_some_and(|x| !js_json::js_trim(&x).is_empty()) =>
        {
            "AGENTS.override.md"
        }
        Client::Codex => "AGENTS.md",
    })
}
fn journal_profile(list: &[JsValue], client: Client) -> io::Result<Profile> {
    if list.is_empty() {
        return Err(err("Invalid activation journal"));
    }
    let first = str_of(&list[0], "file");
    let profile =
        if client == Client::Claude && list.len() == 1 && first == ".claude/settings.local.json" {
            Profile::Observe
        } else if client.guide_file(first) {
            if list[0].get("profile") == Some(&s("adoption")) {
                Profile::Adoption
            } else if list.len() == 1 {
                Profile::Minimal
            } else {
                Profile::MinimalMcp
            }
        } else {
            Profile::Standard
        };
    let expected: Vec<&str> = match profile {
        Profile::Observe => vec![".claude/settings.local.json"],
        Profile::Standard => client.files().to_vec(),
        Profile::Minimal => vec![first],
        Profile::MinimalMcp | Profile::Adoption => vec![first, config_name(client)],
    };
    if list.len() != expected.len()
        || list
            .iter()
            .zip(expected)
            .any(|(c, f)| str_of(c, "file") != f)
    {
        return Err(err("Invalid activation journal"));
    }
    Ok(profile)
}
fn runtime_matches(change: &JsValue, client: Client, bin: &str) -> bool {
    let file = str_of(change, "file");
    let installed = str_of(change, "installed");
    if file != config_name(client) {
        return true;
    }
    if file.ends_with(".toml") {
        return installed.contains(&format!("command = {}\nargs = [\"mcp\"]", quote(bin)));
    }
    js_json::parse(installed)
        .ok()
        .and_then(|d| d.get("mcpServers").and_then(|v| v.get("mana")).cloned())
        .is_some_and(|m| {
            m.get("command") == Some(&s(bin))
                && m.get("args") == Some(&JsValue::Array(vec![s("mcp")]))
        })
}
fn target(
    change: &JsValue,
    current: Option<&str>,
    enable: bool,
    client: Client,
    profile: Profile,
) -> io::Result<Option<String>> {
    let original = string(change.get("original"));
    let installed =
        string(change.get("installed")).ok_or_else(|| err("Invalid activation journal"))?;
    if profile != Profile::Standard
        && profile != Profile::Observe
        && client.guide_file(str_of(change, "file"))
    {
        if !enable {
            return remove_guide(current, original, installed, client);
        }
        let suffix = installed
            .strip_prefix(original.unwrap_or(""))
            .ok_or_else(|| err("Invalid activation journal"))?;
        if current.is_some_and(|v| v.contains(suffix)) {
            return Ok(current.map(str::to_owned));
        }
    }
    if current != original && current != Some(installed) {
        return Err(err(format!(
            "Client configuration changed: {}",
            str_of(change, "file")
        )));
    }
    Ok(if enable {
        Some(installed.into())
    } else {
        original.map(str::to_owned)
    })
}
fn configure(
    home: &Path,
    cwd: &Path,
    client: Client,
    enable: bool,
    profile: Profile,
    prompt: bool,
) -> io::Result<&'static str> {
    let root = crate::runtime::realpath(cwd)?;
    let root_text = root
        .to_str()
        .ok_or_else(|| err("Non-Unicode project path"))?;
    let exe = crate::runtime::realpath(&std::env::current_exe()?)?;
    let bin = exe
        .to_str()
        .ok_or_else(|| err("Non-Unicode Mana binary path"))?;
    let marker = journal(home, &root, client);
    let lock = PathBuf::from(format!("{}.lock", marker.display()));
    with_file_lock(&lock, LockOptions::default(), || {
        let raw = read_text(&marker)?;
        if raw.is_none() && !enable {
            return Ok("inactive");
        }
        let mut list = match &raw {
            Some(t) => changes(t).map_err(|_| err("Invalid activation journal"))?,
            None => vec![],
        };
        if raw.is_some() && enable {
            let previous = journal_profile(&list, client)?;
            if previous != profile {
                return Err(err(
                    "Deactivate the installed profile before changing profiles",
                ));
            }
            if installed_continuity(&root, client)?
                .iter()
                .any(|s| s == "UserPromptSubmit")
                != prompt
            {
                return Err(err(
                    "Deactivate before changing the per-turn continuity hook",
                ));
            }
            if list.iter().any(|c| !runtime_matches(c, client, bin)) {
                return Err(err("Deactivate before switching the installed MCP runtime"));
            }
        }
        if raw.is_none() {
            let guide = guide_name(&root, client, profile)?;
            let paths: Vec<&str> = match profile {
                Profile::Standard => client.files().to_vec(),
                Profile::Observe => vec![hook_name(client)],
                Profile::Minimal => vec![guide],
                Profile::MinimalMcp | Profile::Adoption => vec![guide, config_name(client)],
            };
            for file in paths {
                let original = read_text(&checked_file(&root, file)?)?;
                let check = (profile == Profile::Adoption && file == guide)
                    .then(|| format!("check-{}", &crate::runtime::uuid_v4()[..8]));
                let installed = if client.guide_file(file) {
                    add_guide(original.as_deref(), client, check.as_deref())?
                } else {
                    install(
                        file,
                        original.as_deref(),
                        client,
                        bin,
                        root_text,
                        profile,
                        prompt,
                    )?
                };
                let mut row = JsValue::Object(vec![
                    ("file".into(), s(file)),
                    (
                        "original".into(),
                        original.as_deref().map_or(JsValue::Null, s),
                    ),
                    ("installed".into(), s(&installed)),
                ]);
                if let Some(check) = check {
                    row.set("profile", s("adoption"));
                    row.set("check", s(&check));
                }
                list.push(row);
            }
        }
        let existing = journal_profile(&list, client)?;
        // Validate ALL targets before publishing a journal or changing any client file.
        for change in &list {
            let file = checked_file(&root, str_of(change, "file"))?;
            target(
                change,
                read_text(&file)?.as_deref(),
                enable,
                client,
                existing,
            )?;
        }
        if raw.is_none() {
            atomic_write(
                &marker,
                &js_json::stringify(&JsValue::Array(list.clone()), ""),
            )?;
        }
        // Recheck each target immediately before writing. A partial failure leaves the journal
        // intact for retry or deactivation; there is never a fallback to a second writer.
        for change in &list {
            let name = str_of(change, "file");
            let file = checked_file(&root, name)?;
            let current = read_text(&file)?;
            let next = target(change, current.as_deref(), enable, client, existing)?;
            if current == next {
                continue;
            }
            if let Some(value) = next {
                if let Some(parent) = file.parent() {
                    fs::create_dir_all(parent)?;
                }
                let checked = checked_file(&root, name)?;
                if read_text(&checked)? != current {
                    return Err(err("Client configuration changed during activation"));
                }
                atomic_write(&checked, &value)?;
            } else if current.is_some() {
                // Only an exact managed file, after the above preflight, is removed on an
                // explicit deactivation. No unrelated config or directory is deleted.
                fs::remove_file(checked_file(&root, name)?)?;
            }
        }
        if !enable {
            fs::remove_file(&marker)?;
        }
        Ok(if enable { "active" } else { "inactive" })
    })
}
pub(super) fn run_cli(args: &[String]) -> Option<i32> {
    let (op, rest) = args.split_first()?;
    if op != "activate" && op != "deactivate" {
        return None;
    }
    let result = (|| -> io::Result<JsValue> {
        let client = match rest.first().map(String::as_str) {
            Some("codex") => Client::Codex,
            Some("claude") => Client::Claude,
            Some("gemini") => Client::Gemini,
            _ => return Err(err("Specify codex, claude or gemini")),
        };
        let flags = &rest[1..];
        let has = |s: &str| flags.iter().any(|f| f == s);
        let minimal = has("--minimal");
        let prompt = has("--prompt-evidence");
        let observing = has("--observe");
        let adopting = has("--adoption");
        let known = [
            "--minimal",
            "--mcp",
            "--prompt-evidence",
            "--observe",
            "--adoption",
        ];
        if flags.iter().any(|f| !known.contains(&f.as_str()))
            || flags.iter().collect::<std::collections::HashSet<_>>().len() != flags.len()
            || op == "deactivate" && !flags.is_empty()
            || adopting && (flags.len() != 1 || client == Client::Gemini)
            || observing && (client != Client::Claude || flags.len() != 1)
            || has("--mcp") && !minimal
            || minimal && (client == Client::Claude || prompt)
            || prompt && client == Client::Gemini
        {
            return Err(err("Invalid activation profile"));
        }
        let profile = if adopting {
            Profile::Adoption
        } else if observing {
            Profile::Observe
        } else if minimal {
            if has("--mcp") {
                Profile::MinimalMcp
            } else {
                Profile::Minimal
            }
        } else {
            Profile::Standard
        };
        let home =
            PathBuf::from(crate::execute::mana_home().ok_or_else(|| err("Mana home unavailable"))?);
        let state = configure(
            &home,
            &std::env::current_dir()?,
            client,
            op == "activate",
            profile,
            prompt,
        )?;
        Ok(JsValue::Object(vec![
            ("client".into(), s(client.name())),
            ("promptEvidence".into(), JsValue::Bool(prompt)),
            ("state".into(), s(state)),
        ]))
    })();
    Some(match result {
        Ok(v) => super::print(&js_json::stringify(&v, "")),
        Err(e) => {
            eprintln!("Mana activation: {e}");
            1
        }
    })
}

pub(super) fn continuity_status(root: &Path, client: Client) -> Vec<String> {
    installed_continuity(root, client).unwrap_or_default()
}
