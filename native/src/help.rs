//! Native help of Mana Gate (`mana help [command]`, `mana --help`, `mana <command> --help`).
//!
//! Written for the Rust engine (decision of 11 December 2026): it documents what the native
//! binary serves, including the commands that only exist natively (`learn`, `self`, `value`,
//! `repeats`, `reuse`). The frozen TypeScript usage (`src/cli/usage.ts`) is no longer the source.
//! Every usage line starts with `mana <family>`, so the help of one command is its description
//! plus the usage lines of its family. `mana` with no argument and no terminal prints the usage on
//! stderr with exit code 2 (an invocation error); an explicit help request prints it on stdout
//! with exit code 0.

/// Full usage text, one line per invocation form.
pub const USAGE: &str = "Mana Gate (native)

Usage:
  mana help [command]                  this help, or the help of one command
  mana run [--observe] -- <command> [args...]
  mana reduce [--memory] -- <command> [args...]
  mana reduce --shell <powershell|bash> -- <one pipeline argument>
  mana observe <capture.json|->
  mana result show <id|last> [first-last]  (one-based canonical lines)
  mana result page <id|last> <stdout|stderr> [byte-offset] [byte-budget]
  mana result grep <id|last> <pattern> [pattern...]  (any of up to 20 literals, one call)
  mana result around <id|last> <pattern> [lines]
  mana result report <id> [report-number [byte-offset]]
  mana result diagnostics <id> [offset]
  mana result delta <base> <target>
  mana result restore <base> <patch.json>
  mana recall <id> [stdout|stderr [offset [bytes]] | --preview <stream> <age-in-turns> | --grep <pattern> | --lines <stream> <start> <count> | --ranges <stream> <ranges>]
  mana debug raw <id|last> [max-lines]
  mana context pack <token-budget> <result-id...>
  mana context search <id> [--passages|--hybrid] <query>
  mana context find <query>
  mana context find --sessions [--here] <query>  across recent sessions (--here: this project only)
  mana session policy
  mana session hook                    JSON on stdin; prints a scoped session ID
  mana session [codex|claude <transcript>]
  mana stats
  mana gain
  mana value [--days <n>] [--here]     measured and estimated value across sessions
  mana repeats                         repeated commands observed (advisory)
  mana reuse -- <command> [args...]    reusable earlier result for this command (advisory)
  mana learn [--holdout <0.1-0.9>] [--min <n>]  offline strategy evaluation (advisory)
  mana learn promote [--holdout <0.1-0.9>] [--min <n>]  write a disabled policy from promotable entries
  mana learn status                    policy id, state, enabled, applied, entries
  mana learn enable <policy-id>        explicit authorization of the reviewed policy
  mana learn disable
  mana learn reset                     retire the policy to learned/retired/
  mana learn rollback                  restore the last retired policy, disabled
  mana learn audit                     adjustments, strategies chosen and observed outcomes
  mana memory resume [--goal <text>] [--budget <tokens>]  smart resumption by goal and project
  mana memory handoff [--goal <text>] [--budget <tokens>]  the same, as text for another agent
  mana memory workflows [--min <n>]    command sequences repeated across sessions
  mana self status [--root <dir>]
  mana self verify <dir> [--root <dir>]
  mana self install <dir> [--root <dir>]
  mana self update <dir> --sha256 <hex> [--root <dir>]
  mana self rollback [--root <dir>]
  mana self cleanup [--root <dir>]
  mana self uninstall --yes [--root <dir>]
  mana activate <codex|gemini> --minimal [--mcp]
  mana activate <codex|claude> --adoption
  mana activate claude --observe
  mana activate <codex|claude|gemini> [--prompt-evidence]
  mana deactivate <codex|claude|gemini>
  mana adoption report [--verify]
  mana adoption label <codex|claude> <call-id> <requested|spontaneous>
  mana doctor [--context]
  mana mcp                             MCP server on stdio
  mana hook <codex|claude|gemini>
  mana codec decode <file>
  mana benchmark <runs.jsonl>
  mana benchmark transcript <codex-rollout.jsonl>
  mana discover <codex|claude> <transcript>
  mana coverage result <id>
  mana coverage <codex|claude> <jsonl-file-or-directory>
  mana state
  mana state goal <text|--clear>
  mana state checkpoint [files...]
  mana state resume
  mana skills search <terms>
  mana skills select <id> [--multi [--compact]] <goal>
  mana skills compose <goal> [--budget <tokens>]  complete reply, 64..20000 tokens (default 1500)
  mana skills sections <id>
  mana skills show <id> [--section <line> <sha256>]
  mana skills discover <terms>
  mana skills open-local <id> <revision>
  mana bridge import <mission.md|mission.json|delta.json>
  mana bridge export <id> <md|json> [version]
  mana bridge diff <id> <base-version> [target-version]
  mana bridge context <id> <query>
  mana bridge record <id> <base-sha> <event.json>
  mana bridge handoff <id> <terms>
  mana bridge report <id> [result-id...]
  mana bridge verify <id> <report.json>
  mana graph index
  mana graph map \"<mission>\" [token-budget]
  mana graph select \"<mission>\" [token-budget]
  mana graph impact <typescript-file> <line> <column>
  mana graph search <query> [limit]
  mana graph validate <graph.json>
  mana graph query <graph.json> <query> [limit]
  mana tools search <query> [catalog.md] [limit]
