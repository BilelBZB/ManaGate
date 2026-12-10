//! Native MCP server, `developer` profile (R6, lot L6): twin of `src/mcp/server.ts` and
//! `src/mcp/handlers.ts` over the stdio transport of `@modelcontextprotocol/sdk` 1.32.
//!
//! Protocol: one JSON-RPC message per line on stdin, one per line on stdout. Requests handled as
//! the SDK's `McpServer` does: `initialize` (protocol version echoed when supported, otherwise the
//! latest), `ping`, `tools/list` (the four `developer` tools with the JSON schemas the SDK derives
//! from their zod shapes), `tools/call` (zod argument validation with the SDK's message format,
//! unknown tool, tool errors as `isError` results); any other method answers -32601; notifications
//! and responses from the client are ignored. Result objects keep the SDK's member order
//! (`result`, `jsonrpc`, `id`; errors `jsonrpc`, `id`, `error`). Each `tools/call` runs on its own
//! thread, as the asynchronous SDK lets calls overlap; writes to stdout are serialized.
//!
//! Tools: `mana_run` (root and path checks, classification, MCP allow-list, realpath checks, `rg`
//! search paths, then the native `executeManaCommand` with `source: "mcp"`), `mana_result_grep`,
//! `mana_result_around` (retrieval with `source: "mcp"`), `mana_state`. The schema listing is
//! metered (`recordRetrieval(..., "schema", "mcp", tools, includesRun)`), and the first successful
//! tool result witnesses MCP use for the client's adoption marker.
//!
//! Developer, context, full and auto use one native server. Graph lookup reads the existing
//! index; native TS/Java AST indexing is a separate L7 task.
//!
//! Contract: `benchmarks/native/mcp-parity.mjs`.

use crate::execute::{self, ParsedCommand, Reducer, RunError};
use crate::js_json::{self, JsValue};
use crate::retrieval::Store;
use crate::{maven_run, runtime, security, session};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const LATEST: &str = "2025-11-25";
const SUPPORTED: [&str; 5] = [
    LATEST,
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
    "2024-10-07",
];

/// `tools/list` result of the `developer` profile, as the SDK serializes it.
const TOOLS: &str = r#"[{"name":"mana_run","description":"Run an allowed finite command. For refused commands use the normal sandbox and approvals.","inputSchema":{"type":"object","properties":{"command":{"type":"string"},"args":{"type":"array","items":{"type":"string"},"default":[]},"cwd":{"type":"string"}},"required":["command"],"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"mana_result_grep","description":"Find literal matches in stored evidence; patterns adds literals (any match, one call).","inputSchema":{"type":"object","properties":{"resultId":{"type":"string","default":"last"},"pattern":{"type":"string","minLength":1},"patterns":{"type":"array","items":{"type":"string","minLength":1},"maxItems":20}},"required":["pattern"],"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"mana_result_around","description":"Read lines around the first literal match.","inputSchema":{"type":"object","properties":{"resultId":{"type":"string","default":"last"},"pattern":{"type":"string","minLength":1},"lines":{"type":"integer","minimum":1,"maximum":100,"default":20}},"required":["pattern"],"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}},{"name":"mana_state","description":"Read session goal, build status and verified facts.","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}},"execution":{"taskSupport":"forbidden"}}]"#;

