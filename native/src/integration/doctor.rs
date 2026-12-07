//! R6 L8 native diagnostic. The FTS5 functional probe opens only an
//! in-memory database. Client recognition stays "unknown" without an actual client response.
use super::{active_client, adoption_report, changes, journal, Client};
use crate::js_json::{self, JsValue};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

fn s(v: &str) -> JsValue {
    JsValue::String(v.into())
}
fn from_serde(v: &serde_json::Value) -> JsValue {
    js_json::parse(&v.to_string()).unwrap_or(JsValue::Null)
}
pub(super) fn host_client(root: &Path, client: Client) -> Option<PathBuf> {
    let extensions: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .map(|x| x.to_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    for d in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        if !d.is_absolute() {
            continue;
        }
        for ext in &extensions {
            let p = d.join(format!("{}{ext}", client.name()));
            if let Ok(real) = crate::runtime::realpath(&p) {
                // A diagnostic must not execute a project-local substitute.
                if real.starts_with(root) {
                    continue;
                }
                if fs::metadata(&real).is_ok_and(|m| m.is_file()) {
                    return Some(real);
                }
            }
        }
    }
    None
}
fn launch(root: &Path, binary: &Path, args: &[&str]) -> Option<std::process::Command> {
    let binary = binary.to_str()?;
    let command = crate::execute::ParsedCommand {
        executable: binary.into(),
        args: args.iter().map(|arg| (*arg).into()).collect(),
        cwd: root.to_str()?.into(),
    };
    let plan = crate::execute::shim_plan(&command).ok()?;
    let mut command = crate::execute::launcher(&command, plan.as_ref());
    command.current_dir(root).env("NO_COLOR", "1");
    Some(command)
}

fn probe_output(root: &Path, binary: &Path, args: &[&str], timeout: Duration) -> Option<String> {
    let mut launch = launch(root, binary, args)?;
    launch
        .current_dir(root)
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let read = |pipe: &mut dyn Read| {
        let mut bytes = Vec::new();
        pipe.take(65_537).read_to_end(&mut bytes).ok()?;
        (bytes.len() <= 65_536).then_some(bytes)
    };
    let (out, err, completion) =
        crate::lifecycle::capture_pipes(launch, || Instant::now() + timeout, read, read).ok()?;
    if completion.interrupted.is_some() || !completion.status.success() {
        return None;
    }
    Some(format!(
        "{}\n{}",
        String::from_utf8_lossy(&out?),
        String::from_utf8_lossy(&err?)
    ))
}

fn version(output: &str) -> Option<&str> {
    static VERSION: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"\b[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.]+)?\b").expect("client version")
    });
    VERSION.find(output).map(|m| m.as_str())
}

fn claude_recognition(output: &str) -> &'static str {
    let line = |key| {
        output
            .lines()
            .filter_map(|line| line.trim().split_once(':'))
            .find(|(name, _)| name.eq_ignore_ascii_case(key))
            .map(|(_, value)| value.trim().to_ascii_lowercase())
    };
    if !line("scope").is_some_and(|scope| scope == "project" || scope.starts_with("project ")) {
        return "unknown";
    }
    let status = line("status").unwrap_or_default();
    if ["pending approval", "needs approval", "requires approval"]
        .iter()
        .any(|term| status.contains(term))
    {
        return "approval-pending";
    }
    if status.split_whitespace().any(|term| term == "connected")
        && !status.contains("not connected")
        && !status.contains("disconnected")
    {
        return "recognized";
    }
    "unknown"
}

fn codex_recognition(view: &serde_json::Value, root: &Path) -> &'static str {
    let get_mana = |config: &serde_json::Value| config["mcp_servers"]["mana"].clone();
    let Some(layers) = view["layers"].as_array() else {
        return "unknown";
    };
    let local = layers.iter().find(|layer| {
        layer["name"]["type"] == "project"
            && layer["name"]["dotCodexFolder"].as_str().is_some_and(|p| {
                Path::new(p).is_absolute()
                    && crate::runtime::realpath(Path::new(p)).is_ok_and(|folder| {
                        crate::runtime::realpath(&root.join(".codex"))
                            .is_ok_and(|declared| folder == declared)
                    })
            })
            && !get_mana(&layer["config"]).is_null()
    });
    let Some(local) = local else {
        return "unknown";
    };
    if let Some(reason) = local["disabledReason"]
        .as_str()
        .filter(|reason| !reason.is_empty())
    {
        return if reason.to_ascii_lowercase().contains("trust") {
            "project-untrusted"
        } else {
            "unknown"
        };
    }
    let declared = get_mana(&local["config"]);
    let active = get_mana(&view["config"]);
    let environment_matches = declared["env"].as_object().is_none_or(|entries| {
        entries
            .iter()
            .all(|(name, value)| active["env"].get(name) == Some(value))
    });
    if declared["command"]
        .as_str()
        .is_some_and(|value| !value.is_empty())
        && active["enabled"].as_bool() != Some(false)
        && active["command"] == declared["command"]
        && active["args"] == declared["args"]
        && environment_matches
    {
        "recognized"
    } else {
        "unknown"
    }
}

