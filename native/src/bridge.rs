//! Mana Bridge (explicitly shared missions), native twin of `src/core/bridge/mission.ts` and of
//! the `ManaBridge` operations of `service.ts` that do not need the graph (R6 L5): `import` (JSON,
//! Markdown with YAML front matter, `~~~yaml` block, deltas), `export … json`, `diff`, `report`,
//! `verify`, `record` and `handoff`. `export … md` (exact `yaml.stringify` layout) and `context`
//! (graph, L7) still delegate. Zod validation is reproduced field by field; anything it would
//! reject, or any conflict TypeScript reports by throwing, delegates before a write.

use crate::js_json::{self, JsValue};
use sha2::{Digest, Sha256};
use std::path::Path;
use yaml_rust2::Yaml;

type R<T> = Option<T>;

thread_local! {
    /// The first line(s) TypeScript prints when it throws where a native step returned `None`.
    static THROWN: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// TypeScript throws `line` (its stack's first line, `Error: …`, `SyntaxError: …` or a zod
/// dump): record it and stop with `None`.
fn throw<T>(line: String) -> R<T> {
    THROWN.with(|t| *t.borrow_mut() = Some(line));
    None
}

/// `missionSession(cwd, id)`: `missionId.parse(id)` throws zod's dump for a non-UUID.
fn session_for(cwd: &Path, id: &str) -> R<String> {
    if !crate::session::is_uuid(id) {
        return throw(crate::zod_uuid_text().to_owned());
    }
    crate::session::mission_session(cwd, id).ok()
}

/// `ManaBridge.revision(id, version)`.
fn revision_of(home: &Path, cwd: &Path, id: &str, version: Option<f64>) -> R<JsValue> {
    let session = session_for(cwd, id)?;
    match revision(home, &session, version) {
        Some(doc) => Some(doc),
        // `history` itself unreadable: delegated; otherwise the version is missing.
        None if history(home, &session).is_none() => None,
        None => throw("Error: Mission or version unavailable in this project".into()),
    }
}

/// `readLocalText(file, max)` then `JSON.parse`, with their exact errors.
fn read_json(file: &str, max: u64) -> R<JsValue> {
    let text = match crate::codec::read_local_checked(file, max) {
        Ok(text) => text,
        Err(Some(message)) => return throw(format!("Error: {message}")),
        Err(None) => return None,
    };
    match js_json::parse(&text) {
        Ok(v) => Some(v),
        Err(_) => throw(format!(
            "SyntaxError: {}",
            crate::v8_json::printable_parse_error(&text)?
        )),
    }
}

fn zod_dump(issues: Vec<JsValue>) -> R<()> {
    if issues.is_empty() {
        return Some(());
    }
    throw(crate::zod::error_text(&issues))
}

const LIST_KEYS: [&str; 4] = ["decisions", "constraints", "acceptance", "instructions"];
const KINDS: [&str; 11] = [
    "objective",
    "decision",
    "hypothesis",
    "proposal",
    "task",
    "state",
    "file",
    "symbol",
    "test",
    "issue",
    "criterion",
];

fn s(v: &str) -> JsValue {
    JsValue::String(v.to_owned())
}

fn units(v: &str) -> usize {
    v.encode_utf16().count()
}

fn is_digest(v: &str) -> bool {
    v.len() == 64 && v.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9'))
}

/// `z.string().trim().min(1).max(n)`.
fn trimmed(v: Option<&JsValue>, max: usize) -> R<String> {
    match v {
        Some(JsValue::String(x)) => {
            let t = js_json::js_trim(x);
            (units(t) >= 1 && units(t) <= max).then(|| t.to_owned())
        }
        _ => None,
    }
}

fn object_keys_within(v: &JsValue, allowed: &[&str]) -> bool {
    match v {
        JsValue::Object(m) => m.iter().all(|(k, _)| allowed.contains(&k.as_str())),
        _ => false,
    }
}

fn list(v: Option<&JsValue>, min: usize) -> R<Vec<String>> {
    match v {
        Some(JsValue::Array(a)) if a.len() <= 128 && a.len() >= min => {
            a.iter().map(|x| trimmed(Some(x), 4096)).collect()
        }
        _ => None,
    }
}

fn int(v: Option<&JsValue>, min: f64) -> R<f64> {
    match v {
        Some(JsValue::Number(n)) if n.is_finite() && n.fract() == 0.0 && *n >= min => Some(*n),
        _ => None,
    }
}

/// zod `spec`, redacted like `parseMission`.
fn parse_spec(v: Option<&JsValue>) -> R<JsValue> {
    let v = v?;
    if !object_keys_within(
        v,
        &[
            "title",
            "objective",
            "decisions",
            "constraints",
            "acceptance",
            "instructions",
        ],
    ) {
        return None;
    }
    let red = |x: String| JsValue::String(crate::filters::redact(&x));
    let mut m = vec![
        ("title".to_owned(), red(trimmed(v.get("title"), 4096)?)),
        (
            "objective".to_owned(),
            red(trimmed(v.get("objective"), 12000)?),
        ),
    ];
    for k in LIST_KEYS {
        let items = list(v.get(k), usize::from(k == "acceptance"))?;
        m.push((
            k.to_owned(),
            JsValue::Array(items.into_iter().map(red).collect()),
        ));
    }
    Some(JsValue::Object(m))
}

fn proof_id(v: &str) -> bool {
    v.len() == 8
        && v.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

/// zod `events` (redacted text).
fn parse_events(v: Option<&JsValue>) -> R<Option<Vec<JsValue>>> {
    let list = match v {
        None => return Some(None),
        Some(JsValue::Array(a)) if a.len() <= 64 => a,
        _ => return None,
    };
    let mut out = Vec::new();
    for e in list {
        if !object_keys_within(e, &["kind", "text", "proof"]) {
            return None;
        }
        let kind = match e.get("kind") {
            Some(JsValue::String(k)) if KINDS.contains(&k.as_str()) => k.clone(),
            _ => return None,
        };
        let text = crate::filters::redact(&trimmed(e.get("text"), 512)?);
        let mut m = vec![("kind".to_owned(), s(&kind)), ("text".to_owned(), s(&text))];
        if let Some(p) = e.get("proof") {
            if !object_keys_within(p, &["result", "sha256"]) {
                return None;
            }
            let (Some(JsValue::String(r)), Some(JsValue::String(h))) =
                (p.get("result"), p.get("sha256"))
            else {
                return None;
            };
            if !proof_id(r) || !is_digest(h) {
                return None;
            }
            m.push((
                "proof".into(),
                JsValue::Object(vec![("result".into(), s(r)), ("sha256".into(), s(h))]),
            ));
        }
        out.push(JsValue::Object(m));
    }
    Some(Some(out))
}

/// `parseMission(input)`.
pub fn parse_mission(input: &JsValue) -> R<JsValue> {
    if !object_keys_within(
        input,
        &["schema", "id", "version", "parent", "spec", "events"],
    ) {
        return None;
    }
    if input.get("schema") != Some(&s("mana.mission.v1")) {
        return None;
    }
    let id = match input.get("id") {
        None => None,
        Some(JsValue::String(i)) if crate::session::is_uuid(i) => Some(i.clone()),
        _ => return None,
    };
    let version = match input.get("version") {
        None => 1.0,
        v => int(v, 1.0)?,
    };
    let parent = match input.get("parent") {
        None => None,
        Some(JsValue::String(p)) if is_digest(p) => Some(p.clone()),
        _ => return None,
    };
    let spec = parse_spec(input.get("spec"))?;
    let events = parse_events(input.get("events"))?;
    if version > 1.0 && (id.is_none() || parent.is_none()) {
        return None;
    }
    let mut m = vec![("schema".to_owned(), s("mana.mission.v1"))];
    if let Some(i) = &id {
        m.push(("id".into(), s(i)));
    }
    m.push(("version".into(), JsValue::Number(version)));
    if let Some(p) = parent {
        m.push(("parent".into(), s(&p)));
    }
    m.push(("spec".into(), spec));
    if id.is_none() {
        m.push(("id".into(), s(&crate::runtime::uuid_v4())));
    }
    if let Some(e) = events.filter(|e| !e.is_empty()) {
        m.push(("events".into(), JsValue::Array(e)));
    }
    Some(JsValue::Object(m))
}

/// `missionHash(doc)`.
pub fn mission_hash(d: &JsValue) -> String {
    let spec = d.get("spec").cloned().unwrap_or(JsValue::Null);
    let field = |k: &str| spec.get(k).cloned().unwrap_or(JsValue::Null);
    let mut parts = vec![
        d.get("id").cloned().unwrap_or(JsValue::Null),
        d.get("version").cloned().unwrap_or(JsValue::Null),
        d.get("parent").cloned().unwrap_or(JsValue::Null),
        field("title"),
        field("objective"),
    ];
    for k in LIST_KEYS {
        parts.push(field(k));
    }
    if let Some(JsValue::Array(e)) = d.get("events") {
        if !e.is_empty() {
            parts.push(JsValue::Array(e.clone()));
        }
    }
    format!(
        "{:x}",
        Sha256::digest(js_json::stringify(&JsValue::Array(parts), "").as_bytes())
    )
}

/// YAML (core schema) to the value `yaml.parse` returns; aliases refused.
fn yaml_to_js(y: &Yaml) -> R<JsValue> {
    Some(match y {
        Yaml::Null => JsValue::Null,
        Yaml::Boolean(b) => JsValue::Bool(*b),
        Yaml::Integer(i) => JsValue::Number(*i as f64),
        Yaml::Real(r) => JsValue::Number(crate::metadata_yaml::real_number(r)?),
        Yaml::String(x) => s(x),
        Yaml::Array(a) => JsValue::Array(a.iter().map(yaml_to_js).collect::<R<_>>()?),
        Yaml::Hash(h) => {
            let mut m = Vec::new();
            for (k, v) in h {
                let key = match k {
                    Yaml::String(x) => x.clone(),
                    Yaml::Integer(i) => js_json::number_to_string(*i as f64),
                    Yaml::Null => "null".into(),
                    Yaml::Boolean(b) => b.to_string(),
                    Yaml::Real(r) => {
                        crate::metadata_yaml::number_string(crate::metadata_yaml::real_number(r)?)
                    }
                    _ => return None,
                };
                m.push((key, yaml_to_js(v)?));
            }
            js_json::from_entries(m)
        }
        _ => return None,
    })
}

fn parse_yaml(text: &str) -> R<JsValue> {
    yaml_to_js(&crate::metadata_yaml::read_single(text)?)
}

fn yaml_error(text: &str) -> R<String> {
    match crate::metadata_yaml::read_single_checked(text) {
        Err(crate::metadata_yaml::ReadError::AliasDisabled) => {
            Some("ReferenceError: Alias resolution is disabled".into())
        }
        _ => None,
    }
}

/// Exact envelope of the oracle's fenced transfer form, after CRLF/BOM normalization.
/// A malformed envelope must not be confused with a YAML parse failure inside an envelope.
fn fenced_yaml(source: &str) -> R<&str> {
    let rest = source.strip_prefix("# Mana Bridge\n")?;
    let rest = rest.trim_start_matches(js_json::is_js_space);
    let rest = rest.strip_prefix("~~~yaml\n")?;
    rest.strip_suffix("\n~~~")
}

const HEADINGS: [(&str, &str); 6] = [
    ("title", "Titre"),
    ("objective", "Objectif"),
    ("decisions", "Décisions validées"),
    ("constraints", "Contraintes"),
    ("acceptance", "Critères d’acceptation"),
    ("instructions", "Instructions"),
];

/// `decodeTransfer(text)`.
pub fn decode_transfer(text: &str) -> R<JsValue> {
    if text.len() > 256 * 1024 {
        return None;
    }
    let normalized = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n");
    let source = js_json::js_trim(&normalized);
    if source.starts_with('{') {
        return js_json::parse(source).ok();
    }
    if let Some(rest) = source.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---\n# Mana Bridge\n") {
            let metadata = parse_yaml(&rest[..end])?;
            let body = &rest[end + "\n---\n# Mana Bridge\n".len()..];
            let mut fields: Vec<(String, Vec<String>)> = Vec::new();
            let mut active: Option<&str> = None;
            for line in body.split('\n') {
                if line.is_empty() {
                    continue;
                }
                if let Some(title) = line.strip_prefix("## ") {
                    let key = HEADINGS
                        .iter()
                        .find(|(_, t)| *t == title)
                        .map(|(k, _)| *k)?;
                    if fields.iter().any(|(k, _)| k == key) {
                        return None;
                    }
                    fields.push((key.to_owned(), vec![]));
                    active = Some(key);
                    continue;
                }
                let key = active?;
                let items = &mut fields.last_mut()?.1;
                if key == "title" || key == "objective" {
                    items.push(line.strip_prefix("> ")?.to_owned());
                } else if let Some(item) = line.strip_prefix("- ") {
                    items.push(item.to_owned());
                } else if line.starts_with("  ") && !items.is_empty() {
                    let last = items.last_mut()?;
                    last.push('\n');
                    last.push_str(&line[2..]);
                } else {
                    return None;
                }
            }
            let spec = JsValue::Object(
                fields
                    .into_iter()
                    .map(|(k, v)| {
                        let value = if k == "title" || k == "objective" {
                            s(&v.join("\n"))
                        } else {
                            JsValue::Array(v.into_iter().map(|x| s(&x)).collect())
                        };
                        (k, value)
                    })
                    .collect(),
            );
            let mut doc = match metadata {
                JsValue::Object(m) => JsValue::Object(m),
                JsValue::Null => JsValue::Object(vec![]),
                _ => return None,
            };
            doc.set("spec", spec);
            return Some(doc);
        }
    }
    parse_yaml(fenced_yaml(source)?)
}