/// Lookup schema matches the MCP SDK's Zod-generated shape and ordering.
const LOOKUP: &str = r#"{"name":"mana_lookup","description":"Find bounded project matches with sources.","inputSchema":{"type":"object","properties":{"kind":{"type":"string","enum":["graph","skill","catalog","evidence"]},"query":{"type":"string","minLength":1,"maxLength":256},"resultId":{"type":"string","maxLength":128}},"required":["kind","query"],"additionalProperties":false,"$schema":"http://json-schema.org/draft-07/schema#"},"execution":{"taskSupport":"forbidden"}}"#;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Profile {
    Developer,
    Context,
    Full,
}
impl Profile {
    fn parse(name: &str) -> Option<Self> {
        match name {
            "developer" => Some(Self::Developer),
            "context" => Some(Self::Context),
            "full" => Some(Self::Full),
            _ => None,
        }
    }
    fn schemas(self) -> JsValue {
        let JsValue::Array(mut tools) = js_json::parse(TOOLS).expect("tool schemas") else {
            unreachable!()
        };
        let lookup = js_json::parse(LOOKUP).expect("lookup schema");
        match self {
            Self::Developer => {}
            Self::Context => tools = vec![lookup],
            Self::Full => tools.insert(1, lookup),
        }
        JsValue::Array(tools)
    }
    fn allows(self, name: &str) -> bool {
        if name == "mana_lookup" {
            return self != Self::Developer;
        }
        self != Self::Context
            && [
                "mana_run",
                "mana_result_grep",
                "mana_result_around",
                "mana_state",
            ]
            .contains(&name)
    }
}

fn selected_profile(root: &Path, home: &Path) -> Option<Profile> {
    match std::env::var("MANA_MCP_PROFILE").as_deref() {
        Err(_) => Some(Profile::Developer),
        Ok("auto") => match crate::stats::session_policy(root, home)?.get("profile") {
            Some(JsValue::String(p)) => Profile::parse(p),
            _ => None,
        },
        Ok(p) => Profile::parse(p),
    }
}

/// A connection owns a single native profile; tools cannot delegate individual requests to Node.
/// Every profile, the optional native renderers included, is served natively.
pub fn native_profile() -> bool {
    let root = runtime::resolve(Path::new(
        &std::env::var("MANA_MCP_ROOT").unwrap_or_else(|_| ".".into()),
    ));
    let Some(home) = execute::mana_home() else {
        return false;
    };
    selected_profile(&root, Path::new(&home)).is_some()
}

struct Server {
    root: PathBuf,
    home: PathBuf,
    profile: Profile,
    client: Mutex<Option<String>>,
    witnessed: Mutex<bool>,
    active_session: Mutex<Option<String>>,
    out: Mutex<io::Stdout>,
}

fn s(v: &str) -> JsValue {
    JsValue::String(v.to_owned())
}

fn text_result(text: &str, error: bool) -> JsValue {
    let mut m = vec![(
        "content".to_owned(),
        JsValue::Array(vec![JsValue::Object(vec![
            ("type".into(), s("text")),
            ("text".into(), s(text)),
        ])]),
    )];
    if error {
        m.push(("isError".into(), JsValue::Bool(true)));
    }
    JsValue::Object(m)
}

/// zod v3 `getParsedType` names.
fn type_name(v: &JsValue) -> &'static str {
    match v {
        JsValue::Null => "null",
        JsValue::Bool(_) => "boolean",
        JsValue::Number(_) => "number",
        JsValue::String(_) => "string",
        JsValue::Array(_) => "array",
        JsValue::Object(_) => "object",
    }
}

/// One zod issue: `(message, path)`.
type Issue = (String, String);

fn expect_string(v: Option<&JsValue>, path: &str, required: bool, issues: &mut Vec<Issue>) {
    match v {
        None if required => issues.push(("Required".into(), path.into())),
        None | Some(JsValue::String(_)) => {}
        Some(x) => issues.push((
            format!("Expected string, received {}", type_name(x)),
            path.into(),
        )),
    }
}

fn min_one(v: Option<&JsValue>, path: &str, issues: &mut Vec<Issue>) {
    if let Some(JsValue::String(x)) = v {
        if x.is_empty() {
            issues.push((
                "String must contain at least 1 character(s)".into(),
                path.into(),
            ));
        }
    }
}

