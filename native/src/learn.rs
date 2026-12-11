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
        "summary": {"families": families.len(), "confirmed": confirmed, "rejected": rejected, "insufficient": insufficient},
        "families": families,
        "notes": [
            "cost = delivered body + headers + later recalls of the same result (measured tokens)",
            "a candidate never has a higher recall rate than the arbiter (critical-information guard)",
            "confirmed only on holdout observations; nothing is changed automatically"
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
            });
        }
    }
    out
}

/// Learned policy (`<home>/learned/policy.json`): the strategies `mana learn promote` confirmed
/// on the holdout, with their evidence. It is applied by delivery only while `enabled`; `disable`
/// keeps it, `reset` retires it to `learned/retired/` (nothing is deleted, evidence included).
/// Each entry key is a family (`<kind>:<size>:<source>`) optionally refined by one context
/// (`|tool=…`, `|language=…`, `|project=…`); delivery uses the most specific matching entry.
pub fn policy_path(home: &Path) -> std::path::PathBuf {
    home.join("learned").join("policy.json")
}

fn write_policy(home: &Path, policy: &Value) -> std::io::Result<()> {
    let path = policy_path(home);
    std::fs::create_dir_all(path.parent().unwrap_or(home))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(
        &tmp,
        format!(
            "{}\n",
            serde_json::to_string_pretty(policy).unwrap_or_default()
        ),
    )?;
    std::fs::rename(tmp, path)
}

/// `promote`: confirmed verdicts only (families and contexts), never `insufficient` or
/// `rejected`; an existing policy is retired first, so its history stays readable.
pub fn promote(home: &Path, holdout: f64, min: usize) -> std::io::Result<Value> {
    let report = evaluate(samples(home), holdout, min);
    let mut entries = Vec::new();
    for f in report["families"]
        .as_array()
        .into_iter()
        .flatten()
        .chain(report["contexts"].as_array().into_iter().flatten())
    {
        if f["verdict"] == "confirmed" {
            entries.push(json!({
                "key": f["family"], "engine": f["candidate"], "arbiter": f["arbiter"],
                "savingPerRun": f["measuredSavingPerRun"],
                "evidence": {"tuning": f["tuning"], "holdout": f["holdout"]}
            }));
        }
    }
    if policy_path(home).is_file() {
        retire(home)?;
    }
    let policy = json!({
        "format": "mana.learned-policy.v1",
        "enabled": true,
        "createdAt": crate::runtime::now_ms(),
        "split": report["split"],
        "samples": report["samples"],
        "entries": entries,
    });
    write_policy(home, &policy)?;
    Ok(policy)
}

fn retire(home: &Path) -> std::io::Result<std::path::PathBuf> {
    let dir = home.join("learned").join("retired");
    std::fs::create_dir_all(&dir)?;
    let to = dir.join(format!("policy-{}.json", crate::runtime::now_ms() as u64));
    std::fs::rename(policy_path(home), &to)?;
    Ok(to)
}

/// The policy as delivery applies it: saving per run of the most specific enabled entry for
/// this family, context and engine (0 when none).
#[derive(Debug, Default, Clone)]
pub struct LearnedPolicy {
    entries: Vec<(String, String, f64)>,
}

impl LearnedPolicy {
    /// Load `<home>/learned/policy.json` when present, valid and enabled.
    pub fn load(home: &Path) -> Self {
        let Some(policy) = read_json(&policy_path(home)) else {
            return Self::default();
        };
        if policy["format"] != "mana.learned-policy.v1" || policy["enabled"] != true {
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
        Self { entries }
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

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// Append one audit line each time a learned entry lowers a candidate's predicted cost.
pub fn audit(home: &Path, result: &str, key: &str, engine: &str, saving: f64) {
    use std::io::Write;
    let dir = home.join("learned");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("applied.jsonl"))
    {
        let _ = writeln!(
            f,
            "{}",
            json!({"at": crate::runtime::now_ms(), "result": result, "key": key, "engine": engine, "savingPerRun": saving})
        );
    }
}

/// `mana learn [promote|status|enable|disable|reset] [--holdout <0.1..0.9>] [--min <n>]`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "learn" {
        return None;
    }
    let (action, rest) = match rest.first().map(String::as_str) {
        Some(a @ ("promote" | "status" | "enable" | "disable" | "reset")) => (a, &rest[1..]),
        _ => ("evaluate", rest),
    };
    let (mut holdout, mut min) = (0.3, 5usize);
    let mut i = 0;
    while i < rest.len() {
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
    match action {
        "evaluate" => println!("{}", evaluate(samples(home), holdout, min)),
        "promote" => match promote(home, holdout, min) {
            Ok(p) => println!("{p}"),
            Err(e) => return fail(e),
        },
        "status" => println!(
            "{}",
            read_json(&policy_path(home))
                .unwrap_or_else(|| json!({"format": "mana.learned-policy.v1", "present": false}))
        ),
        "enable" | "disable" => {
            let Some(mut p) = read_json(&policy_path(home)) else {
                eprintln!("Error: no learned policy (run mana learn promote)");
                return Some(1);
            };
            p["enabled"] = json!(action == "enable");
            if let Err(e) = write_policy(home, &p) {
                return fail(e);
            }
            println!("{p}");
        }
        _ => {
            if !policy_path(home).is_file() {
                println!("{}", json!({"retired": null}));
            } else {
                match retire(home) {
                    Ok(to) => println!("{}", json!({"retired": to.to_string_lossy()})),
                    Err(e) => return fail(e),
                }
            }
        }
    }
    Some(0)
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
    fn promote_disable_and_reset_keep_the_evidence() {
        let home = std::env::temp_dir().join(format!("mana-learn-{}", crate::runtime::short_id(8)));
        std::fs::create_dir_all(&home).unwrap();
        let policy = promote(&home, 0.3, 5).unwrap();
        assert_eq!(policy["entries"], json!([]));
        assert!(LearnedPolicy::load(&home).is_empty());
        let mut p = read_json(&policy_path(&home)).unwrap();
        p["entries"] = json!([{"key": "G", "engine": "compact", "savingPerRun": 12.0}]);
        write_policy(&home, &p).unwrap();
        assert!(!LearnedPolicy::load(&home).is_empty());
        p["enabled"] = json!(false);
        write_policy(&home, &p).unwrap();
        assert!(LearnedPolicy::load(&home).is_empty());
        let retired = retire(&home).unwrap();
        assert!(retired.is_file() && !policy_path(&home).exists());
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
}