fn spec_list(d: &JsValue, k: &str) -> Vec<JsValue> {
    match d.get("spec").and_then(|s| s.get(k)) {
        Some(JsValue::Array(a)) => a.clone(),
        _ => vec![],
    }
}

/// `missionDelta(base, target)`.
pub fn mission_delta(base: &JsValue, target: &JsValue) -> R<JsValue> {
    let num = |d: &JsValue| match d.get("version") {
        Some(JsValue::Number(n)) => *n,
        _ => f64::NAN,
    };
    if base.get("id") != target.get("id")
        || num(target) <= num(base)
        || target.get("parent").is_none()
    {
        return None;
    }
    let mut changes = Vec::new();
    for k in ["title", "objective"] {
        let a = base.get("spec").and_then(|s| s.get(k));
        let b = target.get("spec").and_then(|s| s.get(k));
        if a != b {
            changes.push((k.to_owned(), b.cloned().unwrap_or(JsValue::Null)));
        }
    }
    for k in LIST_KEYS {
        let (a, b) = (spec_list(base, k), spec_list(target, k));
        let mut start = 0;
        while start < a.len() && start < b.len() && a[start] == b[start] {
            start += 1;
        }
        if start == a.len() && start == b.len() {
            continue;
        }
        let mut suffix = 0;
        while suffix < a.len() - start
            && suffix < b.len() - start
            && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
        {
            suffix += 1;
        }
        changes.push((
            k.to_owned(),
            JsValue::Object(vec![
                ("at".into(), JsValue::Number(start as f64)),
                (
                    "remove".into(),
                    JsValue::Number((a.len() - start - suffix) as f64),
                ),
                (
                    "insert".into(),
                    JsValue::Array(b[start..b.len() - suffix].to_vec()),
                ),
            ]),
        ));
    }
    let mut m = vec![
        ("schema".to_owned(), s("mana.mission.delta.v1")),
        ("id".to_owned(), base.get("id")?.clone()),
        ("from".to_owned(), JsValue::Number(num(base))),
        ("to".to_owned(), JsValue::Number(num(target))),
        ("base".to_owned(), s(&mission_hash(base))),
    ];
    let ev = |d: &JsValue| d.get("events").map(|e| js_json::stringify(e, ""));
    if ev(base) != ev(target) {
        m.push((
            "events".into(),
            target
                .get("events")
                .cloned()
                .unwrap_or(JsValue::Array(vec![])),
        ));
    }
    m.push(("target".into(), s(&mission_hash(target))));
    m.push(("targetParent".into(), target.get("parent")?.clone()));
    m.push(("changes".into(), JsValue::Object(changes)));
    Some(JsValue::Object(m))
}

