//! Result reuse advice (roadmap R5, advisory mode): `mana reuse -- <command…>` and the MCP
//! lookup `evidence` with the query prefix `reuse:` (no schema change).
//!
//! It finds the most recent run of exactly the same command in the same session and working
//! directory, then checks whether its recorded result still describes the workspace:
//! - arguments: executable and arguments identical (no normalisation beyond that);
//! - working context: same directory, same session; the run exited (no timeout, no signal);
//! - volatility: commands whose output depends on time, network or processes are never reusable;
//! - freshness: older than [`MAX_AGE_MS`] is stale;
//! - files and dependencies: any workspace file modified after the run (Git's `HEAD`, `index` and
//!   refs included, so a commit, checkout or stage counts) makes it stale; the family's dependency
//!   files (`pom.xml`, `package.json`, lock files…) are named when they are among them. A tree too
//!   large to scan within [`SCAN_LIMIT`] entries gives `unknown`, never `reusable`.
//!
//! Advice only: it never skips, replaces or deletes an execution. `reusable` means the recorded
//! result can be read back (`mana recall <id>`) instead of running the command again.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// A result older than this is stale whatever the files say (30 minutes).
pub const MAX_AGE_MS: f64 = 30.0 * 60.0 * 1000.0;
/// Files modified up to this long before the run's end still count as changed (coarse clocks).
pub const TIMESTAMP_MARGIN_MS: f64 = 2000.0;
/// Bound on the directory entries visited when looking for changed files.
pub const SCAN_LIMIT: usize = 50_000;
/// Directories whose content is build output or dependencies, not inputs of a command.
const SKIPPED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    ".tmp",
    ".tmp-dist",
    ".tmp-test",
];

/// Whether the command's output depends on time, the network or live processes.
pub fn volatile(executable: &str, args: &[String]) -> bool {
    let name = Path::new(executable)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(executable)
        .to_ascii_lowercase();
    let first = args.first().map(String::as_str).unwrap_or("");
    match name.as_str() {
        "date" | "time" | "uptime" | "curl" | "wget" | "ping" | "ps" | "top" | "htop"
        | "netstat" | "ss" | "nslookup" | "dig" | "gh" | "kubectl" | "tasklist" | "get-date" => {
            true
        }
        "git" => matches!(
            first,
            "fetch" | "pull" | "push" | "ls-remote" | "remote" | "clone"
        ),
        "docker" | "podman" => matches!(first, "ps" | "logs" | "stats" | "events" | "pull"),
        "npm" | "pnpm" | "yarn" => matches!(
            first,
            "view" | "outdated" | "info" | "search" | "audit" | "install" | "update"
        ),
        "mvn" | "mvnw" | "gradle" | "gradlew" => {
            args.iter().any(|a| a == "-U" || a.contains("dependency:"))
        }
        _ => false,
    }
}

/// Dependency files of a command family (relative names): reported when they changed.
pub fn dependency_files(executable: &str) -> &'static [&'static str] {
    let name = Path::new(executable)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(executable)
        .to_ascii_lowercase();
    match name.as_str() {
        "mvn" | "mvnw" => &["pom.xml"],
        "gradle" | "gradlew" => &[
            "build.gradle",
            "build.gradle.kts",
            "settings.gradle",
            "gradle.properties",
        ],
        "npm" | "npx" | "node" | "pnpm" | "yarn" | "tsc" | "ng" | "jest" | "vitest" => &[
            "package.json",
            "package-lock.json",
            "pnpm-lock.yaml",
            "yarn.lock",
            "tsconfig.json",
        ],
        "cargo" => &["Cargo.toml", "Cargo.lock"],
        "python" | "python3" | "pytest" | "pip" => {
            &["pyproject.toml", "requirements.txt", "setup.cfg"]
        }
        "git" => &[".git/HEAD", ".git/index"],
        _ => &[],
    }
}

/// Files under `root` modified strictly after `since_ms`: `(changed, truncated)`. Of the Git
/// directory (found upwards, linked worktrees included) `HEAD`, `packed-refs` and `refs/` count;
/// the index is compared by content fingerprint in [`advise`], not here. Build and dependency
/// directories are skipped.
pub fn changed_since(root: &Path, since_ms: f64) -> (Vec<String>, bool) {
    let mut changed = Vec::new();
    let mut visited = 0usize;
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let newer = |p: &Path| {
        std::fs::symlink_metadata(p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .is_some_and(|d| d.as_secs_f64() * 1000.0 > since_ms)
    };
    let git = crate::git_index::find_git_dir(root).unwrap_or_else(|| root.join(".git"));
    for inside in ["HEAD", "packed-refs"] {
        let p = git.join(inside);
        if p.is_file() && newer(&p) {
            changed.push(format!(".git/{inside}"));
        }
    }
    if git.join("refs").is_dir() {
        stack.push(git.join("refs"));
    }
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > SCAN_LIMIT {
                return (changed, true);
            }
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_dir() {
                // `.git` itself is skipped; only its `refs/` (pushed above) is walked.
                let in_git = path != git && path.starts_with(&git);
                if (!in_git && (name == ".git" || SKIPPED_DIRS.contains(&name.as_ref())))
                    || kind.is_symlink()
                {
                    continue;
                }
                stack.push(path);
            } else if newer(&path) {
                let shown = match path.strip_prefix(&git) {
                    Ok(inside) => format!(".git/{}", inside.to_string_lossy()),
                    Err(_) => path
                        .strip_prefix(root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .into_owned(),
                };
                changed.push(shown.replace('\\', "/"));
            }
        }
    }
    changed.sort();
    changed.dedup();
    (changed, false)
}

