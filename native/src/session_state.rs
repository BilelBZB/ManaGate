//! Session ledger (`sessions/<id>/state.json`), native twin of `src/core/state/store.ts` (R6, L1).
//!
//! The ledger is shared with TypeScript during the migration, so every write reproduces
//! `writeStored(JSON.stringify(state, null, 2) + "\n")` byte for byte, through [`crate::js_json`].
//! JavaScript object semantics matter here and are modelled explicitly:
//! - `readStored` returns an object literal with sixteen slots in a fixed order; a slot whose value
//!   is `undefined` keeps its position but is omitted by `JSON.stringify` ([`Slot`] = `None`);
//! - a first ledger (`emptyState`) has only four slots, so slots set later are appended, which is
//!   why the first TypeScript write puts `hookCounts` last and later writes move it up;
//! - `{...state, key: value}` replaces a slot in place or appends it.
//!
//! Ported operations: `countHook`, `setGoal`, `recordResult` (Maven), `forgetPresentations`,
//! `markNotPresented`, `renderHeader`, `markRecalled`, `checkpoint` (evidence sampled by
//! [`crate::checkpoint`]). `deliver`, `pack` and `putMission` depend on later lots.
//!
//! Anything outside the shapes TypeScript itself handles predictably (a `null` ledger, a
//! non-numeric `generation`, a non-object `emission`…) is an error, so callers delegate.
//! Contract: `benchmarks/native/session-state-parity.mjs`.

use crate::file_lock::{with_file_lock, LockOptions};
use crate::js_json::{self, number_to_string, JsValue, JsonString, JsonValue, LedgerString};
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// `SPAN_REFERENCE_TTL_MS` in `span-contract.ts`.
pub const SPAN_REFERENCE_TTL_MS: f64 = 30.0 * 60.0 * 1000.0;

/// One property of a JavaScript object literal; `None` is `undefined`.
pub type Slot<S = String> = (String, Option<JsonValue<S>>);

/// A ledger as TypeScript holds it in memory between `readStored` and `writeStored`.
#[derive(Debug, Clone)]
pub struct Stored<S = String> {
    /// Session identifier (also the `sessionId` slot).
    pub session: String,
    /// Slots in object order.
    pub slots: Vec<Slot<S>>,
}

const READ_ORDER: [&str; 16] = [
    "sessionId",
    "goal",
    "checkpoint",
    "missions",
    "presentations",
    "generation",
    "hookCounts",
    "presentationConsumer",
    "observations",
    "recallHistory",
    "recallRevision",
    "deliveredState",
    "changedFiles",
    "lastBuild",
    "revision",
    "emission",
];

/// Ledger errors that mean a field has the wrong kind (structural corruption), as opposed to
/// JSON the native reader cannot represent.
pub const STRUCTURAL: &[&str] = &[
    "null ledger",
    "non-array missions",
    "non-array observations",
    "non-object emission",
    "non-numeric sinceFull",
    "non-object hookCounts",
    "non-numeric hook counter",
    "non-numeric counter",
    "object in header",
    "non-numeric recall history",
    "recall history without older",
];

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_owned())
}

