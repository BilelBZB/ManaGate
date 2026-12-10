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
}

#[derive(Default, Clone, Debug)]
struct Stat {
    n: usize,
    cost: f64,
    recalled: usize,
    chosen: usize,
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
        json!({"samples": self.n, "meanCost": (self.mean() * 10.0).round() / 10.0, "recallRate": (self.recall_rate() * 1000.0).round() / 1000.0})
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
    }
    out
}

/// The evaluation over `samples` (any order).
pub fn evaluate(mut samples: Vec<Sample>, holdout: f64, min: usize) -> Value {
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
            out.push(Sample {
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

/// `mana learn [--holdout <0.1..0.9>] [--min <n>]`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "learn" {
        return None;
    }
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
    println!("{}", evaluate(samples(Path::new(&home)), holdout, min));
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
