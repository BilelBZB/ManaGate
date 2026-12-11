//! Native workspace graph cache, SQL extraction and source visibility (R6 L7).
//! Port of src/core/graph/index.ts, retaining the existing index schema and workspace hash.
//! Index transactions never replace a complete index
//! with a partial one. An unsupported new or changed file aborts the transaction.
use crate::graph_core::{self, array, field};
use crate::js_json::{self, JsValue};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const EXTRACTOR: &str = "java-select-6";
/// Whether the native extractor (oxc for TypeScript, tree-sitter for Java) builds the index.
///
/// It is the default (R6 arbitration, option b): on the pinned Angular and Mana corpora it gives
/// the same TypeScript, SQL and configuration graphs as the Lezer oracle, and a more complete
/// Java graph where Lezer fails (restricted keyword `to`, nested generic closer `>>`; the
/// exhaustive list is `benchmarks/native/graph-corpora-legitimate.json`).
/// `MANA_EXPERIMENTAL_GRAPH_AST=0` returns to the TypeScript/Lezer index (reversible: each
/// extractor tags the index and the other one re-extracts every file), `=1` forces native.
fn experimental_ast() -> bool {
    std::env::var("MANA_EXPERIMENTAL_GRAPH_AST").as_deref() != Ok("0")
}

/// Set for the delegated TypeScript `graph impact` after the native index refresh: the oracle
/// reads that index instead of rewriting it with its own extractor (`indexWorkspace`).
const INDEX_FRESH: &str = "MANA_GRAPH_INDEX_FRESH";

/// Not an explicitly hybrid package (`crate::runtime::hybrid_entry`): nothing can be delegated.
pub fn native_only() -> bool {
    crate::runtime::current_hybrid_entry().is_none()
}

const MAX_SOURCE: u64 = 2 * 1024 * 1024;
const MAX_INDEX: u64 = 64 * 1024 * 1024;
const MAX_GIT: u64 = 32 * 1024 * 1024;

fn err(e: impl std::fmt::Display) -> io::Error {
    io::Error::other(e.to_string())
}

pub fn digest(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().replace('/', "\\").to_lowercase()
            == b.to_string_lossy().replace('/', "\\").to_lowercase()
    } else {
        a == b
    }
}

fn inside(root: &Path, path: &Path) -> bool {
    if cfg!(windows) {
        let r = root.to_string_lossy().to_lowercase();
        let p = path.to_string_lossy().to_lowercase();
        Path::new(&p).starts_with(Path::new(&r))
    } else {
        path.starts_with(root)
    }
}

fn valid_relative(file: &str) -> bool {
    !file.is_empty()
        && !file.contains(['\0', '\\', ':'])
        && file
            .split('/')
            .all(|c| !c.is_empty() && c != "." && c != "..")
        && Path::new(file)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

fn admitted(file: &str) -> bool {
    if !valid_relative(file) || crate::filters::redact(file) != file {
        return false;
    }
    let lower = file.to_ascii_lowercase();
    let parts: Vec<_> = lower.split('/').collect();
    let name = parts.last().copied().unwrap_or("");
    if ![".ts", ".tsx", ".java", ".sql"]
        .iter()
        .any(|e| name.ends_with(e))
        && !["package.json", "tsconfig.json", "angular.json"].contains(&name)
        && !(experimental_ast()
            && std::env::var("MANA_EXPERIMENTAL_GRAPH_JS").as_deref() == Ok("1")
            && [".js", ".jsx", ".mjs", ".cjs"]
                .iter()
                .any(|e| name.ends_with(e)))
    {
        return false;
    }
    if parts.iter().any(|s| {
        s.starts_with('.')
            || matches!(
                *s,
                "node_modules"
                    | "target"
                    | "dist"
                    | "build"
                    | "coverage"
                    | "secret"
                    | "secrets"
                    | "credential"
                    | "credentials"
            )
    }) || parts
        .windows(2)
        .any(|p| p[0] == "references" && p[1] == "upstream")
    {
        return false;
    }
    ![
        "secret",
        "credential",
        "private-key",
        "private_key",
        "privatekey",
    ]
    .iter()
    .any(|s| name.contains(s))
}

fn host_git(root: &Path) -> io::Result<PathBuf> {
    let executable = if cfg!(windows) { "git.exe" } else { "git" };
    for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        if !dir.is_absolute() {
            continue;
        }
        let Ok(p) = crate::runtime::realpath(&dir.join(executable)) else {
            continue;
        };
        if inside(root, &p) {
            continue;
        }
        let Ok(m) = fs::metadata(&p) else {
            continue;
        };
        if !m.is_file() {
            continue;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if m.permissions().mode() & 0o111 == 0 {
                continue;
            }
        }
        return Ok(p);
    }
    Err(err("Host Git unavailable for source visibility checks"))
}

