//! Consolidated value report across sessions (roadmap R3) — `mana value [--days N] [--here]`.
//!
//! Reads only Mana's own local records under the Mana home: per run, the receipt
//! (`metadata.json`: tool, directory, source, duration) and the delivered result (`reduced.json`:
//! engine, o200k counts of the raw output and of what was delivered); per session, the recall log
//! (`retrievals.jsonl`) and the session state (repetition classes, see [`crate::repeats`]).
//! Nothing is collected for this report and nothing is sent anywhere.
//!
//! Two classes are kept apart and never summed:
//! - `measured`: token counts Mana computed on what it received and delivered (local saving =
//!   raw − delivered, envelopes included in delivered), recalls and evidence reuses that actually
//!   happened, durations;
//! - `estimated`: what could have been avoided (identical or equivalent reruns, see
//!   [`crate::repeats`]) and the observe-mode simulation; potential, not observed savings.
//! Provider-side consumption is out of scope: a local saving says nothing about a bill.

use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// Task type of a command, from its tool and first arguments.
pub fn task_type(executable: &str, args: &[String]) -> &'static str {
    let tool = Path::new(executable)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(executable)
        .to_ascii_lowercase();
    let has = |words: &[&str]| args.iter().any(|a| words.contains(&a.as_str()));
    match tool.as_str() {
        "git" | "svn" | "hg" => "version-control",
        "rg" | "grep" | "find" | "ls" | "fd" | "tree" | "cat" | "head" | "tail"
        | "get-childitem" | "select-string" => "search-read",
        "psql" | "mysql" | "sqlite3" | "liquibase" => "database",
        "mvn" | "mvnw" | "gradle" | "gradlew" => {
            if has(&["test", "verify", "integration-test"]) {
                "test"
            } else {
                "build"
            }
        }
        "npm" | "pnpm" | "yarn" | "npx" => {
            if has(&["test", "jest", "vitest"]) {
                "test"
            } else if has(&["run", "build", "ci", "install"]) {
                "build"
            } else {
                "other"
            }
        }
        "cargo" => {
            if has(&["test", "nextest"]) {
                "test"
            } else {
                "build"
            }
        }
        "pytest" | "jest" | "vitest" => "test",
        "tsc" | "ng" | "make" | "cmake" | "dotnet" => "build",
        _ => "other",
    }
}

#[derive(Default, Clone)]
struct Row {
    runs: u64,
    raw: u64,
    delivered: u64,
    ms: f64,
}

impl Row {
    fn add(&mut self, raw: u64, delivered: u64, ms: f64) {
        self.runs += 1;
        self.raw += raw;
        self.delivered += delivered;
        self.ms += ms;
    }
    fn json(&self) -> Value {
        json!({
            "runs": self.runs,
            "rawTokens": self.raw,
            "deliveredTokens": self.delivered,
            "localSavedTokens": self.raw as i64 - self.delivered as i64,
            "reductionPercent": if self.raw > 0 { ((1.0 - self.delivered as f64 / self.raw as f64) * 1000.0).round() / 10.0 } else { 0.0 },
            "averageMs": if self.runs > 0 { (self.ms / self.runs as f64 * 10.0).round() / 10.0 } else { 0.0 },
        })
    }
}