/// The zod shape of one tool; `Err(message)` in the SDK's `getParseErrorMessage` format.
fn validate(tool: &str, args: &JsValue) -> Result<(), String> {
    let mut issues: Vec<Issue> = Vec::new();
    let get = |k: &str| args.get(k);
    match tool {
        "mana_run" => {
            expect_string(get("command"), "command", true, &mut issues);
            match get("args") {
                None => {}
                Some(JsValue::Array(items)) => {
                    for (i, x) in items.iter().enumerate() {
                        expect_string(Some(x), &format!("args[{i}]"), true, &mut issues);
                    }
                }
                Some(x) => issues.push((
                    format!("Expected array, received {}", type_name(x)),
                    "args".into(),
                )),
            }
            expect_string(get("cwd"), "cwd", false, &mut issues);
        }
        "mana_lookup" => {
            match get("kind") {
                None => issues.push(("Required".into(), "kind".into())),
                Some(JsValue::String(k))
                    if !["graph", "skill", "catalog", "evidence"].contains(&k.as_str()) =>
                {
                    issues.push((format!("Invalid enum value. Expected 'graph' | 'skill' | 'catalog' | 'evidence', received '{}'",k),"kind".into()));
                }
                Some(JsValue::String(_)) => {}
                Some(v) => issues.push((
                    format!(
                        "Expected 'graph' | 'skill' | 'catalog' | 'evidence', received {}",
                        type_name(v)
                    ),
                    "kind".into(),
                )),
            }
            expect_string(get("query"), "query", true, &mut issues);
            min_one(get("query"), "query", &mut issues);
            expect_string(get("resultId"), "resultId", false, &mut issues);
            for (field, max) in [("query", 256), ("resultId", 128)] {
                if matches!(get(field),Some(JsValue::String(s)) if js_json::utf16_len(s)>max) {
                    issues.push((
                        format!("String must contain at most {max} character(s)"),
                        field.into(),
                    ));
                }
            }
        }
        "mana_result_grep" | "mana_result_around" => {
            expect_string(get("resultId"), "resultId", false, &mut issues);
            expect_string(get("pattern"), "pattern", true, &mut issues);
            min_one(get("pattern"), "pattern", &mut issues);
            if tool == "mana_result_grep" {
                match get("patterns") {
                    None => {}
                    Some(JsValue::Array(items)) => {
                        for (i, x) in items.iter().enumerate() {
                            let path = format!("patterns[{i}]");
                            expect_string(Some(x), &path, true, &mut issues);
                            min_one(Some(x), &path, &mut issues);
                        }
                        if items.len() > 20 {
                            issues.push((
                                "Array must contain at most 20 element(s)".into(),
                                "patterns".into(),
                            ));
                        }
                    }
                    Some(x) => issues.push((
                        format!("Expected array, received {}", type_name(x)),
                        "patterns".into(),
                    )),
                }
            }
            if tool == "mana_result_around" {
                match get("lines") {
                    None => {}
                    Some(JsValue::Number(n)) => {
                        if n.fract() != 0.0 {
                            issues
                                .push(("Expected integer, received float".into(), "lines".into()));
                        }
                        if *n < 1.0 {
                            issues.push((
                                "Number must be greater than or equal to 1".into(),
                                "lines".into(),
                            ));
                        }
                        if *n > 100.0 {
                            issues.push((
                                "Number must be less than or equal to 100".into(),
                                "lines".into(),
                            ));
                        }
                    }
                    Some(x) => issues.push((
                        format!("Expected number, received {}", type_name(x)),
                        "lines".into(),
                    )),
                }
            }
        }
        _ => {}
    }
    if issues.is_empty() {
        return Ok(());
    }
    Err(issues
        .into_iter()
        .map(|(m, p)| format!("{m} at {p}"))
        .collect::<Vec<_>>()
        .join("\n"))
}

/// Node's message for a failed `fs.realpath`.
fn realpath_error(e: &io::Error, p: &Path) -> String {
    let code = match e.kind() {
        io::ErrorKind::NotFound => "ENOENT: no such file or directory",
        io::ErrorKind::PermissionDenied => "EACCES: permission denied",
        io::ErrorKind::NotADirectory => "ENOTDIR: not a directory",
        _ => return e.to_string(),
    };
    format!("{code}, realpath '{}'", p.display())
}

