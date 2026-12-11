//! Offline evaluation of delivery strategies (roadmap R5) — `mana learn [--holdout F] [--min N]`.
//!
//! The online learner (`engine_cost.rs`) already scores each delivery engine per family
//! (`<kind>:<size bucket>:<source>`) and explores one decision in eight. This module evaluates,
//! offline and without changing anything, whether a different engine would serve a family better:
//!
//! - samples: every delivered result whose Adaptive decision is recorded (`delivery.engine`), with
//!   its measured cost = delivered body + headers + the tokens of every later recall of that
//!   result (a recall means the delivery missed something the agent needed);
//! - corpora: a chronological split, the older part for tuning and the newer part (`--holdout`,
//!   default 30 %) for checking; both come from the user's own sessions and are disjoint from
//!   each other and from the qualification corpora (benchmark fixtures, Graph corpora);
//! - arbiter: the engine the current policy chose most often (non-exploring) in tuning;
//! - candidate: the cheapest engine in tuning with at least `--min` samples (default 5) whose
//!   recall rate is not higher than the arbiter's, so a cheaper but lossier strategy never wins
//!   (critical information preserved, by the recall proxy);
//! - verdict on the holdout, measured only: `confirmed` when the candidate is again cheaper with
//!   a recall rate not higher, both with enough samples (thanks to exploration); `rejected` when
//!   it is not; `insufficient` otherwise. No counterfactual cost is invented.
//!
//! Output: aggregates only (family keys, counts, mean tokens, rates) — no output text, no
//! command line. Advisory: changing a default stays Bilel's decision (roadmap).

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// One delivered result with a recorded Adaptive decision.
#[derive(Clone, Debug, PartialEq)]
pub struct Sample {
    pub at: f64,
    pub group: String,
    pub engine: String,
    pub exploring: bool,
    pub cost: f64,
    pub recalled: bool,
    /// Engine scope project (hashed workspace id), executable basename and reducer time.
    pub project: String,
    pub tool: String,
    pub reducer_ms: f64,
    /// `observationVersion` of the stored result (0 when absent): samples of another version are
    /// not comparable and never support a promotion.
    pub observation: f64,
}

/// Generation of the delivery decision semantics a learned policy was measured against. Bump it
/// whenever `delivery.rs` or `engine_cost.rs` change how engines are offered or scored: a policy
/// of another generation is reported `stale` and never applied (drift guard).
pub const ENGINE_GENERATION: &str = "delivery-2026-12-11";
/// Observation version written by the current reducers (`execute.rs`).
pub const OBSERVATION_VERSION: f64 = 2.0;

/// Thresholds that may turn a measured verdict into a promotable policy entry. The experimental
/// `--min` (default 5) only drives the advisory report; promotion always also needs these.
pub const PROMOTION_MIN_SAMPLES: usize = 20;
/// Minimum measured saving on the holdout, as a fraction of the arbiter's mean cost.
pub const PROMOTION_MIN_SAVING: f64 = 0.05;
/// Maximum total-variation distance between the tool/project mixes of the candidate's and the
/// arbiter's holdout samples: above it the two engines did not serve comparable work.
pub const PROMOTION_MAX_MIX_DISTANCE: f64 = 0.5;

/// How much of the output an engine hands over by construction (recall rate is only a proxy: an
/// agent that did not recall may still have missed something). A candidate less complete than
/// the arbiter is never promotable, whatever its recall rate.
pub fn completeness(engine: &str) -> u8 {
    match engine {
        "raw" | "unchanged" => 3,
        "full" | "table" => 2,
        "diagnostics" | "pack" | "spans" => 1,
        _ => 0,
    }
}

/// Language of a tool, for the per-language contexts (empty when unknown).
pub fn language(tool: &str) -> &'static str {
    let t = tool.trim_end_matches(".exe").trim_end_matches(".cmd");
    match t {
        "mvn" | "mvnw" | "gradle" | "gradlew" | "java" | "javac" => "java",
        "npm" | "npx" | "pnpm" | "yarn" | "node" | "tsc" | "ng" | "jest" | "vitest" => "typescript",
        "cargo" | "rustc" => "rust",
        "go" => "go",
        "python" | "python3" | "pytest" | "pip" => "python",
        "psql" | "liquibase" => "sql",
        "dotnet" => "csharp",
        _ => "",
    }
}

#[derive(Default, Clone, Debug)]
struct Stat {
    n: usize,
    cost: f64,
    recalled: usize,
    chosen: usize,
    reducer_ms: f64,
    /// Samples per `tool|project` (comparability of two engines' work).
    mix: BTreeMap<String, usize>,
}

/// Total-variation distance between two sample mixes (0 identical, 1 disjoint).
fn mix_distance(a: &Stat, b: &Stat) -> f64 {
    if a.n == 0 || b.n == 0 {
        return 1.0;
    }
    let keys: std::collections::BTreeSet<&String> = a.mix.keys().chain(b.mix.keys()).collect();
    keys.into_iter()
        .map(|k| {
            let pa = *a.mix.get(k).unwrap_or(&0) as f64 / a.n as f64;
            let pb = *b.mix.get(k).unwrap_or(&0) as f64 / b.n as f64;
            (pa - pb).abs()
        })
        .sum::<f64>()
        / 2.0
}

