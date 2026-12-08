//! Session metrics and state commands of the native CLI (R6, lot L4): twin of
//! `collectSessionStats` (`src/core/metrics/stats.ts`) and of the `mana stats`, `mana gain
//! [--history]`, `mana session`, `mana state` and `mana state goal <text|--clear>` branches of
//! `src/cli/index.ts`.
//!
//! JavaScript semantics kept: rows in `readdir` order, `Object.create(null)` maps in insertion
//! order, sums in the same order (identical doubles), `Number.isSafeInteger`, `Math.round`,
//! `Number(x.toFixed(1))` (ties away from zero), `??` defaults. A value whose type TypeScript would
//! coerce in a way this port does not reproduce (a non-numeric duration, a non-string kind) makes
//! the command fall back to TypeScript before anything is printed.
//!
//! Contract: `benchmarks/native/stats-parity.mjs`.

use crate::js_json::{self, JsValue};
use crate::session_state::Ledger;
use std::fs;
use std::io::{self, Write};
use std::path::Path;

type Fallible<T> = Result<T, ()>;

fn number_or_zero(v: Option<&JsValue>) -> Fallible<f64> {
    match v {
        None | Some(JsValue::Null) => Ok(0.0),
        Some(JsValue::Number(n)) => Ok(*n),
        _ => Err(()),
    }
}

fn safe_nonnegative(v: Option<&JsValue>) -> Option<f64> {
    match v {
        Some(JsValue::Number(n))
            if n.is_finite()
                && n.fract() == 0.0
                && n.abs() <= 9_007_199_254_740_991.0
                && *n >= 0.0 =>
        {
            Some(*n)
        }
        _ => None,
    }
}

/// `String(value)` for the keys TypeScript builds by concatenation; `Err` for other types.
fn key_text(v: Option<&JsValue>) -> Fallible<String> {
    match v {
        None => Ok("undefined".into()),
        Some(JsValue::String(s)) => Ok(s.clone()),
        _ => Err(()),
    }
}

/// `Math.round`.
pub fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `Number(x.toFixed(1))` for finite `|x| < 1e21`.
pub fn to_fixed1(x: f64) -> f64 {
    let a = x.abs();
    // An exact tie at one decimal is m/4 with m odd: toFixed picks the larger magnitude.
    let quarter = a * 4.0;
    let rounded = if quarter.fract() == 0.0 && (quarter as u64) % 2 == 1 {
        ((a * 10.0).floor() + 1.0) / 10.0
    } else {
        format!("{a:.1}").parse::<f64>().unwrap_or(a)
    };
    if x < 0.0 {
        -rounded
    } else {
        rounded
    }
}

