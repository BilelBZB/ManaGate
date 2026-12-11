//! Memory across sessions, by goal and project (roadmap R1/R3 memory and workflows, Rust only).
//!
//! Built on the existing engines, no new store:
//! - sessions: `sessions/<id>/state.json` (goal, checkpoint, observations) and the stored results
//!   (`repeats::session_runs`: command, status, delivered tokens, time);
//! - evidence: `search::find_across_sessions` (lexical search across recent sessions, `--here`);
//! - checkpoint freshness: `checkpoint::resume` for the current session.
//!
//! Commands (advisory, they change nothing but the retrieval log of the current session):
//! - `mana memory resume [--goal <text>] [--budget <tokens>]`: smart resumption of a task. The
//!   current goal and checkpoint (stale files), then earlier sessions of the same project whose goal
//!   shares terms with it (their checkpoint, last commands and failures still open), then the
//!   evidence most relevant to the goal. Every item carries its relevance and its exact token cost;
//!   items beyond the budget are counted as omitted, never silently dropped.
//! - `mana memory handoff [--goal <text>] [--budget <tokens>]`: the same selection rendered as a
//!   compact text for another agent, with its total token cost.
//! - `mana memory workflows [--min <n>]`: command sequences (2 to 4 consecutive commands) repeated
//!   across sessions of this project, with occurrences and delivered tokens: candidates for a skill
//!   or a script.

use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

const STOP: &[&str] = &[
    "the", "and", "for", "with", "from", "this", "that", "les", "des", "une", "pour", "dans",
    "avec", "sur", "par", "est", "aux", "qui", "que", "fix", "make",
];

/// Folded meaningful words of a goal (accents and case folded, 3 letters or more, no stop word).
pub fn terms(text: &str) -> BTreeSet<String> {
    let folded: String = text
        .chars()
        .map(|c| match c {
            'à' | 'â' | 'ä' | 'á' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' => 'i',
            'ô' | 'ö' => 'o',
            'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            c => c,
        })
        .collect::<String>()
        .to_lowercase();
    folded
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= 3 && !STOP.contains(w))
        .map(str::to_owned)
        .collect()
}

/// Share of the current goal's terms found in another goal (0 when either is empty).
pub fn overlap(current: &BTreeSet<String>, other: &BTreeSet<String>) -> f64 {
    if current.is_empty() || other.is_empty() {
        return 0.0;
    }
    current.intersection(other).count() as f64 / current.len() as f64
}

/// One stored session as memory sees it.
#[derive(Debug, Clone)]
pub struct SessionView {
    pub id: String,
    pub goal: String,
    pub checkpoint: Value,
    pub runs: Vec<RunView>,
    pub last_active: f64,
}