impl Stat {
    fn mean(&self) -> f64 {
        if self.n == 0 {
            0.0
        } else {
            self.cost / self.n as f64
        }
    }
    fn recall_rate(&self) -> f64 {
        if self.n == 0 {
            0.0
        } else {
            self.recalled as f64 / self.n as f64
        }
    }
    fn json(&self) -> Value {
        let latency = if self.n == 0 {
            0.0
        } else {
            self.reducer_ms / self.n as f64
        };
        json!({"samples": self.n, "meanCost": (self.mean() * 10.0).round() / 10.0, "recallRate": (self.recall_rate() * 1000.0).round() / 1000.0,
            "meanReducerMs": (latency * 10.0).round() / 10.0})
    }
}

fn stats(samples: &[&Sample]) -> BTreeMap<String, BTreeMap<String, Stat>> {
    let mut out: BTreeMap<String, BTreeMap<String, Stat>> = BTreeMap::new();
    for s in samples {
        let st = out
            .entry(s.group.clone())
            .or_default()
            .entry(s.engine.clone())
            .or_default();
        st.n += 1;
        st.cost += s.cost;
        st.recalled += usize::from(s.recalled);
        st.chosen += usize::from(!s.exploring);
        st.reducer_ms += s.reducer_ms;
        *st.mix
            .entry(format!("{}|{}", s.tool, s.project))
            .or_default() += 1;
    }
    out
}

/// The evaluation over `samples` (any order), per family, then per family and context (tool,
/// language, project) with the same split, thresholds and verdict rules. A context verdict is
/// reported apart: it never weakens the family verdict, and a context needs its own samples.
pub fn evaluate(samples: Vec<Sample>, holdout: f64, min: usize) -> Value {
    let mut report = evaluate_level(samples.clone(), holdout, min);
    let mut contexts = Vec::new();
    for (level, key) in [
        (
            "tool",
            (|s: &Sample| s.tool.clone()) as fn(&Sample) -> String,
        ),
        ("language", |s: &Sample| language(&s.tool).to_owned()),
        ("project", |s: &Sample| s.project.clone()),
    ] {
        let scoped: Vec<Sample> = samples
            .iter()
            .filter(|s| !key(s).is_empty())
            .map(|s| Sample {
                group: format!("{}|{level}={}", s.group, key(s)),
                ..s.clone()
            })
            .collect();
        let level_report = evaluate_level(scoped, holdout, min);
        if let Some(families) = level_report["families"].as_array() {
            for f in families {
                let mut f = f.clone();
                f["level"] = json!(level);
                contexts.push(f);
            }
        }
    }
    report["contexts"] = Value::Array(contexts);
    report
}