fn git_list(git: &Path, root: &Path, flags: &[&str]) -> io::Result<Vec<String>> {
    let mut child = Command::new(git)
        .args(["--no-optional-locks", "-c", "core.fsmonitor=false", "-C"])
        .arg(root)
        .args(["ls-files", "-z"])
        .args(flags)
        .args(["--exclude-standard", "--", "."])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let out = child
        .stdout
        .take()
        .ok_or_else(|| err("Git stdout unavailable"))?;
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = out.take(MAX_GIT + 1).read_to_end(&mut bytes).map(|_| bytes);
        let _ = send.send(result);
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(err("Git source visibility timed out"));
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    let bytes = receive
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| err("Git source visibility output timed out"))??;
    if !status.success() || bytes.len() as u64 > MAX_GIT {
        return Err(err("Git source visibility failed"));
    }
    Ok(String::from_utf8_lossy(&bytes)
        .split('\0')
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect())
}

/// Only the same Git-visible and nonsensitive paths that the TypeScript index admits.
pub fn visible_sources(root: &Path) -> io::Result<Vec<String>> {
    let git = host_git(root)?;
    let names = git_list(&git, root, &["--cached", "--others"])?;
    let ignored: HashSet<_> = git_list(&git, root, &["--cached", "--ignored"])?
        .into_iter()
        .collect();
    let mut seen = HashSet::new();
    Ok(names
        .into_iter()
        .filter(|n| !ignored.contains(n) && admitted(n) && seen.insert(n.clone()))
        .collect())
}

pub fn storage(workspace: &Path, home: &Path) -> io::Result<(PathBuf, PathBuf)> {
    let root = crate::runtime::realpath(workspace)?;
    let key = root
        .to_str()
        .ok_or_else(|| err("Non-Unicode workspace path"))?;
    let key = if cfg!(windows) {
        key.to_lowercase()
    } else {
        key.to_owned()
    };
    Ok((
        root,
        home.join("graphs")
            .join(digest(key.as_bytes()))
            .join("index.json"),
    ))
}

fn load_index(file: &Path) -> io::Result<JsValue> {
    let handle = File::open(file).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            io::Error::new(
                io::ErrorKind::NotFound,
                "No Graph index for this workspace; run mana graph index from its root",
            )
        } else {
            e
        }
    })?;
    let before = crate::file_identity::identity(&handle)?;
    if before.size > MAX_INDEX {
        return Err(err("Graph index exceeds the read budget"));
    }
    let mut bytes = Vec::new();
    (&handle).take(MAX_INDEX + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != before.size
        || !crate::file_identity::unchanged(&handle, file, &before)?
    {
        return Err(err("Graph index changed during read"));
    }
    let value = js_json::parse(&String::from_utf8_lossy(&bytes)).map_err(err)?;
    if value.get("version") != Some(&JsValue::Number(1.0))
        || !matches!(value.get("entries"), Some(JsValue::Object(_)))
    {
        return Err(err("Unsupported graph index"));
    }
    Ok(value)
}

fn entries(index: &JsValue) -> &[(String, JsValue)] {
    match index.get("entries") {
        Some(JsValue::Object(m)) => m,
        _ => &[],
    }
}