/// `applyDelta(base, input)`.
pub fn apply_delta(base: &JsValue, d: &JsValue) -> R<JsValue> {
    if !object_keys_within(
        d,
        &[
            "schema",
            "id",
            "from",
            "to",
            "base",
            "target",
            "targetParent",
            "events",
            "changes",
        ],
    ) || d.get("schema") != Some(&s("mana.mission.delta.v1"))
    {
        return None;
    }
    let id = match d.get("id") {
        Some(JsValue::String(i)) if crate::session::is_uuid(i) => i.clone(),
        _ => return None,
    };
    let (from, to) = (int(d.get("from"), 1.0)?, int(d.get("to"), 1.0)?);
    for k in ["base", "target", "targetParent"] {
        match d.get(k) {
            Some(JsValue::String(h)) if is_digest(h) => {}
            _ => return None,
        }
    }
    let events = parse_events(d.get("events"))?;
    let changes = d.get("changes")?;
    if !object_keys_within(
        changes,
        &[
            "title",
            "objective",
            "decisions",
            "constraints",
            "acceptance",
            "instructions",
        ],
    ) {
        return None;
    }
    if base.get("id") != Some(&s(&id))
        || base.get("version") != Some(&JsValue::Number(from))
        || to <= from
        || d.get("base") != Some(&s(&mission_hash(base)))
    {
        return None;
    }
    let mut spec = base.get("spec")?.clone();
    if let Some(t) = changes.get("title") {
        spec.set("title", s(&trimmed(Some(t), 4096)?));
    }
    if let Some(o) = changes.get("objective") {
        match o {
            JsValue::String(x) if !x.is_empty() && units(x) <= 12000 => {
                spec.set("objective", o.clone())
            }
            _ => return None,
        }
    }
    for k in LIST_KEYS {
        let Some(op) = changes.get(k) else { continue };
        if !object_keys_within(op, &["at", "remove", "insert"]) {
            return None;
        }
        let at = int(op.get("at"), 0.0)? as usize;
        let remove = int(op.get("remove"), 0.0)? as usize;
        let insert = list(op.get("insert"), 0)?;
        let mut items = spec_list(base, k);
        if at + remove > items.len() {
            return None;
        }
        items.splice(at..at + remove, insert.into_iter().map(|x| s(&x)));
        spec.set(k, JsValue::Array(items));
    }
    let mut doc = vec![
        ("schema".to_owned(), s("mana.mission.v1")),
        ("id".to_owned(), s(&id)),
        ("version".to_owned(), JsValue::Number(to)),
        ("parent".to_owned(), d.get("targetParent")?.clone()),
        ("spec".to_owned(), spec),
    ];
    match events
        .map(JsValue::Array)
        .or_else(|| base.get("events").cloned())
    {
        Some(e) => doc.push(("events".into(), e)),
        None => {}
    }
    let parsed = parse_mission(&JsValue::Object(doc))?;
    (Some(&s(&mission_hash(&parsed))) == d.get("target")).then_some(parsed)
}