fn evaluate_level(mut samples: Vec<Sample>, holdout: f64, min: usize) -> Value {
    samples.sort_by(|a, b| a.at.total_cmp(&b.at));
    let cut = ((samples.len() as f64) * (1.0 - holdout)).floor() as usize;
    let (tuning, checking): (Vec<&Sample>, Vec<&Sample>) = (
        samples[..cut].iter().collect(),
        samples[cut..].iter().collect(),
    );
    let train = stats(&tuning);
    let test = stats(&checking);
    let mut families = Vec::new();
    let (mut confirmed, mut rejected, mut insufficient) = (0, 0, 0);
    for (group, engines) in &train {
        let arbiter = engines
            .iter()
            .max_by(|a, b| a.1.chosen.cmp(&b.1.chosen).then_with(|| b.0.cmp(a.0)))
            .map(|(e, _)| e.clone());
        let Some(arbiter) = arbiter.filter(|a| engines[a].chosen > 0) else {
            continue;
        };
        let base = &engines[&arbiter];
        let candidate = engines
            .iter()
            .filter(|(_, s)| s.n >= min && s.recall_rate() <= base.recall_rate())
            .min_by(|a, b| a.1.mean().total_cmp(&b.1.mean()).then_with(|| a.0.cmp(b.0)))
            .map(|(e, _)| e.clone());
        let mut promotion: Vec<&str> = Vec::new();
        let (verdict, saving) = match candidate
            .as_ref()
            .filter(|c| **c != arbiter && base.n >= min)
        {
            None => ("keep", Value::Null),
            Some(c) => {
                let held = test.get(group);
                match (
                    held.and_then(|h| h.get(c)),
                    held.and_then(|h| h.get(&arbiter)),
                ) {
                    (Some(hc), Some(ha)) if hc.n >= min && ha.n >= min => {
                        if hc.mean() < ha.mean() && hc.recall_rate() <= ha.recall_rate() {
                            confirmed += 1;
                            // Experimental confirmation; promotion needs stronger evidence.
                            let tc = &engines[c];
                            if tc.n.min(base.n).min(hc.n).min(ha.n) < PROMOTION_MIN_SAMPLES {
                                promotion.push("fewer than the promotion minimum of samples");
                            }
                            if (ha.mean() - hc.mean()) < PROMOTION_MIN_SAVING * ha.mean() {
                                promotion.push("saving below the promotion threshold");
                            }
                            if completeness(c) < completeness(&arbiter) {
                                promotion.push(
                                    "candidate hands over less than the arbiter by construction",
                                );
                            }
                            if mix_distance(hc, ha) > PROMOTION_MAX_MIX_DISTANCE {
                                promotion.push(
                                    "candidate and arbiter served different tool/project mixes",
                                );
                            }
                            (
                                "confirmed",
                                json!(((ha.mean() - hc.mean()) * 10.0).round() / 10.0),
                            )
                        } else {
                            rejected += 1;
                            ("rejected", Value::Null)
                        }
                    }
                    _ => {
                        insufficient += 1;
                        ("insufficient", Value::Null)
                    }
                }
            }
        };
        families.push(json!({
            "family": group,
            "arbiter": arbiter,
            "candidate": candidate,
            "verdict": verdict,
            "measuredSavingPerRun": saving,
            "promotable": verdict == "confirmed" && promotion.is_empty(),
            "promotionBlockers": promotion,
            "tuning": engines.iter().map(|(e, s)| (e.clone(), s.json())).collect::<serde_json::Map<_, _>>(),
            "holdout": test.get(group).map(|h| h.iter().map(|(e, s)| (e.clone(), s.json())).collect::<serde_json::Map<_, _>>()),
        }));
    }
    json!({
        "format": "mana.learn-report.v1",
        "mode": "advisory",
        "applied": false,
        "samples": {"tuning": tuning.len(), "holdout": checking.len()},
        "split": {"holdoutFraction": holdout, "minSamples": min, "order": "chronological"},
        "promotionThresholds": {"minSamples": PROMOTION_MIN_SAMPLES, "minSavingFraction": PROMOTION_MIN_SAVING,
            "maxMixDistance": PROMOTION_MAX_MIX_DISTANCE, "completeness": "candidate >= arbiter", "observationVersion": OBSERVATION_VERSION},
        "summary": {"families": families.len(), "confirmed": confirmed, "rejected": rejected, "insufficient": insufficient},
        "families": families,
        "notes": [
            "cost = delivered body + headers + later recalls of the same result (measured tokens)",
            "a candidate never has a higher recall rate than the arbiter (critical-information guard)",
            "confirmed only on holdout observations; nothing is changed automatically",
            "no recall does not prove no loss: promotion also requires a candidate at least as complete as the arbiter by construction",
            "confirmed is experimental (--min); promotable additionally meets the promotion thresholds"
        ],
    })
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Every sample recorded under `home`.
pub fn samples(home: &Path) -> Vec<Sample> {
    let mut out = Vec::new();
    let Ok(sessions) = std::fs::read_dir(home.join("sessions")) else {
        return out;
    };
    for session in sessions.flatten() {
        let dir = session.path();
        let mut recalls: BTreeMap<String, f64> = BTreeMap::new();
        if let Ok(text) = std::fs::read_to_string(dir.join("retrievals.jsonl")) {
            for line in text.lines() {
                let Ok(row) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                if let Some(id) = row
                    .get("resultId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    *recalls.entry(id.to_owned()).or_default() +=
                        row.get("tokens").and_then(Value::as_f64).unwrap_or(0.0);
                }
            }
        }
        let Ok(results) = std::fs::read_dir(dir.join("results")) else {
            continue;
        };
        for entry in results.flatten() {
            let id = entry.file_name().to_string_lossy().into_owned();
            let Some(result) = read_json(&entry.path().join("reduced.json")) else {
                continue;
            };
            let Some(engine) = result.pointer("/delivery/engine").filter(|e| e.is_object()) else {
                continue;
            };
            let (Some(group), Some(name)) = (
                engine.get("group").and_then(Value::as_str),
                engine.get("engine").and_then(Value::as_str),
            ) else {
                continue;
            };
            let Some(body) = result.pointer("/delivery/tokens").and_then(Value::as_f64) else {
                continue;
            };
            let header = result
                .pointer("/delivery/headerTokens")
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let at = read_json(&entry.path().join("metadata.json"))
                .and_then(|m| {
                    m.get("startedAt")
                        .and_then(Value::as_str)
                        .and_then(crate::checkpoint::iso_instant)
                })
                .unwrap_or(0.0);
            let recall = recalls.get(&id).copied();
            let meta = read_json(&entry.path().join("metadata.json"));
            let tool = meta
                .as_ref()
                .and_then(|m| m.get("executable").and_then(Value::as_str))
                .map(|e| e.rsplit(['/', '\\']).next().unwrap_or(e).to_lowercase())
                .unwrap_or_default();
            out.push(Sample {
                project: engine
                    .get("project")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                tool,
                reducer_ms: result
                    .get("reducerMs")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
                at,
                group: group.to_owned(),
                engine: name.to_owned(),
                exploring: engine
                    .get("exploring")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                cost: body + header + recall.unwrap_or(0.0),
                recalled: recall.is_some(),
                observation: result
                    .get("observationVersion")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0),
            });
        }
    }
    out
}