impl Server {
    fn session(&self) -> Result<String, String> {
        if let Some(sid) = self.active_session.lock().ok().and_then(|g| g.clone()) {
            return Ok(sid);
        }
        session::resolve_session_id(
            &self.root,
            &self.home,
            session::DEFAULT_IDLE_MS,
            &session::SessionEnv::from_process(),
            &runtime::now_ms,
        )
        .map_err(|e| e.to_string())
    }

    fn write(&self, message: &JsValue) {
        let line = js_json::stringify(message, "") + "\n";
        if let Ok(mut out) = self.out.lock() {
            let _ = out.write_all(line.as_bytes());
            let _ = out.flush();
        }
    }

    fn respond(&self, id: &JsValue, result: JsValue) {
        self.write(&JsValue::Object(vec![
            ("result".into(), result),
            ("jsonrpc".into(), s("2.0")),
            ("id".into(), id.clone()),
        ]));
    }

    fn fail(&self, id: &JsValue, code: f64, message: &str) {
        self.write(&JsValue::Object(vec![
            ("jsonrpc".into(), s("2.0")),
            ("id".into(), id.clone()),
            (
                "error".into(),
                JsValue::Object(vec![
                    ("code".into(), JsValue::Number(code)),
                    ("message".into(), s(message)),
                ]),
            ),
        ]));
    }

    /// `witnessMcpUse` after the first successful tool result.
    fn witness(&self) {
        let Ok(mut done) = self.witnessed.lock() else {
            return;
        };
        if *done {
            return;
        }
        let name = self.client.lock().ok().and_then(|c| c.clone());
        let agent = match name.as_deref() {
            Some("codex-mcp-client") => "codex",
            Some("claude-code" | "claude-ai") => "claude",
            _ => {
                *done = true;
                return;
            }
        };
        let Ok(real) = runtime::realpath(&self.root) else {
            return;
        };
        let marker = self
            .home
            .join("workspaces")
            .join(session::workspace_key(&real))
            .join("adoption")
            .join(agent);
        if std::fs::create_dir_all(marker).is_ok() {
            *done = true;
        }
    }

    fn call(&self, name: &str, args: &JsValue) -> JsValue {
        let result = match name {
            "mana_run" => self.run(args),
            "mana_result_grep" | "mana_result_around" => self.retrieve(name, args),
            "mana_state" => self.state(),
            "mana_lookup" => self.lookup(args),
            _ => unreachable!("validated tool name"),
        };
        let (text, error) = match result {
            Ok(t) => t,
            Err(message) => (message, true),
        };
        if !error {
            self.witness();
        }
        if name == "mana_lookup" {
            if let (Some(JsValue::String(kind)), Some(JsValue::String(query))) =
                (args.get("kind"), args.get("query"))
            {
                self.meter(Some((kind, query, !error)));
            }
        }
        text_result(&text, error)
    }

    fn meter(&self, event: Option<(&str, &str, bool)>) {
        if self.profile != Profile::Context
            || std::env::var("MANA_ADOPTION_RECEIPTS").as_deref() != Ok("1")
        {
            return;
        }
        let name = self.client.lock().ok().and_then(|v| v.clone());
        if crate::integration::record_adoption(&self.home, &self.root, name.as_deref(), event)
            .is_err()
        {
            eprintln!("Mana could not record adoption");
        }
    }

    fn lookup(&self, args: &JsValue) -> Result<(String, bool), String> {
        let get = |k: &str| match args.get(k) {
            Some(JsValue::String(s)) => Some(s.as_str()),
            _ => None,
        };
        let store = Store::new(&self.home, &self.session()?);
        let text = crate::lookup::lookup(
            get("kind").ok_or("Missing lookup kind")?,
            get("query").ok_or("Missing lookup query")?,
            &self.root,
            &store,
            get("resultId"),
        )?;
        Ok((text, false))
    }

