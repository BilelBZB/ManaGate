//! Repetition report (roadmap R5, advisory mode) — `mana repeats`.
//!
//! Reads only what Mana already keeps for the current session: the observations of
//! `sessions/<id>/state.json` (per run: command scope hash, raw output hash, semantic hash, time)
//! and each run's receipt (`results/<id>/metadata.json`, `reduced.json`). No new telemetry, no
//! write, no blocking: it reports, it never prevents a command.
//!
//! Within one command scope, every run after the first is classified against the run before it:
//! - `identical`: same raw output: the run brought nothing new (`mana recall <id>` returns the
//!   earlier output without running the command again);
//! - `equivalent`: different raw output, same semantic hash (only volatile details changed);
//! - `changed`: different semantic output: a legitimate rerun (the workspace or the result
//!   changed), never counted as waste.
//!
//! Tokens are the ones Mana delivered for each repeated run (`delivery.tokens`, else
//! `returnedTokenEstimate`): what the agent received again, not a provider-side saving.

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// One observed run, in time order.
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub id: String,
    pub scope: String,
    pub raw: String,
    pub semantic: String,
    pub at: f64,
    pub command: String,
    pub tokens: u64,
}

/// Classification of one command scope.
#[derive(Debug, Default, PartialEq)]
pub struct Group {
    pub command: String,
    pub runs: usize,
    pub identical: usize,
    pub equivalent: usize,
    pub changed: usize,
    pub repeated_tokens: u64,
    pub last_result: String,
}

/// Groups runs by scope and classifies each rerun against the previous run of its scope.
/// Only scopes run more than once are returned, the most repeated tokens first.
pub fn classify(mut runs: Vec<Run>) -> Vec<Group> {
    runs.sort_by(|a, b| a.at.total_cmp(&b.at).then_with(|| a.id.cmp(&b.id)));
    let mut groups: BTreeMap<String, (Group, Option<Run>)> = BTreeMap::new();
    for run in runs {
        let (group, previous) = groups.entry(run.scope.clone()).or_default();
        group.runs += 1;
        if let Some(before) = previous.as_ref() {
            if before.raw == run.raw {
                group.identical += 1;
                group.repeated_tokens += run.tokens;
            } else if before.semantic == run.semantic {
                group.equivalent += 1;
                group.repeated_tokens += run.tokens;
            } else {
                group.changed += 1;
            }
        }
        if !run.command.is_empty() {
            group.command = run.command.clone();
        }
        group.last_result = run.id.clone();
        *previous = Some(run);
    }
    let mut out: Vec<Group> = groups
        .into_values()
        .map(|(g, _)| g)
        .filter(|g| g.runs > 1)
        .collect();
    out.sort_by(|a, b| {
        b.repeated_tokens
            .cmp(&a.repeated_tokens)
            .then_with(|| b.runs.cmp(&a.runs))
            .then_with(|| a.command.cmp(&b.command))
    });
    out
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// The runs of `session` as recorded under `home`. A run whose receipt expired keeps its
/// classification (hashes come from the session state) with the command `(expired)`.
pub fn session_runs(home: &Path, session: &str) -> Vec<Run> {
    let root = home.join("sessions").join(session);
    let Some(state) = read_json(&root.join("state.json")) else {
        return Vec::new();
    };
    let Some(observations) = state.get("observations").and_then(Value::as_array) else {
        return Vec::new();
    };
    let text = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_owned();
    observations
        .iter()
        .filter_map(|o| {
            let id = text(o, "id");
            // Only the short result IDs Mana creates: never a path component from elsewhere.
            if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
                return None;
            }
            let dir = root.join("results").join(&id);
            let command = read_json(&dir.join("metadata.json"))
                .map(|m| {
                    let mut words = vec![text(&m, "executable")];
                    if let Some(args) = m.get("args").and_then(Value::as_array) {
                        words.extend(args.iter().filter_map(Value::as_str).map(str::to_owned));
                    }
                    crate::filters::redact(&words.join(" "))
                })
                .unwrap_or_else(|| "(expired)".to_owned());
            let tokens = read_json(&dir.join("reduced.json"))
                .and_then(|r| {
                    r.pointer("/delivery/tokens")
                        .or_else(|| r.get("returnedTokenEstimate"))
                        .and_then(Value::as_u64)
                })
                .unwrap_or(0);
            Some(Run {
                id,
                scope: text(o, "scope"),
                raw: text(o, "raw"),
                semantic: text(o, "semantic"),
                at: o.get("at").and_then(Value::as_f64).unwrap_or(0.0),
                command,
                tokens,
            })
        })
        .collect()
}