fn obj(members: Vec<(&str, JsValue)>) -> JsValue {
    JsValue::Object(
        members
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

fn n(v: f64) -> JsValue {
    JsValue::Number(v)
}

/// Insertion-ordered `Record<string, …>`.
struct Table<T> {
    rows: Vec<(String, T)>,
}

impl<T: Default> Table<T> {
    fn new() -> Self {
        Self { rows: Vec::new() }
    }
    fn entry(&mut self, key: &str) -> &mut T {
        if let Some(i) = self.rows.iter().position(|(k, _)| k == key) {
            return &mut self.rows[i].1;
        }
        self.rows.push((key.to_owned(), T::default()));
        &mut self.rows.last_mut().expect("pushed").1
    }
}

#[derive(Default)]
struct ReducerRow {
    observations: f64,
    raw: f64,
    delivered: f64,
}
#[derive(Default)]
struct SimRow {
    observations: f64,
    raw: f64,
    candidate: f64,
}
#[derive(Default)]
struct EngineRow {
    observations: f64,
    estimated_net: f64,
    explorations: f64,
}

fn read_json(path: &Path) -> Option<JsValue> {
    let bytes = fs::read(path).ok()?;
    js_json::parse(&String::from_utf8_lossy(&bytes)).ok()
}

/// `collectSessionStats(sessionId, store, includeHistory)`.
pub fn collect_session_stats(
    home: &Path,
    session: &str,
    include_history: bool,
) -> Fallible<JsValue> {
    let session_dir = home.join("sessions").join(session);
    let entries: Vec<String> = crate::runtime::node_readdir(&session_dir.join("results"))
        .map(|l| {
            l.into_iter()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    let (mut header, mut retrieval_tokens, mut schema, mut context, mut unmeasured) =
        (0.0, 0.0, 0.0, 0.0, 0.0);
    let mut by_reducer: Table<ReducerRow> = Table::new();
    let mut history: Vec<JsValue> = Vec::new();
    let (mut mcp_obs, mut mcp_gross, mut mcp_overhead) = (0.0, 0.0, 0.0);
    let mut run_schema_cost: Option<f64> = None;
    let mut mcp_results: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut engines: Table<EngineRow> = Table::new();
    let (mut executions, mut mcp_executions, mut cli_executions) = (0.0, 0.0, 0.0);
    let (mut raw_tokens, mut returned, mut duration, mut reducer_ms) = (0.0, 0.0, 0.0, 0.0);
    let (mut sim_obs, mut sim_raw, mut sim_cand, mut sim_gross) = (0.0, 0.0, 0.0, 0.0);
    let mut sim_by: Table<SimRow> = Table::new();
    let mut reduced_results = 0.0;
    let mut retrieval_count = 0.0;
    let mut mcp_retrieval_count = 0.0;

    for name in &entries {
        let dir = session_dir.join("results").join(name);
        let mut committed = false;
        let mut source: Option<String> = None;
        // `JSON.parse` failure, or a `null` document whose members throw, counts nothing.
        if let Some(execution) = read_json(&dir.join("metadata.json")) {
            if execution == JsValue::Null {
                // `execution.source` throws inside the try: nothing counted.
            } else {
                committed = true;
                source = match execution.get("source") {
                    Some(JsValue::String(s)) => Some(s.clone()),
                    _ => None,
                };
                executions += 1.0;
                duration += number_or_zero(execution.get("durationMs"))?;
                if source.as_deref() == Some("mcp") {
                    mcp_executions += 1.0;
                    mcp_results.insert(name.clone());
                }
                if source.as_deref() == Some("cli") {
                    cli_executions += 1.0;
                }
            }
        }
        let Some(result) = read_json(&dir.join("reduced.json")) else {
            continue;
        };
        if result == JsValue::Null {
            continue;
        }
        if result.get("nativeSchema") == Some(&JsValue::Number(1.0)) && !committed {
            continue;
        }
        let delivery = result
            .get("delivery")
            .filter(|d| !matches!(d, JsValue::Null));
        let delivered_value = match delivery.and_then(|d| d.get("tokens")) {
            None | Some(JsValue::Null) => result.get("returnedTokenEstimate"),
            other => other,
        };
        let (Some(delivered), Some(raw)) = (
            safe_nonnegative(delivered_value),
            safe_nonnegative(result.get("rawTokenEstimate")),
        ) else {
            unmeasured += 1.0;
            continue;
        };
        if source.as_deref() == Some("mcp") {
            mcp_obs += 1.0;
            mcp_gross += raw - delivered;
        }
        let kind = key_text(result.get("kind"))?;
        if let Some(sample) = result
            .get("simulation")
            .filter(|s| !matches!(s, JsValue::Null))
        {
            if let (Some(sr), Some(sc)) = (
                safe_nonnegative(sample.get("rawTokens")),
                safe_nonnegative(sample.get("candidateTokens")),
            ) {
                sim_obs += 1.0;
                sim_raw += sr;
                sim_cand += sc;
                sim_gross += sr - sc;
                let b = sim_by.entry(&kind);
                b.observations += 1.0;
                b.raw += sr;
                b.candidate += sc;
            }
        }
        let row = by_reducer.entry(&kind);
        row.observations += 1.0;
        row.raw += raw;
        row.delivered += delivered;
        let decision = delivery
            .and_then(|d| d.get("engine"))
            .filter(|e| !matches!(e, JsValue::Null | JsValue::Bool(false)));
        if include_history {
            let mut h = vec![
                ("id", JsValue::String(name.clone())),
                ("kind", result.get("kind").cloned().unwrap_or(JsValue::Null)),
                (
                    "mode",
                    match delivery.and_then(|d| d.get("mode")) {
                        None | Some(JsValue::Null) => JsValue::String("historic".into()),
                        Some(m) => m.clone(),
                    },
                ),
            ];
            if let Some(d) = delivery.and_then(|d| d.get("engine")) {
                h.push(("decision", d.clone()));
            }
            h.push(("raw", n(raw)));
            h.push(("delivered", n(delivered)));
            if result.get("kind").is_none() {
                h.retain(|(k, _)| *k != "kind");
            }
            history.push(obj(h));
        }
        if let Some(d) = decision {
            let key = format!(
                "{}/{}",
                key_text(d.get("group"))?,
                key_text(d.get("engine"))?
            );
            let net = match d.get("estimatedNet") {
                Some(JsValue::Number(x)) => *x,
                _ => return Err(()),
            };
            let exploring = match d.get("exploring") {
                Some(JsValue::Bool(b)) => f64::from(u8::from(*b)),
                None => f64::NAN,
                _ => return Err(()),
            };
            let e = engines.entry(&key);
            e.observations += 1.0;
            e.estimated_net += net;
            e.explorations += exploring;
        }
        raw_tokens += raw;
        returned += match delivery.and_then(|d| d.get("tokens")) {
            None | Some(JsValue::Null) => match result.get("returnedTokenEstimate") {
                Some(JsValue::Number(x)) => *x,
                _ => return Err(()),
            },
            Some(JsValue::Number(x)) => *x,
            _ => return Err(()),
        };
        header += number_or_zero(delivery.and_then(|d| d.get("headerTokens")))?;
        reducer_ms += number_or_zero(result.get("reducerMs"))?;
        reduced_results += 1.0;
    }

    match fs::read(session_dir.join("retrievals.jsonl")) {
        Ok(bytes) => {
            let content = String::from_utf8_lossy(&bytes).into_owned();
            for line in crate::js_regex::split_lines(&content)
                .into_iter()
                .filter(|l| !l.is_empty())
            {
                let Ok(event) = js_json::parse(line) else {
                    unmeasured += 1.0;
                    continue;
                };
                if event == JsValue::Null {
                    unmeasured += 1.0;
                    continue;
                }
                let tokens = match event.get("tokens") {
                    Some(t) => safe_nonnegative(Some(t)),
                    None => None,
                };
                if tokens.is_none() {
                    unmeasured += 1.0;
                }
                let t = tokens.unwrap_or(0.0);
                let text = |k: &str| match event.get(k) {
                    Some(JsValue::String(s)) => Some(s.as_str()),
                    _ => None,
                };
                let result_id = text("resultId").filter(|r| !r.is_empty());
                if text("source") == Some("mcp")
                    || result_id.is_some_and(|r| mcp_results.contains(r))
                {
                    mcp_overhead += t;
                }
                if text("source") == Some("mcp")
                    && text("operation") == Some("schema")
                    && event.get("schemaIncludesRun") == Some(&JsValue::Bool(true))
                    && t > 0.0
                {
                    run_schema_cost = Some(t);
                }
                let operation = text("operation").unwrap_or("");
                if operation == "schema" {
                    schema += t;
                    continue;
                }
                if ["state", "pack", "skill", "catalog", "graph", "bridge"].contains(&operation) {
                    context += t;
                    continue;
                }
                retrieval_count += 1.0;
                retrieval_tokens += t;
                if text("source") == Some("mcp") {
                    mcp_retrieval_count += 1.0;
                }
            }
        }
        Err(e) => {
            if e.kind() != io::ErrorKind::NotFound {
                unmeasured += 1.0;
            }
            retrieval_count = 0.0;
            mcp_retrieval_count = 0.0;
        }
    }

    let saved = raw_tokens - returned - retrieval_tokens - schema - context;
    let hooks = Ledger::new(home, session)
        .read()
        .map_err(|_| ())?
        .get("hookCounts")
        .cloned()
        .unwrap_or(JsValue::Object(Vec::new()));
    let mut mcp_budget = vec![
        ("observations", n(mcp_obs)),
        ("gross", n(mcp_gross)),
        ("overhead", n(mcp_overhead)),
    ];
    if let Some(c) = run_schema_cost {
        mcp_budget.push(("runSchemaCost", n(c)));
    }
    let mut members = vec![
        ("sessionId", JsValue::String(session.to_owned())),
        (
            "engineDecisions",
            JsValue::Object(
                engines
                    .rows
                    .into_iter()
                    .map(|(k, r)| {
                        (
                            k,
                            obj(vec![
                                ("observations", n(r.observations)),
                                ("estimatedNet", n(r.estimated_net)),
                                ("explorations", n(r.explorations)),
                            ]),
                        )
                    })
                    .collect(),
            ),
        ),
        ("mcpBudget", obj(mcp_budget)),
        (
            "simulation",
            obj(vec![
                ("observations", n(sim_obs)),
                ("rawTokens", n(sim_raw)),
                ("candidateTokens", n(sim_cand)),
                ("grossPotential", n(sim_gross)),
                (
                    "byReducer",
                    JsValue::Object(
                        sim_by
                            .rows
                            .into_iter()
                            .map(|(k, r)| {
                                (
                                    k,
                                    obj(vec![
                                        ("observations", n(r.observations)),
                                        ("raw", n(r.raw)),
                                        ("candidate", n(r.candidate)),
                                    ]),
                                )
                            })
                            .collect(),
                    ),
                ),
            ]),
        ),
        ("executions", n(executions)),
        ("mcpExecutions", n(mcp_executions)),
        ("cliExecutions", n(cli_executions)),
        ("rawTokens", n(raw_tokens)),
        ("returnedTokens", n(returned)),
        ("hooks", hooks),
        (
            "byReducer",
            JsValue::Object(
                by_reducer
                    .rows
                    .into_iter()
                    .map(|(k, r)| {
                        (
                            k,
                            obj(vec![
                                ("observations", n(r.observations)),
                                ("raw", n(r.raw)),
                                ("delivered", n(r.delivered)),
                            ]),
                        )
                    })
                    .collect(),
            ),
        ),
    ];
    if include_history {
        members.push(("history", JsValue::Array(history)));
    }
    members.extend([
        ("savedTokens", n(saved)),
        ("headerTokens", n(header)),
        ("retrievalTokens", n(retrieval_tokens)),
        ("schemaTokens", n(schema)),
        ("contextTokens", n(context)),
        ("unmeasuredEvents", n(unmeasured)),
        (
            "reductionPercent",
            n(if raw_tokens > 0.0 {
                to_fixed1(saved / raw_tokens * 100.0)
            } else {
                0.0
            }),
        ),
        (
            "averageExecutionMs",
            n(if executions > 0.0 {
                js_round(duration / executions)
            } else {
                0.0
            }),
        ),
        (
            "averageReducerMs",
            n(if reduced_results > 0.0 {
                js_round(reducer_ms / reduced_results * 10.0) / 10.0
            } else {
                0.0
            }),
        ),
        ("reducedResults", n(reduced_results)),
        ("retrievalCount", n(retrieval_count)),
        ("mcpRetrievalCount", n(mcp_retrieval_count)),
        (
            "retrievalRatePercent",
            n(if reduced_results > 0.0 {
                to_fixed1(retrieval_count / reduced_results * 100.0)
            } else {
                0.0
            }),
        ),
    ]);
    Ok(obj(members))
}

/// `publicState(stored)`.
fn public_state(state: &crate::session_state::Stored) -> JsValue {
    let mut m = Vec::new();
    for key in [
        "sessionId",
        "goal",
        "checkpoint",
        "changedFiles",
        "lastBuild",
        "revision",
    ] {
        if let Some(v) = state.get(key) {
            m.push((key.to_owned(), v.clone()));
        }
    }
    JsValue::Object(m)
}

fn num_text(v: Option<&JsValue>) -> String {
    match v {
        Some(JsValue::Number(x)) => js_json::number_to_string(*x),
        Some(JsValue::String(s)) => s.clone(),
        _ => "undefined".into(),
    }
}

/// `sessionPolicy(root)`: the MCP profile chosen once per startup from this session's own
/// attributable receipts (`src/core/context/session-policy.ts`). `None` delegates.
pub fn session_policy(root: &Path, home: &Path) -> Option<JsValue> {
    let session = crate::session::resolve_session_id(
        root,
        home,
        crate::session::DEFAULT_IDLE_MS,
        &crate::session::SessionEnv::from_process(),
        &crate::runtime::now_ms,
    )
    .ok()?;
    let stats = collect_session_stats(home, &session, false).ok()?;
    let num = |v: Option<&JsValue>| match v {
        Some(JsValue::Number(x)) => Some(*x),
        _ => None,
    };
    let field = |k: &str| num(stats.get(k));
    let gross = field("rawTokens")? - field("returnedTokens")?;
    let overhead = field("retrievalTokens")? + field("schemaTokens")? + field("contextTokens")?;
    let JsValue::Object(mut mcp) = stats.get("mcpBudget")?.clone() else {
        return None;
    };
    let get =
        |m: &[(String, JsValue)], k: &str| m.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    let mcp_net = num(get(&mcp, "gross").as_ref())? - num(get(&mcp, "overhead").as_ref())?;
    let observations = num(get(&mcp, "observations").as_ref())?;
    let unmeasured = field("unmeasuredEvents")?;
    let falsy = |x: f64| x == 0.0 || x.is_nan();
    let reason = if !falsy(unmeasured) || falsy(observations) {
        "insufficient-measurements"
    } else {
        match get(&mcp, "runSchemaCost") {
            None => "unpriced-run-schema",
            Some(JsValue::Number(cost)) if mcp_net <= cost => "insufficient-mcp-net-for-reconnect",
            Some(JsValue::Number(_)) => "positive-observed-mcp-net",
            Some(_) => return None,
        }
    };
    match mcp.iter_mut().find(|(k, _)| k == "net") {
        Some(slot) => slot.1 = n(mcp_net),
        None => mcp.push(("net".into(), n(mcp_net))),
    }
    let profile = if reason == "positive-observed-mcp-net" {
        "developer"
    } else {
        "context"
    };
    Some(obj(vec![
        ("session", JsValue::String(session)),
        ("observations", stats.get("reducedResults")?.clone()),
        ("gross", n(gross)),
        ("overhead", n(overhead)),
        ("net", n(gross - overhead)),
        ("mcp", JsValue::Object(mcp)),
        ("profile", JsValue::String(profile.into())),
        ("reason", JsValue::String(reason.into())),
    ]))
}

/// `mana stats`, `mana gain [--history]`, `mana session`, `mana state`, `mana state goal …`,
/// `mana state checkpoint [files…]`, `mana state resume` ([`crate::checkpoint`]):
/// `Some(exit)` when answered natively.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    let handled = match sub.as_str() {
        "stats" | "state" => true,
        "gain" => true,
        "session" => rest.is_empty() || (rest.len() == 1 && rest[0] == "policy"),
        _ => false,
    };
    if !handled {
        return None;
    }
    // TypeScript resolves the session before its `usage()` checks, so the usage exit follows
    // the same session resolution (which may start or touch the session).
    let mut usage = sub == "gain" && rest.iter().any(|a| a != "--history");
    if sub == "state" {
        match rest.first().map(String::as_str) {
            None => {}
            Some("checkpoint" | "resume") => {}
            Some("goal") => {
                let clear = rest.get(1).map(String::as_str) == Some("--clear");
                if !clear && js_json::js_trim(&rest[1..].join(" ")).is_empty() {
                    usage = true;
                }
            }
            _ => usage = true,
        }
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
    if usage {
        return Some(crate::usage_exit());
    }
    let home = Path::new(&home);
    if sub == "session" && !rest.is_empty() {
        let text = js_json::stringify(&session_policy(&cwd, home)?, "");
        let mut out = io::stdout().lock();
        return Some(
            match out
                .write_all(format!("{text}\n").as_bytes())
                .and_then(|()| out.flush())
            {
                Ok(()) => 0,
                Err(_) => 1,
            },
        );
    }
    if sub == "state"
        && matches!(
            rest.first().map(String::as_str),
            Some("checkpoint" | "resume")
        )
    {
        let text = match crate::checkpoint::state_cli(home, &session, &cwd, rest)? {
            Ok(text) => text,
            Err(message) => return Some(crate::error_exit(&message)),
        };
        let mut out = io::stdout().lock();
        return Some(
            match out
                .write_all(format!("{text}\n").as_bytes())
                .and_then(|()| out.flush())
            {
                Ok(()) => 0,
                Err(_) => 1,
            },
        );
    }
    let text = match sub.as_str() {
        "gain" => js_json::stringify(
            &collect_session_stats(home, &session, rest.iter().any(|a| a == "--history")).ok()?,
            "  ",
        ),
        "session" => {
            let stats = collect_session_stats(home, &session, false).ok()?;
            let state = Ledger::new(home, &session).read().ok()?;
            js_json::stringify(
                &obj(vec![("state", public_state(&state)), ("stats", stats)]),
                "  ",
            )
        }
        "stats" => {
            let s = collect_session_stats(home, &session, false).ok()?;
            let g = |k: &str| num_text(s.get(k));
            [
                format!("[MANA STATS] session={}", g("sessionId")),
                format!(
                    "executions={} mcp={} cli={}",
                    g("executions"),
                    g("mcpExecutions"),
                    g("cliExecutions")
                ),
                format!(
                    "raw_tokens={} returned_tokens={}",
                    g("rawTokens"),
                    g("returnedTokens")
                ),
                format!(
                    "saved_tokens={} reduction={}%",
                    g("savedTokens"),
                    g("reductionPercent")
                ),
                format!(
                    "avg_execution_ms={} avg_reducer_ms={}",
                    g("averageExecutionMs"),
                    g("averageReducerMs")
                ),
                format!(
                    "retrievals={} mcp_retrievals={} retrieval_rate={}%",
                    g("retrievalCount"),
                    g("mcpRetrievalCount"),
                    g("retrievalRatePercent")
                ),
                "coverage=requires_agent_transcript_analysis".to_owned(),
            ]
            .join("\n")
        }
        _ => match rest.first().map(String::as_str) {
            None => js_json::stringify(
                &public_state(&Ledger::new(home, &session).read().ok()?),
                "  ",
            ),
            _ => {
                let clear = rest.get(1).map(String::as_str) == Some("--clear");
                let goal = rest[1..].join(" ");
                let next = Ledger::new(home, &session)
                    .set_goal(if clear { None } else { Some(&goal) })
                    .ok()?;
                js_json::stringify(&public_state(&next), "  ")
            }
        },
    };
    let mut out = io::stdout().lock();
    if out
        .write_all(format!("{text}\n").as_bytes())
        .and_then(|()| out.flush())
        .is_err()
    {
        return Some(1);
    }
    Some(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_number_helpers() {
        assert_eq!(to_fixed1(37.25), 37.3);
        assert_eq!(to_fixed1(0.75), 0.8);
        assert_eq!(to_fixed1(12.34), 12.3);
        assert_eq!(to_fixed1(-0.25), -0.3);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
    }
}