fn table(rows: &BTreeMap<String, Row>) -> Value {
    Value::Object(
        rows.iter()
            .map(|(k, r)| (k.clone(), r.json()))
            .collect::<Map<_, _>>(),
    )
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Options of one report.
pub struct Options {
    /// Only runs started at or after this instant (milliseconds since the epoch).
    pub since_ms: Option<f64>,
    /// Only runs whose directory is this one (the current project).
    pub project: Option<String>,
}

/// The consolidated report over every session under `home`.
pub fn report(home: &Path, options: &Options) -> Value {
    let mut total = Row::default();
    let (mut by_tool, mut by_engine, mut by_project, mut by_task, mut by_source) = (
        BTreeMap::<String, Row>::new(),
        BTreeMap::<String, Row>::new(),
        BTreeMap::<String, Row>::new(),
        BTreeMap::<String, Row>::new(),
        BTreeMap::<String, Row>::new(),
    );
    let mut sessions_seen = 0u64;
    let (mut recalls, mut recall_tokens) = (0u64, 0u64);
    let (mut reuses, mut reuse_tokens) = (0u64, 0u64);
    let mut recall_by_operation: BTreeMap<String, (u64, u64)> = BTreeMap::new();
    let (mut avoidable_runs, mut avoidable_tokens, mut legitimate_reruns) = (0u64, 0u64, 0u64);
    let (mut lossy, mut first, mut last) = (0u64, f64::INFINITY, f64::NEG_INFINITY);
    let (mut unmeasured, mut headers, mut simulated, mut simulated_potential) =
        (0u64, 0u64, 0u64, 0i64);
    let Ok(sessions) = std::fs::read_dir(home.join("sessions")) else {
        return empty(options);
    };
    let mut names: Vec<String> = sessions
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| {
            n.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .collect();
    names.sort();
    for session in names {
        let dir = home.join("sessions").join(&session);
        let mut counted = false;
        let mut kept_ids = std::collections::HashSet::new();
        if let Ok(results) = std::fs::read_dir(dir.join("results")) {
            for entry in results.flatten() {
                let id = entry.file_name().to_string_lossy().into_owned();
                let Some(meta) = read_json(&entry.path().join("metadata.json")) else {
                    continue;
                };
                let started = meta
                    .get("startedAt")
                    .and_then(Value::as_str)
                    .and_then(crate::checkpoint::iso_instant)
                    .unwrap_or(0.0);
                let cwd = meta
                    .get("cwd")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                if options.since_ms.is_some_and(|s| started < s)
                    || options.project.as_ref().is_some_and(|p| *p != cwd)
                {
                    continue;
                }
                let Some(result) = read_json(&entry.path().join("reduced.json")) else {
                    continue;
                };
                // Same rule as `mana gain` (collectSessionStats): delivered is the delivery's body
                // count, headers are counted apart; a non-integer count is unmeasured, not zero.
                let raw = result.get("rawTokenEstimate").and_then(Value::as_u64);
                let delivered = result
                    .pointer("/delivery/tokens")
                    .or_else(|| result.get("returnedTokenEstimate"))
                    .and_then(Value::as_u64);
                let (Some(raw), Some(delivered)) = (raw, delivered) else {
                    unmeasured += 1;
                    continue;
                };
                headers += result
                    .pointer("/delivery/headerTokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                if let (Some(r), Some(c)) = (
                    result
                        .pointer("/simulation/rawTokens")
                        .and_then(Value::as_u64),
                    result
                        .pointer("/simulation/candidateTokens")
                        .and_then(Value::as_u64),
                ) {
                    simulated += 1;
                    simulated_potential += r as i64 - c as i64;
                }
                let ms = meta
                    .get("durationMs")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let executable = meta
                    .get("executable")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                let args: Vec<String> = meta
                    .get("args")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect();
                let tool = Path::new(&executable)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let engine = result
                    .get("kind")
                    .and_then(Value::as_str)
                    .unwrap_or("UNKNOWN")
                    .to_owned();
                let project = Path::new(&cwd)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|n| {
                        format!(
                            "{n} ({})",
                            &crate::session::workspace_key(Path::new(&cwd))[..8]
                        )
                    })
                    .unwrap_or_else(|| "(unknown)".to_owned());
                let source = meta
                    .get("source")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_owned();
                total.add(raw, delivered, ms);
                by_tool
                    .entry(crate::filters::redact(&tool))
                    .or_default()
                    .add(raw, delivered, ms);
                by_engine.entry(engine).or_default().add(raw, delivered, ms);
                by_project
                    .entry(crate::filters::redact(&project))
                    .or_default()
                    .add(raw, delivered, ms);
                by_task
                    .entry(task_type(&executable, &args).to_owned())
                    .or_default()
                    .add(raw, delivered, ms);
                by_source.entry(source).or_default().add(raw, delivered, ms);
                if result.get("lossy").and_then(Value::as_bool) == Some(true) {
                    lossy += 1;
                }
                first = first.min(started);
                last = last.max(started);
                counted = true;
                kept_ids.insert(id);
            }
        }
        if !counted {
            continue;
        }
        sessions_seen += 1;
        if let Ok(text) = std::fs::read_to_string(dir.join("retrievals.jsonl")) {
            for line in text.lines() {
                let Ok(row) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                let at = row
                    .get("at")
                    .and_then(Value::as_str)
                    .and_then(crate::checkpoint::iso_instant)
                    .unwrap_or(0.0);
                if options.since_ms.is_some_and(|s| at < s) {
                    continue;
                }
                let tokens = row.get("tokens").and_then(Value::as_u64).unwrap_or(0);
                let operation = row
                    .get("operation")
                    .and_then(Value::as_str)
                    .unwrap_or("unknown")
                    .to_owned();
                let result_id = row.get("resultId").and_then(Value::as_str).unwrap_or("");
                if options.project.is_some()
                    && !kept_ids.contains(result_id)
                    && !result_id.is_empty()
                {
                    continue;
                }
                recalls += 1;
                recall_tokens += tokens;
                let slot = recall_by_operation.entry(operation).or_default();
                slot.0 += 1;
                slot.1 += tokens;
                // A recall of a stored result reuses existing evidence instead of a new run.
                if !result_id.is_empty() {
                    reuses += 1;
                    reuse_tokens += tokens;
                }
            }
        }
        let runs: Vec<_> = crate::repeats::session_runs(home, &session)
            .into_iter()
            .filter(|r| kept_ids.contains(&r.id))
            .collect();
        for g in crate::repeats::classify(runs) {
            avoidable_runs += (g.identical + g.equivalent) as u64;
            avoidable_tokens += g.repeated_tokens;
            legitimate_reruns += g.changed as u64;
        }
    }
    let period = if first.is_finite() {
        json!({"from": iso(first), "to": iso(last)})
    } else {
        Value::Null
    };
    json!({
        "format": "mana.value-report.v1",
        "scope": scope(options),
        "sessions": sessions_seen,
        "period": period,
        "measured": {
            "runs": total.runs,
            "rawTokens": total.raw,
            "deliveredTokens": total.delivered,
            "localSavedTokens": total.raw as i64 - total.delivered as i64,
            "reductionPercent": total.json()["reductionPercent"],
            "headerTokens": headers,
            "unmeasuredRuns": unmeasured,
            "lossyDeliveries": lossy,
            "contextRecalls": {"count": recalls, "tokens": recall_tokens,
                "byOperation": recall_by_operation.iter().map(|(k, (c, t))| (k.clone(), json!({"count": c, "tokens": t}))).collect::<Map<_, _>>()},
            "evidenceReuse": {"count": reuses, "tokens": reuse_tokens},
            "legitimateReruns": legitimate_reruns,
        },
        "estimated": {
            "avoidableRepeats": {"runs": avoidable_runs, "deliveredTokens": avoidable_tokens,
                "basis": "identical or equivalent reruns of the same command (mana repeats); avoidable only if the earlier result had been recalled"},
            "observeSimulation": {"runs": simulated, "grossPotentialTokens": simulated_potential,
                "basis": "runs observed without reduction (mana run --observe): what the reducer would have delivered"},
        },
        "byTool": table(&by_tool),
        "byEngine": table(&by_engine),
        "byProject": table(&by_project),
        "byTaskType": table(&by_task),
        "bySource": table(&by_source),
        "notes": [
            "measured: o200k counts Mana computed locally on what it received and delivered (same rule as mana gain; headers apart)",
            "estimated: potential only, never added to measured savings",
            "local savings say nothing about provider consumption or billing"
        ],
    })
}

fn scope(options: &Options) -> Value {
    json!({
        "since": options.since_ms.map(iso),
        "project": options.project.as_ref().map(|p| crate::filters::redact(p)),
    })
}

fn empty(options: &Options) -> Value {
    json!({"format": "mana.value-report.v1", "scope": scope(options), "sessions": 0, "period": null,
        "measured": {"runs": 0}, "estimated": {}, "notes": ["no Mana sessions under this home"]})
}

fn iso(ms: f64) -> String {
    crate::runtime::iso(ms)
}

/// `mana value [--days N] [--here]`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "value" {
        return None;
    }
    let mut options = Options {
        since_ms: None,
        project: None,
    };
    let mut i = 0;
    while i < rest.len() {
        match rest[i].as_str() {
            "--here" => {
                options.project =
                    Some(std::env::current_dir().ok()?.to_string_lossy().into_owned());
            }
            "--days" => {
                let Some(days) = rest
                    .get(i + 1)
                    .and_then(|d| d.parse::<u32>().ok())
                    .filter(|d| *d > 0)
                else {
                    return Some(crate::usage_exit());
                };
                options.since_ms = Some(crate::runtime::now_ms() - days as f64 * 86_400_000.0);
                i += 1;
            }
            _ => return Some(crate::usage_exit()),
        }
        i += 1;
    }
    let home = crate::execute::mana_home()?;
    println!("{}", report(Path::new(&home), &options));
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_types_follow_tool_and_goal() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(task_type("git", &s(&["status"])), "version-control");
        assert_eq!(task_type("/usr/bin/mvn", &s(&["-q", "test"])), "test");
        assert_eq!(task_type("mvn.cmd", &s(&["package"])), "build");
        assert_eq!(task_type("npm", &s(&["test"])), "test");
        assert_eq!(task_type("rg", &s(&["foo"])), "search-read");
        assert_eq!(task_type("psql", &s(&[])), "database");
        assert_eq!(task_type("unknown-tool", &s(&[])), "other");
    }

    #[test]
    fn an_empty_home_is_an_empty_report() {
        let dir = std::env::temp_dir().join(format!("mana-value-{}", std::process::id()));
        let r = report(
            &dir,
            &Options {
                since_ms: None,
                project: None,
            },
        );
        assert_eq!(r["sessions"], 0);
    }
}
