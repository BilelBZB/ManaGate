//! Conservative Maven output projection.
//!
//! Only known informational progress messages are discarded, and only after
//! observing a complete English Maven footer. All other lines, their ordering,
//! multiplicity, original module tags and diagnostic continuations are retained.
//! This projection never decides the process status or counts successful tests.
//! Historical Maven filter provenance and regression fixtures remain private.

use crate::filters::strip_ansi;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum MvnPhase {
    Test,
    Compile,
    Package,
    Passthrough,
}

pub(super) fn is_quiet(args: &[String]) -> bool {
    args.iter().any(|arg| matches!(arg.as_str(), "-q" | "--quiet"))
}

pub fn detect_phase(args: &[String]) -> MvnPhase {
    let goal = args.iter().rev().find(|arg| !arg.starts_with('-'));
    match goal.map(String::as_str) {
        Some("test" | "integration-test") => MvnPhase::Test,
        Some("compile" | "test-compile") => MvnPhase::Compile,
        Some("package" | "install" | "verify" | "deploy") => MvnPhase::Package,
        _ => MvnPhase::Passthrough,
    }
}

/// Classify against the log message, without modifying the original output.
/// Only daemon mode can interpret an extra bracketed module identifier.
fn message(line: &str, daemon: bool) -> &str {
    if daemon {
        if let Some((tag, rest)) = line.strip_prefix('[').and_then(|s| s.split_once("] ")) {
            if !tag.is_empty()
                && !tag.chars().any(|ch| ch.is_whitespace() || ch == ']')
                && !matches!(tag, "INFO" | "WARN" | "WARNING" | "ERROR" | "DEBUG" | "TRACE" | "FATAL")
            {
                return rest;
            }
        }
    }
    line
}

static SENSITIVE_SIGNAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:ERROR|ERREUR|FATAL|FAILURE|SQLSTATE|Exception|WARNING|WARN)\b|ÉCHEC|ECHEC|Exception:|Caused by:|Causé par\s*:|\.java:\[?\d+")
        .expect("diagnostic guard")
});
static PROGRESS_SHAPES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"^Compiling \d+ source files? with javac ",
        r"^--- [A-Za-z0-9_.-]+:\S+ .+ ---$",
        r"^from (?:[^ ]*[\\/])?pom\.xml$",
        r"^Tests run: \d+, Failures: 0, Errors: 0, Skipped: \d+, Time elapsed: .+ -- in \S+$",
    ].iter().map(|pattern| Regex::new(pattern).expect("progress shape")).collect()
});

fn routine_progress(s: &str) -> bool {
    matches!(s,
        "BuildTimeEventSpy is registered."
        | "Recompiling the module because of changed source code."
        | "Nothing to compile - all classes are up to date.")
        || [
            "Processing build on daemon ",
            "Using the SmartBuilder implementation with a thread count of ",
            "Using the MultiThreadedBuilder implementation with a thread count of ",
            "Downloading from ",
            "Downloaded from ",
        ].iter().any(|prefix| s.starts_with(*prefix))
        || PROGRESS_SHAPES.iter().any(|pattern| pattern.is_match(s))
}

fn project(raw: &str, daemon: bool) -> String {
    let clean = strip_ansi(raw);
    let complete = clean.lines().any(|line| matches!(message(line, daemon).trim_end(),
        "[INFO] BUILD SUCCESS" | "[INFO] BUILD FAILURE" | "[ERROR] BUILD SUCCESS" | "[ERROR] BUILD FAILURE"));
    if !complete {
        return clean.into_owned();
    }
    let mut output = String::new();
    for line in clean.split_inclusive('\n') {
        let core = message(line.trim_end_matches(['\r', '\n']), daemon);
        let discard = core.strip_prefix("[INFO] ").is_some_and(|info| {
            !SENSITIVE_SIGNAL.is_match(core) && routine_progress(info.trim())
        });
        if !discard {
            output.push_str(line);
        }
    }
    output
}

pub fn filter_surefire(raw: &str, daemon: bool) -> String {
    project(raw, daemon)
}
pub fn filter_compile(raw: &str, daemon: bool) -> String {
    project(raw, daemon)
}
pub fn filter_package(raw: &str, daemon: bool) -> String {
    project(raw, daemon)
}

/// Quiet output is already sparse: never discard unclassified evidence.
pub fn filter_quiet(raw: &str, _daemon: bool) -> String {
    strip_ansi(raw).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn complete_synthetic_projection_exact() {
        let input = "[alpha] [INFO] Processing build on daemon demo\n[beta] [ERROR] file.java:[2,3] ERROR\n  symbol: A\n[alpha] [INFO] Application output\n[INFO] BUILD FAILURE\n";
        let expected = "[beta] [ERROR] file.java:[2,3] ERROR\n  symbol: A\n[alpha] [INFO] Application output\n[INFO] BUILD FAILURE\n";
        assert_eq!(filter_surefire(input, true), expected);
        assert_eq!(filter_compile(input, true), expected);
        assert_eq!(filter_package(input, true), expected);
        assert_eq!(filter_surefire(input, false), input);
        assert_eq!(filter_quiet(input, true), input);
    }
    #[test]
    fn incomplete_or_localized_logs_remain_available() {
        for input in [
            "[INFO] Processing build on daemon demo\n[ERROR] interrupted\n",
            "[INFO] Processing build on daemon demo\n[INFO] ÉCHEC DE LA CONSTRUCTION\n",
            "[INFO] Processing build on daemon demo\n[INFO] BUILD SUCC",
        ] {
            assert_eq!(filter_compile(input, false), input);
        }
    }
    #[test]
    fn progress_only_when_complete_and_without_diagnostic() {
        let complete = "[INFO] Processing build on daemon demo\n[INFO] Using the SmartBuilder implementation with a thread count of 4\n[INFO] BUILD SUCCESS\n";
        assert_eq!(filter_compile(complete, false), "[INFO] BUILD SUCCESS\n");
        let diagnostics = "[INFO] Downloading from example: error\n[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0\n[WARNING] review configuration\n[INFO] BUILD FAILURE\n";
        assert_eq!(filter_package(diagnostics, false), diagnostics);
    }
    #[test]
    fn phase_and_quiet_dispatch_remain_explicit() {
        assert_eq!(detect_phase(&["clean".into(),"test".into(),"-q".into()]), MvnPhase::Test);
        assert!(is_quiet(&["-q".into()]));
        assert_eq!(detect_phase(&["verify".into()]), MvnPhase::Package);
        assert_eq!(detect_phase(&["compile".into()]), MvnPhase::Compile);
        assert_eq!(detect_phase(&["dependency:tree".into()]), MvnPhase::Passthrough);
    }
}