fn obj(members: Vec<(&str, JsValue)>) -> JsValue {
    JsValue::Object(
        members
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

impl<S> Stored<S> {
    /// Slot value, `None` when absent or `undefined`.
    pub fn get(&self, key: &str) -> Option<&JsonValue<S>> {
        self.slots
            .iter()
            .find(|(k, _)| k == key)
            .and_then(|(_, v)| v.as_ref())
    }
    /// `{...state, key: value}`.
    pub fn set(&mut self, key: &str, value: Option<JsonValue<S>>) {
        match self.slots.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 = value,
            None => self.slots.push((key.to_owned(), value)),
        }
    }
}

impl Stored {
    fn number(&self, key: &str, default: f64) -> io::Result<f64> {
        match self.get(key) {
            None | Some(JsValue::Null) => Ok(default),
            Some(JsValue::Number(n)) => Ok(*n),
            Some(_) => Err(bad("non-numeric counter")),
        }
    }
    /// `state.revision`, always a number after `readStored`.
    pub fn revision(&self) -> f64 {
        match self.get("revision") {
            Some(JsValue::Number(n)) => *n,
            _ => 0.0,
        }
    }
}

impl Stored {
    /// `JSON.stringify(state, null, 2) + "\n"`.
    pub fn to_json(&self) -> String {
        stored_json(self)
    }
}

fn stored_json<S: JsonString>(state: &Stored<S>) -> String {
    let present: Vec<(S, JsonValue<S>)> = state
        .slots
        .iter()
        .filter_map(|(k, v)| v.clone().map(|v| (S::from_text(k), v)))
        .collect();
    js_json::stringify_as(&JsonValue::Object(present), "  ") + "\n"
}

/// Paths of one session ledger.
pub struct Ledger {
    dir: PathBuf,
    session: String,
}

impl Ledger {
    /// Ledger of `session` under the Mana home.
    pub fn new(home: &Path, session: &str) -> Self {
        Self {
            dir: home.join("sessions").join(session),
            session: session.to_owned(),
        }
    }
    fn file(&self) -> PathBuf {
        self.dir.join("state.json")
    }
    fn lock(&self) -> PathBuf {
        self.dir.join(".state.lock")
    }

    /// `readStored`.
    pub fn read(&self) -> io::Result<Stored> {
        self.read_as::<String>()
    }

    /// Count-only operations preserve string values opaquely; other ledger operations keep the
    /// strict reader until their string semantics also support arbitrary UTF-16.
    fn read_as<S: JsonString>(&self) -> io::Result<Stored<S>> {
        let text = match fs::read_to_string(self.file()) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Ok(Stored {
                    session: self.session.clone(),
                    slots: vec![
                        (
                            "sessionId".into(),
                            Some(JsonValue::String(S::from_text(&self.session))),
                        ),
                        ("changedFiles".into(), Some(JsonValue::Array(vec![]))),
                        ("revision".into(), Some(JsonValue::Number(0.0))),
                        (
                            "emission".into(),
                            Some(JsonValue::Object(vec![(
                                S::from_text("sinceFull"),
                                JsonValue::Number(0.0),
                            )])),
                        ),
                    ],
                })
            }
            Err(e) => return Err(e),
        };
        let parsed = js_json::parse_as::<S>(&text).map_err(|e| bad(&e.0))?;
        if parsed == JsonValue::Null {
            return Err(bad("null ledger"));
        }
        let field = |k: &str| parsed.get_text(k).cloned();
        let slots = READ_ORDER
            .iter()
            .map(|&k| {
                let v = match k {
                    "sessionId" => Some(JsonValue::String(S::from_text(&self.session))),
                    "changedFiles" => Some(match field(k) {
                        Some(a @ JsonValue::Array(_)) => a,
                        _ => JsonValue::Array(vec![]),
                    }),
                    "revision" => Some(match field(k) {
                        Some(n @ JsonValue::Number(_)) => n,
                        _ => JsonValue::Number(0.0),
                    }),
                    "emission" => Some(match field(k) {
                        None | Some(JsonValue::Null) => JsonValue::Object(vec![(
                            S::from_text("sinceFull"),
                            JsonValue::Number(0.0),
                        )]),
                        Some(v) => v,
                    }),
                    _ => field(k),
                };
                (k.to_owned(), v)
            })
            .collect();
        Ok(Stored {
            session: self.session.clone(),
            slots,
        })
    }

    /// `writeStored`: temporary file then rename, mode 0600 on Unix.
    pub fn write(&self, state: &Stored) -> io::Result<()> {
        self.write_as(state)
    }

    fn write_as<S: JsonString>(&self, state: &Stored<S>) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let file = self.file();
        let temp = self
            .dir
            .join(format!("state.json.{}.tmp", std::process::id()));
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options
            .open(&temp)?
            .write_all(stored_json(state).as_bytes())?;
        fs::rename(&temp, &file)
    }

    /// Run `op` under the session ledger lock (`.state.lock`).
    pub(crate) fn locked<T>(&self, op: impl FnOnce(&Self) -> io::Result<T>) -> io::Result<T> {
        with_file_lock(&self.lock(), LockOptions::default(), || op(self))
    }

    /// `countHook`.
    pub fn count_hook(&self, reason: &str) -> io::Result<()> {
        self.locked(|l| {
            let mut state = l.read_as::<LedgerString>()?;
            let value = counted(&state, reason)?;
            state.set("hookCounts", Some(value));
            l.write_as(&state)
        })
    }

    /// `countHook`, but refused **before** taking the lock when the current ledger is one this
    /// module would refuse anyway: a refusal never creates or removes `.state.lock`. The ledger
    /// is read again under the lock; only a concurrent rewrite between both reads can still lead
    /// to lock, release, error, the same sequence TypeScript performs on a failed update.
    /// Whether `count_hook_checked(reason)` would accept this ledger now (no write).
    /// The structural defect that makes this ledger invalid (a field of the wrong kind), if
    /// any; `None` also when the ledger is fine or merely unreadable for another reason.
    pub fn structural_defect(&self, reason: &str) -> Option<String> {
        let defect = |e: io::Error| {
            let what = e.to_string();
            (e.kind() == io::ErrorKind::InvalidData && STRUCTURAL.contains(&what.as_str()))
                .then_some(what)
        };
        match self.read_as::<LedgerString>() {
            Err(e) => defect(e),
            Ok(state) => counted(&state, reason).err().and_then(defect),
        }
    }

    pub fn can_count_hook(&self, reason: &str) -> bool {
        self.read().and_then(|s| counted(&s, reason)).is_ok()
    }

    pub fn count_hook_checked(&self, reason: &str) -> io::Result<()> {
        counted(&self.read_as::<LedgerString>()?, reason)?;
        self.count_hook(reason)
    }

    /// `setGoal`. Returns the ledger after the write.
    pub fn set_goal(&self, goal: Option<&str>) -> io::Result<Stored> {
        self.locked(|l| {
            let current = l.read()?;
            let updated = goal
                .map(js_json::js_trim)
                .filter(|g| !g.is_empty())
                .map(crate::filters::redact);
            let changed = match (&updated, current.get("goal")) {
                (None, None) => false,
                (Some(g), Some(JsValue::String(old))) => g != old,
                _ => true,
            };
            let generation = current.number("generation", 0.0)?;
            let mut next = current.clone();
            next.set(
                "generation",
                Some(JsValue::Number(
                    generation + if changed { 1.0 } else { 0.0 },
                )),
            );
            let presentations = if changed {
                Some(JsValue::Object(vec![]))
            } else {
                current.get("presentations").cloned()
            };
            next.set("presentations", presentations);
            next.set("goal", updated.map(JsValue::String));
            next.set("revision", Some(JsValue::Number(current.revision() + 1.0)));
            l.write(&next)?;
            Ok(next)
        })
    }

    /// `recordResult` for a Maven result: `lastBuild` and `revision + 1`. `updated_at` is the ISO
    /// timestamp TypeScript would take with `new Date().toISOString()`.
    pub fn record_build(&self, status: &str, result_id: &str, updated_at: &str) -> io::Result<()> {
        self.locked(|l| {
            let mut next = l.read()?;
            let revision = next.revision();
            next.set(
                "lastBuild",
                Some(obj(vec![
                    ("status", JsValue::String(status.into())),
                    ("resultId", JsValue::String(result_id.into())),
                    ("updatedAt", JsValue::String(updated_at.into())),
                ])),
            );
            next.set("revision", Some(JsValue::Number(revision + 1.0)));
            l.write(&next)
        })
    }

    /// `putMission(session, doc, expected)` with the hashes computed by the caller
    /// (`crate::bridge::mission_hash`). `Ok(Err(message))`: the refusal TypeScript throws.
    pub fn put_mission(
        &self,
        doc: JsValue,
        expected: Option<&str>,
        hash_of: impl Fn(&JsValue) -> String,
    ) -> io::Result<Result<(f64, String, bool), &'static str>> {
        self.locked(|l| {
            let mut next = l.read()?;
            let history = match next.get("missions") {
                None | Some(JsValue::Null) => vec![],
                Some(JsValue::Array(a)) => a.clone(),
                Some(_) => return Err(bad("non-array missions")),
            };
            let hash = hash_of(&doc);
            let version = match doc.get("version") {
                Some(JsValue::Number(v)) => *v,
                _ => return Err(bad("version")),
            };
            let parent = match doc.get("parent") {
                Some(JsValue::String(p)) => Some(p.clone()),
                _ => None,
            };
            if let Some(last) = history.last() {
                let last_hash = hash_of(last);
                let last_version = match last.get("version") {
                    Some(JsValue::Number(v)) => *v,
                    _ => return Err(bad("version")),
                };
                if last_hash == hash {
                    return Ok(Ok((last_version, hash, false)));
                }
                let wanted = expected.map(str::to_owned).or(parent.clone());
                if last.get("id") != doc.get("id")
                    || Some(last_hash) != wanted
                    || version <= last_version
                    || (expected.is_none() && version != last_version + 1.0)
                {
                    return Ok(Err("Mission conflict: reload the latest revision"));
                }
            } else if expected.is_some()
                || (version == 1.0 && parent.is_some())
                || (version > 1.0 && parent.is_none())
            {
                return Ok(Err("Import a complete mission snapshot first"));
            }
            if history.len() >= 256 {
                return Ok(Err("Mission revision limit reached"));
            }
            let revision = next.revision();
            let mut missions = history;
            missions.push(doc);
            next.set("missions", Some(JsValue::Array(missions)));
            next.set("revision", Some(JsValue::Number(revision + 1.0)));
            l.write(&next)?;
            Ok(Ok((version, hash, true)))
        })
    }

    /// `forgetPresentations`.
    pub fn forget_presentations(&self) -> io::Result<()> {
        self.locked(|l| {
            let mut next = l.read()?;
            let generation = next.number("generation", 0.0)?;
            next.set("generation", Some(JsValue::Number(generation + 1.0)));
            next.set("presentations", Some(JsValue::Object(vec![])));
            next.set("deliveredState", None);
            l.write(&next)
        })
    }

    /// `checkpoint(sessionId, cwd, files)` once the evidence is sampled: under the ledger lock,
    /// `{createdAt, goal, lastBuild, native, evidence}` is stored with `revision + 1`,
    /// `generation + 1`, no presentations and no delivered state. Returns the checkpoint.
    pub fn checkpoint(
        &self,
        native: JsValue,
        evidence: JsValue,
        now_ms: impl FnOnce() -> f64,
    ) -> io::Result<JsValue> {
        self.locked(|l| {
            let mut next = l.read()?;
            let generation = next.number("generation", 0.0)?;
            let revision = next.revision();
            let mut members = vec![(
                "createdAt".to_owned(),
                JsValue::String(crate::runtime::iso(now_ms())),
            )];
            for key in ["goal", "lastBuild"] {
                if let Some(v) = next.get(key) {
                    members.push((key.to_owned(), v.clone()));
                }
            }
            members.push(("native".to_owned(), native));
            members.push(("evidence".to_owned(), evidence));
            let checkpoint = JsValue::Object(members);
            next.set("revision", Some(JsValue::Number(revision + 1.0)));
            next.set("generation", Some(JsValue::Number(generation + 1.0)));
            next.set("presentations", Some(JsValue::Object(vec![])));
            next.set("deliveredState", None);
            next.set("checkpoint", Some(checkpoint.clone()));
            l.write(&next)?;
            Ok(checkpoint)
        })
    }

    /// `markRecalled(sessionId, id, sha, consumer)`: the first live full presentation of `id` to
    /// `consumer` in the current generation, whose text hash is `sha`, records that it was recalled.
    pub fn mark_recalled(&self, id: &str, sha: &str, consumer: &str, now: f64) -> io::Result<()> {
        self.locked(|l| {
            let mut state = l.read()?;
            let generation = state.number("generation", 0.0)?;
            let Some(JsValue::Array(items)) = state.get("observations").cloned() else {
                return Ok(());
            };
            let s = |v: &str| Some(JsValue::String(v.into()));
            let index = items.iter().position(|a| {
                a.get("id").cloned() == s(id)
                    && a.get("mode").cloned() == s("full")
                    && a.get("presented") != Some(&JsValue::Bool(false))
                    && a.get("consumer").cloned() == s(consumer)
                    && a.get("generation") == Some(&JsValue::Number(generation))
                    && a.get("textSha").cloned() == s(sha)
                    && matches!(a.get("at"), Some(JsValue::Number(at)) if at + SPAN_REFERENCE_TTL_MS > now)
            });
            let Some(index) = index else { return Ok(()) };
            if items[index].get("recalledSha").cloned() == s(sha) {
                return Ok(());
            }
            let revision = state.number("recallRevision", 0.0)?;
            state.set("recallRevision", Some(JsValue::Number(revision + 1.0)));
            let mut items = items;
            items[index].set("recalledSha", JsValue::String(sha.into()));
            state.set("observations", Some(JsValue::Array(items)));
            l.write(&state)
        })
    }

    /// `markNotPresented`, with `now` in milliseconds since the epoch (`Date.now()`).
    pub fn mark_not_presented(&self, id: &str, now: f64) -> io::Result<()> {
        self.locked(|l| {
            let mut next = l.read()?;
            let history = recall_history(&next, None, now)?;
            let JsValue::Object(mut history) = history else {
                return Err(bad("history"));
            };
            if let Some((_, JsValue::Array(older))) = history.iter_mut().find(|(k, _)| k == "older")
            {
                older.retain(|a| a.get("id") != Some(&JsValue::String(id.into())));
            }
            next.set("deliveredState", None);
            next.set("recallHistory", Some(JsValue::Object(history)));
            let observations = match next.get("observations") {
                None => None,
                Some(JsValue::Array(items)) => Some(JsValue::Array(
                    items
                        .iter()
                        .map(|a| {
                            let mut a = a.clone();
                            if a.get("id") == Some(&JsValue::String(id.into())) {
                                a.set("presented", JsValue::Bool(false));
                            }
                            a
                        })
                        .collect(),
                )),
                Some(_) => return Err(bad("non-array observations")),
            };
            if next.get("observations").is_some() {
                next.set("observations", observations);
            }
            l.write(&next)
        })
    }

    /// `renderHeader(sessionId, fullEvery)`. Returns the header text.
    pub fn render_header(&self, full_every: f64) -> io::Result<String> {
        self.locked(|l| {
            let current = l.read()?;
            let hash = semantic_hash(&current);
            let emission = current.get("emission").cloned().unwrap_or(JsValue::Null);
            if !matches!(emission, JsValue::Object(_)) {
                return Err(bad("non-object emission"));
            }
            let since_full = match emission.get("sinceFull") {
                Some(JsValue::Number(n)) => *n,
                _ => return Err(bad("non-numeric sinceFull")),
            };
            let changed = emission.get("lastHash") != Some(&JsValue::String(hash.clone()));
            let force_full = since_full >= (full_every - 1.0).max(0.0);
            let goal = current.get("goal");
            let build = current.get("lastBuild");
            let files = match current.get("changedFiles") {
                Some(JsValue::Array(a)) => a.len(),
                _ => 0,
            };
            let useful = truthy(goal) || truthy(build) || files > 0;
            if !useful {
                return Ok(String::new());
            }
            let (header, emission) = if changed || force_full {
                let mut lines = vec!["[MANA STATE]".to_owned()];
                if truthy(goal) {
                    lines.push(format!("goal={}", js_string(goal)?));
                }
                if let Some(b) = build.filter(|b| truthy(Some(b))) {
                    lines.push(format!(
                        "build={} result={}",
                        js_string(b.get("status"))?,
                        js_string(b.get("resultId"))?
                    ));
                }
                if files > 0 {
                    lines.push(format!("changed_files={files}"));
                }
                (
                    lines.join("\n"),
                    obj(vec![
                        ("lastHash", JsValue::String(hash)),
                        ("sinceFull", JsValue::Number(0.0)),
                    ]),
                )
            } else {
                let mut bits = vec!["[MANA STATE unchanged".to_owned()];
                if let Some(b) = build.filter(|b| truthy(Some(b))) {
                    bits.push(format!("build={}", js_string(b.get("status"))?));
                }
                if files > 0 {
                    bits.push(format!("changed_files={files}"));
                }
                (
                    format!("{}]", bits.join(" | ")),
                    obj(vec![
                        ("lastHash", JsValue::String(hash)),
                        ("sinceFull", JsValue::Number(since_full + 1.0)),
                    ]),
                )
            };
            let mut next = current.clone();
            next.set("emission", Some(emission));
            l.write(&next)?;
            Ok(header)
        })
    }
}