/// One stored run: command (redacted), status, result ID, delivered tokens, time, directory.
#[derive(Debug, Clone)]
pub struct RunView {
    pub id: String,
    pub command: String,
    pub status: String,
    pub tokens: u64,
    pub at: f64,
    pub cwd: PathBuf,
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Every session of `home` with at least one run, newest activity first.
pub fn sessions(home: &Path) -> Vec<SessionView> {
    let mut out = Vec::new();
    let Ok(dirs) = std::fs::read_dir(home.join("sessions")) else {
        return out;
    };
    for d in dirs.flatten() {
        let id = d.file_name().to_string_lossy().into_owned();
        let state = read_json(&d.path().join("state.json")).unwrap_or(Value::Null);
        let runs: Vec<RunView> = crate::repeats::session_runs(home, &id)
            .into_iter()
            .map(|r| {
                let dir = d.path().join("results").join(&r.id);
                let meta = read_json(&dir.join("metadata.json")).unwrap_or(Value::Null);
                let status = read_json(&dir.join("reduced.json"))
                    .and_then(|v| v["status"].as_str().map(str::to_owned))
                    .unwrap_or_else(|| "UNKNOWN".into());
                RunView {
                    cwd: PathBuf::from(meta["cwd"].as_str().unwrap_or("")),
                    id: r.id,
                    command: r.command,
                    status,
                    tokens: r.tokens,
                    at: r.at,
                }
            })
            .collect();
        if runs.is_empty() && state["goal"].as_str().is_none() {
            continue;
        }
        let mut runs = runs;
        runs.sort_by(|a, b| a.at.total_cmp(&b.at));
        out.push(SessionView {
            last_active: runs.last().map_or(0.0, |r| r.at),
            goal: state["goal"]
                .as_str()
                .or_else(|| state.pointer("/checkpoint/goal").and_then(Value::as_str))
                .unwrap_or("")
                .to_owned(),
            checkpoint: state["checkpoint"].clone(),
            id,
            runs,
        });
    }
    out.sort_by(|a, b| {
        b.last_active
            .total_cmp(&a.last_active)
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

/// Command words used to compare runs: executable basename and its first non-option argument.
fn head(command: &str) -> String {
    let mut words = command.split_whitespace();
    let exe = words
        .next()
        .map(|e| e.rsplit(['/', '\\']).next().unwrap_or(e).to_lowercase())
        .unwrap_or_default();
    // The first argument, by its file name when it is a path (`node scripts/build.js` → build.js).
    match words
        .find(|w| !w.starts_with('-'))
        .map(|w| w.rsplit(['/', '\\']).next().unwrap_or(w))
    {
        Some(sub)
            if sub.chars().count() <= 40
                && sub
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '.' | '_')) =>
        {
            format!("{exe} {sub}")
        }
        _ => exe,
    }
}

/// Last status of each command head whose last run did not pass (failures still open).
fn open_failures(runs: &[RunView]) -> Vec<Value> {
    let mut last: BTreeMap<String, &RunView> = BTreeMap::new();
    for r in runs {
        last.insert(head(&r.command), r);
    }
    last.into_iter()
        .filter(|(_, r)| r.status != "PASS" && r.status != "UNKNOWN")
        .map(|(h, r)| json!({"command": h, "status": r.status, "result": r.id}))
        .collect()
}

fn in_project(s: &SessionView, root: &Path) -> bool {
    s.runs.iter().any(|r| r.cwd.starts_with(root))
}

struct Budget {
    limit: usize,
    used: usize,
}

impl Budget {
    /// Admit `item` when its exact token cost fits; returns the cost when admitted.
    fn admit(&mut self, item: &Value) -> Option<usize> {
        let cost = crate::tokens(&item.to_string());
        (self.used + cost <= self.limit).then(|| {
            self.used += cost;
            cost
        })
    }
}

/// The resumption selection, shared by `resume` (JSON) and `handoff` (text).
pub fn select(
    home: &Path,
    store: &crate::retrieval::Store,
    root: &Path,
    goal_override: Option<&str>,
    budget: usize,
) -> Value {
    let all = sessions(home);
    let current = all.iter().find(|s| s.id == store.session);
    let goal = goal_override
        .map(str::to_owned)
        .or_else(|| current.map(|s| s.goal.clone()).filter(|g| !g.is_empty()))
        .unwrap_or_default();
    let wanted = terms(&goal);
    let mut b = Budget {
        limit: budget,
        used: 0,
    };
    let mut omitted = BTreeMap::from([("related", 0usize), ("evidence", 0usize)]);
    // 1. Current session: checkpoint freshness (changed files), open failures.
    let freshness = crate::checkpoint::resume(home, &store.session, root)
        .ok()
        .map(|v| {
            serde_json::from_str::<Value>(&crate::js_json::stringify(&v, "")).unwrap_or(Value::Null)
        });
    let mut current_item = json!({
        "session": store.session,
        "goal": goal,
        "checkpoint": freshness.as_ref().map(|f| json!({"createdAt": f.pointer("/checkpoint/createdAt"), "stale": f["stale"], "changedFiles": f["changedFiles"]})),
        "openFailures": current.map(|s| open_failures(&s.runs)).unwrap_or_default(),
    });
    let current_cost = b.admit(&current_item).unwrap_or(0);
    current_item["tokens"] = json!(current_cost);
    // 2. Earlier sessions of this project, by goal overlap then recency.
    let mut related: Vec<(f64, &SessionView)> = all
        .iter()
        .filter(|s| s.id != store.session && in_project(s, root))
        .map(|s| (overlap(&wanted, &terms(&s.goal)), s))
        .filter(|(o, _)| wanted.is_empty() || *o > 0.0)
        .collect();
    related.sort_by(|a, b| {
        b.0.total_cmp(&a.0)
            .then(b.1.last_active.total_cmp(&a.1.last_active))
    });
    let mut related_items = Vec::new();
    for (score, s) in related.iter().take(5) {
        let mut item = json!({
            "session": s.id, "goal": s.goal, "relevance": (score * 1000.0).round() / 1000.0,
            "checkpoint": s.checkpoint.get("evidence").map(|e| json!({"commit": e["commit"], "branch": e["branch"], "files": e["files"].as_object().map(|f| f.keys().cloned().collect::<Vec<_>>())})),
            "lastRuns": s.runs.iter().rev().take(5).map(|r| json!({"command": head(&r.command), "status": r.status, "result": r.id})).collect::<Vec<_>>(),
            "openFailures": open_failures(&s.runs),
        });
        match b.admit(&item) {
            Some(cost) => {
                item["tokens"] = json!(cost);
                related_items.push(item);
            }
            None => *omitted.get_mut("related").unwrap() += 1,
        }
    }
    *omitted.get_mut("related").unwrap() += related.len().saturating_sub(5);
    // 3. Evidence most relevant to the goal, across sessions of this project.
    let mut evidence_items = Vec::new();
    if !goal.trim().is_empty() {
        if let Ok(found) = crate::search::find_across_sessions(store, &goal, Some(root), "memory") {
            let found: Value =
                serde_json::from_str(&crate::js_json::stringify(&found, "")).unwrap_or(Value::Null);
            for h in found["hits"].as_array().into_iter().flatten() {
                let mut item = json!({"session": h["session"], "result": h["result"], "line": h["line"],
                    "excerpt": h["excerpt"], "allTerms": h["allTerms"], "relevance": h["score"]});
                match b.admit(&item) {
                    Some(cost) => {
                        item["tokens"] = json!(cost);
                        evidence_items.push(item);
                    }
                    None => *omitted.get_mut("evidence").unwrap() += 1,
                }
            }
        }
    }
    json!({
        "format": "mana.memory-resume.v1",
        "mode": "advisory",
        "project": root.to_string_lossy(),
        "goal": goal,
        "current": current_item,
        "related": related_items,
        "evidence": evidence_items,
        "budget": budget,
        "tokens": b.used,
        "omitted": omitted,
        "notes": [
            "related: earlier sessions of this project whose goal shares terms with the current goal (relevance = share of its terms)",
            "tokens: exact o200k cost of each item as transmitted; items beyond the budget are counted in omitted",
            "read evidence with MANA_SESSION_ID=<session> mana result show <result>"
        ]
    })
}

/// The selection as a compact text for another agent; the last line gives its exact token cost.
pub fn render_handoff(v: &Value) -> String {
    let mut out = vec![format!(
        "# Reprise — {}",
        v["goal"]
            .as_str()
            .filter(|g| !g.is_empty())
            .unwrap_or("(pas d'objectif)")
    )];
    let cur = &v["current"];
    if let Some(cp) = cur.get("checkpoint").filter(|c| !c.is_null()) {
        let changed = cp["changedFiles"].as_array().map_or(0, Vec::len);
        out.push(format!(
            "Point de contrôle : {} ; fichiers modifiés depuis : {changed}",
            cp["createdAt"].as_str().unwrap_or("?")
        ));
    }
    for f in cur["openFailures"].as_array().into_iter().flatten() {
        out.push(format!(
            "Échec ouvert : {} → {} (résultat {})",
            f["command"].as_str().unwrap_or(""),
            f["status"].as_str().unwrap_or(""),
            f["result"].as_str().unwrap_or("")
        ));
    }
    for r in v["related"].as_array().into_iter().flatten() {
        out.push(format!(
            "Session liée {} (pertinence {}) : {}",
            r["session"].as_str().unwrap_or(""),
            r["relevance"],
            r["goal"].as_str().unwrap_or("")
        ));
        let runs: Vec<String> = r["lastRuns"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|x| {
                format!(
                    "{} {}",
                    x["command"].as_str().unwrap_or(""),
                    x["status"].as_str().unwrap_or("")
                )
            })
            .collect();
        if !runs.is_empty() {
            out.push(format!("  dernières commandes : {}", runs.join(" ; ")));
        }
        for f in r["openFailures"].as_array().into_iter().flatten() {
            out.push(format!(
                "  échec ouvert : {} → {}",
                f["command"].as_str().unwrap_or(""),
                f["status"].as_str().unwrap_or("")
            ));
        }
    }
    for e in v["evidence"].as_array().into_iter().flatten() {
        out.push(format!(
            "Preuve {}/{} ligne {} : {}",
            e["session"].as_str().unwrap_or(""),
            e["result"].as_str().unwrap_or(""),
            e["line"],
            e["excerpt"].as_str().unwrap_or("")
        ));
    }
    let omitted = &v["omitted"];
    if omitted["related"].as_u64().unwrap_or(0) + omitted["evidence"].as_u64().unwrap_or(0) > 0 {
        out.push(format!(
            "Omis par le budget : {} session(s), {} preuve(s)",
            omitted["related"], omitted["evidence"]
        ));
    }
    let body = out.join("\n");
    format!("{body}\ntokens={}\n", crate::tokens(&body))
}

/// Command sequences of 2 to 4 consecutive runs repeated across at least two sessions of the project.
pub fn workflows(all: &[SessionView], root: &Path, min: usize) -> Value {
    let mut seen: BTreeMap<Vec<String>, (usize, BTreeSet<String>, u64, f64)> = BTreeMap::new();
    for s in all.iter().filter(|s| in_project(s, root)) {
        let heads: Vec<(String, u64, f64)> = s
            .runs
            .iter()
            .filter(|r| r.cwd.starts_with(root))
            .map(|r| (head(&r.command), r.tokens, r.at))
            .collect();
        for n in 2..=4 {
            for w in heads.windows(n) {
                let seq: Vec<String> = w.iter().map(|x| x.0.clone()).collect();
                if seq.iter().all(|c| c == &seq[0]) {
                    continue;
                }
                let e = seen.entry(seq).or_insert((0, BTreeSet::new(), 0, 0.0));
                e.0 += 1;
                e.1.insert(s.id.clone());
                e.2 += w.iter().map(|x| x.1).sum::<u64>();
                e.3 = e.3.max(w.last().map_or(0.0, |x| x.2));
            }
        }
    }
    let mut found: Vec<(Vec<String>, usize, usize, u64, f64)> = seen
        .into_iter()
        .filter(|(_, e)| e.0 >= min && e.1.len() >= 2)
        .map(|(seq, e)| (seq, e.0, e.1.len(), e.2, e.3))
        .collect();
    // Longest sequences first among equally frequent ones; a sub-sequence of a kept sequence with
    // the same occurrences adds nothing.
    found.sort_by(|a, b| {
        (b.1 * b.0.len())
            .cmp(&(a.1 * a.0.len()))
            .then(b.0.len().cmp(&a.0.len()))
            .then(a.0.cmp(&b.0))
    });
    let mut kept: Vec<(Vec<String>, usize, usize, u64, f64)> = Vec::new();
    for f in found {
        let covered = kept
            .iter()
            .any(|k| k.1 == f.1 && k.0.windows(f.0.len()).any(|w| w == f.0.as_slice()));
        if !covered {
            kept.push(f);
        }
    }
    kept.truncate(10);
    json!({
        "format": "mana.memory-workflows.v1",
        "mode": "advisory",
        "project": root.to_string_lossy(),
        "minOccurrences": min,
        "workflows": kept.iter().map(|(seq, occ, sessions, tokens, last)| json!({
            "sequence": seq, "occurrences": occ, "sessions": sessions,
            "meanDeliveredTokens": if *occ == 0 { 0 } else { tokens / *occ as u64 },
            "lastSeenMs": last,
            "suggestion": "candidate for a project skill or a script"
        })).collect::<Vec<_>>(),
        "note": "consecutive commands of one session, compared by executable and first sub-command; repeated in at least two sessions; delivered tokens, not provider savings"
    })
}

/// `mana memory <resume|handoff|workflows> …`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "memory" {
        return None;
    }
    let (action, rest) = rest
        .split_first()
        .map_or(("", &[][..]), |(a, r)| (a.as_str(), r));
    if !matches!(action, "resume" | "handoff" | "workflows") {
        return Some(crate::usage_exit());
    }
    let (mut goal, mut budget, mut min) = (None::<String>, 1200usize, 2usize);
    let mut i = 0;
    while i < rest.len() {
        let value = rest.get(i + 1);
        match (action, rest[i].as_str()) {
            ("resume" | "handoff", "--goal") if value.is_some() => goal = value.cloned(),
            ("resume" | "handoff", "--budget") => match value
                .and_then(|v| v.parse::<usize>().ok())
                .filter(|n| (64..=100_000).contains(n))
            {
                Some(n) => budget = n,
                None => return Some(crate::usage_exit()),
            },
            ("workflows", "--min") => match value
                .and_then(|v| v.parse::<usize>().ok())
                .filter(|n| *n >= 2)
            {
                Some(n) => min = n,
                None => return Some(crate::usage_exit()),
            },
            _ => return Some(crate::usage_exit()),
        }
        i += 2;
    }
    let home = PathBuf::from(crate::execute::mana_home()?);
    let cwd = std::env::current_dir().ok()?;
    let root = crate::search::project_root(&cwd);
    if action == "workflows" {
        println!("{}", workflows(&sessions(&home), &root, min));
        return Some(0);
    }
    let session = crate::session::resolve_session_id(
        &cwd,
        &home,
        crate::session::DEFAULT_IDLE_MS,
        &crate::session::SessionEnv::from_process(),
        &crate::runtime::now_ms,
    )
    .ok()?;
    let store = crate::retrieval::Store::new(&home, &session);
    let v = select(&home, &store, &root, goal.as_deref(), budget);
    if action == "resume" {
        println!("{v}");
    } else {
        print!("{}", render_handoff(&v));
    }
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(command: &str, status: &str, at: f64) -> RunView {
        RunView {
            id: format!("R{at}"),
            command: command.into(),
            status: status.into(),
            tokens: 10,
            at,
            cwd: PathBuf::from("/p/src"),
        }
    }