";

/// One description per command family; the usage lines come from `USAGE`.
pub const TOPICS: &[(&str, &str)] = &[
    ("help", "Shows this help, or the description and usage of one command."),
    ("run", "Runs a command, stores its complete output as evidence and returns a reduced result with an ID.\n--observe keeps the raw output on screen and only records the measurement."),
    ("reduce", "Like run, for hooks and wrappers: reduces one command or one shell pipeline.\n--memory keeps the evidence in memory only."),
    ("observe", "Stores an existing capture (JSON with executable, args, stdout, stderr, exitCode…) as a result."),
    ("result", "Reads a stored result exactly: lines, pages, literal grep, context around a match,\nreports, diagnostics, delta between two results and restore."),
    ("recall", "Bounded re-reading of a stored result (streams, previews, grep, line ranges)."),
    ("debug", "Raw output of a result for debugging (bounded)."),
    ("context", "Search inside stored outputs (lines, --passages, --hybrid), across the results of this session\n(find), across recent sessions and agents (find --sessions, --here for this project only), or\npack several results into one token budget. Line search ignores stop words."),
    ("session", "Session policy, scoped session IDs for hooks, and transcript sessions."),
    ("stats", "Counters of the current session."),
    ("gain", "Local token savings of the current session (local tokens, not a provider invoice)."),
    ("value", "Measured and estimated value across sessions, kept apart."),
    ("repeats", "Repeated commands observed across results (advisory)."),
    ("reuse", "Whether an identical earlier result can be reused for a command (advisory, runs nothing)."),
    ("learn", "Offline evaluation of delivery strategies on your own history (advisory, writes nothing),\nand the learned policy lifecycle:\n  promote   keeps only entries confirmed on the holdout that meet the promotion thresholds\n            (20 samples per engine, 5 % saving, candidate at least as complete as the arbiter,\n            comparable tool/project mix); writes the policy DISABLED; nothing promotable keeps\n            the current policy unchanged\n  status    shows the policy id, its state (valid, stale, empty, invalid), enabled and applied\n  enable    needs the policy id shown by status: the explicit authorization\n  disable   keeps the policy; reset retires it; rollback restores the last retired one, disabled\n  audit     separates adjustments of a predicted score, strategies finally chosen and outcomes\nA policy of another engine generation is stale and never applied."),
    ("memory", "Memory across sessions, by goal and project (advisory). resume: current goal and checkpoint\n(stale files, failures still open), earlier sessions of this project with a related goal, and the\nmost relevant evidence, each item with its relevance and exact token cost within --budget\n(default 1200; what does not fit is counted as omitted). handoff: the same as text for another\nagent, ending with its token cost. workflows: command sequences repeated across sessions,\ncandidates for a skill or a script."),
    ("self", "Installation of the native binary: status, verify, install, update with a SHA-256,\nrollback to the previous version, cleanup, uninstall."),
    ("activate", "Installs Mana Gate in one project for a client (files restorable byte for byte).\nProfiles: --minimal, --adoption (one MCP tool, short guide), --observe (Claude hook only)."),
    ("deactivate", "Restores the files Mana Gate changed for a client; a conflicting edit is reported, not overwritten."),
    ("adoption", "Adoption report from Mana Gate's own receipts (never client transcripts), and labels of calls."),
    ("doctor", "Engine, storage and per-client state in this project; --context adds context checks."),
    ("mcp", "MCP server on stdio (the client starts it)."),
    ("hook", "Client hook entry point (JSON on stdin)."),
    ("codec", "Decodes a compact table encoding back to its text."),
    ("benchmark", "Summarizes benchmark runs (JSONL) or a Codex rollout transcript."),
    ("discover", "Finds Mana Gate opportunities in a client transcript."),
    ("coverage", "What share of command output went through Mana Gate (one result or transcripts)."),
    ("state", "Mission state: goal, checkpoints of files, resume summary."),
    ("skills", "Search project skills, select sections (--multi, --compact), compose, show, discover or open a local skill at a revision.\nCompose names each omitted skill and keeps selected passages intact. tokens= sums the selected\nparts. delivered= counts the complete reply including separators, summary and final newline.\n--budget limits delivered=. Invalid budgets exit 2. If the summary cannot fit, exit 1 with no reply."),
    ("bridge", "Mission relay between agents: import, export, diff, context, record, handoff, report, verify."),
    ("graph", "Code graph of the workspace: index, mission map and selection, TypeScript impact,\nsearch, validation and query of a graph file. Answers are exact or refused, never approximated."),
    ("tools", "Searches an API catalog for a tool."),
];

