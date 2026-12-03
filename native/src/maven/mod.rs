//! Native Maven rendering consumes the already-frozen, redacted Surefire/Failsafe projection.
mod lanes;
use lanes::{detect_phase, MvnPhase};
use regex::Regex;
use serde::Deserialize;
use std::{
    collections::HashSet,
    io::{self, Read, Write},
    sync::LazyLock,
};

#[derive(Deserialize)]
struct Counts {
    tests: u64,
    failures: u64,
    errors: u64,
    skipped: u64,
}
#[derive(Deserialize)]
struct Case {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    message: String,
    detail: String,
}
#[derive(Deserialize)]
struct Evidence {
    total: Counts,
    failed: Vec<Case>,
    stale: usize,
    invalid: usize,
    valid: usize,
    partial: usize,
    unreadable: usize,
    reports: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    id: String,
    args: Vec<String>,
    daemon: bool,
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
    timed_out: bool,
    signal: Option<String>,
    tree_kill_failed: bool,
    evidence: Evidence,
}
static DIAGNOSTIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:ERROR|ERREUR|FATAL|FAILURE|ÉCHEC|ECHEC|SQLSTATE|Exception)\b|Exception:|Caused by:|Causé par\s*:|\.java:\[?\d+").unwrap()
});
static CAUSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(Caused by:|Suppressed:|Causé par\s*:)|\b(SQLSTATE|ORA-\d+)").unwrap()
});
static FRAMEWORK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^at (org\.(springframework|junit|apache\.maven)\.|java\.|jdk\.|sun\.|org\.gradle\.)",
    )
    .unwrap()
});
static BUILD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:\[[^\]\s]+\] )?(?:\[(?:INFO|ERROR)\] )?BUILD (SUCCESS|FAILURE)$").unwrap()
});