/// `hookCounts` after `counts[reason] = (counts[reason] ?? 0) + 1`.
fn counted<S: JsonString>(state: &Stored<S>, reason: &str) -> io::Result<JsonValue<S>> {
    let counts: Vec<(S, JsonValue<S>)> = match state.get("hookCounts") {
        None | Some(JsonValue::Null) => vec![],
        Some(JsonValue::Object(m)) => m.clone(),
        Some(_) => return Err(bad("non-object hookCounts")),
    };
    let next = match counts
        .iter()
        .find(|(k, _)| k.matches_text(reason))
        .map(|(_, v)| v)
    {
        None | Some(JsonValue::Null) => 1.0,
        Some(JsonValue::Number(n)) => n + 1.0,
        Some(_) => return Err(bad("non-numeric hook counter")),
    };
    let mut value = JsonValue::Object(counts);
    value.set_text(reason, JsonValue::Number(next));
    Ok(value)
}

/// JavaScript truthiness for a slot value (`undefined` is `None`).
fn truthy(v: Option<&JsValue>) -> bool {
    match v {
        None | Some(JsValue::Null) => false,
        Some(JsValue::Bool(b)) => *b,
        Some(JsValue::Number(n)) => *n != 0.0 && !n.is_nan(),
        Some(JsValue::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// Template-literal conversion of a primitive; objects are refused (TypeScript would print
/// `[object Object]`, which no ledger written by Mana contains).
fn js_string(v: Option<&JsValue>) -> io::Result<String> {
    Ok(match v {
        None => "undefined".into(),
        Some(JsValue::Null) => "null".into(),
        Some(JsValue::Bool(b)) => b.to_string(),
        Some(JsValue::Number(n)) => number_to_string(*n),
        Some(JsValue::String(s)) => s.clone(),
        Some(_) => return Err(bad("object in header")),
    })
}

/// `semanticHash`: SHA-256 of `JSON.stringify({goal, changedFiles, lastBuild, revision})`.
fn semantic_hash(state: &Stored) -> String {
    let mut members = Vec::new();
    for key in ["goal", "changedFiles", "lastBuild", "revision"] {
        if let Some(v) = state.get(key) {
            members.push((key.to_owned(), v.clone()));
        }
    }
    let payload = js_json::stringify(&JsValue::Object(members), "");
    format!("{:x}", Sha256::digest(payload.as_bytes()))
}

/// `recallHistory(state)` without an evicted anchor.
/// `recallHistory(state, evicted)`: span deliveries pushed out of the 128 newest observations stay
/// known for their 30-minute lifetime, up to 512 of them.
pub(crate) fn recall_history(
    state: &Stored,
    evicted: Option<&JsValue>,
    now: f64,
) -> io::Result<JsValue> {
    let generation = state.number("generation", 0.0)?;
    let prior = state.get("recallHistory").filter(|p| truthy(Some(p)));
    let num = |v: Option<&JsValue>| match v {
        Some(JsValue::Number(n)) => Ok(*n),
        _ => Err(bad("non-numeric recall history")),
    };
    let same = |p: &JsValue| p.get("generation") == Some(&JsValue::Number(generation));
    let mut older: Vec<JsValue> = match prior {
        Some(p) if same(p) => match p.get("older") {
            Some(JsValue::Array(items)) => {
                let mut kept = Vec::new();
                for a in items {
                    if num(a.get("at"))? + SPAN_REFERENCE_TTL_MS > now {
                        kept.push(a.clone());
                    }
                }
                kept
            }
            _ => return Err(bad("recall history without older")),
        },
        _ => vec![],
    };
    let mut unknown_until = match prior {
        Some(p) if same(p) => num(p.get("unknownUntil"))?,
        Some(_) => 0.0,
        None => {
            let oldest = match state.get("observations") {
                Some(JsValue::Array(items)) => items.get(127),
                _ => None,
            };
            match oldest {
                Some(o) if o.get("generation") == Some(&JsValue::Number(generation)) => {
                    num(o.get("at"))? + SPAN_REFERENCE_TTL_MS
                }
                _ => 0.0,
            }
        }
    };
    if let Some(e) = evicted {
        let at = match e.get("at") {
            Some(JsValue::Number(n)) => *n,
            _ => f64::NAN,
        };
        if e.get("mode") == Some(&JsValue::String("spans".into()))
            && e.get("presented") != Some(&JsValue::Bool(false))
            && e.get("generation") == Some(&JsValue::Number(generation))
            && at + SPAN_REFERENCE_TTL_MS > now
        {
            // `const {id,mode,at,consumer}=evicted; older.unshift({id,mode,at,consumer,generation})`
            let mut entry: Vec<(String, JsValue)> = Vec::new();
            for k in ["id", "mode", "at", "consumer"] {
                if let Some(v) = e.get(k) {
                    entry.push((k.into(), v.clone()));
                }
            }
            entry.push(("generation".into(), JsValue::Number(generation)));
            older.insert(0, JsValue::Object(entry));
        }
    }
    if older.len() > 512 {
        for removed in older.split_off(512) {
            unknown_until = unknown_until.max(num(removed.get("at"))? + SPAN_REFERENCE_TTL_MS);
        }
    }
    Ok(obj(vec![
        ("generation", JsValue::Number(generation)),
        ("older", JsValue::Array(older)),
        (
            "unknownUntil",
            JsValue::Number(if unknown_until > now {
                unknown_until
            } else {
                0.0
            }),
        ),
    ]))
}

/// `mana internal state <home> <session> <op> [args…]`, for the parity contract.
///
/// Ops: `count-hook <reason>`, `set-goal [goal]`, `record-build <status> <resultId> <iso>`,
/// `forget`, `not-presented <id> <nowMs>`, `header <fullEvery>`. Prints the header for `header`.
pub fn run_internal(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let [home, session, op, rest @ ..] = args else {
        return Err("usage: internal state <home> <session> <op> [args]".into());
    };
    let ledger = Ledger::new(Path::new(home), session);
    match (op.as_str(), rest) {
        ("count-hook", [reason]) => ledger.count_hook(reason)?,
        ("set-goal", []) => {
            ledger.set_goal(None)?;
        }
        ("set-goal", [goal]) => {
            ledger.set_goal(Some(goal))?;
        }
        ("record-build", [status, id, at]) => ledger.record_build(status, id, at)?,
        ("forget", []) => ledger.forget_presentations()?,
        ("not-presented", [id, now]) => ledger.mark_not_presented(id, now.parse()?)?,
        ("header", [every]) => println!("{}", ledger.render_header(every.parse()?)?),
        _ => return Err(format!("unknown state op {op}").into()),
    }
    Ok(())
}
