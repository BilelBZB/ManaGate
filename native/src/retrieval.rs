//! Evidence retrieval for the native CLI (R6, lots L4/L5): twins of `ResultStore.resolveResultId`,
//! `touchResult`, `recordRetrieval` (`src/core/storage/store.ts`), `recallOrigin`
//! (`src/core/context/recall-origin.ts`), and of `src/core/retrieval`: `visitRaw`, `readCombined`,
//! `verifyRaw` (`verified-raw.ts`), `boundedRaw`, `grepResult`, `aroundResult` (`read.ts`),
//! `readResultPage`, `readReportPage` (`page.ts`), `readLineWindow`, `readLineRanges` (`lines.ts`),
//! `previewEvidence` (`preview.ts`) and `showReduced` (`reduced.ts`).
//!
//! Every operation returns `Err` **before** its retrieval is recorded when TypeScript would throw:
//! the CLI then hands the same request to the TypeScript launcher, which raises the identical error
//! (message and stack). Only resolution side effects (the LRU touch of the result directory) can
//! have happened at that point, and TypeScript repeats them identically.
//!
//! JavaScript semantics kept: `split(/\r?\n/)`, `trim`, `includes` on UTF-16 strings (equivalent on
//! UTF-8 for substring tests), `Buffer#toString("utf8")` (lossy, WHATWG), `readline` line splitting
//! (`signals::readline_lines`), `Number(...)` of CLI arguments, `Set` and `Map` insertion order.
//!
//! Contract: `benchmarks/native/retrieval-parity.mjs`.

use crate::delivery::{self, DeliveryEnv};
use crate::engine_cost::{self, Event, ENGINE_POLICY};
use crate::execute::{result_paths, ResultPaths};
use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, JsValue};
use crate::session_state::{recall_history, Ledger};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// JavaScript truthiness; `None` is `undefined`.
fn js_truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) => false,
        Some(JsValue::Bool(b)) => *b,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

fn print(text: &str) -> bool {
    use io::Write;
    let mut out = io::stdout().lock();
    out.write_all(text.as_bytes())
        .and_then(|()| out.flush())
        .is_ok()
}

/// SHA-256 of a whole file, streamed.
fn digest_file(path: &Path) -> io::Result<String> {
    use io::Read;
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// `emitContext(text, kind, cwd)` (`src/cli/index.ts`): resolve the session, charge `text` as a
/// `kind` recall from the CLI, then print it as is. `None` delegates before any write.
pub fn emit_context(text: &str, kind: &str) -> Option<i32> {
    let home = crate::execute::mana_home()?;
    let cwd = std::env::current_dir().ok()?;
    let session = crate::session::resolve_session_id(
        &cwd,
        Path::new(&home),
        crate::session::DEFAULT_IDLE_MS,
        &crate::session::SessionEnv::from_process(),
        &crate::runtime::now_ms,
    )
    .ok()?;
    Store::new(Path::new(&home), &session)
        .record(Some(""), kind, "cli", Some(text), None)
        .ok()?;
    Some(if print(text) { 0 } else { 1 })
}

/// A retrieval failure that TypeScript reports by throwing: the CLI delegates.
pub type Fallible<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn sha_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn s(v: &str) -> JsValue {
    JsValue::String(v.to_owned())
}

fn get_str<'a>(v: Option<&'a JsValue>) -> Option<&'a str> {
    match v {
        Some(JsValue::String(x)) => Some(x),
        _ => None,
    }
}

/// `text.split(/\r?\n/)`.
fn split_lines(text: &str) -> Vec<&str> {
    crate::js_regex::split_lines(text)
}

/// Zero-based half-open ranges.
pub type Range = (usize, usize);

/// `RecallSelection`.
#[derive(Debug, Clone)]
pub enum Selection {
    /// `{kind:"full"}`.
    Full,
    /// `{kind:"reduced",ranges}`.
    Reduced(Vec<Range>),
    /// `{kind:"raw",stream,ranges,text?}`.
    Raw {
        /// `stdout`, `stderr` or `combined`.
        stream: String,
        /// Line ranges of the RAW view.
        ranges: Vec<Range>,
        /// The view text when the caller has it.
        text: Option<String>,
    },
    /// `{kind:"search",candidates}`.
    Search(Vec<String>),
}

/// The session store of one CLI invocation.
pub struct Store {
    /// Mana home.
    pub home: PathBuf,
    /// Session ID.
    pub session: String,
    /// `consumerKey()` of this process.
    pub consumer: String,
}

impl Store {
    /// Open the store for `session`; the consumer key is the per-process one unless
    /// `MANA_CONTEXT_ID` names the conversation.
    pub fn new(home: &Path, session: &str) -> Self {
        let env = DeliveryEnv::from_process();
        let consumer = delivery::consumer_key(None, &env, crate::runtime::process_uuid());
        Self {
            home: home.to_owned(),
            session: session.to_owned(),
            consumer,
        }
    }

    pub(crate) fn paths(&self, id: &str) -> ResultPaths {
        result_paths(&self.home.to_string_lossy(), &self.session, id)
    }

    fn session_dir(&self) -> PathBuf {
        self.home.join("sessions").join(&self.session)
    }