/// Families of the usage, in order.
pub fn families() -> impl Iterator<Item = &'static str> {
    TOPICS.iter().map(|(name, _)| *name)
}

/// The help of one command: its description and its usage lines (None when unknown).
pub fn topic(name: &str) -> Option<String> {
    let (_, description) = TOPICS.iter().find(|(n, _)| *n == name)?;
    let prefix = format!("mana {name}");
    let lines: Vec<&str> = USAGE
        .lines()
        .filter(|l| {
            let t = l.trim_start();
            t == prefix
                || t.starts_with(&format!("{prefix} "))
                || (name == "stats" && t == "mana stats")
        })
        .collect();
    Some(format!(
        "mana {name}\n\n{description}\n\nUsage:\n{}\n",
        lines.join("\n")
    ))
}

/// `mana help [command]`, `mana --help`, `mana -h`, `mana <command> --help|-h`: stdout, exit 0;
/// an unknown command: the full usage on stderr, exit 2. None when `args` is not a help request.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let wanted = match args {
        [h] if h == "help" || h == "--help" || h == "-h" => None,
        [name, h] if (h == "--help" || h == "-h") && TOPICS.iter().any(|(n, _)| n == name) => {
            Some(name.as_str())
        }
        [h, name] if h == "help" => Some(name.as_str()),
        _ => return None,
    };
    match wanted {
        None => {
            println!("{USAGE}");
            Some(0)
        }
        Some(name) => match topic(name) {
            Some(text) => {
                print!("{text}");
                Some(0)
            }
            None => {
                eprintln!("Error: unknown command: {name}\n\n{USAGE}");
                Some(2)
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every subcommand the native dispatch accepts, audited from the Rust sources
    /// (main.rs, retrieval.rs, learn.rs, self_install.rs, integration.rs, stats.rs, skills.rs,
    /// bridge.rs, graph_workspace.rs, catalog.rs, codec.rs, coverage.rs). Adding a subcommand
    /// without documenting it fails here.
    const DISPATCHED: &[&str] = &[
        "run",
        "reduce",
        "reduce --shell",
        "observe",
        "result show",
        "result page",
        "result grep",
        "result around",
        "result report",
        "result diagnostics",
        "result delta",
        "result restore",
        "recall",
        "debug raw",
        "context pack",
        "context search",
        "context find",
        "session policy",
        "session hook",
        "session",
        "stats",
        "gain",
        "value",
        "repeats",
        "reuse",
        "learn",
        "learn promote",
        "learn status",
        "learn enable",
        "learn disable",
        "learn reset",
        "learn rollback",
        "learn audit",
        "self status",
        "self verify",
        "self install",
        "self update",
        "self rollback",
        "self cleanup",
        "self uninstall",
        "activate",
        "deactivate",
        "adoption report",
        "adoption label",
        "doctor",
        "mcp",
        "hook",
        "codec decode",
        "benchmark",
        "benchmark transcript",
        "discover",
        "coverage result",
        "coverage",
        "state",
        "state goal",
        "state checkpoint",
        "state resume",
        "skills search",
        "skills select",
        "skills compose",
        "skills sections",
        "skills show",
        "skills discover",
        "skills open-local",
        "bridge import",
        "bridge export",
        "bridge diff",
        "bridge context",
        "bridge record",
        "bridge handoff",
        "bridge report",
        "bridge verify",
        "graph index",
        "graph map",
        "graph select",
        "graph impact",
        "graph search",
        "graph validate",
        "graph query",
        "tools search",
        "help",
    ];

    #[test]
    fn every_dispatched_command_is_documented() {
        for c in DISPATCHED {
            let p = format!("mana {c}");
            assert!(
                USAGE.lines().any(|l| {
                    let t = l.trim_start();
                    t == p || t.starts_with(&format!("{p} "))
                }),
                "undocumented: {p}"
            );
        }
    }

    #[test]
    fn every_usage_line_has_a_topic() {
        for l in USAGE
            .lines()
            .filter(|l| l.trim_start().starts_with("mana "))
        {
            let family = l.split_whitespace().nth(1).unwrap();
            assert!(topic(family).is_some(), "no topic for {family}");
            assert!(topic(family).unwrap().contains(l.trim_start()), "{l}");
        }
    }

    #[test]
    fn learn_help_names_the_whole_lifecycle() {
        let t = topic("learn").unwrap();
        for w in [
            "promote",
            "status",
            "enable <policy-id>",
            "disable",
            "reset",
            "rollback",
            "audit",
            "DISABLED",
        ] {
            assert!(t.contains(w), "{w}");
        }
    }
}