fn value(v: &JsValue) -> io::Result<Value> {
    serde_json::from_str(&js_json::stringify(v, "")).map_err(err)
}

fn jsv(v: &Value) -> io::Result<JsValue> {
    js_json::parse(&v.to_string()).map_err(err)
}

/// Return a bounded, physical source snapshot. Source replacement, links and sensitive contents
/// are refused; this is also the evidence check used by graph select.
pub fn source_snapshot(root: &Path, file: &str) -> io::Result<Option<(String, String)>> {
    if !admitted(file) {
        return Ok(None);
    }
    let full = root.join(file);
    let real = match crate::runtime::realpath(&full) {
        Ok(p) => p,
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::PermissionDenied
            ) =>
        {
            return Ok(None)
        }
        Err(e) => return Err(e),
    };
    if !same_path(&full, &real) || !inside(root, &real) {
        return Ok(None);
    }
    let m = fs::symlink_metadata(&full)?;
    if !m.is_file() || m.file_type().is_symlink() || m.len() > MAX_SOURCE {
        return Ok(None);
    }
    let handle = File::open(&full)?;
    let before = crate::file_identity::identity(&handle)?;
    if before.size > MAX_SOURCE {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    (&handle).take(MAX_SOURCE + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != before.size
        || !crate::file_identity::unchanged(&handle, &full, &before)?
        || !same_path(&crate::runtime::realpath(&full)?, &full)
    {
        return Ok(None);
    }
    let hash = digest(&bytes);
    let source = String::from_utf8_lossy(&bytes).into_owned();
    if source.contains('\0') || crate::filters::redact(&source) != source {
        return Ok(None);
    }
    Ok(Some((source, hash)))
}

fn extract_sql(file: &str, source: &str) -> Value {
    let root = format!("file:{file}");
    let mut nodes = vec![json!({"id":root,"label":file,"file_type":"code","source_file":file})];
    let mut edges = Vec::new();
    for item in graph_core::sql::sql_objects(source) {
        let relation = field(&item, "relation");
        let id = format!("{root}#{relation}:{}", item["offset"]);
        nodes.push(json!({"id":id,"label":item["label"],"file_type":"code","source_file":file,"source_location":item["line"]}));
        edges.push(json!({"source":root,"target":id,"relation":relation,"confidence":"EXTRACTED","source_file":file,"source_location":item["line"]}));
    }
    json!({"nodes":nodes,"edges":edges})
}

fn save_index(path: &Path, index: &JsValue) -> io::Result<()> {
    let text = js_json::stringify(index, "");
    if text.len() as u64 > MAX_INDEX {
        return Err(err("Graph index exceeds the write budget"));
    }
    let temp = PathBuf::from(format!(
        "{}.{}.tmp",
        path.display(),
        crate::runtime::uuid_v4()
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut handle = options.open(&temp)?;
    handle.write_all(text.as_bytes())?;
    handle.sync_all()?;
    drop(handle);
    fs::rename(&temp, path)
}

/// Use the existing cache, visibility checks and SQL scanner.
/// Unsupported changed files abort before any index is published.
pub fn index_with(
    workspace: &Path,
    home: &Path,
    extractor: &str,
    extract: impl Fn(&str, &str) -> io::Result<Value>,
) -> io::Result<JsValue> {
    let (root, path) = storage(workspace, home)?;
    let lock = path
        .parent()
        .ok_or_else(|| err("Invalid graph index directory"))?
        .join(".lock");
    crate::file_lock::with_file_lock(&lock, crate::file_lock::LockOptions::default(), || {
        let previous = match load_index(&path) {
            Ok(p) => p,
            Err(e) if e.kind() == io::ErrorKind::NotFound => JsValue::Object(vec![
                ("version".into(), JsValue::Number(1.0)),
                ("entries".into(), JsValue::Object(vec![])),
            ]),
            Err(e) => return Err(e),
        };
        let mut next = Vec::new();
        let (mut parsed, mut reused, mut skipped) = (0usize, 0usize, 0usize);
        for file in visible_sources(&root)? {
            let Some((source, hash)) = source_snapshot(&root, &file)? else {
                skipped += 1;
                continue;
            };
            let old = previous.get("entries").and_then(|e| e.get(&file));
            if previous.get("extractor") == Some(&JsValue::String(extractor.into()))
                && old.and_then(|e| e.get("hash")) == Some(&JsValue::String(hash.clone()))
            {
                if let Some(old) = old {
                    next.push((file, old.clone()));
                    reused += 1;
                    continue;
                }
            }
            let graph = if file.to_ascii_lowercase().ends_with(".sql") {
                extract_sql(&file, &source)
            } else {
                extract(&file, &source)?
            };
            // Validate, but keep the extraction graph (no derived status or cross-file edges).
            let errors = graph_core::validate_extraction(&graph);
            if !errors.is_empty() {
                return Err(err(errors.join("; ")));
            }
            next.push((
                file,
                JsValue::Object(vec![
                    ("hash".into(), JsValue::String(hash)),
                    ("graph".into(), jsv(&graph)?),
                ]),
            ));
            parsed += 1;
        }
        let names: HashSet<&str> = next.iter().map(|(f, _)| f.as_str()).collect();
        let removed = entries(&previous)
            .iter()
            .filter(|(f, _)| !names.contains(f.as_str()))
            .count();
        let index = JsValue::Object(vec![
            ("version".into(), JsValue::Number(1.0)),
            ("entries".into(), JsValue::Object(next)),
            ("extractor".into(), JsValue::String(extractor.into())),
        ]);
        save_index(&path, &index)?;
        Ok(JsValue::Object(
            [
                ("parsed", parsed),
                ("reused", reused),
                ("skipped", skipped),
                ("removed", removed),
            ]
            .into_iter()
            .map(|(k, n)| (k.to_owned(), JsValue::Number(n as f64)))
            .collect(),
        ))
    })
}

pub fn index_cached_and_sql(workspace: &Path, home: &Path) -> io::Result<JsValue> {
    index_with(workspace, home, EXTRACTOR, |_, _| {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Native AST extractor not yet qualified",
        ))
    })
}

fn posix_join(file: &str, import: &str) -> String {
    let dirname = file.rsplit_once('/').map_or("", |(d, _)| d);
    let joined = if dirname.is_empty() {
        import.to_owned()
    } else {
        format!("{dirname}/{import}")
    };
    let mut parts = Vec::new();
    for p in joined.split('/') {
        match p {
            "" | "." => {}
            ".." if parts.last().is_some_and(|x| *x != "..") => {
                parts.pop();
            }
            _ => parts.push(p),
        }
    }
    if parts.is_empty() {
        ".".into()
    } else {
        parts.join("/")
    }
}

/// Load the existing index, attach hashes and resolve Java/Spring, Angular HTTP and local imports.
pub fn workspace_graph(workspace: &Path, home: &Path) -> io::Result<Value> {
    let (_, path) = storage(workspace, home)?;
    let index = load_index(&path)?;
    // The native-only package answers from its own extractor only: an index another engine
    // built (the Lezer index of a package that carried TypeScript) is never read as its own.
    if native_only()
        && index.get("extractor") != Some(&JsValue::String(crate::graph_ast::VERSION.into()))
    {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Graph index was built by another extractor; run mana graph index",
        ));
    }
    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    let names: HashSet<&str> = entries(&index).iter().map(|(f, _)| f.as_str()).collect();
    for (file, entry) in entries(&index) {
        if !admitted(file) {
            return Err(err("Invalid cached graph source"));
        }
        let hash = match entry.get("hash") {
            Some(JsValue::String(h))
                if h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()) =>
            {
                h
            }
            _ => return Err(err("Invalid cached graph hash")),
        };
        let mut graph = value(
            entry
                .get("graph")
                .ok_or_else(|| err("Invalid graph entry"))?,
        )?;
        let root = graph
            .get_mut("nodes")
            .and_then(Value::as_array_mut)
            .and_then(|n| n.first_mut())
            .ok_or_else(|| err("Missing graph source root"))?;
        if field(root, "id") != format!("file:{file}") {
            return Err(err("Mismatched graph source root"));
        }
        root["sha256"] = Value::String(hash.clone());
        let validation = graph_core::validate_extraction(&graph);
        if !validation.is_empty()
            || array(&graph, "nodes")
                .iter()
                .any(|n| field(n, "source_file") != file)
            || array(&graph, "edges")
                .iter()
                .any(|e| field(e, "source_file") != file)
        {
            return Err(err("Invalid per-file graph cache"));
        }
        nodes.extend_from_slice(array(&graph, "nodes"));
        edges.extend_from_slice(array(&graph, "edges"));
    }
    let by_id: HashMap<&str, &Value> = nodes.iter().map(|n| (field(n, "id"), n)).collect();
    let mut handlers: HashMap<String, Vec<String>> = HashMap::new();
    for e in &edges {
        if field(e, "relation") == "handles_http" {
            if let Some(n) = by_id.get(field(e, "target")) {
                handlers
                    .entry(field(n, "label").into())
                    .or_default()
                    .push(field(e, "target").into());
            }
        }
    }
    let mut additions = Vec::new();
    for e in &edges {
        if field(e, "relation") != "uses_http" {
            continue;
        }
        let Some(n) = by_id.get(field(e, "target")) else {
            continue;
        };
        let Some(targets) = handlers.get(field(n, "label")) else {
            continue;
        };
        for t in targets {
            let mut edge = e.clone();
            edge["source"] = e["target"].clone();
            edge["target"] = Value::String(t.clone());
            edge["relation"] = json!("http_route_candidate");
            edge["confidence"] = json!(if targets.len() == 1 {
                "INFERRED"
            } else {
                "AMBIGUOUS"
            });
            additions.push(edge);
        }
    }
    edges.extend(additions);
    let mut imports = Vec::new();
    for e in &edges {
        if field(e, "relation") != "imports" {
            continue;
        }
        let Some(n) = by_id.get(field(e, "target")) else {
            continue;
        };
        let label = field(n, "label");
        if !label.starts_with('.') {
            continue;
        }
        let base = posix_join(field(e, "source_file"), label);
        let stem = base.strip_suffix(".js").unwrap_or(&base);
        let mut seen = HashSet::new();
        let candidates: Vec<String> = [
            base.clone(),
            format!("{stem}.ts"),
            format!("{stem}.tsx"),
            format!("{stem}/index.ts"),
            format!("{stem}/index.tsx"),
        ]
        .into_iter()
        .filter(|f| names.contains(f.as_str()) && seen.insert(f.clone()))
        .collect();
        for f in &candidates {
            let mut edge = e.clone();
            edge["source"] = e["target"].clone();
            edge["target"] = json!(format!("file:{f}"));
            edge["relation"] = json!("local_import_candidate");
            edge["confidence"] = json!(if candidates.len() == 1 {
                "INFERRED"
            } else {
                "AMBIGUOUS"
            });
            imports.push(edge);
        }
    }
    edges.extend(imports);
    let g = graph_core::java::resolve_java(&json!({"nodes":nodes,"edges":edges}));
    graph_core::parse_graph(&g).map_err(err)
}