    /// `readReduced`: `None` when absent; a parse failure throws.
    pub fn read_reduced(&self, id: &str) -> Fallible<Option<JsValue>> {
        let file = Path::new(&self.paths(id).directory).join("reduced.json");
        match fs::read(&file) {
            Ok(bytes) => js_json::parse(&String::from_utf8_lossy(&bytes))
                .map(Some)
                .map_err(|e| format!("{e:?}")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(err(e)),
        }
    }

    /// `touchResult`: authenticate native evidence, then refresh the directory times (LRU).
    pub fn touch(&self, id: &str) -> Fallible<()> {
        let paths = self.paths(id);
        let metadata = match fs::read(&paths.metadata) {
            Ok(b) => String::from_utf8_lossy(&b).into_owned(),
            Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
            Err(e) => return Err(err(e)),
        };
        if !metadata.is_empty() {
            let m = js_json::parse(&metadata).map_err(|e| format!("{e:?}"))?;
            if m.get("nativeSchema") == Some(&JsValue::Number(1.0)) {
                if get_str(m.get("id")) != Some(id)
                    || get_str(m.get("sessionId")) != Some(&self.session)
                {
                    return Err("Native evidence scope mismatch".into());
                }
                let mut hashes = Vec::new();
                for channel in ["stdout", "stderr"] {
                    let file = if channel == "stdout" {
                        &paths.stdout
                    } else {
                        &paths.stderr
                    };
                    let bytes = fs::read(file).map_err(err)?;
                    if bytes.len() > 64 * 1024 * 1024 {
                        return Err("Native evidence exceeds limit".into());
                    }
                    let digest = sha_hex(&bytes);
                    let expected = m.get("streamHashes").and_then(|h| get_str(h.get(channel)));
                    if expected != Some(digest.as_str()) {
                        return Err("Native evidence integrity mismatch".into());
                    }
                    hashes.push(digest);
                }
                if get_str(m.get("rawSha256"))
                    != Some(sha_hex(hashes.join(":").as_bytes()).as_str())
                {
                    return Err("Native evidence pair mismatch".into());
                }
            }
        }
        touch_dir(Path::new(&paths.directory));
        Ok(())
    }

    /// `inspectIntegrity(store, session, requested)` (`src/core/coverage/integrity.ts`): verify
    /// the raw pair, the report index and each report against the reduced result's receipts,
    /// without emitting evidence or recording a retrieval.
    pub fn inspect_integrity(&self, requested: &str) -> Fallible<JsValue> {
        let id = self.resolve(requested)?;
        let result = self
            .read_reduced(&id)?
            .ok_or_else(|| "No reduced result available".to_owned())?;
        let paths = self.paths(&id);
        let delivery = result.get("delivery");
        let raw = delivery.and_then(|d| d.get("rawSha256"));
        let raw_verified = if js_truthy(raw) {
            let hash =
                crate::raw_delta::evidence_hash(Path::new(&paths.stdout), Path::new(&paths.stderr));
            JsValue::Bool(match (hash, raw) {
                (Ok(h), Some(JsValue::String(r))) => h == *r,
                _ => false,
            })
        } else {
            JsValue::Null
        };
        let evidence = result.get("integrity");
        let mut index_verified = JsValue::Null;
        let mut reports = Vec::new();
        if let Some(index_hash) = evidence
            .and_then(|e| e.get("indexHash"))
            .filter(|h| js_truthy(Some(h)))
        {
            let directory = Path::new(&paths.directory).join("reports");
            index_verified = JsValue::Bool(
                digest_file(&directory.join("index.json"))
                    .is_ok_and(|h| JsValue::String(h) == *index_hash),
            );
            let hashes = match evidence.and_then(|e| e.get("reportHashes")) {
                Some(JsValue::Array(a)) => a.clone(),
                _ => return Err("reportHashes is not iterable".into()),
            };
            for (i, expected) in hashes.iter().enumerate() {
                if !js_truthy(Some(expected)) {
                    continue;
                }
                let verified = digest_file(&directory.join(format!("{}.json", i + 1)))
                    .is_ok_and(|h| JsValue::String(h) == *expected);
                reports.push(JsValue::Object(vec![
                    ("number".into(), JsValue::Number((i + 1) as f64)),
                    ("verified".into(), JsValue::Bool(verified)),
                ]));
            }
        }
        let damaged = raw_verified == JsValue::Bool(false)
            || index_verified == JsValue::Bool(false)
            || reports
                .iter()
                .any(|r| r.get("verified") != Some(&JsValue::Bool(true)));
        let mut m: Vec<(String, JsValue)> = vec![("id".into(), JsValue::String(id))];
        if let Some(status) = result.get("status") {
            m.push(("status".into(), status.clone()));
        }
        if let Some(facts) = evidence.and_then(|e| e.get("facts")) {
            m.push(("facts".into(), facts.clone()));
        }
        m.push(("rawVerified".into(), raw_verified));
        m.push(("indexVerified".into(), index_verified));
        m.push(("reports".into(), JsValue::Array(reports)));
        m.push((
            "representationPreserved".into(),
            match delivery.and_then(|d| d.get("representationPreserved")) {
                None | Some(JsValue::Null) => JsValue::Null,
                Some(v) => v.clone(),
            },
        ));
        m.push(("damaged".into(), JsValue::Bool(damaged)));
        Ok(JsValue::Object(m))
    }

    /// `resolveResultId`: exact ID, unique prefix (case-insensitive) or `last`.
    pub fn resolve(&self, requested: &str) -> Fallible<String> {
        let dir = self.session_dir().join("results");
        let ids: Vec<String> = crate::runtime::node_readdir(&dir)
            .map(|list| {
                list.into_iter()
                    .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        if requested.to_lowercase() == "last" {
            let mut candidates: Vec<(String, f64)> = Vec::new();
            for id in &ids {
                let paths = self.paths(id);
                let parsed = fs::read(&paths.metadata)
                    .ok()
                    .and_then(|b| js_json::parse(&String::from_utf8_lossy(&b)).ok());
                let completed = match parsed {
                    Some(m) => {
                        let at = match m.get("finishedAt") {
                            None | Some(JsValue::Null) => m.get("startedAt"),
                            other => other,
                        };
                        get_str(at).map_or(f64::NAN, crate::runtime::parse_iso)
                    }
                    None => fs::metadata(&paths.directory)
                        .and_then(|m| m.created())
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map_or(f64::NAN, |d| d.as_secs_f64() * 1000.0),
                };
                candidates.push((id.clone(), completed));
            }
            // `b.completedAt - a.completedAt`; a NaN difference counts as equal (stable sort).
            candidates.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            let Some((id, _)) = candidates.into_iter().next() else {
                return Err("No Mana result exists for this session.".into());
            };
            self.touch(&id)?;
            return Ok(id);
        }
        let normalized = requested.to_uppercase();
        if ids.contains(&normalized) {
            self.touch(&normalized)?;
            return Ok(normalized);
        }
        let matches: Vec<&String> = ids.iter().filter(|i| i.starts_with(&normalized)).collect();
        match matches.as_slice() {
            [one] => {
                let one = (*one).clone();
                self.touch(&one)?;
                Ok(one)
            }
            [] => Err(format!("Unknown or expired result ID: {requested}")),
            _ => Err(format!("Ambiguous result prefix: {requested}")),
        }
    }

    /// `presentationScope(session)`: `(generation, complete, observations)`.
    fn presentation_scope(&self, now: f64) -> Fallible<(JsValue, bool, Vec<JsValue>)> {
        let state = Ledger::new(&self.home, &self.session).read().map_err(err)?;
        let history = recall_history(&state, None, now).map_err(err)?;
        let mut observations = match state.get("observations") {
            Some(JsValue::Array(a)) => a.clone(),
            _ => Vec::new(),
        };
        if let Some(JsValue::Array(older)) = history.get("older") {
            observations.extend(older.iter().cloned());
        }
        Ok((
            history.get("generation").cloned().unwrap_or(JsValue::Null),
            history.get("unknownUntil") == Some(&JsValue::Number(0.0)),
            observations,
        ))
    }

    /// `recallOrigin`: `(origin (id, engine), candidates)`.
    pub fn recall_origin(
        &self,
        id: &str,
        view: Option<&Selection>,
    ) -> Fallible<(Option<(String, JsValue)>, Option<Vec<String>>)> {
        if let Some(Selection::Search(c)) = view {
            let mut seen = HashSet::new();
            let unique = c
                .iter()
                .filter(|x| seen.insert((*x).clone()))
                .cloned()
                .collect();
            return Ok((None, Some(unique)));
        }
        if id.is_empty() {
            return Ok((None, None));
        }
        let Some(target) = self.read_reduced(id)? else {
            return Ok((None, None));
        };
        let now = crate::runtime::now_ms();
        let delivery = target.get("delivery");
        let direct = delivery
            .and_then(|d| d.get("engine"))
            .filter(|e| truthy(Some(e)));
        if let Some(direct) = direct {
            if get_str(direct.get("engine")) != Some("full") {
                if get_str(direct.get("version")) != Some(ENGINE_POLICY) {
                    return Ok((None, None));
                }
                if let Some(contract) = delivery
                    .and_then(|d| d.get("span"))
                    .filter(|c| truthy(Some(c)))
                {
                    let (generation, _, observations) = self.presentation_scope(now)?;
                    let live = get_str(contract.get("session")) == Some(&self.session)
                        && contract.get("generation") == Some(&generation)
                        && get_str(contract.get("consumer")) == Some(&self.consumer)
                        && matches!(contract.get("expiresAt"), Some(JsValue::Number(t)) if now < *t)
                        && observations.iter().any(|a| {
                            get_str(a.get("id")) == Some(id)
                                && a.get("presented") != Some(&JsValue::Bool(false))
                        });
                    if !live {
                        return Ok((None, None));
                    }
                }
                return Ok((Some((id.to_owned(), direct.clone())), None));
            }
        }
        let Some(view) = view else {
            return Ok((None, None));
        };
        let (generation, complete, observations) = self.presentation_scope(now)?;
        if !complete {
            return Ok((None, None));
        }
        let text = get_str(target.get("text")).unwrap_or("");
        let hash = sha_hex(text.as_bytes());
        let mut candidates: Vec<(String, Option<JsValue>)> = Vec::new();
        let mut positions: Option<HashSet<usize>> = None;
        for anchor in &observations {
            let anchor_id = get_str(anchor.get("id")).unwrap_or("");
            if get_str(anchor.get("mode")) != Some("spans")
                || anchor.get("presented") == Some(&JsValue::Bool(false))
                || anchor.get("generation") != Some(&generation)
                || get_str(anchor.get("consumer")) != Some(&self.consumer)
            {
                continue;
            }
            let reduced = self.read_reduced(anchor_id)?;
            let delivery = reduced.as_ref().and_then(|r| r.get("delivery"));
            let Some(contract) = delivery
                .and_then(|d| d.get("span"))
                .filter(|c| truthy(Some(c)))
            else {
                continue;
            };
            let deps_ok = match contract.get("dependencies") {
                Some(JsValue::Array(d)) => d.iter().any(|d| {
                    get_str(d.get("id")) == Some(id) && get_str(d.get("textSha")) == Some(&hash)
                }),
                _ => false,
            };
            if get_str(contract.get("version")) != Some("mana.span.v1")
                || get_str(contract.get("session")) != Some(&self.session)
                || contract.get("generation") != Some(&generation)
                || get_str(contract.get("consumer")) != Some(&self.consumer)
                || !matches!(contract.get("expiresAt"), Some(JsValue::Number(t)) if now < *t)
                || !deps_ok
            {
                continue;
            }
            let segments: Vec<(f64, f64)> = match contract.get("segments") {
                Some(JsValue::Array(list)) => list
                    .iter()
                    .filter(|x| get_str(x.get("target")) == Some(id))
                    .map(|x| (num(x.get("source")), num(x.get("length"))))
                    .collect(),
                _ => Vec::new(),
            };
            if segments.is_empty() {
                continue;
            }
            if let Selection::Raw { .. } = view {
                if positions.is_none() {
                    positions = Some(self.canonical_lines(id, text, view)?);
                }
            }
            let covers = segments.iter().any(|&(source, length)| match view {
                Selection::Full => true,
                Selection::Reduced(ranges) => ranges
                    .iter()
                    .any(|&(a, b)| (a as f64) < source + length && source < b as f64),
                _ => positions.as_ref().is_some_and(|p| {
                    p.iter()
                        .any(|&n| source <= n as f64 && (n as f64) < source + length)
                }),
            });
            if covers {
                candidates.push((
                    anchor_id.to_owned(),
                    delivery.and_then(|d| d.get("engine")).cloned(),
                ));
            }
        }
        let origin = match candidates.as_slice() {
            [(only, Some(engine))]
                if get_str(engine.get("engine")) == Some("spans")
                    && get_str(engine.get("version")) == Some(ENGINE_POLICY) =>
            {
                Some((only.clone(), engine.clone()))
            }
            _ => None,
        };
        Ok((origin, Some(candidates.into_iter().map(|c| c.0).collect())))
    }

    /// `canonicalLines`: RAW rows mapped onto canonical rows when a contiguous alignment or a
    /// unique line proves it.
    fn canonical_lines(
        &self,
        id: &str,
        canonical: &str,
        view: &Selection,
    ) -> Fallible<HashSet<usize>> {
        let Selection::Raw {
            stream,
            ranges,
            text,
        } = view
        else {
            return Ok(HashSet::new());
        };
        let lines = split_lines(canonical);
        let mut unique: HashMap<&str, isize> = HashMap::new();
        for (n, line) in lines.iter().enumerate() {
            let v = if unique.contains_key(line) {
                -1
            } else {
                n as isize
            };
            unique.insert(line, v);
        }
        let mut seen: HashSet<String> = HashSet::new();
        let mut selected: Vec<usize> = Vec::new();
        let mut selected_unique: Vec<String> = Vec::new();
        let mut duplicates: HashSet<String> = HashSet::new();
        let mut row = 0usize;
        let mut offset: isize = -1;
        let mut consume = |line: &str| {
            let pos = unique.get(line).copied();
            if row == 0 {
                offset = pos.unwrap_or(-1);
            }
            if offset >= 0 && lines.get((offset as usize) + row).copied() != Some(line) {
                offset = -1;
            }
            if let Some(p) = pos {
                if p >= 0 {
                    if seen.contains(line) {
                        duplicates.insert(line.to_owned());
                    }
                    seen.insert(line.to_owned());
                }
            }
            if ranges.iter().any(|&(a, b)| row >= a && row < b) {
                if !selected.contains(&row) {
                    selected.push(row);
                }
                if !js_json::js_trim(line).is_empty()
                    && pos.is_some_and(|p| p >= 0)
                    && !selected_unique.iter().any(|x| x == line)
                {
                    selected_unique.push(line.to_owned());
                }
            }
            row += 1;
        };
        if let Some(text) = text {
            let mut raw = split_lines(text);
            if raw.last() == Some(&"") {
                raw.pop();
            }
            for line in raw {
                consume(line);
            }
        } else if stream != "combined" {
            let paths = self.paths(id);
            let file = if stream == "stdout" {
                &paths.stdout
            } else {
                &paths.stderr
            };
            let content = String::from_utf8_lossy(&fs::read(file).map_err(err)?).into_owned();
            for line in crate::signals::readline_lines(&content) {
                consume(line);
            }
        }
        if offset >= 0 {
            return Ok(selected.into_iter().map(|n| n + offset as usize).collect());
        }
        Ok(selected_unique
            .into_iter()
            .filter(|x| !duplicates.contains(x))
            .filter_map(|x| unique.get(x.as_str()).map(|p| *p as usize))
            .collect())
    }

    /// `recordRetrieval(session, resultId, operation, source, payload, undefined, selection)`.
    pub fn record(
        &self,
        result_id: Option<&str>,
        operation: &str,
        source: &str,
        payload: Option<&str>,
        selection: Option<&Selection>,
    ) -> Fallible<()> {
        self.record_with(result_id, operation, source, payload, None, selection)
    }

    /// `recordRetrieval(session, "", "schema", "mcp", tools, includesRun)` for `tools/list`.
    pub fn record_schema(&self, tools: &str, includes_run: bool) -> Fallible<()> {
        self.record_with(
            Some(""),
            "schema",
            "mcp",
            Some(tools),
            Some(includes_run),
            None,
        )
    }

    fn record_with(
        &self,
        result_id: Option<&str>,
        operation: &str,
        source: &str,
        payload: Option<&str>,
        schema_includes_run: Option<bool>,
        selection: Option<&Selection>,
    ) -> Fallible<()> {
        let tokens = payload.map(|p| crate::tokens(p) as f64);
        let wants_feedback = source != "internal"
            && (result_id.is_some_and(|r| !r.is_empty()) || selection.is_some());
        let feedback = wants_feedback.then(|| {
            self.recall_origin(result_id.unwrap_or(""), selection)
                .unwrap_or((None, None))
        });
        let mut line = Vec::new();
        if let Some(r) = result_id {
            line.push(("resultId".to_owned(), s(r)));
        }
        line.push(("operation".to_owned(), s(operation)));
        line.push(("source".to_owned(), s(source)));
        if let Some(t) = tokens {
            line.push(("tokens".to_owned(), JsValue::Number(t)));
        }
        if let Some(b) = schema_includes_run {
            line.push(("schemaIncludesRun".to_owned(), JsValue::Bool(b)));
        }
        if let Some((origin, candidates)) = &feedback {
            if let Some(c) = candidates {
                line.push((
                    "candidates".to_owned(),
                    JsValue::Array(c.iter().map(|x| s(x)).collect()),
                ));
            }
            let attribution = origin
                .as_ref()
                .and_then(|(_, e)| e.get("engine").cloned())
                .unwrap_or_else(|| s("unattributed"));
            line.push(("attribution".to_owned(), attribution));
            if let Some((id, _)) = origin {
                line.push(("chargedTo".to_owned(), s(id)));
            }
        }
        line.push((
            "at".to_owned(),
            s(&crate::runtime::iso(crate::runtime::now_ms())),
        ));
        let dir = self.session_dir();
        let text = js_json::stringify(&JsValue::Object(line), "") + "\n";
        with_file_lock(
            &dir.join(".retrievals.lock"),
            LockOptions::default(),
            || {
                fs::create_dir_all(&dir)?;
                use io::Write;
                fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(dir.join("retrievals.jsonl"))?
                    .write_all(text.as_bytes())
            },
        )
        .map_err(err)?;
        if let (Some((Some((id, engine)), _)), Some(t)) = (&feedback, tokens) {
            let recall = if source == "mcp" {
                let envelope = JsValue::Object(vec![(
                    "content".into(),
                    JsValue::Array(vec![JsValue::Object(vec![
                        ("type".into(), s("text")),
                        ("text".into(), s(payload.unwrap_or(""))),
                    ])]),
                )]);
                crate::tokens(&js_json::stringify(&envelope, "")) as f64
            } else {
                t
            };
            engine_cost::record_engine_cost(
                &self.home,
                Some(engine),
                &format!("{}/{}", self.session, id),
                Event::Recall(recall),
                crate::runtime::now_ms(),
            );
        }
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // verified RAW
    // -----------------------------------------------------------------------------------------

    fn expected_raw(&self, id: &str) -> Fallible<Option<String>> {
        Ok(self
            .read_reduced(id)?
            .and_then(|r| {
                r.get("delivery")
                    .and_then(|d| get_str(d.get("rawSha256")).map(str::to_owned))
            })
            .filter(|h| !h.is_empty()))
    }

    /// `visitRaw` materialized: `(stdout, stderr)` bytes, verified when the delivery recorded a
    /// RAW hash; with `wanted` and no hash, the other stream is not read.
    pub fn raw(&self, id: &str, wanted: Option<&str>) -> Fallible<(Vec<u8>, Vec<u8>)> {
        let paths = self.paths(id);
        let expected = self.expected_raw(id)?;
        let read = |channel: &str, file: &str| -> Fallible<Vec<u8>> {
            if expected.is_none() && wanted.is_some_and(|w| w != channel) {
                return Ok(Vec::new());
            }
            fs::read(file).map_err(err)
        };
        let out = read("stdout", &paths.stdout)?;
        let errb = read("stderr", &paths.stderr)?;
        if let Some(expected) = expected {
            let combined = sha_hex(format!("{}:{}", sha_hex(&out), sha_hex(&errb)).as_bytes());
            if combined != expected {
                return Err(format!("RAW integrity mismatch for {id}"));
            }
        }
        Ok((out, errb))
    }

    /// `readCombined`.
    pub fn combined(&self, id: &str) -> Fallible<String> {
        let (o, e) = self.raw(id, None)?;
        let stdout = String::from_utf8_lossy(&o).into_owned();
        let stderr = String::from_utf8_lossy(&e).into_owned();
        Ok(if stderr.is_empty() {
            stdout
        } else {
            let sep = if !stdout.is_empty() && !stdout.ends_with('\n') {
                "\n"
            } else {
                ""
            };
            format!("{stdout}{sep}{stderr}")
        })
    }

    /// `verifyRaw`.
    pub fn verify(&self, id: &str) -> Fallible<()> {
        let Some(expected) = self.expected_raw(id)? else {
            return Ok(());
        };
        let paths = self.paths(id);
        let actual =
            crate::raw_delta::evidence_hash(Path::new(&paths.stdout), Path::new(&paths.stderr))
                .map_err(err)?;
        if actual != expected {
            return Err(format!("RAW integrity mismatch for {id}"));
        }
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // Operations
    // -----------------------------------------------------------------------------------------

    /// `boundedRaw(session, requested, maxLines, store, source)`: text only.
    pub fn bounded_raw(&self, id: &str, max_lines: usize, source: &str) -> Fallible<String> {
        let raw = self.combined(id)?;
        let lines = split_lines(&raw);
        let shown = &lines[..lines.len().min(max_lines.max(1))];
        let truncated = lines.len() > shown.len();
        let mut text = shown.join("\n");
        if truncated {
            text.push_str(&format!(
                "\n[MANA RAW VIEW TRUNCATED | shown={} | total={} | use grep/around for targeted retrieval]",
                shown.len(),
                lines.len()
            ));
        }
        let selection = if truncated {
            Selection::Raw {
                stream: "combined".into(),
                ranges: vec![(0, shown.len())],
                text: Some(raw.clone()),
            }
        } else {
            Selection::Full
        };
        self.record(Some(id), "show", source, Some(&text), Some(&selection))?;
        Ok(text)
    }

    /// Match limit of one grep call: 200 per pattern, at most 1 000 (`grepLimit`).
    pub fn grep_limit(patterns: usize) -> usize {
        (200 * patterns.max(1)).min(1000)
    }

    /// `grepResult`.
    pub fn grep(&self, id: &str, pattern: &str, max: usize, source: &str) -> Fallible<String> {
        self.grep_many(id, &[pattern], max, source)
    }

    /// `grepResult` with several literal patterns: lines matching any of them, once each, in
    /// stored order, with their exact text. Callers pass [`grep_limit`] as `max`. Patterns that
    /// match nothing are named on a last line, so a miss is never silent.
    pub fn grep_many(
        &self,
        id: &str,
        patterns: &[&str],
        max: usize,
        source: &str,
    ) -> Fallible<String> {
        let raw = self.combined(id)?;
        let mut ranges = Vec::new();
        let mut matches = Vec::new();
        let mut hit = vec![false; patterns.len()];
        for (i, line) in split_lines(&raw).into_iter().enumerate() {
            let mut any = false;
            for (k, p) in patterns.iter().enumerate() {
                if line.contains(p) {
                    hit[k] = true;
                    any = true;
                }
            }
            if !any {
                continue;
            }
            if ranges.len() < max {
                ranges.push((i, i + 1));
            }
            matches.push(line);
        }
        let shown = &matches[..matches.len().min(max)];
        let mut text = shown.join("\n");
        if matches.len() > shown.len() {
            text.push_str(&format!(
                "\n[MANA MATCHES TRUNCATED | shown={} | total={}]",
                shown.len(),
                matches.len()
            ));
        }
        if patterns.len() > 1 {
            let missed: Vec<&str> = patterns
                .iter()
                .zip(&hit)
                .filter(|(_, h)| !**h)
                .map(|(p, _)| *p)
                .collect();
            if !missed.is_empty() {
                text.push_str(&format!("\n[MANA NO MATCH | {}]", missed.join(" | ")));
            }
        }
        let selection = Selection::Raw {
            stream: "combined".into(),
            ranges,
            text: Some(raw.clone()),
        };
        self.record(Some(id), "grep", source, Some(&text), Some(&selection))?;
        Ok(text)
    }

    /// `aroundResult`.
    pub fn around(&self, id: &str, pattern: &str, radius: f64, source: &str) -> Fallible<String> {
        let raw = self.combined(id)?;
        let lines = split_lines(&raw);
        let Some(index) = lines.iter().position(|l| l.contains(pattern)) else {
            return Err(format!("Pattern not found: {pattern}"));
        };
        let r = radius.clamp(1.0, 100.0);
        let lo = (index as f64 - r).max(0.0) as usize;
        let hi = ((index as f64 + r + 1.0) as usize).min(lines.len());
        let text = lines[lo..hi.max(lo)].join("\n");
        let selection = Selection::Raw {
            stream: "combined".into(),
            ranges: vec![(lo, (index as f64 + r + 1.0) as usize)],
            text: Some(raw.clone()),
        };
        self.record(Some(id), "around", source, Some(&text), Some(&selection))?;
        Ok(text)
    }

    /// `readResultPage`.
    pub fn page(
        &self,
        requested: &str,
        stream: &str,
        offset: f64,
        budget: f64,
    ) -> Fallible<JsValue> {
        let id = self.resolve(requested)?;
        validate_window(offset, budget)?;
        let (o, e) = self.raw(&id, Some(stream))?;
        let data = if stream == "stdout" { o } else { e };
        let size = data.len();
        let offset_u = offset as usize;
        if offset_u > size {
            return Err("Offset exceeds stream size".into());
        }
        let first = data[..offset_u].iter().filter(|&&b| b == b'\n').count();
        let end = (offset_u + budget as usize + 1).min(size);
        let (next, text) = format_page(&data[offset_u..end], size, offset_u, budget as usize)?;
        let page = JsValue::Object(vec![
            ("result".into(), s(&id)),
            ("stream".into(), s(stream)),
            ("offset".into(), JsValue::Number(offset)),
            (
                "nextOffset".into(),
                next.map_or(JsValue::Null, |n| JsValue::Number(n as f64)),
            ),
            ("size".into(), JsValue::Number(size as f64)),
            ("text".into(), s(&text)),
        ]);
        let n = if text.is_empty() {
            0
        } else {
            text.split('\n').count() - usize::from(text.ends_with('\n'))
        };
        let json = js_json::stringify(&page, "");
        let selection = Selection::Raw {
            stream: stream.into(),
            ranges: if n > 0 {
                vec![(first, first + n)]
            } else {
                Vec::new()
            },
            text: None,
        };
        self.record(Some(&id), "page", "cli", Some(&json), Some(&selection))?;
        Ok(page)
    }

    /// `readReportPage`.
    pub fn report_page(&self, requested: &str, number: f64, offset: f64) -> Fallible<JsValue> {
        if !is_safe_integer(number) || number < 0.0 {
            return Err("Invalid report number".into());
        }
        let id = self.resolve(requested)?;
        let reduced = self.read_reduced(&id)?;
        let integrity = reduced.as_ref().and_then(|r| r.get("integrity"));
        let hash = if number == 0.0 {
            integrity.and_then(|i| get_str(i.get("indexHash")))
        } else {
            match integrity.and_then(|i| i.get("reportHashes")) {
                Some(JsValue::Array(h)) => {
                    h.get(number as usize - 1).and_then(|x| get_str(Some(x)))
                }
                _ => None,
            }
        }
        .filter(|h| !h.is_empty())
        .map(str::to_owned);
        let Some(hash) = hash else {
            return Err("Report unavailable for this result".into());
        };
        let name = if number == 0.0 {
            "index.json".to_owned()
        } else {
            format!("{number}.json")
        };
        let file = Path::new(&self.paths(&id).directory)
            .join("reports")
            .join(name);
        validate_window(offset, 8192.0)?;
        let bytes = fs::read(&file).map_err(err)?;
        if sha_hex(&bytes) != hash {
            return Err("Report integrity mismatch".into());
        }
        let size = bytes.len();
        let o = offset as usize;
        if o > size {
            return Err("Offset exceeds stream size".into());
        }
        let (next, text) = format_page(&bytes[o..(o + 8193).min(size)], size, o, 8192)?;
        let page = JsValue::Object(vec![
            ("result".into(), s(&id)),
            ("number".into(), JsValue::Number(number)),
            ("sha256".into(), s(&hash)),
            ("offset".into(), JsValue::Number(offset)),
            (
                "nextOffset".into(),
                next.map_or(JsValue::Null, |n| JsValue::Number(n as f64)),
            ),
            ("size".into(), JsValue::Number(size as f64)),
            ("text".into(), s(&text)),
        ]);
        self.record(
            Some(&id),
            "report",
            "cli",
            Some(&js_json::stringify(&page, "")),
            None,
        )?;
        Ok(page)
    }

    /// `readLineWindow`.
    pub fn line_window(
        &self,
        requested: &str,
        stream: &str,
        start: f64,
        count: f64,
    ) -> Fallible<JsValue> {
        if !is_safe_integer(start)
            || start < 1.0
            || !is_safe_integer(count)
            || !(1.0..=200.0).contains(&count)
        {
            return Err("Expected start >= 1 and 1..200 lines".into());
        }
        let id = self.resolve(requested)?;
        let (o, e) = self.raw(&id, Some(stream))?;
        let data = if stream == "stdout" { o } else { e };
        let (start, count) = (start as usize, count as usize);
        let limit = 16384usize;
        let mut body: Vec<u8> = Vec::new();
        let mut line = 1usize;
        let mut next_byte: Option<usize> = None;
        let mut i = 0usize;
        while i < data.len() {
            let newline = data[i..].iter().position(|&b| b == b'\n').map(|p| p + i);
            let end = newline.map_or(data.len(), |n| n + 1);
            if line >= start {
                let take = (end - i).min(limit - body.len());
                body.extend_from_slice(&data[i..i + take]);
                if take < end - i {
                    next_byte = Some(i + take);
                    break;
                }
            }
            if newline.is_some() {
                line += 1;
                if line >= start && line - start == count {
                    break;
                }
            }
            i = end;
        }
        if let Some(nb) = next_byte.as_mut() {
            while !body.is_empty() && std::str::from_utf8(&body).is_err() {
                body.pop();
                *nb -= 1;
            }
        }
        let text = String::from_utf8_lossy(&body).into_owned();
        let mut members = vec![
            ("stream".into(), s(stream)),
            ("start".into(), JsValue::Number(start as f64)),
            ("text".into(), s(&text)),
        ];
        if let Some(nb) = next_byte {
            members.push(("nextByte".into(), JsValue::Number(nb as f64)));
        }
        let result = JsValue::Object(members);
        let selection = Selection::Raw {
            stream: stream.into(),
            ranges: if body.is_empty() {
                Vec::new()
            } else {
                vec![(start - 1, (start + count - 1).min(line))]
            },
            text: None,
        };
        self.record(
            Some(&id),
            "page",
            "cli",
            Some(&js_json::stringify(&result, "")),
            Some(&selection),
        )?;
        Ok(result)
    }

    /// `readLineRanges`.
    pub fn line_ranges(&self, requested: &str, stream: &str, spec: &str) -> Fallible<JsValue> {
        let spec_ok = !spec.is_empty()
            && js_json::utf16_len(spec) <= 500
            && spec.split(',').all(|t| {
                let mut parts = t.splitn(2, '-');
                let a = parts.next().unwrap_or("");
                let b = parts.next();
                !a.is_empty()
                    && a.bytes().all(|c| c.is_ascii_digit())
                    && b.is_none_or(|b| !b.is_empty() && b.bytes().all(|c| c.is_ascii_digit()))
            });
        if !spec_ok {
            return Err("Expected comma-separated line ranges".into());
        }
        let mut ranges: Vec<(f64, f64, Vec<u8>, f64)> = spec
            .split(',')
            .map(|t| {
                let mut p = t.split('-').map(|x| x.parse::<f64>().unwrap_or(f64::NAN));
                let a = p.next().unwrap_or(f64::NAN);
                let b = p.next().unwrap_or(a);
                (a, b, Vec::new(), 0.0)
            })
            .collect();
        let mut last = 0.0;
        let mut count = 0.0;
        for r in &ranges {
            if !is_safe_integer(r.0) || !is_safe_integer(r.1) || r.0 <= last || r.1 < r.0 {
                return Err("Expected ordered disjoint positive ranges".into());
            }
            last = r.1;
            count += r.1 - r.0 + 1.0;
        }
        if ranges.len() > 32 || count > 200.0 {
            return Err("Grouped recall exceeds 32 ranges or 200 lines".into());
        }
        let id = self.resolve(requested)?;
        if self.expected_raw(&id)?.is_none() {
            return Err("Grouped recall requires verified RAW evidence".into());
        }
        let (o, e) = self.raw(&id, Some(stream))?;
        let data = if stream == "stdout" { o } else { e };
        let (mut row, mut cursor, mut bytes) = (1.0f64, 0usize, 0usize);
        let mut i = 0usize;
        while i < data.len() && cursor < ranges.len() {
            let newline = data[i..].iter().position(|&b| b == b'\n').map(|p| p + i);
            let end = newline.map_or(data.len(), |n| n + 1);
            let r = &mut ranges[cursor];
            if row >= r.0 {
                bytes += end - i;
                if bytes > 16384 {
                    return Err("Grouped recall exceeds 16 KiB; request a smaller window".into());
                }
                r.2.extend_from_slice(&data[i..end]);
                r.3 = row;
            }
            if newline.is_some() {
                row += 1.0;
                if row > r.1 {
                    cursor += 1;
                }
            }
            i = end;
        }
        if ranges.iter().any(|r| r.3 != r.1) {
            return Err("Requested range exceeds available lines".into());
        }
        let output = JsValue::Object(vec![
            ("stream".into(), s(stream)),
            (
                "ranges".into(),
                JsValue::Array(
                    ranges
                        .iter()
                        .map(|r| {
                            JsValue::Array(vec![
                                JsValue::Number(r.0),
                                s(&String::from_utf8_lossy(&r.2)),
                            ])
                        })
                        .collect(),
                ),
            ),
        ]);
        let selection = Selection::Raw {
            stream: stream.into(),
            ranges: ranges
                .iter()
                .map(|r| (r.0 as usize - 1, r.1 as usize))
                .collect(),
            text: None,
        };
        self.record(
            Some(&id),
            "page",
            "cli",
            Some(&js_json::stringify(&output, "")),
            Some(&selection),
        )?;
        Ok(output)
    }

    /// `previewEvidence`.
    pub fn preview(&self, requested: &str, stream: &str, age: f64) -> Fallible<String> {
        if !is_safe_integer(age) || age < 0.0 {
            return Err("Supply a nonnegative age in turns".into());
        }
        let id = self.resolve(requested)?;
        let paths = self.paths(&id);
        let file = if stream == "stdout" {
            &paths.stdout
        } else {
            &paths.stderr
        };
        if fs::metadata(file).map_err(err)?.len() > 512 * 1024 {
            return Ok(js_json::stringify(
                &self.page(&id, stream, 0.0, 8192.0)?,
                "",
            ));
        }
        let (o, e) = self.raw(&id, Some(stream))?;
        let raw = String::from_utf8_lossy(if stream == "stdout" { &o } else { &e }).into_owned();
        let mut text = raw.clone();
        if age >= 10.0
            && stream == "stdout"
            && !raw.is_empty()
            && fs::metadata(&paths.stderr).map_err(err)?.len() == 0
        {
            let meta = js_json::parse(&String::from_utf8_lossy(
                &fs::read(&paths.metadata).map_err(err)?,
            ))
            .map_err(|e| format!("{e:?}"))?;
            let reduced = self.read_reduced(&id)?;
            let clean = meta.get("exitCode") == Some(&JsValue::Number(0.0))
                && !truthy(meta.get("timedOut"))
                && !truthy(meta.get("signal"))
                && reduced
                    .as_ref()
                    .is_none_or(|r| get_str(r.get("status")) == Some("PASS"))
                && !reduced.as_ref().is_some_and(|r| truthy(r.get("integrity")))
                && !reduced.as_ref().is_some_and(
                    |r| matches!(r.get("diagnostics"), Some(JsValue::Array(d)) if !d.is_empty()),
                );
            if clean {
                let request = js_json::stringify(
                    &JsValue::Object(vec![
                        ("raw".into(), s(&raw)),
                        ("id".into(), s(&id)),
                        ("stream".into(), s(stream)),
                        ("age".into(), JsValue::Number(age)),
                    ]),
                    "",
                );
                // `renderObservation("age-preview", …)`: a renderer error throws in TypeScript.
                match crate::cascade::from_bytes(request.as_bytes()).map_err(|e| e.to_string())? {
                    serde_json::Value::String(p) => text = p,
                    _ => {}
                }
            }
        }
        self.record(Some(&id), "preview", "cli", Some(&text), None)?;
        Ok(text)
    }

    /// `showReduced(store, session, id, range)`: `Ok(None)` when there is no reduced result.
    pub fn show_reduced(&self, id: &str, range: Option<&str>) -> Fallible<Option<String>> {
        let Some(reduced) = self.read_reduced(id)? else {
            return Ok(None);
        };
        let delivery = reduced.get("delivery");
        let mut expected = delivery
            .and_then(|d| get_str(d.get("canonicalSha256")))
            .or_else(|| {
                delivery
                    .and_then(|d| d.get("span"))
                    .and_then(|sp| get_str(sp.get("expandedSha")))
            })
            .map(str::to_owned);
        let now = crate::runtime::now_ms();
        if expected.as_deref().is_none_or(str::is_empty) && range.is_some() {
            let (_, _, observations) = self.presentation_scope(now)?;
            expected = observations
                .iter()
                .find(|a| {
                    get_str(a.get("id")) == Some(id) && get_str(a.get("mode")) == Some("full")
                })
                .and_then(|a| get_str(a.get("textSha")).map(str::to_owned));
            if expected.is_none() {
                for a in observations
                    .iter()
                    .filter(|a| get_str(a.get("mode")) == Some("spans"))
                {
                    let other = self.read_reduced(get_str(a.get("id")).unwrap_or(""))?;
                    let found = other
                        .as_ref()
                        .and_then(|r| r.get("delivery"))
                        .and_then(|d| d.get("span"))
                        .and_then(|sp| match sp.get("dependencies") {
                            Some(JsValue::Array(d)) => d
                                .iter()
                                .find(|d| get_str(d.get("id")) == Some(id))
                                .and_then(|d| get_str(d.get("textSha")).map(str::to_owned)),
                            _ => None,
                        });
                    if found.is_some() {
                        expected = found;
                        break;
                    }
                }
            }
            if expected.as_deref().is_none_or(str::is_empty) {
                return Err("Canonical range has no verifiable receipt".into());
            }
        }
        let text = get_str(reduced.get("text")).unwrap_or("").to_owned();
        if let Some(e) = &expected {
            if !e.is_empty() && sha_hex(text.as_bytes()) != *e {
                return Err(format!("Canonical evidence integrity mismatch for {id}"));
            }
        }
        let Some(range) = range else {
            self.record(Some(id), "show", "cli", Some(&text), Some(&Selection::Full))?;
            if let Some(e) = expected.filter(|e| !e.is_empty()) {
                if delivery.and_then(|d| get_str(d.get("mode"))) == Some("full") {
                    let _ = Ledger::new(&self.home, &self.session).mark_recalled(
                        id,
                        &e,
                        &self.consumer,
                        crate::runtime::now_ms(),
                    );
                }
            }
            return Ok(Some(text));
        };
        let lines: Vec<&str> = text.split('\n').collect();
        let parsed = range.split_once('-').filter(|(a, b)| {
            [a, b].iter().all(|x| {
                !x.is_empty() && !x.starts_with('0') && x.bytes().all(|c| c.is_ascii_digit())
            })
        });
        let (first, last) = parsed
            .map(|(a, b)| {
                (
                    a.parse::<f64>().unwrap_or(f64::NAN),
                    b.parse::<f64>().unwrap_or(f64::NAN),
                )
            })
            .unwrap_or((f64::NAN, f64::NAN));
        if !is_safe_integer(first)
            || !is_safe_integer(last)
            || first > last
            || last > lines.len() as f64
        {
            return Err("Invalid canonical line range (expected first-last)".into());
        }
        let out = lines[first as usize - 1..last as usize].join("\n");
        self.record(
            Some(id),
            "show",
            "cli",
            Some(&out),
            Some(&Selection::Reduced(vec![(
                first as usize - 1,
                last as usize,
            )])),
        )?;
        Ok(Some(out))
    }
}

impl Store {
    /// `streams(store, session, ref)` of `delta.ts`: both streams within the 2 MiB delta limit,
    /// verified against the recorded RAW hash.
    fn delta_streams(&self, reference: &str) -> Fallible<(String, crate::raw_delta::Streams)> {
        let id = self.resolve(reference)?;
        let paths = self.paths(&id);
        let bytes =
            crate::raw_delta::delta_input(Path::new(&paths.stdout), Path::new(&paths.stderr))
                .map_err(err)?
                .ok_or_else(|| {
                    "Evidence exceeds the 2 MiB delta limit. Use result page.".to_owned()
                })?;
        if let Some(expected) = self.expected_raw(&id)? {
            if crate::raw_delta::buffer_hash(&bytes) != expected {
                return Err(format!("RAW integrity mismatch for {id}"));
            }
        }
        Ok((id, bytes))
    }

    /// `exportDelta(store, session, base, target)`.
    pub fn export_delta(&self, base: &str, target: &str) -> Fallible<String> {
        let (_, a) = self.delta_streams(base)?;
        let (b_id, b) = self.delta_streams(target)?;
        let text = crate::raw_delta::make_raw_delta(&a, &b).to_json();
        self.record(Some(&b_id), "delta", "cli", Some(&text), None)?;
        Ok(text)
    }

    /// `restoreEvidence(store, session, base, document)`, after the zod schema of `delta.ts`.
    pub fn restore(&self, base: &str, document: &JsValue) -> Fallible<String> {
        if !valid_delta(document) {
            let issues = delta_issues(document);
            if issues.is_empty() {
                return Err("Invalid delta document".into());
            }
            return Err(format!("{ZOD_MARKER}{}", crate::zod::error_text(&issues)));
        }
        let (a_id, a) = self.delta_streams(base)?;
        let restored = crate::raw_delta::restore_raw_delta(&a, document)?;
        let text = js_json::stringify(
            &JsValue::Object(vec![
                (
                    "stdout".into(),
                    s(&String::from_utf8_lossy(&restored.stdout)),
                ),
                (
                    "stderr".into(),
                    s(&String::from_utf8_lossy(&restored.stderr)),
                ),
            ]),
            "",
        );
        self.record(Some(&a_id), "restore", "cli", Some(&text), None)?;
        Ok(text)
    }

    /// `mana context pack <budget> <refs…>`: `(text, metrics JSON)`.
    pub fn pack(&self, budget: f64, refs: &[String]) -> Fallible<(String, String)> {
        let mut results = Vec::new();
        for reference in refs {
            let id = self.resolve(reference)?;
            let result = self
                .read_reduced(&id)?
                .filter(|r| get_str(r.get("resultId")) == Some(id.as_str()));
            let Some(result) = result else {
                return Err(format!("Reduced observation unavailable: {id}"));
            };
            results.push(result);
        }
        if results
            .iter()
            .any(|r| get_str(r.get("sessionId")) != Some(self.session.as_str()))
        {
            return Err("Observation belongs to another session".into());
        }
        let observations: Vec<crate::pack::Observation> = results
            .iter()
            .map(crate::pack::observation)
            .collect::<Option<_>>()
            .ok_or_else(|| "unsupported observation".to_owned())?;
        let ledger = Ledger::new(&self.home, &self.session);
        let packed = ledger
            .locked(|l| {
                let mut state = l.read()?;
                let history =
                    if get_str(state.get("presentationConsumer")) == Some(self.consumer.as_str()) {
                        state
                            .get("presentations")
                            .cloned()
                            .unwrap_or(JsValue::Object(Vec::new()))
                    } else {
                        JsValue::Object(Vec::new())
                    };
                let goal = get_str(state.get("goal")).unwrap_or("").to_owned();
                let pack = crate::pack::pack_observations(&observations, budget, &history, &goal)
                    .map_err(io::Error::other)?;
                state.set("presentationConsumer", Some(s(&self.consumer)));
                state.set("presentations", Some(pack.choices.clone()));
                l.write(&state)?;
                Ok(pack)
            })
            .map_err(err)?;
        self.record(Some(""), "pack", "cli", Some(&packed.text), None)?;
        Ok((packed.text, js_json::stringify(&packed.metrics, "")))
    }
}

/// The zod schema of `delta.ts`: version 1 (one optional splice per stream) or 2 (up to 64), base
/// and target SHA-256 in lower-case hex, no other member.
/// Marks an error whose text is a complete `ZodError` dump, printed as is.
const ZOD_MARKER: &str = "\u{0}zod\u{0}";
/// TypeScript's `usage()`: the usage text on stderr, exit code 2.
const USAGE_MARKER: &str = "\u{0}usage\u{0}";

/// A message already in TypeScript's exact wording (Node `fs` errors included).
const NODE_MARKER: &str = "\u{0}node\u{0}";
/// A complete first line of TypeScript's stack (`SyntaxError: …`), printed as is.
const RAW_MARKER: &str = "\u{0}raw\u{0}";

fn usage<T>() -> Fallible<T> {
    Err(USAGE_MARKER.into())
}

/// zod's issues for the delta schema of `src/core/retrieval/delta.ts`.
fn delta_issues(d: &JsValue) -> Vec<JsValue> {
    use crate::zod::{self, Seg};
    let JsValue::Object(members) = d else {
        return vec![zod::invalid_type("object", Some(d), &[])];
    };
    let version = match d.get("version") {
        Some(JsValue::Number(v)) if *v == 1.0 || *v == 2.0 => *v as u8,
        _ => {
            return vec![JsValue::Object(vec![
                (
                    "code".into(),
                    JsValue::String("invalid_union_discriminator".into()),
                ),
                (
                    "options".into(),
                    JsValue::Array(vec![JsValue::Number(1.0), JsValue::Number(2.0)]),
                ),
                (
                    "path".into(),
                    JsValue::Array(vec![JsValue::String("version".into())]),
                ),
                (
                    "message".into(),
                    JsValue::String("Invalid discriminator value. Expected 1 | 2".into()),
                ),
            ])]
        }
    };
    let mut out = Vec::new();
    for key in ["base", "target"] {
        match d.get(key) {
            Some(JsValue::String(text)) => {
                if text.len() != 64
                    || !text
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                {
                    out.push(zod::invalid_string("regex", &[Seg::Key(key)]));
                }
            }
            other => out.push(zod::invalid_type("string", other, &[Seg::Key(key)])),
        }
    }
    let splice = |v: &JsValue, at: &[Seg<'_>], out: &mut Vec<JsValue>| {
        let JsValue::Object(fields) = v else {
            out.push(zod::invalid_type("object", Some(v), at));
            return;
        };
        let sub = |k: &'static str| -> Vec<Seg<'_>> {
            let mut p: Vec<Seg<'_>> = at
                .iter()
                .map(|s| match s {
                    Seg::Key(k) => Seg::Key(k),
                    Seg::Index(i) => Seg::Index(*i),
                })
                .collect();
            p.push(Seg::Key(k));
            p
        };
        zod::count(v.get("at"), &sub("at"), out);
        zod::count(v.get("remove"), &sub("remove"), out);
        match v.get("insert") {
            Some(JsValue::String(_)) => {}
            other => out.push(zod::invalid_type("string", other, &sub("insert"))),
        }
        let extra = zod::extra_keys(fields, &["at", "remove", "insert"]);
        if !extra.is_empty() {
            out.push(zod::unrecognized(&extra, at));
        }
    };
    for key in ["stdout", "stderr"] {
        let Some(value) = d.get(key) else { continue };
        if version == 1 {
            splice(value, &[Seg::Key(key)], &mut out);
            continue;
        }
        match value {
            JsValue::Array(items) => {
                if items.len() > 64 {
                    out.push(zod::size("too_big", 64.0, "array", &[Seg::Key(key)]));
                }
                for (i, item) in items.iter().enumerate() {
                    splice(item, &[Seg::Key(key), Seg::Index(i)], &mut out);
                }
            }
            other => out.push(zod::invalid_type("array", Some(other), &[Seg::Key(key)])),
        }
    }
    let extra = zod::extra_keys(members, &["version", "base", "target", "stdout", "stderr"]);
    if !extra.is_empty() {
        out.push(zod::unrecognized(&extra, &[]));
    }
    out
}

fn valid_delta(d: &JsValue) -> bool {
    let JsValue::Object(members) = d else {
        return false;
    };
    let digest = |v: Option<&JsValue>| {
        get_str(v).is_some_and(|h| {
            h.len() == 64 && h.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        })
    };
    let int = |v: Option<&JsValue>| matches!(v, Some(JsValue::Number(n)) if n.fract() == 0.0 && *n >= 0.0 && n.is_finite());
    let splice = |v: &JsValue| match v {
        JsValue::Object(m) => {
            m.iter()
                .all(|(k, _)| matches!(k.as_str(), "at" | "remove" | "insert"))
                && int(v.get("at"))
                && int(v.get("remove"))
                && matches!(v.get("insert"), Some(JsValue::String(_)))
        }
        _ => false,
    };
    let version = match d.get("version") {
        Some(JsValue::Number(n)) if *n == 1.0 || *n == 2.0 => *n,
        _ => return false,
    };
    members.iter().all(|(k, v)| match k.as_str() {
        "version" => true,
        "base" | "target" => digest(Some(v)),
        "stdout" | "stderr" => {
            if version == 1.0 {
                splice(v)
            } else {
                matches!(v, JsValue::Array(list) if list.len() <= 64 && list.iter().all(splice))
            }
        }
        _ => false,
    }) && digest(d.get("base"))
        && digest(d.get("target"))
}

fn num(v: Option<&JsValue>) -> f64 {
    match v {
        Some(JsValue::Number(n)) => *n,
        _ => f64::NAN,
    }
}

fn truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) | Some(JsValue::Bool(false)) => false,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(x)) => !x.is_empty(),
        _ => true,
    }
}

/// `Number.isSafeInteger`.
pub fn is_safe_integer(n: f64) -> bool {
    n.is_finite() && n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0
}

fn validate_window(offset: f64, budget: f64) -> Fallible<()> {
    if !is_safe_integer(offset)
        || offset < 0.0
        || !(budget.is_finite() && budget.fract() == 0.0)
        || !(4.0..=65536.0).contains(&budget)
    {
        return Err("Expected a nonnegative byte offset and a budget of 4..65536 bytes".into());
    }
    Ok(())
}

/// `formatPage`: `(nextOffset, text)`.
fn format_page(
    bytes: &[u8],
    size: usize,
    offset: usize,
    budget: usize,
) -> Fallible<(Option<usize>, String)> {
    let read = bytes.len();
    if read > 0 && bytes[0] & 0xc0 == 0x80 {
        return Err("Offset is inside a UTF-8 character".into());
    }
    let mut end = read;
    if read > budget {
        end = budget;
        while end > 0 && bytes[end] & 0xc0 == 0x80 {
            end -= 1;
        }
        // Prefer a complete line when the break uses at least half the budget.
        if let Some(n) = bytes[..end].iter().rposition(|&b| b == b'\n') {
            if (n + 1) as f64 >= budget as f64 / 2.0 {
                end = n + 1;
            }
        }
    }
    let next = (offset + end < size).then_some(offset + end);
    Ok((next, String::from_utf8_lossy(&bytes[..end]).into_owned()))
}

/// `fs.utimes(dir, now, now)`, errors ignored.
fn touch_dir(dir: &Path) {
    let now = std::time::SystemTime::now();
    let times = fs::FileTimes::new().set_accessed(now).set_modified(now);
    #[cfg(windows)]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_WRITE_ATTRIBUTES on a directory handle (FILE_FLAG_BACKUP_SEMANTICS).
        fs::OpenOptions::new()
            .access_mode(0x0100)
            .custom_flags(0x0200_0000)
            .open(dir)
    };
    #[cfg(not(windows))]
    let file = fs::File::open(dir);
    if let Ok(f) = file {
        let _ = f.set_times(times);
    }
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

/// What the native CLI did with a retrieval command.
pub enum Outcome {
    /// Printed; process exit code.
    Exit(i32),
    /// Not handled (or TypeScript would throw): hand the request to the TypeScript launcher.
    Delegate,
}

fn js_num(text: Option<&String>, default: f64) -> f64 {
    text.map_or(default, |t| delivery::js_number(t))
}

/// `mana recall …`, `mana result show|page|grep|around|report|diagnostics …`, `mana debug raw …`.
pub fn run_cli(args: &[String]) -> Outcome {
    let Some((sub, rest)) = args.split_first() else {
        return Outcome::Delegate;
    };
    let Some(home) = crate::execute::mana_home() else {
        return Outcome::Delegate;
    };
    let Ok(cwd) = std::env::current_dir() else {
        return Outcome::Delegate;
    };
    let session = match crate::session::resolve_session_id(
        &cwd,
        Path::new(&home),
        crate::session::DEFAULT_IDLE_MS,
        &crate::session::SessionEnv::from_process(),
        &crate::runtime::now_ms,
    ) {
        Ok(s) => s,
        Err(_) => return Outcome::Delegate,
    };
    let store = Store::new(Path::new(&home), &session);
    if sub == "discover" || sub == "session" {
        // `mana discover|session codex|claude <transcript>`, after `resolveSessionId(cwd)`.
        let provider = rest.first().map_or("", String::as_str);
        return coverage_outcome(crate::coverage::analyze_json(
            provider,
            Path::new(rest.get(1).map_or("", String::as_str)),
        ));
    }
    if sub == "coverage" && rest.first().map(String::as_str) != Some("result") {
        let provider = rest.first().map_or("", String::as_str);
        return coverage_outcome(crate::coverage::analyze(
            provider,
            Path::new(rest.get(1).map_or("", String::as_str)),
        ));
    }
    if sub == "coverage" {
        if rest.get(1).is_none_or(|t| t.is_empty()) {
            return Outcome::Exit(crate::usage_exit());
        }
        return match store.inspect_integrity(&rest[1]) {
            Ok(report) => {
                let damaged = report.get("damaged") == Some(&JsValue::Bool(true));
                let text = js_json::stringify(&report, "");
                let ok = print(&format!("{text}\n"));
                Outcome::Exit(if !ok || damaged { 1 } else { 0 })
            }
            // Only the messages `inspectIntegrity` and `resolveResultId` throw verbatim.
            Err(e)
                if e.starts_with("Unknown or expired result ID: ")
                    || e.starts_with("Ambiguous result prefix: ")
                    || e == "No reduced result available" =>
            {
                thrown(&e)
            }
            Err(_) => Outcome::Delegate,
        };
    }
    if sub == "context"
        && rest.first().map(String::as_str) == Some("find")
        && rest.get(1).map(String::as_str) == Some("--sessions")
    {
        // Rust-only: search across sessions (memory across sessions and agents).
        let here = rest.get(2).map(String::as_str) == Some("--here");
        let query = rest[if here { 3 } else { 2 }..].join(" ");
        let root =
            here.then(|| crate::search::project_root(&std::env::current_dir().unwrap_or_default()));
        return match crate::search::find_across_sessions(&store, &query, root.as_deref(), "cli") {
            Ok(v) => Outcome::Exit(if print(&format!("{}\n", js_json::stringify(&v, ""))) {
                0
            } else {
                1
            }),
            Err(e) => thrown_search(e),
        };
    }
    if sub == "context" && rest.first().map(String::as_str) == Some("find") && rest.len() > 1 {
        return match crate::search::find_evidence(&store, &rest[1..].join(" "), "cli") {
            Ok(v) => Outcome::Exit(if print(&format!("{}\n", js_json::stringify(&v, ""))) {
                0
            } else {
                1
            }),
            Err(e) => thrown_search(e),
        };
    }
    if sub == "context" && rest.first().map(String::as_str) == Some("search") && rest.len() > 2 {
        use crate::search::Mode;
        let mode = match rest[2].as_str() {
            "--hybrid" => Mode::Hybrid,
            "--passages" => Mode::Passage,
            _ => Mode::Line,
        };
        let query = rest[if mode == Mode::Line { 2 } else { 3 }..].join(" ");
        return match crate::search::search_evidence(&store, &rest[1], &query, 10, "cli", mode) {
            Ok(v) => Outcome::Exit(if print(&format!("{}\n", js_json::stringify(&v, ""))) {
                0
            } else {
                1
            }),
            Err(e) => thrown_search(e),
        };
    }
    if sub == "context" && rest.first().map(String::as_str) == Some("pack") {
        let refs = &rest[rest.len().min(2)..];
        if refs.is_empty() || refs.len() > 32 {
            return Outcome::Exit(crate::usage_exit());
        }
        let budget = rest.get(1).map_or(f64::NAN, |b| delivery::js_number(b));
        return match store.pack(budget, refs) {
            Ok((text, metrics)) => {
                use io::Write;
                let ok = io::stdout()
                    .write_all(text.as_bytes())
                    .and_then(|()| io::stdout().flush())
                    .is_ok()
                    && io::stderr()
                        .write_all(format!("{metrics}\n").as_bytes())
                        .is_ok();
                Outcome::Exit(if ok { 0 } else { 1 })
            }
            Err(e) => thrown(&e),
        };
    }
    let result: Fallible<Option<String>> = match sub.as_str() {
        "recall" => recall(&store, rest),
        "result" => result_command(&store, rest),
        "debug" => debug(&store, rest),
        _ => Ok(None),
    };
    match result {
        Ok(Some(text)) => {
            use io::Write;
            let mut out = io::stdout().lock();
            if out
                .write_all(text.as_bytes())
                .and_then(|()| out.flush())
                .is_err()
            {
                return Outcome::Exit(1);
            }
            Outcome::Exit(0)
        }
        // Unrecognised forms: TypeScript may still resolve the ID before its usage check.
        Ok(None) => Outcome::Delegate,
        Err(e) => thrown(&e),
    }
}

/// A TypeScript `throw new Error(message)` reached on the same input. Messages whose exact Node
/// form is not reproduced (system errors carry Node's own wording and paths, schema errors are
/// zod dumps) stay delegated, so the TypeScript text remains the reference when it is present.
fn thrown(message: &str) -> Outcome {
    if message == USAGE_MARKER {
        return Outcome::Exit(crate::usage_exit());
    }
    if let Some(dump) = message.strip_prefix(ZOD_MARKER) {
        eprintln!("{}", crate::filters::redact(dump));
        return Outcome::Exit(1);
    }
    if let Some(line) = message.strip_prefix(RAW_MARKER) {
        eprintln!("{}", crate::filters::redact(line));
        return Outcome::Exit(1);
    }
    if let Some(exact) = message.strip_prefix(NODE_MARKER) {
        return Outcome::Exit(crate::error_exit(exact));
    }
    if message.starts_with("ENOENT")
        || message.starts_with("EACCES")
        || message.starts_with("EISDIR")
        || message.contains("No such file")
        || message.contains("os error")
        || message.starts_with('[')
        || message == "Invalid delta document"
    {
        return Outcome::Delegate;
    }
    Outcome::Exit(crate::error_exit(message))
}

fn coverage_outcome(result: Result<String, crate::coverage::Fail>) -> Outcome {
    use crate::coverage::Fail;
    match result {
        Ok(text) => Outcome::Exit(if print(&format!("{text}\n")) { 0 } else { 1 }),
        Err(Fail::Delegate) => Outcome::Delegate,
        Err(Fail::Error(message)) => Outcome::Exit(crate::error_exit(&message)),
        Err(Fail::Raw(line)) => {
            eprintln!("{}", crate::filters::redact(&line));
            Outcome::Exit(1)
        }
    }
}

fn thrown_search(e: crate::search::SearchError) -> Outcome {
    match e {
        crate::search::SearchError::Expired(m) | crate::search::SearchError::Fatal(m) => thrown(&m),
    }
}

fn line(text: String) -> Option<String> {
    Some(text + "\n")
}

fn recall(store: &Store, rest: &[String]) -> Fallible<Option<String>> {
    let Some(id) = rest.first().filter(|id| !id.is_empty()) else {
        return usage();
    };
    let stream = rest.get(1).map_or("stdout", String::as_str);
    let offset = rest.get(2).map_or("0", String::as_str);
    let budget = rest.get(3).map_or("8192", String::as_str);
    let channel = offset == "stdout" || offset == "stderr";
    if stream == "--preview" && channel && rest.len() == 4 {
        return Ok(Some(store.preview(
            id,
            offset,
            delivery::js_number(budget),
        )?));
    }
    if stream == "--grep" && rest.get(2).is_some_and(|p| !p.is_empty()) {
        let resolved = store.resolve(id)?;
        return Ok(line(store.grep(&resolved, &rest[2], 200, "cli")?));
    }
    if stream == "--ranges" && channel && rest.len() == 4 {
        return Ok(line(js_json::stringify(
            &store.line_ranges(id, offset, budget)?,
            "",
        )));
    }
    if stream == "--lines" && channel && rest.len() == 5 {
        let count = delivery::js_number(&rest[4]);
        return Ok(line(js_json::stringify(
            &store.line_window(id, offset, delivery::js_number(budget), count)?,
            "",
        )));
    }
    if stream == "stdout" || stream == "stderr" {
        return Ok(line(js_json::stringify(
            &store.page(
                id,
                stream,
                delivery::js_number(offset),
                delivery::js_number(budget),
            )?,
            "",
        )));
    }
    usage()
}

fn result_command(store: &Store, rest: &[String]) -> Fallible<Option<String>> {
    let (Some(operation), Some(requested)) = (
        rest.first().filter(|o| !o.is_empty()),
        rest.get(1).filter(|r| !r.is_empty()),
    ) else {
        return usage();
    };
    let pattern = rest.get(2);
    let lines_arg = rest.get(3);
    if (operation == "delta" || operation == "restore") && pattern.is_some_and(|p| !p.is_empty()) {
        let p = pattern.expect("checked");
        let text = if operation == "delta" {
            store.export_delta(requested, p)?
        } else {
            let text =
                crate::codec::read_local_checked(p, 16 * 1024 * 1024).map_err(|e| match e {
                    // Node's own wording, checked for its errno: printed natively.
                    Some(message) => format!("{NODE_MARKER}{message}"),
                    None => "os error: delegated".to_owned(),
                })?;
            let document = js_json::parse(&text).map_err(|_| {
                match crate::v8_json::printable_parse_error(&text) {
                    Some(message) => format!("{RAW_MARKER}SyntaxError: {message}"),
                    None => "os error: delegated".to_owned(),
                }
            })?;
            store.restore(requested, &document)?
        };
        return Ok(Some(text));
    }
    match operation.as_str() {
        "page" => {
            let Some(p) = pattern.filter(|p| *p == "stdout" || *p == "stderr") else {
                return usage();
            };
            Ok(line(js_json::stringify(
                &store.page(
                    requested,
                    p,
                    js_num(lines_arg, 0.0),
                    js_num(rest.get(4), 8192.0),
                )?,
                "",
            )))
        }
        "report" => {
            let id = store.resolve(requested)?;
            Ok(line(js_json::stringify(
                &store.report_page(&id, js_num(pattern, 0.0), js_num(lines_arg, 0.0))?,
                "",
            )))
        }
        "diagnostics" => {
            let id = store.resolve(requested)?;
            let offset = js_num(pattern, 0.0);
            if !is_safe_integer(offset) || offset < 0.0 {
                return usage();
            }
            store.verify(&id)?;
            let paths = store.paths(&id);
            let read = |p: &str| {
                fs::read(p)
                    .map(|b| String::from_utf8_lossy(&b).into_owned())
                    .map_err(err)
            };
            let (o, e) = (read(&paths.stdout)?, read(&paths.stderr)?);
            let scan = crate::signals::scan_signals(&o, &e, "", offset as usize, 24, |_, _, _| {});
            let text = js_json::stringify(
                &JsValue::Object(vec![
                    ("total".into(), JsValue::Number(scan.total as f64)),
                    (
                        "signals".into(),
                        JsValue::Array(scan.signals.iter().map(|x| s(x)).collect()),
                    ),
                    (
                        "relevant".into(),
                        JsValue::Array(scan.relevant.iter().map(|x| s(x)).collect()),
                    ),
                    ("clipped".into(), JsValue::Number(scan.clipped as f64)),
                    (
                        "nextOffset".into(),
                        scan.next_offset
                            .map_or(JsValue::Null, |n| JsValue::Number(n as f64)),
                    ),
                ]),
                "",
            );
            store.record(Some(&id), "diagnostics", "cli", Some(&text), None)?;
            Ok(line(text))
        }
        "show" => {
            let id = store.resolve(requested)?;
            if rest.len() > 3 {
                return usage();
            }
            match store.show_reduced(&id, pattern.map(String::as_str))? {
                Some(text) => Ok(line(text)),
                None if pattern.is_some() => Err("No canonical range for this result".into()),
                None => Ok(line(store.bounded_raw(&id, 500, "cli")?)),
            }
        }
        "grep" => {
            let id = store.resolve(requested)?;
            // `mana result grep <id> <pattern> [pattern...]`: any of the literals, one call.
            let patterns: Vec<&str> = rest.iter().skip(2).map(String::as_str).collect();
            if patterns.is_empty() || patterns.len() > 20 || patterns.iter().any(|p| p.is_empty()) {
                return usage();
            }
            let max = Store::grep_limit(patterns.len());
            Ok(line(store.grep_many(&id, &patterns, max, "cli")?))
        }
        "around" => {
            let id = store.resolve(requested)?;
            let Some(p) = pattern.filter(|p| !p.is_empty()) else {
                return usage();
            };
            // `Math.min(Math.max(Number(x), 1), 100)`: NaN and fractional radii stay with
            // TypeScript (their ranges are recorded as fractions).
            let requested_radius = js_num(lines_arg, 20.0);
            if requested_radius.is_nan() || requested_radius.fract() != 0.0 {
                return Ok(None);
            }
            let radius = requested_radius.clamp(1.0, 100.0);
            Ok(line(store.around(&id, p, radius, "cli")?))
        }
        _ => {
            store.resolve(requested)?;
            usage()
        }
    }
}

fn debug(store: &Store, rest: &[String]) -> Fallible<Option<String>> {
    let (Some(op), Some(requested)) = (rest.first(), rest.get(1).filter(|r| !r.is_empty())) else {
        return usage();
    };
    if op != "raw" {
        return usage();
    }
    let id = store.resolve(requested)?;
    let raw = store.combined(&id)?;
    let Some(max) = rest.get(2).filter(|m| !m.is_empty()) else {
        store.record(Some(&id), "raw", "cli", Some(&raw), Some(&Selection::Full))?;
        return Ok(Some(raw));
    };
    let requested_limit = delivery::js_number(max);
    if requested_limit.is_nan() || requested_limit.fract() != 0.0 {
        return Ok(None);
    }
    let limit = requested_limit.max(1.0);
    let lines = split_lines(&raw);
    let text = lines[..lines.len().min(limit as usize)].join("\n");
    store.record(
        Some(&id),
        "raw",
        "cli",
        Some(&text),
        Some(&Selection::Raw {
            stream: "combined".into(),
            ranges: vec![(0, limit as usize)],
            text: Some(raw.clone()),
        }),
    )?;
    Ok(line(text))
}

/// Used by the parity contract only.
pub fn paths_for(home: &str, session: &str, id: &str) -> ResultPaths {
    result_paths(home, session, id)
}