fn probe_codex(root: &Path, binary: &Path) -> Option<&'static str> {
    let mut launch = launch(root, binary, &["app-server", "--listen", "stdio://"])?;
    launch
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = crate::lifecycle::spawn(launch).ok()?;
    let mut input = child.stdin().take()?;
    let output = child.stdout().take()?;
    let (closed, finished) = std::sync::mpsc::channel();
    closed.send(()).ok()?; // no stderr reader
    let (answer, response) = std::sync::mpsc::channel();
    let cwd = root.to_path_buf();
    std::thread::spawn(move || {
        let read = || -> Option<&'static str> {
            let mut reader = BufReader::new(output.take(2 * 1024 * 1024));
            let init = serde_json::json!({"id":1,"method":"initialize","params":{
                "clientInfo":{"name":"mana-doctor","version":"1"},"capabilities":{"experimentalApi":true}
            }});
            writeln!(input, "{init}").ok()?;
            let mut initialized = false;
            let mut line = String::new();
            while reader.read_line(&mut line).ok()? != 0 {
                let message: serde_json::Value = serde_json::from_str(&line).ok()?;
                if !initialized && message["id"] == 1 && message["result"].is_object() {
                    let request = serde_json::json!({"id":2,"method":"config/read","params":{"cwd":cwd,"includeLayers":true}});
                    writeln!(input, "{{\"method\":\"initialized\"}}").ok()?;
                    writeln!(input, "{request}").ok()?;
                    initialized = true;
                } else if initialized && message["id"] == 2 {
                    return Some(codex_recognition(&message["result"], &cwd));
                } else if message.get("error").is_some() {
                    return None;
                }
                line.clear();
            }
            None
        };
        let _ = answer.send(read());
        drop(input);
        let _ = closed.send(());
    });
    let completion = crate::lifecycle::finish(
        child.as_mut(),
        finished,
        Instant::now() + Duration::from_secs(8),
    )
    .ok()?;
    if completion.interrupted.is_some() || !completion.status.success() {
        return None;
    }
    response.try_recv().ok().flatten()
}

fn prior_use(home: &Path, root: &Path, client: Client) -> bool {
    home.join("workspaces")
        .join(crate::session::workspace_key(root))
        .join("adoption")
        .join(client.name())
        .is_dir()
}
fn recognition(home: &Path, root: &Path, client: Client, installed: &str) -> &'static str {
    if installed != "active" {
        return if installed == "changed" {
            "changed"
        } else if installed == "inactive" {
            "inactive"
        } else {
            "unknown"
        };
    }
    let raw = fs::read_to_string(journal(home, root, client)).ok();
    let list = raw
        .as_deref()
        .and_then(|r| changes(r).ok())
        .unwrap_or_default();
    let config = match client {
        Client::Codex => ".codex/config.toml",
        Client::Claude => ".mcp.json",
        Client::Gemini => ".gemini/settings.json",
    };
    if !list.iter().any(|x| super::str_of(x, "file") == config) {
        return match client {
            Client::Codex => "instructions-only",
            Client::Claude => "observation-only",
            Client::Gemini => "instructions-only",
        };
    }
    "unknown"
}
pub(super) fn client_status(
    home: &Path,
    root: &Path,
    client: Client,
    installed: &str,
    binary: Option<&Path>,
) -> (Vec<(String, JsValue)>, bool) {
    let mut recognized = recognition(home, root, client, installed);
    let probe = binary.filter(|_| installed == "active" && recognized == "unknown");
    if let Some(binary) = probe {
        recognized = match client {
            Client::Codex => probe_codex(root, binary).unwrap_or("unknown"),
            Client::Claude => probe_output(
                root,
                binary,
                &["mcp", "get", "mana"],
                Duration::from_secs(8),
            )
            .as_deref()
            .map_or("unknown", claude_recognition),
            Client::Gemini => "unknown",
        };
    }
    let action = match recognized {
        "project-untrusted" => Some("Open codex in this project. Review and accept the folder trust prompt, then check /mcp."),
        "approval-pending" => Some("Open claude in this project. Review the project MCP approval prompt for mana, then check /mcp."),
        "changed" => Some("Review the edited project configuration."),
        "unknown" if client == Client::Codex => Some("Open codex in the project and check /mcp."),
        "unknown" => Some("Open claude in the project and check /mcp."),
        _ => None,
    };
    (
        vec![
            ("installed".into(), s(installed)),
            ("recognition".into(), s(recognized)),
            (
                "successfulMcpUse".into(),
                s(if prior_use(home, root, client) {
                    "observed"
                } else {
                    "not-observed"
                }),
            ),
            ("action".into(), action.map_or(JsValue::Null, s)),
        ],
        probe.is_some(),
    )
}