fn ordered(v: &Value, keys: &[&str]) -> io::Result<JsValue> {
    let mut out = Vec::new();
    for &k in keys {
        if let Some(x) = v.get(k) {
            out.push((k.to_owned(), jsv(x)?));
        }
    }
    Ok(JsValue::Object(out))
}

/// Preserve TypeScript's public JSON key order for both metering and receipts.
pub fn query_value(result: &Value) -> io::Result<JsValue> {
    let mut out = Vec::new();
    for k in [
        "totalMatches",
        "omittedMatches",
        "omittedEdges",
        "nodes",
        "edges",
        "neighbors",
        "rankedFiles",
        "readNext",
    ] {
        let Some(v) = result.get(k) else {
            continue;
        };
        let value = match k {
            "nodes" | "neighbors" => JsValue::Array(
                v.as_array()
                    .ok_or_else(|| err("Invalid graph result"))?
                    .iter()
                    .map(|x| {
                        ordered(
                            x,
                            &[
                                "id",
                                "label",
                                "file_type",
                                "source_file",
                                "source_location",
                                "qualified",
                                "signature",
                                "startLine",
                                "endLine",
                            ],
                        )
                    })
                    .collect::<io::Result<_>>()?,
            ),
            "edges" => JsValue::Array(
                v.as_array()
                    .ok_or_else(|| err("Invalid graph result"))?
                    .iter()
                    .map(|x| {
                        ordered(
                            x,
                            &[
                                "source",
                                "target",
                                "relation",
                                "confidence",
                                "status",
                                "source_file",
                                "source_location",
                            ],
                        )
                    })
                    .collect::<io::Result<_>>()?,
            ),
            _ => jsv(v)?,
        };
        out.push((k.to_owned(), value));
    }
    Ok(JsValue::Object(out))
}