    #[test]
    fn goal_terms_fold_accents_and_drop_stop_words() {
        let t = terms("Corriger le calcul de disponibilité pour le stock");
        assert!(
            t.contains("disponibilite")
                && t.contains("calcul")
                && t.contains("stock")
                && t.contains("corriger")
        );
        assert!(!t.contains("pour") && !t.contains("le"));
        assert_eq!(
            overlap(
                &terms("calcul disponibilité"),
                &terms("disponibilite du calcul stock")
            ),
            1.0
        );
        assert_eq!(overlap(&terms("calcul"), &BTreeSet::new()), 0.0);
    }

    #[test]
    fn open_failures_keep_only_the_last_status_of_each_command() {
        let runs = vec![
            run("mvn test", "FAIL", 1.0),
            run("mvn test", "PASS", 2.0),
            run("npm run build", "FAIL", 3.0),
        ];
        let f = open_failures(&runs);
        assert_eq!(f.len(), 1);
        assert_eq!(f[0]["command"], "npm run");
        assert_eq!(
            head("/usr/bin/node /work/scripts/build.js --x"),
            "node build.js"
        );
    }

    #[test]
    fn workflows_need_two_sessions_and_drop_covered_subsequences() {
        let s = |id: &str, cmds: &[&str]| SessionView {
            id: id.into(),
            goal: String::new(),
            checkpoint: Value::Null,
            last_active: 0.0,
            runs: cmds
                .iter()
                .enumerate()
                .map(|(i, c)| run(c, "PASS", i as f64))
                .collect(),
        };
        let all = vec![
            s("a", &["git status", "mvn test", "git diff"]),
            s("b", &["git status", "mvn test", "git diff", "ls"]),
            s("c", &["npm ci", "npm test"]),
        ];
        let w = workflows(&all, Path::new("/p"), 2);
        let seqs: Vec<Value> = w["workflows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x["sequence"].clone())
            .collect();
        assert_eq!(seqs, vec![json!(["git status", "mvn test", "git diff"])]);
        assert_eq!(w["workflows"][0]["sessions"], 2);
        assert!(workflows(&all, Path::new("/elsewhere"), 2)["workflows"]
            .as_array()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn handoff_text_ends_with_its_exact_token_cost() {
        let v = json!({"goal": "calcul", "current": {"openFailures": []}, "related": [], "evidence": [], "omitted": {"related": 0, "evidence": 0}});
        let t = render_handoff(&v);
        let (body, last) = t.trim_end().rsplit_once('\n').unwrap();
        assert_eq!(last, format!("tokens={}", crate::tokens(body)));
    }
}