fn filtered(raw: &str, args: &[String], daemon: bool) -> String {
    match detect_phase(args) {
        MvnPhase::Passthrough => raw.to_owned(),
        _ if lanes::is_quiet(args) => lanes::filter_quiet(raw, daemon),
        MvnPhase::Test => lanes::filter_surefire(raw, daemon),
        MvnPhase::Compile => lanes::filter_compile(raw, daemon),
        MvnPhase::Package => lanes::filter_package(raw, daemon),
    }
}
fn render(input: Input) -> serde_json::Value {
    let e = input.evidence;
    let raw = format!("{}\n{}", input.stdout, input.stderr);
    let clean = crate::filters::strip_ansi(&raw);
    let mut build = "UNVERIFIED";
    for marker in clean.lines().filter_map(|line| BUILD.captures(line.trim())) {
        if &marker[1] == "FAILURE" {
            build = "FAIL";
            break;
        }
        build = "PASS";
    }
    let counts = e.total;
    let failures = counts.failures + counts.errors;
    let interrupted = input.timed_out || input.signal.is_some() || input.exit_code.is_none();
    let incomplete = e.partial + e.invalid + e.unreadable > 0;
    let tests = if failures > 0 {
        "FAIL"
    } else if e.valid == 0 {
        "UNVERIFIED"
    } else if interrupted || incomplete {
        "PARTIAL"
    } else if counts.tests == 0 {
        "EMPTY"
    } else if counts.tests == counts.skipped {
        "SKIPPED"
    } else {
        "PASS"
    };
    let status = if interrupted {
        "UNKNOWN"
    } else if input.exit_code != Some(0) || build == "FAIL" || tests == "FAIL" {
        "FAIL"
    } else if build == "PASS" || tests == "PASS" {
        "PASS"
    } else {
        "UNKNOWN"
    };
    let exit = input
        .exit_code
        .map_or_else(|| "unknown".into(), |c| c.to_string());
    let facts = format!("process_exit={exit} build={build} test_status={tests}");
    let mut lines = vec!["[MAVEN]".into(), status.into(), facts.clone()];
    if input.timed_out {
        lines.push("timed_out=true".into())
    }
    if e.stale > 0 {
        lines.push(format!("reports_stale={}", e.stale))
    }
    if e.partial > 0 {
        lines.push(format!("suites_partial={}", e.partial))
    }
    if incomplete {
        lines.push(format!(
            "reports_unusable={} directories_unreadable={}",
            e.invalid, e.unreadable
        ))
    }
    if let Some(sig) = input.signal {
        lines.push(format!("signal={sig}"))
    }
    if input.tree_kill_failed {
        lines.push("process_tree_termination=unconfirmed".into())
    }
    if e.valid > 0 {
        lines.push(format!(
            "tests={} failed={failures} skipped={}",
            counts.tests, counts.skipped
        ))
    } else {
        lines.push("structured_reports=none_fresh".into())
    }
    if e.reports > 0 {
        lines.push(format!(
            "reports={}; mana result report {}",
            e.reports, input.id
        ))
    }
    if status != "PASS" || e.valid == 0 {
        // Phase and lane selection supplies the meaningful Maven lines. Recover all protected raw diagnostics.
        let body = filtered(&clean, &input.args, input.daemon);
        let mut seen = HashSet::new();
        let raw_lines: Vec<_> = clean.lines().collect();
        let critical: HashSet<_> = raw_lines
            .iter()
            .copied()
            .filter(|l| DIAGNOSTIC.is_match(l))
            .collect();
        if critical.len() > 40 {
            lines.push(format!("diagnostics_total={}", critical.len()));
        }
        for line in body.lines().filter(|l| {
            !l.trim().is_empty()
                && (DIAGNOSTIC.is_match(l)
                    || l.contains("Reactor Summary")
                    || l.contains(" FAILURE "))
        }) {
            if seen.insert(line) {
                lines.push(line.into());
            }
        }
        for (i, line) in raw_lines.iter().enumerate() {
            if critical.contains(line) {
                for l in raw_lines
                    .iter()
                    .skip(i)
                    .take(3)
                    .copied()
                    .filter(|s| !s.trim().is_empty())
                {
                    if seen.insert(l) {
                        lines.push(l.into());
                    }
                }
            }
        }
    }
    for (i, c) in e.failed.iter().enumerate() {
        lines.push(c.id.clone());
        lines.push(
            [c.kind.as_str(), c.message.as_str()]
                .into_iter()
                .filter(|v| !v.is_empty())
                .collect::<Vec<_>>()
                .join(": "),
        );
        let detail: Vec<_> = c
            .detail
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        for (j, l) in detail.iter().enumerate() {
            if j == 0 || CAUSE.is_match(l) {
                lines.push((*l).into())
            }
        }
        if i < 10 {
            let frames: Vec<_> = detail
                .iter()
                .copied()
                .filter(|l| l.starts_with("at "))
                .collect();
            let project = frames.iter().any(|l| !FRAMEWORK.is_match(l));
            let selected: Vec<_> = frames
                .iter()
                .filter(|l| !project || !FRAMEWORK.is_match(l))
                .take(6)
                .collect();
            let omitted = frames.len() - selected.len();
            lines.extend(selected.into_iter().map(|l| (*l).to_owned()));
            if omitted > 0 {
                lines.push(format!("stack_frames_omitted={omitted}"))
            }
        }
    }
    if e.failed.len() > 10 {
        lines.push(format!(
            "test_details_omitted={}; mana result report {}",
            e.failed.len() - 10,
            input.id
        ))
    }
    if failures > e.failed.len() as u64 {
        lines.push(format!(
            "failure_ids_unavailable={}",
            failures - e.failed.len() as u64
        ))
    }
    lines.push(format!("result={}", input.id));
    lines.retain(|l| !l.is_empty());
    serde_json::json!({"status":status,"facts":facts,"text":crate::filters::redact(&lines.join("\n")),"uncertain":tests!="PASS"})
}
pub fn observation() -> Result<(), Box<dyn std::error::Error>> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let mut bytes = Vec::new();
    io::stdin().lock().take(LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > LIMIT {
        return Err("Maven projection exceeds native budget".into());
    }
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &render(serde_json::from_slice(&bytes)?))?;
    out.flush()?;
    Ok(())
}
#[cfg(test)]
mod tests {
    #[test]
    fn daemon_goldens() {
        macro_rules! golden {
            ($name:literal,$phase:literal) => {{
                let raw = include_str!(concat!(
                    "../../../benchmarks/native/fixtures/maven-lanes/",
                    $name,
                    "_raw.txt"
                ))
                .replace("\r\n", "\n");
                let expected = include_str!(concat!(
                    "../../../benchmarks/native/fixtures/maven-lanes/",
                    $name,
                    "_expected.txt"
                ))
                .replace("\r\n", "\n");
                assert_eq!(
                    super::filtered(&raw, &[$phase.into()], true),
                    expected,
                    $name
                );
            }};
        }
        golden!("mvnd_test_fail", "test");
        golden!("mvnd_reactor_pass", "package");
        golden!("mvnd_reactor_fail", "package");
        golden!("mvnd_compile_error", "compile");
    }
}