pub fn mission_query(
    workspace: &Path,
    home: &Path,
    query: &str,
    limit: f64,
) -> io::Result<JsValue> {
    let graph = workspace_graph(workspace, home)?;
    query_value(
        &graph_core::ranking::mission_graph(&graph, query, limit, crate::tokens).map_err(err)?,
    )
}

fn print(text: &str) -> i32 {
    let mut out = io::stdout().lock();
    if out
        .write_all(text.as_bytes())
        .and_then(|()| out.flush())
        .is_ok()
    {
        0
    } else {
        1
    }
}

pub fn run_cli(args: &[String]) -> Option<i32> {
    let [sub, op, rest @ ..] = args else {
        return None;
    };
    if sub != "graph" {
        return None;
    }
    let cwd = std::env::current_dir().ok()?;
    let home = PathBuf::from(crate::execute::mana_home()?);
    let number = |i: usize, default: f64| {
        rest.get(i)
            .map_or(default, |x| crate::delivery::js_number(x))
    };
    let checked = |i: usize, default: usize, max: usize| {
        let n = number(i, default as f64);
        (n.fract() == 0.0 && n >= 1.0 && n <= max as f64).then_some(n as usize)
    };
    let text = match op.as_str() {
        "index" if rest.is_empty() => {
            let result = if experimental_ast() {
                match index_with(
                    &cwd,
                    &home,
                    crate::graph_ast::VERSION,
                    crate::graph_ast::extract,
                ) {
                    Ok(result) => result,
                    Err(error) => {
                        // TypeScript prints `error.stack`, whose first line is `Error: <message>`.
                        eprintln!("Error: {error}");
                        return Some(1);
                    }
                }
            } else {
                index_cached_and_sql(&cwd, &home).ok()?
            };
            return Some(print(&(js_json::stringify(&result, "") + "\n")));
        }
        // The language service lives in the TypeScript oracle: a native-only package answers
        // with the native analysis (refusing what it cannot prove) unless `=0` asks otherwise.
        "impact"
            if match std::env::var("MANA_EXPERIMENTAL_GRAPH_IMPACT").as_deref() {
                Ok("1") => true,
                Ok("0") => false,
                _ => native_only(),
            } && rest.len() == 3 =>
        {
            let result = (|| {
                let line = checked(1, 1, u32::MAX as usize)
                    .ok_or_else(|| err("Use one-based line and column"))?;
                let column = checked(2, 1, u32::MAX as usize)
                    .ok_or_else(|| err("Use one-based line and column"))?;
                // `symbolImpact` indexes the workspace before resolving references.
                if experimental_ast() {
                    index_with(
                        &cwd,
                        &home,
                        crate::graph_ast::VERSION,
                        crate::graph_ast::extract,
                    )?;
                } else {
                    // Without the native extractor, refresh what the cache can serve; the
                    // analysis itself reads the visible sources directly.
                    let _ = index_cached_and_sql(&cwd, &home);
                }
                crate::graph_impact::symbol_impact(&cwd, &rest[0], line, column)
            })();
            match result {
                Ok(value) => format!("{}\n", js_json::stringify(&value, "")),
                Err(error) => {
                    eprintln!("Error: {error}");
                    return Some(1);
                }
            }
        }
        // The language service stays in the TypeScript oracle when it is present: refresh the
        // native index first, then let the oracle answer from it.
        // (Invalid coordinates are reported by the oracle before it indexes anything.)
        "impact"
            if experimental_ast()
                && rest.len() == 3
                && checked(1, 1, u32::MAX as usize).is_some()
                && checked(2, 1, u32::MAX as usize).is_some() =>
        {
            if let Err(error) = index_with(
                &cwd,
                &home,
                crate::graph_ast::VERSION,
                crate::graph_ast::extract,
            ) {
                eprintln!("Error: {error}");
                return Some(1);
            }
            std::env::set_var(INDEX_FRESH, crate::graph_ast::VERSION);
            return None;
        }
        "validate" | "query" => {
            let file = rest.first()?;
            // Without TypeScript to delegate to, the reason is the answer.
            let refuse = |reason: String| {
                eprintln!("Error: {}", crate::filters::redact(&reason));
                Some(1)
            };
            let Some(input) = crate::codec::read_local_text(file, 16 * 1024 * 1024) else {
                return if native_only() {
                    refuse(format!(
                        "Cannot read graph file {file} (missing, unreadable or over 16 MiB)"
                    ))
                } else {
                    None
                };
            };
            let json = match serde_json::from_str(&input) {
                Ok(json) => json,
                Err(e) if native_only() => {
                    return refuse(format!("Graph file is not valid JSON: {e}"))
                }
                Err(_) => return None,
            };
            let g = match graph_core::parse_graph(&json) {
                Ok(g) => g,
                Err(e) if native_only() => return refuse(e),
                Err(_) => return None,
            };
            if op == "validate" {
                let v = JsValue::Object(vec![
                    ("status".into(), JsValue::String("VALID".into())),
                    (
                        "nodes".into(),
                        JsValue::Number(array(&g, "nodes").len() as f64),
                    ),
                    (
                        "edges".into(),
                        JsValue::Number(array(&g, "edges").len() as f64),
                    ),
                ]);
                return Some(print(&(js_json::stringify(&v, "") + "\n")));
            }
            let result = graph_core::query_graph(&g, rest.get(1)?, number(2, 20.0)).ok()?;
            js_json::stringify(&query_value(&result).ok()?, "") + "\n"
        }
        "search" => {
            let g = match workspace_graph(&cwd, &home) {
                Ok(g) => g,
                Err(e) if native_only() => {
                    eprintln!("Error: {}", crate::filters::redact(&e.to_string()));
                    return Some(1);
                }
                Err(_) => return None,
            };
            let result = graph_core::query_graph(&g, rest.first()?, number(1, 20.0)).ok()?;
            js_json::stringify(&query_value(&result).ok()?, "") + "\n"
        }
        "map" => graph_core::ranking::repo_map(
            &match workspace_graph(&cwd, &home) {
                Ok(g) => g,
                Err(e) if native_only() => {
                    eprintln!("Error: {}", crate::filters::redact(&e.to_string()));
                    return Some(1);
                }
                Err(_) => return None,
            },
            rest.first()?,
            checked(1, 256, 4096)?,
            false,
            crate::tokens,
        )
        .ok()?,
        "select" => {
            match crate::graph_selection::select_code(
                &cwd,
                &home,
                rest.first()?,
                checked(1, 1500, 8192)?,
            ) {
                Ok(selection) => selection.text,
                // Without TypeScript to delegate to, the error itself is the answer.
                Err(e) if native_only() => {
                    eprintln!("Error: {}", crate::filters::redact(&e.to_string()));
                    return Some(1);
                }
                Err(_) => return None,
            }
        }
        _ => return None,
    };
    crate::retrieval::emit_context(&text, "graph")
}