/// Learned policy (`<home>/learned/policy.json`): the entries `mana learn promote` found
/// promotable, with their evidence. Lifecycle:
///
/// - `promote` writes a **disabled** policy with a content id; it never replaces a valid policy
///   by an empty one (nothing promotable keeps the current policy untouched);
/// - `enable <id>` is the explicit authorization: it must name the id of the policy on disk, so
///   a policy that changed after review is never enabled by mistake;
/// - delivery applies a policy only while enabled and of the current `ENGINE_GENERATION`;
/// - `disable` keeps it; `reset` retires it to `learned/retired/`; `rollback` restores the most
///   recently retired policy, disabled. Nothing is deleted, evidence included.
///
/// Every change takes `learned/.lock` and writes through a unique temporary file, flushed, then
/// renamed over the target (atomic on the same volume); an interrupted write leaves either the
/// old or the new file, never a partial one. Each entry key is a family (`<kind>:<size>:<source>`)
/// optionally refined by one context (`|tool=…`, `|language=…`, `|project=…`).
pub fn policy_path(home: &Path) -> std::path::PathBuf {
    home.join("learned").join("policy.json")
}

fn learned_dir(home: &Path) -> std::path::PathBuf {
    home.join("learned")
}

fn locked<T>(home: &Path, f: impl FnOnce() -> std::io::Result<T>) -> std::io::Result<T> {
    std::fs::create_dir_all(learned_dir(home))?;
    crate::file_lock::with_file_lock(
        &learned_dir(home).join(".lock"),
        crate::file_lock::LockOptions::default(),
        f,
    )
}

/// Write `value` to `path` atomically: unique temporary file, flush to disk, rename.
fn write_atomic(path: &Path, value: &Value) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(
        ".{}.{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("policy"),
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let result = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(
            format!(
                "{}\n",
                serde_json::to_string_pretty(value).unwrap_or_default()
            )
            .as_bytes(),
        )?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// Canonical JSON (object keys sorted at every level), so the id does not depend on key order.
fn canonical(v: &Value) -> String {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            let parts: Vec<String> = keys
                .into_iter()
                .map(|k| format!("{}:{}", Value::String(k.clone()), canonical(&m[k])))
                .collect();
            format!("{{{}}}", parts.join(","))
        }
        Value::Array(a) => format!(
            "[{}]",
            a.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        other => other.to_string(),
    }
}

/// Content id of a policy: SHA-256 (first 16 hex) of the canonical JSON of its entries,
/// generation and samples.
pub fn policy_id(policy: &Value) -> String {
    use sha2::{Digest, Sha256};
    let basis = json!({"entries": policy["entries"], "generation": policy["generation"], "samples": policy["samples"]});
    let digest = Sha256::digest(canonical(&basis).as_bytes());
    digest.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// Policy validity, independent of `enabled`: format, generation, id, entries.
fn policy_state(policy: &Value) -> &'static str {
    if policy["format"] != "mana.learned-policy.v2"
        || policy["id"].as_str() != Some(&policy_id(policy))
    {
        "invalid"
    } else if policy["generation"] != ENGINE_GENERATION {
        "stale"
    } else if policy["entries"].as_array().is_none_or(|e| e.is_empty()) {
        "empty"
    } else {
        "valid"
    }
}

/// Copy the current policy to `learned/retired/policy-<ms>.json` (kept as is).
fn retire_copy(home: &Path) -> std::io::Result<Option<std::path::PathBuf>> {
    let Some(current) = read_json(&policy_path(home)) else {
        return Ok(None);
    };
    let dir = learned_dir(home).join("retired");
    std::fs::create_dir_all(&dir)?;
    let mut ms = crate::runtime::now_ms() as u64;
    let mut to = dir.join(format!("policy-{ms}.json"));
    while to.exists() {
        ms += 1;
        to = dir.join(format!("policy-{ms}.json"));
    }
    write_atomic(&to, &current)?;
    Ok(Some(to))
}