    fn retrieve(&self, name: &str, args: &JsValue) -> Result<(String, bool), String> {
        let text = |k: &str, d: &str| match args.get(k) {
            Some(JsValue::String(x)) => x.clone(),
            _ => d.to_owned(),
        };
        let id = text("resultId", "last");
        let pattern = text("pattern", "");
        let attempt = || -> Result<String, String> {
            let session = self.session()?;
            let store = Store::new(&self.home, &session);
            let resolved = store.resolve(&id)?;
            if name == "mana_result_grep" {
                let mut patterns = vec![pattern.as_str()];
                if let Some(JsValue::Array(more)) = args.get("patterns") {
                    patterns.extend(more.iter().filter_map(|p| match p {
                        JsValue::String(s) => Some(s.as_str()),
                        _ => None,
                    }));
                }
                let max = Store::grep_limit(patterns.len());
                store.grep_many(&resolved, &patterns, max, "mcp")
            } else {
                let lines = match args.get("lines") {
                    Some(JsValue::Number(n)) => *n,
                    _ => 20.0,
                };
                store.around(&resolved, &pattern, lines, "mcp")
            }
        };
        Ok(match attempt() {
            Ok(t) => (t, false),
            Err(e) => (format!("MANA_RETRIEVAL_ERROR: {e}"), true),
        })
    }

    fn state(&self) -> Result<(String, bool), String> {
        let session = self.session()?;
        let state = crate::session_state::Ledger::new(&self.home, &session)
            .read()
            .map_err(|e| e.to_string())?;
        let mut m = Vec::new();
        for key in [
            "sessionId",
            "goal",
            "checkpoint",
            "changedFiles",
            "lastBuild",
            "revision",
        ] {
            if let Some(v) = state.get(key) {
                m.push((key.to_owned(), v.clone()));
            }
        }
        let text = js_json::stringify(&JsValue::Object(m), "");
        Store::new(&self.home, &session).record(Some(""), "state", "mcp", Some(&text), None)?;
        Ok((text, false))
    }