pub(super) fn run_cli(args: &[String]) -> Option<i32> {
    if args.len() != 1 || args[0] != "doctor" {
        return None;
    }
    let result = (|| -> Result<JsValue, Box<dyn std::error::Error>> {
        let home = PathBuf::from(crate::execute::mana_home().ok_or("Mana home unavailable")?);
        let root = crate::runtime::realpath(&std::env::current_dir()?)?;
        let probe = crate::l8_doctor_probe::embedded_sqlite_probe();
        let mut clients = Vec::new();
        let mut adoption = Vec::new();
        let mut continuity = Vec::new();
        let mut recognition_attempted = false;
        for client in [Client::Codex, Client::Claude, Client::Gemini] {
            let installed = active_client(&home, &root, client).unwrap_or("unknown");
            clients.push((client.name().into(), s(installed)));
            let available = match client {
                Client::Codex => vec!["SessionStart", "UserPromptSubmit [--prompt-evidence]"],
                Client::Claude => vec![
                    "SessionStart(compact|resume)",
                    "UserPromptSubmit [--prompt-evidence]",
                ],
                Client::Gemini => vec![],
            };
            let expected = match client {
                Client::Codex => "0.172.0",
                Client::Claude => "2.1.336",
                Client::Gemini => "0.67.0",
            };
            let bin = host_client(&root, client);
            let observed_version = bin
                .as_deref()
                .and_then(|path| probe_output(&root, path, &["--version"], Duration::from_secs(5)));
            let observed_version = observed_version.as_deref().and_then(version);
            let mut cont = JsValue::Object(vec![
                (
                    "available".into(),
                    JsValue::Array(available.into_iter().map(s).collect()),
                ),
                (
                    "installed".into(),
                    JsValue::Array(
                        super::activation::continuity_status(&root, client)
                            .iter()
                            .map(|x| s(x))
                            .collect(),
                    ),
                ),
                ("version".into(), observed_version.map_or(JsValue::Null, s)),
                (
                    "verified".into(),
                    JsValue::Bool(observed_version == Some(expected)),
                ),
                ("cached".into(), JsValue::Bool(false)),
                ("expected".into(), JsValue::Array(vec![s(expected)])),
                ("binaryFound".into(), JsValue::Bool(bin.is_some())),
                (
                    "versionStatus".into(),
                    s(if observed_version.is_some() {
                        "observed"
                    } else if bin.is_some() {
                        "unknown"
                    } else {
                        "not-found"
                    }),
                ),
            ]);
            if let Some(bin) = &bin {
                cont.set("binary", s(&bin.to_string_lossy()));
            }
            continuity.push((client.name().into(), cont));
            if client != Client::Gemini {
                let (status, attempted) =
                    client_status(&home, &root, client, installed, bin.as_deref());
                recognition_attempted |= attempted;
                adoption.push((client.name().into(), JsValue::Object(status)));
            }
        }
        let graph = match crate::graph_workspace::workspace_graph(&root, &home) {
            Ok(g) => {
                serde_json::json!({"status":"readable","nodes":g["nodes"].as_array().map_or(0,Vec::len),"edges":g["edges"].as_array().map_or(0,Vec::len)})
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                serde_json::json!({"status":"index_missing"})
            }
            Err(_) => serde_json::json!({"status":"unavailable"}),
        };
        let store = match fs::metadata(&home) {
            Ok(m) if m.is_dir() => "present",
            Ok(_) => "non-directory",
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => "not-created",
            Err(_) => "unavailable",
        };
        let mut out =
            JsValue::Object(vec![
                ("runtime".into(), s("rust")),
                (
                    "version".into(),
                    s(serde_json::from_str::<serde_json::Value>(include_str!(
                        "../../../package.json"
                    ))
                    .ok()
                    .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(str::to_owned))
                    .as_deref()
                    .unwrap_or(env!("CARGO_PKG_VERSION"))),
                ),
                (
                    "platform".into(),
                    s(if cfg!(windows) {
                        "win32"
                    } else if cfg!(target_os = "macos") {
                        "darwin"
                    } else {
                        std::env::consts::OS
                    }),
                ),
                ("architecture".into(), s(std::env::consts::ARCH)),
                ("sqliteVersion".into(), from_serde(&probe["sqliteVersion"])),
                ("fts5".into(), from_serde(&probe["fts5"])),
                ("fts5Probe".into(), from_serde(&probe)),
                ("clients".into(), JsValue::Object(clients)),
                ("adoption".into(), JsValue::Object(adoption)),
                ("continuity".into(), JsValue::Object(continuity)),
                (
                    "contextMode".into(),
                    s(&std::env::var("MANA_CONTEXT_MODE").unwrap_or_else(|_| "auto".into())),
                ),
                ("tokenizer".into(), s("o200k_base")),
                ("store".into(), s(&home.to_string_lossy())),
                ("storeStatus".into(), s(store)),
                ("graph".into(), from_serde(&graph)),
                (
                    "recognitionProbe".into(),
                    s(if recognition_attempted {
                        "local-client-configuration"
                    } else {
                        "not-run"
                    }),
                ),
            ]);
        if let Ok(r) = adoption_report(&home, &root) {
            out.set("adoptionReceipts", r);
        }
        Ok(out)
    })();
    Some(match result {
        Ok(v) => super::print(&js_json::stringify(&v, "")),
        Err(e) => {
            eprintln!("Mana doctor: {e}");
            1
        }
    })
}