/// `promote`: promotable entries only (confirmed on the holdout, current observation version,
/// promotion thresholds met). The new policy is written disabled; an existing policy is copied to
/// `retired/` first. When nothing is promotable the current policy is kept and `promoted` is false.
pub fn promote(home: &Path, holdout: f64, min: usize) -> std::io::Result<Value> {
    let current: Vec<Sample> = samples(home)
        .into_iter()
        .filter(|s| s.observation == OBSERVATION_VERSION)
        .collect();
    let report = evaluate(current, holdout, min.max(PROMOTION_MIN_SAMPLES));
    let mut entries = Vec::new();
    for f in report["families"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(report["contexts"].as_array().into_iter().flatten())
    {
        if f["promotable"] == true {
            entries.push(json!({
                "key": f["family"], "engine": f["candidate"], "arbiter": f["arbiter"],
                "savingPerRun": f["measuredSavingPerRun"],
                "evidence": {"tuning": f["tuning"], "holdout": f["holdout"]}
            }));
        }
    }
    if entries.is_empty() {
        return Ok(
            json!({"promoted": false, "reason": "nothing promotable; the current policy is unchanged",
            "summary": report["summary"], "samples": report["samples"]}),
        );
    }
    let mut policy = json!({
        "format": "mana.learned-policy.v2",
        "enabled": false,
        "generation": ENGINE_GENERATION,
        "createdAt": crate::runtime::now_ms(),
        "split": report["split"],
        "thresholds": report["promotionThresholds"],
        "samples": report["samples"],
        "entries": entries,
    });
    policy["id"] = json!(policy_id(&policy));
    locked(home, || {
        let retired = retire_copy(home)?;
        write_atomic(&policy_path(home), &policy)?;
        Ok(
            json!({"promoted": true, "enabled": false, "id": policy["id"], "entries": policy["entries"].as_array().map_or(0, Vec::len),
            "retired": retired.map(|p| p.to_string_lossy().into_owned()),
            "next": format!("review with mana learn status, then authorize with mana learn enable {}", policy["id"].as_str().unwrap_or(""))}),
        )
    })
}

/// The policy as delivery applies it: saving per run of the most specific enabled entry for
/// this family, context and engine (0 when none).
#[derive(Debug, Default, Clone)]
pub struct LearnedPolicy {
    id: String,
    entries: Vec<(String, String, f64)>,
}

impl LearnedPolicy {
    /// Load `<home>/learned/policy.json` when present, valid, of the current generation and enabled.
    pub fn load(home: &Path) -> Self {
        let Some(policy) = read_json(&policy_path(home)) else {
            return Self::default();
        };
        if policy["enabled"] != true || policy_state(&policy) != "valid" {
            return Self::default();
        }
        let entries = policy["entries"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| {
                Some((
                    e["key"].as_str()?.to_owned(),
                    e["engine"].as_str()?.to_owned(),
                    e["savingPerRun"]
                        .as_f64()
                        .filter(|v| v.is_finite() && *v > 0.0)?,
                ))
            })
            .collect();
        Self {
            id: policy["id"].as_str().unwrap_or_default().to_owned(),
            entries,
        }
    }

    /// Most specific key first: tool, project, language, then the family alone.
    pub fn lookup(&self, group: &str, tool: &str, project: &str) -> Option<(&str, &str, f64)> {
        if self.entries.is_empty() {
            return None;
        }
        let keys = [
            (!tool.is_empty()).then(|| format!("{group}|tool={tool}")),
            (!project.is_empty()).then(|| format!("{group}|project={project}")),
            (!language(tool).is_empty()).then(|| format!("{group}|language={}", language(tool))),
            Some(group.to_owned()),
        ];
        keys.into_iter().flatten().find_map(|k| {
            self.entries
                .iter()
                .find(|(key, _, _)| *key == k)
                .map(|(key, engine, saving)| (key.as_str(), engine.as_str(), *saving))
        })
    }

    /// Content id of the loaded policy (empty when none is applied).
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// One audit line per learned adjustment, kept apart from what happened next:
/// - `recommended`: the engine the policy entry favours;
/// - `predictedBefore`/`predictedAfter`: the candidate's score without and with the saving;
/// - `decisive`: whether, at that point, the saving made this candidate beat the current choice;
/// the strategy finally chosen and its observed outcome (later recalls) are read back from the
/// result itself by `mana learn audit`, so the audit line never claims an outcome.
pub struct Adjustment<'a> {
    pub policy: &'a str,
    pub result: &'a str,
    pub key: &'a str,
    pub recommended: &'a str,
    pub saving: f64,
    pub predicted_before: f64,
    pub incumbent: f64,
}

pub fn audit(home: &Path, a: &Adjustment) {
    use std::io::Write;
    let dir = learned_dir(home);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let after = a.predicted_before - a.saving;
    let line = json!({"format": "mana.learned-audit.v2", "at": crate::runtime::now_ms(), "policy": a.policy,
        "result": a.result, "key": a.key, "recommended": a.recommended, "savingPerRun": a.saving,
        "predictedBefore": a.predicted_before, "predictedAfter": after,
        "decisive": after < a.incumbent && a.predicted_before >= a.incumbent});
    // One write call per line keeps concurrent appends whole.
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("applied.jsonl"))
    {
        let _ = f.write_all(format!("{line}\n").as_bytes());
    }
}