/// Mission history in this project.
fn history(home: &Path, session: &str) -> R<Vec<JsValue>> {
    match crate::session_state::Ledger::new(home, session)
        .read()
        .ok()?
        .get("missions")
    {
        None | Some(JsValue::Null) => Some(vec![]),
        Some(JsValue::Array(a)) => Some(a.clone()),
        _ => None,
    }
}

fn revision(home: &Path, session: &str, version: Option<f64>) -> R<JsValue> {
    let h = history(home, session)?;
    match version {
        None => h.last().cloned(),
        Some(v) => h
            .into_iter()
            .find(|d| d.get("version") == Some(&JsValue::Number(v))),
    }
}

fn put(home: &Path, session: &str, doc: JsValue, expected: Option<&str>) -> R<JsValue> {
    let id = doc.get("id")?.clone();
    let (version, hash, created) = match crate::session_state::Ledger::new(home, session)
        .put_mission(doc, expected, mission_hash)
        .ok()?
    {
        Ok(stored) => stored,
        Err(message) => return throw(format!("Error: {message}")),
    };
    Some(JsValue::Object(vec![
        ("id".into(), id),
        ("version".into(), JsValue::Number(version)),
        ("hash".into(), s(&hash)),
        ("created".into(), JsValue::Bool(created)),
    ]))
}

fn file_sha(path: &str) -> R<String> {
    Some(format!("{:x}", Sha256::digest(std::fs::read(path).ok()?)))
}

/// `ManaBridge.report(id, requested, version)`.
fn report(
    home: &Path,
    cwd: &Path,
    id: &str,
    requested: &[String],
    version: Option<f64>,
) -> R<JsValue> {
    if requested.len() > 12 {
        return throw("Error: Specify at most 12 result references".into());
    }
    let doc = revision_of(home, cwd, id, version)?;
    let session = session_for(cwd, id)?;
    let store = crate::retrieval::Store::new(home, &session);
    let mut evidence = Vec::new();
    for reference in requested {
        let result = match store.resolve(reference) {
            Ok(result) => result,
            Err(e)
                if e.starts_with("Unknown or expired result ID: ")
                    || e.starts_with("Ambiguous result prefix: ") =>
            {
                return throw(format!("Error: {e}"))
            }
            Err(_) => return None,
        };
        let paths = store.paths(&result);
        let raw = std::fs::read(&paths.metadata).ok()?;
        let meta = js_json::parse(&String::from_utf8_lossy(&raw)).ok()?;
        let meta_cwd = match meta.get("cwd") {
            Some(JsValue::String(c)) => c.clone(),
            _ => return None,
        };
        if meta.get("sessionId") != Some(&s(&session))
            || meta.get("id") != Some(&s(&result))
            || crate::runtime::realpath(Path::new(&meta_cwd)).ok()?
                != crate::runtime::realpath(cwd).ok()?
        {
            return throw("Error: Result evidence outside mission".into());
        }
        let origin = if meta.get("captureOrigin") == Some(&s("client")) {
            "client-reported"
        } else {
            "mana-runner"
        };
        let mut e = vec![
            ("result".to_owned(), s(&result)),
            ("origin".to_owned(), s(origin)),
        ];
        for k in ["exitCode", "timedOut", "signal", "finishedAt"] {
            if let Some(v) = meta.get(k) {
                e.push((k.to_owned(), v.clone()));
            }
        }
        e.push((
            "metadataSha256".into(),
            s(&format!("{:x}", Sha256::digest(&raw))),
        ));
        e.push(("stdoutSha256".into(), s(&file_sha(&paths.stdout)?)));
        e.push(("stderrSha256".into(), s(&file_sha(&paths.stderr)?)));
        e.push(("source".into(), s(&format!("mana result show {result}"))));
        evidence.push(JsValue::Object(e));
    }
    Some(JsValue::Object(vec![
        ("id".into(), s(id)),
        ("version".into(), doc.get("version")?.clone()),
        ("title".into(), doc.get("spec")?.get("title")?.clone()),
        ("specSha256".into(), s(&mission_hash(&doc))),
        ("evidence".into(), JsValue::Array(evidence)),
        (
            "acceptance".into(),
            JsValue::Array(
                spec_list(&doc, "acceptance")
                    .into_iter()
                    .map(|c| {
                        JsValue::Object(vec![
                            ("criterion".into(), c),
                            ("status".into(), s("unassessed")),
                        ])
                    })
                    .collect(),
            ),
        ),
    ]))
}