    fn run(&self, args: &JsValue) -> Result<(String, bool), String> {
        let refuse = |t: &str| Ok((t.to_owned(), true));
        let command = match args.get("command") {
            Some(JsValue::String(c)) => c.clone(),
            _ => String::new(),
        };
        let argv: Vec<String> = match args.get("args") {
            Some(JsValue::Array(a)) => a
                .iter()
                .map(|x| match x {
                    JsValue::String(s) => s.clone(),
                    _ => String::new(),
                })
                .collect(),
            _ => Vec::new(),
        };
        let cwd = runtime::resolve(Path::new(&match args.get("cwd") {
            Some(JsValue::String(c)) => c.clone(),
            _ => self.root.to_string_lossy().into_owned(),
        }));
        if !security::is_path_within_root(&self.root, &cwd) {
            return refuse(&format!(
                "MANA_REFUSED_OUTSIDE_ROOT: MCP cwd must stay under {}",
                self.root.display()
            ));
        }
        if !security::is_safe_mcp_executable_path(&command, &cwd, &self.root) {
            return refuse("MANA_REFUSED_EXECUTABLE_PATH: use a bare allow-listed tool name or a workspace-local Maven wrapper.");
        }
        let class = security::classify(&command, &argv);
        match class.as_str() {
            "DESTRUCTIVE" => {
                return refuse("MANA_REFUSED_DESTRUCTIVE: execute through the agent's normal sandboxed/approved shell path.")
            }
            c @ ("STREAMING" | "INTERACTIVE" | "SENSITIVE") => {
                return refuse(&format!("MANA_REFUSED_{c}: use the agent's normal shell path for v0.1."))
            }
            _ => {}
        }
        if !security::allowed_via_mcp(&command, &argv) {
            return refuse("MANA_REFUSED_NOT_ALLOWLISTED: command is outside the v0.1 MCP allow-list; use the normal shell path.");
        }
        let root = runtime::realpath(&self.root).map_err(|e| realpath_error(&e, &self.root))?;
        let real_cwd = runtime::realpath(&cwd).map_err(|e| realpath_error(&e, &cwd))?;
        if !security::is_path_within_root(&root, &real_cwd) {
            return refuse("MANA_REFUSED_OUTSIDE_ROOT: resolved cwd");
        }
        let mut executable = command.clone();
        if command.contains(['/', '\\']) {
            let target = runtime::resolve(&real_cwd.join(&command));
            let wrapper = runtime::realpath(&target).map_err(|e| realpath_error(&e, &target))?;
            if !security::is_path_within_root(&root, &wrapper) {
                return refuse("MANA_REFUSED_EXECUTABLE_PATH: resolved wrapper");
            }
            executable = wrapper.to_string_lossy().into_owned();
        }
        if matches!(executable.to_lowercase().as_str(), "rg" | "rg.exe") {
            let positionals: Vec<&String> = argv.iter().filter(|a| !a.starts_with('-')).collect();
            for arg in positionals.iter().skip(1) {
                let real = runtime::realpath(&runtime::resolve(&real_cwd.join(arg))).ok();
                if !real.is_some_and(|r| security::is_path_within_root(&root, &r)) {
                    return refuse("MANA_REFUSED_OUTSIDE_ROOT: search path");
                }
            }
        }
        let session = session::resolve_session_id(
            &self.root,
            &self.home,
            session::DEFAULT_IDLE_MS,
            &session::SessionEnv::from_process(),
            &runtime::now_ms,
        )
        .map_err(|e| e.to_string())?;
        if let Ok(mut a) = self.active_session.lock() {
            *a = Some(session.clone());
        }
        let parsed = ParsedCommand {
            executable,
            args: argv,
            cwd: real_cwd.to_string_lossy().into_owned(),
        };
        let reducer = execute::native_reducer(&parsed)
            .ok_or_else(|| "MANA_INTERNAL_ERROR: reducer unavailable natively".to_owned())?;
        let maven = reducer == Reducer::Maven;
        let prepared = if maven {
            ParsedCommand {
                args: maven_run::prepare_args(&parsed.args),
                ..parsed.clone()
            }
        } else {
            parsed.clone()
        };
        // The MCP allow-list and realpath checks above must precede any shim resolution.
        // Only Maven needs a Windows batch launcher: never enable a generic shell for MCP.
        // A plan we cannot prove safe is refused before spawning rather than executed by a
        // different launcher (which could reinterpret the arguments as a command line).
        let plan = if maven {
            match execute::mcp_maven_shim_plan(&prepared, &root) {
                Ok(plan) => plan,
                Err(()) => return refuse("MANA_REFUSED_EXECUTABLE_PATH: Maven launcher could not be resolved safely; use the normal shell path."),
            }
        } else {
            None
        };
        let before = maven.then(|| maven_run::report_files(Path::new(&parsed.cwd)));
        let home = self.home.to_string_lossy().into_owned();
        let execution =
            match execute::run_command_from(&prepared, &session, &home, plan.as_ref(), "mcp") {
                Ok(e) => e,
                Err(RunError::BeforeSpawn(e) | RunError::After(e)) => return Err(e.to_string()),
                Err(RunError::Unpublished(..)) => {
                    return Err("Unable to publish captured evidence".into())
                }
                Err(RunError::Streamed(..)) => {
                    return Err("Unable to publish captured evidence".into())
                }
            };
        let result = execute::reduce_execution(&execution, &home, reducer, before.as_ref(), false)
            .map_err(|e| e.to_string())?;
        match result.get("text") {
            Some(JsValue::String(t)) => Ok((t.clone(), false)),
            _ => Ok((
                "MANA_INTERNAL_ERROR: expected a reduced result.".into(),
                true,
            )),
        }
    }
}