/// `mana learn audit`: each adjustment joined with the strategy the result finally used and its
/// observed outcome (recall tokens of that result), counted separately.
pub fn audit_report(home: &Path) -> Value {
    let text = std::fs::read_to_string(learned_dir(home).join("applied.jsonl")).unwrap_or_default();
    let mut recalls: BTreeMap<String, f64> = BTreeMap::new();
    let mut chosen: BTreeMap<String, String> = BTreeMap::new();
    if let Ok(sessions) = std::fs::read_dir(home.join("sessions")) {
        for session in sessions.flatten() {
            let dir = session.path();
            if let Ok(t) = std::fs::read_to_string(dir.join("retrievals.jsonl")) {
                for row in t
                    .lines()
                    .filter_map(|l| serde_json::from_str::<Value>(l).ok())
                {
                    if let Some(id) = row["resultId"].as_str() {
                        *recalls.entry(id.to_owned()).or_default() +=
                            row["tokens"].as_f64().unwrap_or(0.0);
                    }
                }
            }
            if let Ok(results) = std::fs::read_dir(dir.join("results")) {
                for e in results.flatten() {
                    if let Some(mode) = read_json(&e.path().join("reduced.json")).and_then(|r| {
                        r.pointer("/delivery/mode")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                    }) {
                        chosen.insert(e.file_name().to_string_lossy().into_owned(), mode);
                    }
                }
            }
        }
    }
    let (mut adjustments, mut decisive, mut followed, mut recalled, mut legacy) = (0, 0, 0, 0, 0);
    for row in text
        .lines()
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
    {
        if row["format"] != "mana.learned-audit.v2" {
            legacy += 1;
            continue;
        }
        adjustments += 1;
        decisive += usize::from(row["decisive"] == true);
        let id = row["result"].as_str().unwrap_or_default();
        if chosen.get(id).map(String::as_str) == row["recommended"].as_str() {
            followed += 1;
            recalled += usize::from(recalls.contains_key(id));
        }
    }
    json!({"format": "mana.learned-audit-report.v1", "adjustments": adjustments, "decisive": decisive,
        "chosenAsRecommended": followed, "recalledAfterChosen": recalled, "legacyLines": legacy,
        "notes": ["an adjustment lowers a predicted score; it is not a decision",
                  "chosenAsRecommended reads the strategy stored with the result",
                  "recalledAfterChosen counts results recalled later (observed outcome; no recall is not proof of no loss)"]})
}