/// `isDeepStrictEqual` on JSON values (object key order ignored).
fn deep_equal(a: &JsValue, b: &JsValue) -> bool {
    match (a, b) {
        (JsValue::Object(x), JsValue::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.iter().any(|(k2, v2)| k == k2 && deep_equal(v, v2)))
        }
        (JsValue::Array(x), JsValue::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(p, q)| deep_equal(p, q))
        }
        _ => a == b,
    }
}

fn print(text: &str) -> i32 {
    use std::io::Write;
    let mut out = std::io::stdout().lock();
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

/// Charge `text` as a `bridge` recall in the mission session, then print it.
fn emit(home: &Path, session: &str, text: &str) -> R<i32> {
    crate::retrieval::Store::new(home, session)
        .record(Some(""), "bridge", "cli", Some(text), None)
        .ok()?;
    Some(print(text))
}

fn one_line(text: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in text.chars() {
        if c == '\r' || c == '\n' {
            gap = true;
            continue;
        }
        if gap {
            out.push(' ');
            gap = false;
        }
        out.push(c);
    }
    if gap {
        out.push(' ');
    }
    js_json::js_trim(&out).to_owned()
}

fn word_set(text: &str) -> Vec<String> {
    let lower = text.to_lowercase();
    let re = regex::Regex::new(r"[\p{L}\p{N}]+").expect("static pattern");
    let mut out: Vec<String> = Vec::new();
    for m in re.find_iter(&lower) {
        if !out.iter().any(|w| w == m.as_str()) {
            out.push(m.as_str().to_owned());
        }
    }
    out
}

/// `handoffPack(bridge, doc, query, 600)`.
fn handoff(home: &Path, cwd: &Path, doc: &JsValue, query: &str) -> R<String> {
    let budget = crate::checkpoint::RESUME_PACK_BUDGET;
    if units(query) > 256 || js_json::js_trim(query).is_empty() {
        return throw(format!(
            "Error: Supply a query and a 192..{budget} token budget"
        ));
    }
    let wanted = word_set(query);
    let id = match doc.get("id") {
        Some(JsValue::String(i)) => i.clone(),
        _ => return None,
    };
    let text_of = |v: &JsValue| match v {
        JsValue::String(t) => t.clone(),
        _ => String::new(),
    };
    let mut items: Vec<(String, String, Option<(String, String)>, usize)> = Vec::new();
    if let Some(JsValue::Array(events)) = doc.get("events") {
        for (i, e) in events.iter().enumerate() {
            let proof = e.get("proof").map(|p| {
                (
                    text_of(p.get("result").unwrap_or(&JsValue::Null)),
                    text_of(p.get("sha256").unwrap_or(&JsValue::Null)),
                )
            });
            items.push((
                text_of(e.get("kind").unwrap_or(&JsValue::Null)),
                text_of(e.get("text").unwrap_or(&JsValue::Null)),
                proof,
                i + 1,
            ));
        }
    }
    for (kind, key) in [
        ("decision", "decisions"),
        ("criterion", "acceptance"),
        ("task", "instructions"),
    ] {
        for t in spec_list(doc, key) {
            items.push((kind.to_owned(), text_of(&t), None, 0));
        }
    }
    let mut ranked: Vec<(usize, &(String, String, Option<(String, String)>, usize))> = items
        .iter()
        .map(|e| {
            let words = word_set(&format!("{} {}", e.0, e.1));
            (wanted.iter().filter(|w| words.contains(w)).count(), e)
        })
        .filter(|(score, _)| *score > 0)
        .collect();
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then(b.1 .3.cmp(&a.1 .3)));
    let version = js_json::number_to_string(match doc.get("version") {
        Some(JsValue::Number(n)) => *n,
        _ => return None,
    });
    let header = format!(
        "Mission {id} v{version} base {} | {} matches | full: mana bridge export <id> json | status = evidence integrity, not claim validation",
        mission_hash(doc),
        ranked.len()
    );
    let spec = doc.get("spec")?;
    let mut mandatory = vec![
        header,
        one_line(&format!("Objective: {}", text_of(spec.get("objective")?))),
    ];
    for c in spec_list(doc, "constraints") {
        mandatory.push(one_line(&format!("Constraint: {}", text_of(&c))));
    }
    let mut packed = crate::checkpoint::within_budget(&mandatory, budget).ok()?;
    if packed.split('\n').count() != mandatory.len() + 3 {
        return throw(format!(
            "Error: Mission objective and constraints exceed the {budget}-token handoff budget; use mana bridge export {id} json"
        ));
    }
    let mut lines = mandatory;
    let mut included = 0;
    for (_, e) in ranked {
        if included >= 8 {
            break;
        }
        let status = match &e.2 {
            None => "declared",
            Some((result, sha)) => match {
                // An unavailable proof is a status here, not a failure.
                let r = report(home, cwd, &id, &[result.clone()], None);
                THROWN.with(|t| t.borrow_mut().take());
                r
            }
            .and_then(|r| match r.get("evidence") {
                Some(JsValue::Array(list)) => list.first().cloned(),
                _ => None,
            }) {
                Some(first) => {
                    if &format!(
                        "{:x}",
                        Sha256::digest(js_json::stringify(&first, "").as_bytes())
                    ) == sha
                    {
                        "evidence unchanged"
                    } else {
                        "evidence changed"
                    }
                }
                None => "evidence unavailable",
            },
        };
        let proof =
            e.2.as_ref()
                .map_or(String::new(), |(r, _)| format!("; {r}"));
        let line = one_line(&format!("[{}; {status}{proof}] {}", e.0, e.1));
        let mut next = lines.clone();
        next.push(line.clone());
        let candidate = crate::checkpoint::within_budget(&next, budget).ok()?;
        if candidate != packed {
            lines.push(line);
            packed = candidate;
            included += 1;
        }
    }
    Some(packed)
}