/// The advice for running `executable args` now in `cwd`, from the session's receipts.
pub fn advise(
    home: &Path,
    session: &str,
    cwd: &Path,
    executable: &str,
    args: &[String],
    now_ms: f64,
) -> Value {
    let wanted = std::iter::once(executable.to_owned())
        .chain(args.iter().cloned())
        .collect::<Vec<_>>();
    let command = crate::filters::redact(&wanted.join(" "));
    let root = home.join("sessions").join(session);
    let cwd_text = cwd.to_string_lossy().to_string();
    let mut best: Option<(f64, String, Value)> = None;
    let observations = std::fs::read(root.join("state.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|s| s.get("observations").cloned())
        .and_then(|o| o.as_array().cloned())
        .unwrap_or_default();
    for o in observations {
        let Some(id) = o.get("id").and_then(Value::as_str) else {
            continue;
        };
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            continue;
        }
        let Some(meta) = std::fs::read(root.join("results").join(id).join("metadata.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        else {
            continue;
        };
        let recorded: Vec<String> = std::iter::once(
            meta.get("executable")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned(),
        )
        .chain(
            meta.get("args")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned),
        )
        .collect();
        if recorded != wanted || meta.get("cwd").and_then(Value::as_str) != Some(cwd_text.as_str())
        {
            continue;
        }
        let at = o.get("at").and_then(Value::as_f64).unwrap_or(0.0);
        if best.as_ref().is_none_or(|(t, _, _)| at > *t) {
            best = Some((at, id.to_owned(), meta));
        }
    }
    let Some((at, id, meta)) = best else {
        return json!({"mode":"advisory","command":command,"verdict":"none","reasons":["no earlier run of this exact command in this session and directory"]});
    };
    let finished = meta
        .get("finishedAt")
        .and_then(Value::as_str)
        .and_then(crate::checkpoint::iso_instant)
        .unwrap_or(at);
    let age = (now_ms - finished).max(0.0);
    let mut reasons: Vec<String> = Vec::new();
    let mut verdict = "reusable";
    if meta.get("timedOut").and_then(Value::as_bool) == Some(true)
        || !meta.get("signal").is_none_or(Value::is_null)
    {
        reasons.push("the earlier run did not complete (timeout or signal)".into());
        verdict = "stale";
    }
    if volatile(executable, args) {
        reasons.push("the output depends on time, network or live processes".into());
        verdict = "stale";
    }
    if age > MAX_AGE_MS {
        reasons.push(format!(
            "older than {} minutes",
            (MAX_AGE_MS / 60000.0) as u64
        ));
        verdict = "stale";
    }
    // Two seconds of margin: file systems with coarse timestamps (FAT: 2 s) could otherwise hide
    // a change made right after the run. The margin can only turn `reusable` into `stale`.
    let (mut changed, truncated) = changed_since(cwd, finished - TIMESTAMP_MARGIN_MS);
    let dependencies: Vec<&str> = dependency_files(executable)
        .iter()
        .copied()
        .filter(|d| {
            changed
                .iter()
                .any(|c| c == d || c.ends_with(&format!("/{d}")))
        })
        .collect();
    // The Git index: compared by content with the fingerprint recorded right after the run, so a
    // staging, commit or checkout is seen even within the same millisecond and the run's own
    // stat-cache refresh is not a change. Without a usable fingerprint (older receipt, index v4,
    // failed write), any index write since the run started counts (never a false `reusable`).
    if let Some(now) = crate::git_index::fingerprint(cwd) {
        let recorded = std::fs::read(root.join("results").join(&id).join("git-index.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| v.get("index").and_then(Value::as_str).map(str::to_owned));
        let index_changed = match (recorded, now) {
            (Some(before), Some(after)) => before != after,
            _ => {
                let started = meta
                    .get("startedAt")
                    .and_then(Value::as_str)
                    .and_then(crate::checkpoint::iso_instant)
                    .unwrap_or(finished);
                crate::git_index::find_git_dir(cwd).is_some_and(|g| {
                    std::fs::symlink_metadata(g.join("index"))
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .is_some_and(|d| d.as_secs_f64() * 1000.0 > started - TIMESTAMP_MARGIN_MS)
                })
            }
        };
        if index_changed {
            changed.push(".git/index".to_owned());
            changed.sort();
        }
    }
    if !changed.is_empty() {
        reasons.push(format!(
            "{} workspace file(s) changed after the run",
            changed.len()
        ));
        verdict = "stale";
    }
    if truncated && verdict == "reusable" {
        reasons.push(format!(
            "workspace too large to check within {SCAN_LIMIT} entries"
        ));
        verdict = "unknown";
    }
    if verdict == "reusable" {
        reasons.push("same command, directory and session; no file changed since; recent".into());
    }
    let tokens = std::fs::read(root.join("results").join(&id).join("reduced.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|r| {
            r.pointer("/delivery/tokens")
                .or_else(|| r.get("returnedTokenEstimate"))
                .and_then(Value::as_u64)
        })
        .unwrap_or(0);
    json!({
        "mode": "advisory",
        "command": command,
        "verdict": verdict,
        "resultId": id,
        "exitCode": meta.get("exitCode").cloned().unwrap_or(Value::Null),
        "ageMs": age.round(),
        "changedFiles": changed.iter().take(8).map(|c| crate::filters::redact(c)).collect::<Vec<_>>(),
        "changedCount": changed.len(),
        "changedDependencies": dependencies,
        "reasons": reasons,
        "deliveredTokens": tokens,
        "next": if verdict == "reusable" { format!("mana recall {id}") } else { "run the command".to_owned() },
    })
}

/// `mana reuse -- <command> [args…]`.
pub fn run_cli(args: &[String]) -> Option<i32> {
    let (sub, rest) = args.split_first()?;
    if sub != "reuse" {
        return None;
    }
    let [dash, command @ ..] = rest else {
        return Some(crate::usage_exit());
    };
    let Some((executable, argv)) = command.split_first().filter(|_| dash == "--") else {
        return Some(crate::usage_exit());
    };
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
    let advice = advise(
        Path::new(&home),
        &session,
        &cwd,
        executable,
        argv,
        crate::runtime::now_ms(),
    );
    println!("{advice}");
    Some(0)
}

/// The MCP `evidence` lookup extensions: `reuse: <command line>` and `repeats:`. `None` for any
/// other query, which keeps the ordinary evidence search.
pub fn lookup(query: &str, root: &Path, home: &Path, session: &str) -> Option<String> {
    let trimmed = query.trim();
    if trimmed == "repeats:" {
        return Some(
            crate::repeats::report(session, crate::repeats::session_runs(home, session))
                .to_string(),
        );
    }
    let line = trimmed.strip_prefix("reuse:")?.trim();
    let words: Vec<String> = line.split_whitespace().map(str::to_owned).collect();
    let Some((executable, args)) = words.split_first() else {
        return Some(
            json!({"mode":"advisory","verdict":"none","reasons":["supply a command after reuse:"]})
                .to_string(),
        );
    };
    Some(
        advise(
            home,
            session,
            root,
            executable,
            args,
            crate::runtime::now_ms(),
        )
        .to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn volatile_commands_are_never_reusable() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(volatile("git", &s(&["fetch"])));
        assert!(volatile("/usr/bin/curl", &s(&["https://x"])));
        assert!(volatile("docker", &s(&["ps"])));
        assert!(!volatile("git", &s(&["status"])));
        assert!(!volatile("mvn", &s(&["test"])));
        assert!(volatile("mvn", &s(&["-U", "test"])));
    }

    #[test]
    fn changed_files_skip_build_output_and_see_git_inputs() {
        let dir = std::env::temp_dir().join(format!("mana-reuse-{}", std::process::id()));
        let _ = std::fs::create_dir_all(dir.join("target"));
        let _ = std::fs::create_dir_all(dir.join(".git/objects"));
        std::fs::write(dir.join("a.txt"), "1").unwrap();
        let before = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs_f64()
            * 1000.0
            - 60_000.0;
        std::fs::write(dir.join("target/out.bin"), "x").unwrap();
        std::fs::write(dir.join(".git/objects/blob"), "x").unwrap();
        std::fs::write(dir.join(".git/index"), "x").unwrap();
        // `before` is a minute ago: the index write is well after the run.
        let (changed, truncated) = changed_since(&dir, before);
        assert!(!truncated);
        assert_eq!(
            changed,
            vec!["a.txt".to_string()],
            "the index is compared by fingerprint, not here"
        );
        let (none, _) = changed_since(&dir, before + 3_600_000.0);
        assert!(none.is_empty());
    }
}