/// `mana learn [audit|promote|status|enable <id>|disable|reset|rollback] [--holdout F] [--min N]`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "learn" {
        return None;
    }
    let (action, mut rest) = match rest.first().map(String::as_str) {
        Some(
            a @ ("promote" | "status" | "enable" | "disable" | "reset" | "rollback" | "audit"),
        ) => (a, &rest[1..]),
        _ => ("evaluate", rest),
    };
    let mut authorized: Option<&str> = None;
    if action == "enable" {
        match rest.first() {
            Some(id) if !id.starts_with("--") => {
                authorized = Some(id.as_str());
                rest = &rest[1..];
            }
            _ => {
                eprintln!("Error: mana learn enable needs the policy id shown by mana learn status (explicit authorization)");
                return Some(2);
            }
        }
    }
    let (mut holdout, mut min) = (0.3, 5usize);
    let mut i = 0;
    while i < rest.len() {
        if !matches!(action, "evaluate" | "promote") {
            return Some(crate::usage_exit());
        }
        let value = rest.get(i + 1);
        match rest[i].as_str() {
            "--holdout" => match value
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|f| (0.1..=0.9).contains(f))
            {
                Some(f) => holdout = f,
                None => return Some(crate::usage_exit()),
            },
            "--min" => match value
                .and_then(|v| v.parse::<usize>().ok())
                .filter(|n| *n >= 1)
            {
                Some(n) => min = n,
                None => return Some(crate::usage_exit()),
            },
            _ => return Some(crate::usage_exit()),
        }
        i += 2;
    }
    let home = crate::execute::mana_home()?;
    let home = Path::new(&home);
    let fail = |e: std::io::Error| {
        eprintln!("Error: learned policy: {e}");
        Some(1)
    };
    let outcome: std::io::Result<Value> = match action {
        "evaluate" => Ok(evaluate(samples(home), holdout, min)),
        "audit" => Ok(audit_report(home)),
        "promote" => promote(home, holdout, min),
        "status" => Ok(match read_json(&policy_path(home)) {
            None => json!({"present": false}),
            Some(p) => {
                json!({"present": true, "id": p["id"], "state": policy_state(&p), "enabled": p["enabled"] == true,
                "applied": p["enabled"] == true && policy_state(&p) == "valid", "generation": p["generation"],
                "currentGeneration": ENGINE_GENERATION, "createdAt": p["createdAt"], "entries": p["entries"], "thresholds": p["thresholds"]})
            }
        }),
        "enable" | "disable" => locked(home, || {
            let Some(mut p) = read_json(&policy_path(home)) else {
                return Err(std::io::Error::other(
                    "no learned policy (run mana learn promote)",
                ));
            };
            if action == "enable" {
                if authorized != p["id"].as_str() {
                    return Err(std::io::Error::other("the id does not match the policy on disk; review it again with mana learn status"));
                }
                let state = policy_state(&p);
                if state != "valid" {
                    return Err(std::io::Error::other(format!(
                        "the policy is {state}; it cannot be enabled"
                    )));
                }
                p["enabledAt"] = json!(crate::runtime::now_ms());
            }
            p["enabled"] = json!(action == "enable");
            write_atomic(&policy_path(home), &p)?;
            Ok(json!({"id": p["id"], "enabled": p["enabled"]}))
        }),
        "reset" => locked(home, || {
            let retired = retire_copy(home)?;
            if retired.is_some() {
                std::fs::remove_file(policy_path(home))?;
            }
            Ok(json!({"retired": retired.map(|p| p.to_string_lossy().into_owned())}))
        }),
        _ => locked(home, || {
            // rollback: the newest retired policy comes back, disabled; the current one is retired.
            let dir = learned_dir(home).join("retired");
            let mut retired: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
                .map(|d| {
                    d.flatten()
                        .map(|e| e.path())
                        .filter(|p| p.extension().is_some_and(|x| x == "json"))
                        .collect()
                })
                .unwrap_or_default();
            retired.sort_by_key(|p| {
                p.file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(|s| s.strip_prefix("policy-"))
                    .and_then(|n| n.parse::<u64>().ok())
                    .unwrap_or(0)
            });
            let current = read_json(&policy_path(home));
            let Some((from, mut back)) = retired.iter().rev().find_map(|p| {
                let v = read_json(p)?;
                (current.as_ref().is_none_or(|c| c["id"] != v["id"])).then(|| (p.clone(), v))
            }) else {
                return Err(std::io::Error::other("no retired policy to restore"));
            };
            let moved = retire_copy(home)?;
            back["enabled"] = json!(false);
            write_atomic(&policy_path(home), &back)?;
            Ok(
                json!({"restored": from.to_string_lossy(), "id": back["id"], "state": policy_state(&back), "enabled": false,
                "retired": moved.map(|p| p.to_string_lossy().into_owned())}),
            )
        }),
    };
    match outcome {
        Ok(v) => {
            println!("{v}");
            Some(0)
        }
        Err(e) => fail(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(at: f64, engine: &str, exploring: bool, cost: f64, recalled: bool) -> Sample {
        Sample {
            at,
            group: "GENERIC:9:cli".into(),
            engine: engine.into(),
            exploring,
            cost,
            recalled,
            project: "p1".into(),
            tool: "mvn".into(),
            reducer_ms: 1.0,
            observation: OBSERVATION_VERSION,
        }
    }

    #[test]
    fn a_cheaper_engine_is_confirmed_only_on_the_holdout() {
        let mut v = Vec::new();
        for i in 0..20 {
            let t = i as f64;
            v.push(s(t, "raw", false, 400.0, false));
            v.push(s(t + 0.5, "compact", true, 120.0, false));
        }
        let r = evaluate(v, 0.3, 5);
        let f = &r["families"][0];
        assert_eq!(f["arbiter"], "raw");
        assert_eq!(f["candidate"], "compact");
        assert_eq!(f["verdict"], "confirmed");
        assert_eq!(f["measuredSavingPerRun"], 280.0);
        assert_eq!(r["applied"], false);
    }

    #[test]
    fn a_lossier_engine_never_wins() {
        let mut v = Vec::new();
        for i in 0..20 {
            let t = i as f64;
            v.push(s(t, "raw", false, 400.0, false));
            // Cheaper, but its deliveries are recalled: the guard keeps the arbiter.
            v.push(s(t + 0.5, "minimal", true, 50.0, true));
        }
        let r = evaluate(v, 0.3, 5);
        assert_eq!(r["families"][0]["verdict"], "keep");
        assert_eq!(r["families"][0]["candidate"], "raw");
    }

    #[test]
    fn contexts_are_evaluated_per_tool_language_and_project() {
        let mut v = Vec::new();
        for i in 0..40 {
            let t = i as f64;
            v.push(s(t, "raw", false, 400.0, false));
            v.push(s(t + 0.5, "compact", true, 120.0, false));
        }
        let r = evaluate(v, 0.3, 5);
        let keys: Vec<&str> = r["contexts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["family"].as_str().unwrap())
            .collect();
        assert_eq!(
            keys,
            [
                "GENERIC:9:cli|tool=mvn",
                "GENERIC:9:cli|language=java",
                "GENERIC:9:cli|project=p1"
            ]
        );
        assert!(r["contexts"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["verdict"] == "confirmed"));
    }

    #[test]
    fn policy_lookup_prefers_the_most_specific_entry() {
        let p = LearnedPolicy {
            id: "x".into(),
            entries: vec![
                ("G".into(), "compact".into(), 10.0),
                ("G|language=java".into(), "reference".into(), 30.0),
                ("G|tool=mvn".into(), "diagnostics".into(), 50.0),
            ],
        };
        assert_eq!(
            p.lookup("G", "mvn", "p"),
            Some(("G|tool=mvn", "diagnostics", 50.0))
        );
        assert_eq!(
            p.lookup("G", "gradle", "p"),
            Some(("G|language=java", "reference", 30.0))
        );
        assert_eq!(p.lookup("G", "cargo", "p"), Some(("G", "compact", 10.0)));
        assert_eq!(p.lookup("H", "mvn", "p"), None);
    }

    #[test]
    fn promote_on_empty_history_writes_nothing_and_retire_keeps_a_copy() {
        let home = temp_home("retire");
        let r = promote(&home, 0.3, 5).unwrap();
        assert_eq!(r["promoted"], false);
        assert!(!policy_path(&home).exists());
        let p = policy(
            false,
            ENGINE_GENERATION,
            json!([{"key": "G", "engine": "unchanged", "savingPerRun": 9.0}]),
        );
        write_atomic(&policy_path(&home), &p).unwrap();
        let copy = retire_copy(&home).unwrap().unwrap();
        assert_eq!(read_json(&copy).unwrap(), p);
        assert!(policy_path(&home).exists());
    }

    #[test]
    fn too_few_holdout_samples_is_insufficient() {
        let mut v = Vec::new();
        for i in 0..10 {
            v.push(s(i as f64, "raw", false, 400.0, false));
            v.push(s(i as f64 + 0.5, "compact", true, 100.0, false));
        }
        // 20 samples, 30 % holdout = 6 newest (3 per engine) < min 5.
        let r = evaluate(v, 0.3, 5);
        assert_eq!(r["families"][0]["verdict"], "insufficient");
        assert_eq!(r["summary"]["insufficient"], 1);
    }
    fn many(arbiter: &str, candidate: &str, n: usize, tool_b: Option<&str>) -> Vec<Sample> {
        let mut v = Vec::new();
        for i in 0..n {
            let t = i as f64;
            v.push(s(t, arbiter, false, 400.0, false));
            let mut c = s(t + 0.5, candidate, true, 120.0, false);
            if let Some(tool) = tool_b {
                c.tool = tool.into();
            }
            v.push(c);
        }
        v
    }

    #[test]
    fn experimental_confirmation_is_not_promotion() {
        // 20 pairs: confirmed at --min 5, but the holdout holds 6 per engine, below 20.
        let r = evaluate(many("full", "unchanged", 20, None), 0.3, 5);
        let f = &r["families"][0];
        assert_eq!(f["verdict"], "confirmed");
        assert_eq!(f["promotable"], false);
        assert!(f["promotionBlockers"]
            .to_string()
            .contains("promotion minimum"));
        // 100 pairs, a more complete and cheaper candidate on the same work: promotable.
        let r = evaluate(many("full", "unchanged", 100, None), 0.3, 5);
        assert_eq!(r["families"][0]["promotable"], true);
    }

    #[test]
    fn a_less_complete_candidate_is_never_promotable() {
        // No recall at all, yet "reference" hands over less than "raw" by construction.
        let r = evaluate(many("raw", "reference", 100, None), 0.3, 5);
        let f = &r["families"][0];
        assert_eq!(f["verdict"], "confirmed");
        assert_eq!(f["promotable"], false);
        assert!(f["promotionBlockers"]
            .to_string()
            .contains("less than the arbiter"));
    }

    #[test]
    fn engines_measured_on_different_work_are_not_comparable() {
        let r = evaluate(many("full", "unchanged", 100, Some("npm")), 0.3, 5);
        let f = &r["families"][0];
        assert_eq!(f["promotable"], false);
        assert!(f["promotionBlockers"]
            .to_string()
            .contains("different tool/project mixes"));
    }

    fn temp_home(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!(
            "mana-learn-{tag}-{}-{}",
            std::process::id(),
            crate::runtime::now_ms() as u64
        ));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn policy(enabled: bool, generation: &str, entries: Value) -> Value {
        let mut p = json!({"format": "mana.learned-policy.v2", "enabled": enabled, "generation": generation,
            "samples": {"tuning": 70, "holdout": 30}, "entries": entries});
        p["id"] = json!(policy_id(&p));
        p
    }

    #[test]
    fn only_an_enabled_valid_current_policy_is_applied() {
        let e = json!([{"key": "G", "engine": "unchanged", "savingPerRun": 9.0}]);
        for (p, applied) in [
            (policy(false, ENGINE_GENERATION, e.clone()), false),
            (policy(true, "delivery-old", e.clone()), false),
            (policy(true, ENGINE_GENERATION, json!([])), false),
            (policy(true, ENGINE_GENERATION, e.clone()), true),
        ] {
            let home = temp_home("apply");
            write_atomic(&policy_path(&home), &p).unwrap();
            assert_eq!(!LearnedPolicy::load(&home).is_empty(), applied, "{p}");
        }
        // A tampered policy (entries changed after its id was computed) is invalid.
        let home = temp_home("tamper");
        let mut p = policy(true, ENGINE_GENERATION, e);
        p["entries"][0]["savingPerRun"] = json!(900.0);
        write_atomic(&policy_path(&home), &p).unwrap();
        assert_eq!(policy_state(&p), "invalid");
        assert!(LearnedPolicy::load(&home).is_empty());
    }

    #[test]
    fn nothing_promotable_keeps_the_current_policy() {
        let home = temp_home("keep");
        let p = policy(
            true,
            ENGINE_GENERATION,
            json!([{"key": "G", "engine": "unchanged", "savingPerRun": 9.0}]),
        );
        write_atomic(&policy_path(&home), &p).unwrap();
        let r = promote(&home, 0.3, 5).unwrap();
        assert_eq!(r["promoted"], false);
        assert_eq!(read_json(&policy_path(&home)).unwrap(), p);
        assert!(!learned_dir(&home).join("retired").exists());
    }

    #[test]
    fn atomic_writes_leave_no_temporary_file() {
        let home = temp_home("atomic");
        let p = policy(false, ENGINE_GENERATION, json!([]));
        for _ in 0..3 {
            write_atomic(&policy_path(&home), &p).unwrap();
        }
        let names: Vec<String> = std::fs::read_dir(learned_dir(&home))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["policy.json"]);
    }
}