/// What `decodeTransfer(text)` throws when [`decode_transfer`] refused `text`.
fn transfer_error(text: &str) -> R<String> {
    if text.len() > 256 * 1024 {
        return Some("Error: Mission transfer exceeds 256 KiB".into());
    }
    let normalized = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n");
    let source = js_json::js_trim(&normalized);
    if source.starts_with('{') {
        return crate::v8_json::printable_parse_error(source).map(|m| format!("SyntaxError: {m}"));
    }
    if let Some(rest) = source.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---\n# Mana Bridge\n") {
            // The YAML front matter is parsed first, before Markdown headings.
            if parse_yaml(&rest[..end]).is_none() {
                return yaml_error(&rest[..end]);
            }
            let body = &rest[end + "\n---\n# Mana Bridge\n".len()..];
            let mut seen: Vec<&str> = Vec::new();
            let mut active: Option<&str> = None;
            let mut items = 0usize;
            for line in body.split('\n') {
                if line.is_empty() {
                    continue;
                }
                if let Some(title) = line.strip_prefix("## ") {
                    match HEADINGS.iter().find(|(_, t)| *t == title).map(|(k, _)| *k) {
                        Some(key) if !seen.contains(&key) => {
                            seen.push(key);
                            active = Some(key);
                            items = 0;
                            continue;
                        }
                        _ => return Some("Error: Unknown or duplicate mission heading".into()),
                    }
                }
                let Some(key) = active else {
                    return Some("Error: Expected a mission heading".into());
                };
                if key == "title" || key == "objective" {
                    if !line.starts_with("> ") {
                        return Some("Error: Expected a Markdown block quote".into());
                    }
                    items += 1;
                } else if line.starts_with("- ") {
                    items += 1;
                } else if !(line.starts_with("  ") && items > 0) {
                    return Some("Error: Expected a Markdown list item".into());
                }
            }
            // A well-formed template that the native decoder still refused: not modelled.
            return None;
        }
    }
    if let Some(yaml) = fenced_yaml(source) {
        return yaml_error(yaml);
    }
    Some("Error: Expected a JSON mission or the structured Mana Bridge Markdown template".into())
}

/// What `applyDelta(base, input)` throws when [`apply_delta`] refused it.
fn delta_error(base: &JsValue, d: &JsValue) -> R<String> {
    let issues = crate::zod_schema::issues(&crate::zod_schema::mission_delta(), Some(d));
    if !issues.is_empty() {
        return Some(crate::zod::error_text(&issues));
    }
    let num = |v: Option<&JsValue>| match v {
        Some(JsValue::Number(n)) => Some(*n),
        _ => None,
    };
    let (from, to) = (num(d.get("from"))?, num(d.get("to"))?);
    if base.get("id") != d.get("id")
        || base.get("version") != Some(&JsValue::Number(from))
        || to <= from
        || d.get("base") != Some(&s(&mission_hash(base)))
    {
        return Some("Error: Mission base mismatch".into());
    }
    let changes = d.get("changes")?;
    let mut lengths = Vec::new();
    for k in LIST_KEYS {
        let mut len = spec_list(base, k).len();
        if let Some(op) = changes.get(k) {
            let (at, remove) = (num(op.get("at"))?, num(op.get("remove"))?);
            if at + remove > len as f64 {
                return Some("Error: Invalid list edit".into());
            }
            let insert = match op.get("insert") {
                Some(JsValue::Array(items)) => items.len(),
                _ => return None,
            };
            len = len - remove as usize + insert;
        }
        lengths.push((k, len));
    }
    // `parseMission` of the rebuilt document: only list bounds can fail after the delta schema.
    let mut list_issues = Vec::new();
    for (k, len) in lengths {
        if len > 128 {
            let mut issue = crate::zod::size("too_big", 128.0, "array", &[]);
            issue.set("path", JsValue::Array(vec![s("spec"), s(k)]));
            list_issues.push(issue);
        } else if k == "acceptance" && len < 1 {
            let mut issue = crate::zod::size("too_small", 1.0, "array", &[]);
            issue.set("path", JsValue::Array(vec![s("spec"), s(k)]));
            list_issues.push(issue);
        }
    }
    if !list_issues.is_empty() {
        return Some(crate::zod::error_text(&list_issues));
    }
    Some("Error: Mission target hash mismatch".into())
}

/// `mana bridge import|export … json|diff|report|verify|record|handoff`: the exit code when
/// answered natively, errors TypeScript throws included; `None` to delegate.
pub fn run_cli(args: &[String]) -> R<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "bridge" {
        return None;
    }
    // `if (!id) usage()`.
    if rest.get(1).is_none_or(|id| id.is_empty()) {
        return Some(crate::usage_exit());
    }
    THROWN.with(|t| t.borrow_mut().take());
    match run_operation(rest) {
        Some(code) => Some(code),
        None => {
            let line = THROWN.with(|t| t.borrow_mut().take())?;
            eprintln!("{}", crate::filters::redact(&line));
            Some(1)
        }
    }
}