/// The JSON report for one session.
pub fn report(session: &str, runs: Vec<Run>) -> Value {
    let observations = runs.len();
    let groups = classify(runs);
    let sum = |f: fn(&Group) -> u64| groups.iter().map(f).sum::<u64>();
    json!({
        "session": session,
        "mode": "advisory",
        "observations": observations,
        "groups": groups.iter().map(|g| json!({
            "command": g.command,
            "runs": g.runs,
            "identical": g.identical,
            "equivalent": g.equivalent,
            "changed": g.changed,
            "repeatedTokens": g.repeated_tokens,
            "lastResult": g.last_result,
        })).collect::<Vec<_>>(),
        "totals": {
            "identical": sum(|g| g.identical as u64),
            "equivalent": sum(|g| g.equivalent as u64),
            "changed": sum(|g| g.changed as u64),
            "repeatedTokens": sum(|g| g.repeated_tokens),
        },
        "note": "identical: same output as the previous run of the same command (mana recall <lastResult> returns it without rerunning); equivalent: only volatile details differ; changed: legitimate rerun. Delivered tokens, not provider savings. Nothing is blocked.",
    })
}

/// `mana repeats`: the advisory report for the current session.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "repeats" {
        return None;
    }
    if !rest.is_empty() {
        return Some(crate::usage_exit());
    }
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
    let runs = session_runs(Path::new(&home), &session);
    println!("{}", report(&session, runs));
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(id: &str, scope: &str, raw: &str, semantic: &str, at: f64, tokens: u64) -> Run {
        Run {
            id: id.into(),
            scope: scope.into(),
            raw: raw.into(),
            semantic: semantic.into(),
            at,
            command: format!("cmd-{scope}"),
            tokens,
        }
    }

    #[test]
    fn reruns_are_classified_against_the_previous_run_of_their_scope() {
        let groups = classify(vec![
            run("A3", "status", "r2", "s2", 3.0, 7),
            run("A1", "status", "r1", "s1", 1.0, 7),
            run("A2", "status", "r1", "s1", 2.0, 7), // identical to A1
            run("A4", "status", "r3", "s2", 4.0, 5), // equivalent to A3
            run("B1", "log", "x", "y", 1.5, 40),
            run("B2", "log", "x", "y", 2.5, 40), // identical
            run("C1", "once", "z", "z", 1.0, 9),
        ]);
        assert_eq!(groups.len(), 2, "single runs are not reported");
        assert_eq!(groups[0].command, "cmd-log");
        assert_eq!((groups[0].identical, groups[0].repeated_tokens), (1, 40));
        let status = &groups[1];
        assert_eq!(
            (
                status.runs,
                status.identical,
                status.equivalent,
                status.changed
            ),
            (4, 1, 1, 1)
        );
        assert_eq!(status.repeated_tokens, 12);
        assert_eq!(status.last_result, "A4");
    }

    #[test]
    fn missing_state_is_an_empty_report() {
        let dir = std::env::temp_dir().join(format!("mana-repeats-{}", std::process::id()));
        assert!(session_runs(&dir, "NOPE").is_empty());
        let r = report("NOPE", Vec::new());
        assert_eq!(r["observations"], 0);
        assert_eq!(r["groups"], json!([]));
    }
}