/// Serve MCP over stdio until stdin closes.
pub fn serve() -> Result<(), Box<dyn std::error::Error>> {
    let root = runtime::resolve(Path::new(
        &std::env::var("MANA_MCP_ROOT").unwrap_or_else(|_| ".".into()),
    ));
    let home = PathBuf::from(execute::mana_home().ok_or("Mana home unavailable")?);
    let profile = selected_profile(&root, &home).ok_or("Unknown MANA_MCP_PROFILE")?;
    let server = Arc::new(Server {
        root,
        home,
        profile,
        client: Mutex::new(None),
        witnessed: Mutex::new(false),
        active_session: Mutex::new(None),
        out: Mutex::new(io::stdout()),
    });
    let mut workers = Vec::new();
    for line in io::stdin().lock().split(b'\n') {
        let line = line?;
        let text = String::from_utf8_lossy(&line);
        let text = text.strip_suffix('\r').unwrap_or(&text);
        let Ok(message) = js_json::parse(text) else {
            eprintln!("Mana MCP: invalid JSON-RPC message");
            continue;
        };
        let (Some(method), Some(id)) = (message.get("method"), message.get("id")) else {
            continue; // notification or response
        };
        let JsValue::String(method) = method else {
            continue;
        };
        let id = id.clone();
        let params = message
            .get("params")
            .cloned()
            .unwrap_or(JsValue::Object(Vec::new()));
        match method.as_str() {
            "initialize" => {
                let requested = match params.get("protocolVersion") {
                    Some(JsValue::String(v)) => v.clone(),
                    _ => String::new(),
                };
                if let Some(JsValue::String(name)) =
                    params.get("clientInfo").and_then(|c| c.get("name"))
                {
                    if let Ok(mut c) = server.client.lock() {
                        *c = Some(name.clone());
                    }
                }
                let version = if SUPPORTED.contains(&requested.as_str()) {
                    requested
                } else {
                    LATEST.to_owned()
                };
                server.respond(
                    &id,
                    JsValue::Object(vec![
                        ("protocolVersion".into(), s(&version)),
                        (
                            "capabilities".into(),
                            JsValue::Object(vec![(
                                "tools".into(),
                                JsValue::Object(vec![("listChanged".into(), JsValue::Bool(true))]),
                            )]),
                        ),
                        (
                            "serverInfo".into(),
                            JsValue::Object(vec![
                                ("name".into(), s("mana-gate")),
                                ("version".into(), s("0.2.0-dev.1")),
                            ]),
                        ),
                    ]),
                );
            }
            "ping" => server.respond(&id, JsValue::Object(Vec::new())),
            "tools/list" => {
                let tools = server.profile.schemas();
                let serialized = js_json::stringify(&tools, "");
                server.respond(&id, JsValue::Object(vec![("tools".into(), tools)]));
                server.meter(None);
                // Schema bytes and includesRun must describe the actually advertised profile.
                let metered = server.session().and_then(|sid| {
                    Store::new(&server.home, &sid)
                        .record_schema(&serialized, server.profile != Profile::Context)
                });
                if metered.is_err() {
                    eprintln!("Mana could not meter the tools/list response");
                }
            }
            "tools/call" => {
                let name = match params.get("name") {
                    Some(JsValue::String(n)) => n.clone(),
                    _ => String::new(),
                };
                let args = match params.get("arguments") {
                    Some(a @ JsValue::Object(_)) => a.clone(),
                    _ => JsValue::Object(Vec::new()),
                };
                if !server.profile.allows(&name) {
                    server.respond(
                        &id,
                        text_result(&format!("MCP error -32602: Tool {name} not found"), true),
                    );
                    continue;
                }
                if let Err(m) = validate(&name, &args) {
                    server.respond(
                        &id,
                        text_result(
                            &format!("MCP error -32602: Input validation error: Invalid arguments for tool {name}: {m}"),
                            true,
                        ),
                    );
                    continue;
                }
                let worker = Arc::clone(&server);
                workers.push(std::thread::spawn(move || {
                    let result = worker.call(&name, &args);
                    worker.respond(&id, result);
                }));
            }
            _ => server.fail(&id, -32601.0, "Method not found"),
        }
    }
    for w in workers {
        let _ = w.join();
    }
    Ok(())
}