fn run_operation(rest: &[String]) -> R<i32> {
    let operation = rest.first().map(String::as_str)?;
    let id = rest.get(1).filter(|i| !i.is_empty())?;
    let arg = rest.get(2).filter(|a| !a.is_empty());
    let version = rest.get(3);
    let home = std::path::PathBuf::from(crate::execute::mana_home()?);
    let cwd = std::env::current_dir().ok()?;
    match operation {
        "import" => {
            let text = match crate::codec::read_local_checked(id, 256 * 1024) {
                Ok(text) => text,
                Err(Some(message)) => return throw(format!("Error: {message}")),
                Err(None) => return None,
            };
            let input = match decode_transfer(&text) {
                Some(input) => input,
                None => return throw(transfer_error(&text)?),
            };
            let out = if matches!(input, JsValue::Object(_))
                && input.get("schema") == Some(&s("mana.mission.delta.v1"))
            {
                // `missionId.parse(transfer.id)`.
                zod_dump(crate::zod_schema::issues(
                    &crate::zod_schema::Schema::Str(vec![crate::zod_schema::Check::Uuid]),
                    input.get("id"),
                ))?;
                let mission = match input.get("id") {
                    Some(JsValue::String(m)) => m.clone(),
                    _ => return None,
                };
                let session = crate::session::mission_session(&cwd, &mission).ok()?;
                let from = input.get("from").cloned();
                let Some(base) = history(&home, &session)?
                    .into_iter()
                    .find(|d| d.get("version") == from.as_ref())
                else {
                    return throw(
                        "Error: Requested mission base is unavailable in this project".into(),
                    );
                };
                let doc = match apply_delta(&base, &input) {
                    Some(doc) => doc,
                    None => return throw(delta_error(&base, &input)?),
                };
                let expected = match input.get("base") {
                    Some(JsValue::String(b)) => b.clone(),
                    _ => return None,
                };
                put(&home, &session, doc, Some(&expected))?
            } else {
                zod_dump(crate::zod_schema::issues(
                    &crate::zod_schema::mission_document(),
                    Some(&input),
                ))?;
                let later = match input.get("version") {
                    Some(JsValue::Number(v)) => *v > 1.0,
                    _ => false,
                };
                if later && (input.get("id").is_none() || input.get("parent").is_none()) {
                    return throw(
                        "Error: A later revision requires its mission ID and parent hash".into(),
                    );
                }
                let doc = parse_mission(&input)?;
                let mission = match doc.get("id") {
                    Some(JsValue::String(m)) => m.clone(),
                    _ => return None,
                };
                let session = crate::session::mission_session(&cwd, &mission).ok()?;
                put(&home, &session, doc, None)?
            };
            Some(print(&format!("{}\n", js_json::stringify(&out, ""))))
        }
        "export" if matches!(arg.map(String::as_str), Some("json" | "md")) => {
            let v = match version {
                Some(v) => Some(crate::delivery::js_number(v)),
                None => None,
            };
            let doc = revision_of(&home, &cwd, id, v)?;
            let session = session_for(&cwd, id)?;
            let payload = if arg.map(String::as_str) == Some("md") {
                crate::bridge_markdown::serialize(&doc)?
            } else {
                format!("{}\n", js_json::stringify(&doc, "  "))
            };
            emit(&home, &session, &payload)
        }
        "context" if arg.is_some() => {
            let doc = revision_of(&home, &cwd, id, None)?;
            let session = session_for(&cwd, id)?;
            let query = rest[2..].join(" ");
            if crate::js_json::js_trim(&query).is_empty() || units(&query) > 256 {
                return throw("Error: Supply 1..256 characters for context search".into());
            }
            let graph = match crate::graph_workspace::mission_query(&cwd, &home, &query, 6.0) {
                Ok(g) => g,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    JsValue::Object(vec![("status".into(), s("index_missing"))])
                }
                Err(_) => return None,
            };
            let state = crate::session_state::Ledger::new(&home, &session)
                .read()
                .ok()?;
            let mut memory = JsValue::Object(vec![]);
            for k in ["goal", "lastBuild"] {
                if let Some(v) = state.get(k) {
                    memory.set(k, v.clone());
                }
            }
            if matches!(state.get("checkpoint"), Some(JsValue::Object(_))) {
                let resumed = crate::checkpoint::resume(&home, &session, &cwd).ok()?;
                if let Some(at) = resumed.get("checkpoint").and_then(|c| c.get("createdAt")) {
                    memory.set("checkpointAt", at.clone());
                }
                if let Some(v) = resumed.get("stale") {
                    memory.set("stale", v.clone());
                }
                if let Some(v) = resumed.get("unavailableEvidence") {
                    memory.set("unavailableEvidence", v.clone());
                }
            }
            let JsValue::Object(fields) = doc.get("spec")? else {
                return None;
            };
            let lower = query.to_lowercase();
            let mut matches = Vec::new();
            for (field, values) in fields {
                let items: Vec<&JsValue> = match values {
                    JsValue::Array(a) => a.iter().collect(),
                    v => vec![v],
                };
                for v in items {
                    if let JsValue::String(value) = v {
                        if value.to_lowercase().contains(&lower) {
                            matches.push(JsValue::Object(vec![
                                ("field".into(), s(field)),
                                ("value".into(), s(value)),
                            ]));
                        }
                    }
                }
            }
            let omitted = matches.len().saturating_sub(8);
            matches.truncate(8);
            let result = JsValue::Object(vec![
                ("id".into(), s(id)),
                ("version".into(), doc.get("version")?.clone()),
                ("matches".into(), JsValue::Array(matches)),
                ("omitted".into(), JsValue::Number(omitted as f64)),
                ("graph".into(), graph),
                ("memory".into(), memory),
            ]);
            emit(
                &home,
                &session,
                &format!("{}\n", js_json::stringify(&result, "")),
            )
        }
        "diff" if arg.is_some() => {
            let base = revision_of(&home, &cwd, id, Some(crate::delivery::js_number(arg?)))?;
            let target = revision_of(
                &home,
                &cwd,
                id,
                version.map(|v| crate::delivery::js_number(v)),
            )?;
            let session = session_for(&cwd, id)?;
            let payload = format!(
                "{}\n",
                js_json::stringify(&mission_delta(&base, &target)?, "")
            );
            let full = format!("{}\n", js_json::stringify(&target, "  "));
            let (f, d) = (crate::tokens(&full) as f64, crate::tokens(&payload) as f64);
            let code = emit(&home, &session, &payload)?;
            let metrics = JsValue::Object(vec![
                ("encoding".into(), s("o200k_base")),
                ("fullTokens".into(), JsValue::Number(f)),
                ("deltaTokens".into(), JsValue::Number(d)),
                ("savedTokens".into(), JsValue::Number(f - d)),
            ]);
            eprintln!("{}", js_json::stringify(&metrics, ""));
            Some(code)
        }
        "handoff" if arg.is_some() => {
            let doc = revision_of(&home, &cwd, id, None)?;
            let session = session_for(&cwd, id)?;
            let pack = handoff(&home, &cwd, &doc, &rest[2..].join(" "))?;
            emit(&home, &session, &format!("{pack}\n"))
        }
        "report" => {
            let r = report(&home, &cwd, id, &rest[2..], None)?;
            let session = session_for(&cwd, id)?;
            emit(
                &home,
                &session,
                &format!("{}\n", js_json::stringify(&r, "")),
            )
        }
        "verify" if arg.is_some() => {
            let input = read_json(arg?, 256 * 1024)?;
            let falsy = match &input {
                JsValue::Null => true,
                JsValue::Bool(b) => !b,
                JsValue::Number(_) | JsValue::String(_) => true,
                JsValue::Array(_) | JsValue::Object(_) => false,
            };
            if falsy {
                return throw("Error: Invalid report".into());
            }
            let invalid_refs = || throw::<Vec<String>>("Error: Invalid report references".into());
            if input.get("id") != Some(&s(id)) {
                invalid_refs();
                return None;
            }
            let Some(v) = int(input.get("version"), f64::NEG_INFINITY)
                .filter(|v| v.abs() <= 9007199254740991.0)
            else {
                invalid_refs();
                return None;
            };
            let refs: Vec<String> = match input.get("evidence") {
                Some(JsValue::Array(e)) if e.len() <= 12 => e
                    .iter()
                    .map(|x| match x.get("result") {
                        Some(JsValue::String(r))
                            if r.len() == 8
                                && (r.bytes().all(|b| matches!(b, b'A'..=b'Z' | b'2'..=b'9'))
                                    || r.bytes()
                                        .all(|b| matches!(b, b'A'..=b'F' | b'0'..=b'9'))) =>
                        {
                            Some(r.clone())
                        }
                        _ => None,
                    })
                    .collect::<R<Vec<String>>>(),
                _ => None,
            }
            .map_or_else(|| invalid_refs(), Some)?;
            let expected = report(&home, &cwd, id, &refs, Some(v))?;
            if !deep_equal(&expected, &input) {
                return throw("Error: Report does not match local evidence".into());
            }
            let out = JsValue::Object(vec![
                ("id".into(), s(id)),
                ("version".into(), JsValue::Number(v)),
                (
                    "verifiedEvidence".into(),
                    JsValue::Number(refs.len() as f64),
                ),
                ("specSha256".into(), expected.get("specSha256")?.clone()),
            ]);
            Some(print(&format!("{}\n", js_json::stringify(&out, ""))))
        }
        "record" if arg.is_some() && version.is_some() && rest.len() == 4 => {
            let base = arg?;
            let request = read_json(version?, 8192)?;
            // `bridge.record`: the latest revision and its hash, then `parseEventRequest`.
            let doc = revision_of(&home, &cwd, id, None)?;
            if &mission_hash(&doc) != base {
                return throw("Error: Mission conflict: reload the latest revision".into());
            }
            zod_dump(crate::zod_schema::issues(
                &crate::zod_schema::event_request(),
                Some(&request),
            ))?;
            if !object_keys_within(&request, &["kind", "text", "result"]) {
                return None;
            }
            let kind = match request.get("kind") {
                Some(JsValue::String(k)) if KINDS.contains(&k.as_str()) => k.clone(),
                _ => return None,
            };
            let text = trimmed(request.get("text"), 512)?;
            let result = match request.get("result") {
                None => None,
                Some(JsValue::String(r)) if proof_id(r) => Some(r.clone()),
                _ => return None,
            };
            let session = session_for(&cwd, id)?;
            let mut event = vec![("kind".to_owned(), s(&kind)), ("text".to_owned(), s(&text))];
            if let Some(r) = result {
                // `pinnedEvidence`: the report's errors, or no evidence at all.
                let rep = report(&home, &cwd, id, &[r], None)?;
                let first = match rep.get("evidence") {
                    Some(JsValue::Array(e)) => match e.first() {
                        Some(first) => first.clone(),
                        None => return throw("Error: Mission evidence unavailable".into()),
                    },
                    _ => return None,
                };
                let sha = format!(
                    "{:x}",
                    Sha256::digest(js_json::stringify(&first, "").as_bytes())
                );
                event.push((
                    "proof".into(),
                    JsValue::Object(vec![
                        ("result".into(), first.get("result")?.clone()),
                        ("sha256".into(), s(&sha)),
                    ]),
                ));
            }
            let mut events = match doc.get("events") {
                Some(JsValue::Array(e)) => e.clone(),
                _ => vec![],
            };
            events.push(JsValue::Object(event));
            let mut next = doc.clone();
            let version = match doc.get("version") {
                Some(JsValue::Number(n)) => *n,
                _ => return None,
            };
            next.set("version", JsValue::Number(version + 1.0));
            next.set("parent", s(base));
            next.set("events", JsValue::Array(events));
            zod_dump(crate::zod_schema::issues(
                &crate::zod_schema::mission_document(),
                Some(&next),
            ))?;
            let updated = parse_mission(&next)?;
            let out = put(&home, &session, updated, Some(base))?;
            Some(print(&format!("{}\n", js_json::stringify(&out, ""))))
        }
        // `else usage()`.
        _ => Some(crate::usage_exit()),
    }
}
