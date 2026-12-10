//! Command classification and argv redaction, native twins of `src/core/security/classifier.ts`
//! (`classifyCommand`, `isAllowedViaMcp`) and `redactCommandArgs` in
//! `src/core/redaction/value.ts` (R6, lot L1).
//!
//! These decide what MCP may execute, so the native port must refuse exactly what TypeScript
//! refuses. JavaScript regular expression semantics are reproduced explicitly:
//! - `/i` without the `u` flag folds ASCII letters only (`ſ` never matches `s`), hence letters are
//!   written as `[sS]` classes rather than with Rust's Unicode `(?i)`;
//! - `\b` is the ASCII word boundary and `\s` the ECMAScript whitespace set;
//! - the `DELETE FROM … (?!…WHERE)` lookahead, unsupported by the `regex` crate, is evaluated by
//!   hand on every candidate match.
//!
//! `path.basename` follows the host platform, like Node (`\` is a separator only on Windows).
//! Contract: `benchmarks/native/security-parity.mjs`.

use regex::Regex;
use std::path::Path;
use std::sync::LazyLock;

/// `SecurityClass`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SecurityClass {
    /// Ordinary command.
    Normal,
    /// Reveals the environment.
    Sensitive,
    /// Needs a terminal.
    Interactive,
    /// Never ends on its own.
    Streaming,
    /// Destroys data.
    Destructive,
}

impl SecurityClass {
    /// TypeScript spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Normal => "NORMAL",
            Self::Sensitive => "SENSITIVE",
            Self::Interactive => "INTERACTIVE",
            Self::Streaming => "STREAMING",
            Self::Destructive => "DESTRUCTIVE",
        }
    }
}

/// ECMAScript `\s`.
const WS: &str = r"[\t\n\x0B\x0C\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]";
/// ASCII word boundary, as JavaScript `\b` without the `u` flag.
const B: &str = r"(?-u:\b)";

/// `[xX]` for every ASCII letter of `word`, other characters kept.
fn ci(word: &str) -> String {
    word.chars()
        .map(|c| {
            if c.is_ascii_alphabetic() {
                format!("[{}{}]", c.to_ascii_lowercase(), c.to_ascii_uppercase())
            } else {
                regex::escape(&c.to_string())
            }
        })
        .collect()
}

static DESTRUCTIVE: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    let s = WS;
    let b = B;
    [
        format!(
            r"{b}{rm}{s}+-[^\n]*{r}[^\n]*{f}{b}",
            rm = ci("rm"),
            r = ci("r"),
            f = ci("f")
        ),
        format!(
            r"{b}{git}{s}+{push}{b}[^\n]*--{force}(?:-{with}-{lease})?{b}",
            git = ci("git"),
            push = ci("push"),
            force = ci("force"),
            with = ci("with"),
            lease = ci("lease")
        ),
        format!(r"{b}{t}{s}+{d}{b}", t = ci("terraform"), d = ci("destroy")),
        format!(r"{b}{k}{s}+{d}{b}", k = ci("kubectl"), d = ci("delete")),
        format!(
            r"{b}{drop}{s}+(?:{table}|{database}|{schema}){b}",
            drop = ci("DROP"),
            table = ci("TABLE"),
            database = ci("DATABASE"),
            schema = ci("SCHEMA")
        ),
        format!(r"{b}{t}{b}", t = ci("TRUNCATE")),
    ]
    .iter()
    .map(|p| Regex::new(p).expect("destructive pattern"))
    .collect()
});
static DELETE_FROM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"{B}{}{WS}+{}{B}", ci("DELETE"), ci("FROM"))).expect("delete pattern")
});
static WHERE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"{B}{}{B}", ci("WHERE"))).expect("where pattern"));
static DOCKER_LOGS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"{B}{}(?:{WS}+{})?{WS}+{}{B}",
        ci("docker"),
        ci("compose"),
        ci("logs")
    ))
    .expect("docker pattern")
});

/// `/\bDELETE\s+FROM\b(?![^;\n]*\bWHERE\b)/i`: some match not followed, before `;` or a newline,
/// by `WHERE`. Every start position is tried, as the JavaScript engine does.
fn delete_without_where(text: &str) -> bool {
    let mut start = 0;
    while let Some(m) = DELETE_FROM.find_at(text, start) {
        let rest = &text[m.end()..];
        let stop = rest.find([';', '\n']).unwrap_or(rest.len());
        if !WHERE.is_match(&rest[..stop]) {
            return true;
        }
        // Next candidate: the character after this match's start.
        start = m.start() + text[m.start()..].chars().next().map_or(1, char::len_utf8);
    }
    false
}

/// Node `path.basename` for the host platform (trailing separators ignored).
pub fn basename(p: &str) -> &str {
    let sep = |c: char| c == '/' || (cfg!(windows) && c == '\\');
    let trimmed = p.trim_end_matches(sep);
    let trimmed = if trimmed.is_empty() { p } else { trimmed };
    // Windows: a drive prefix (`C:`) is not part of the base name.
    let after_drive = if cfg!(windows) && trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' {
        &trimmed[2..]
    } else {
        trimmed
    };
    match after_drive.rfind(sep) {
        Some(i) => &after_drive[i + 1..],
        None if trimmed.chars().all(sep) => "",
        None => after_drive,
    }
}

fn contains(args: &[String], value: &str) -> bool {
    args.iter().any(|a| a == value)
}

/// `classifyCommand`.
pub fn classify(executable: &str, args: &[String]) -> SecurityClass {
    let base = basename(executable).to_lowercase();
    let rendered = format!("{base} {}", args.join(" "));
    // Every destructive pattern needs its ASCII keyword contiguously (case-insensitive): without
    // one, no pattern can match and none is compiled, which spares ordinary commands the regex
    // compilation on each launch (about 2 ms). Same verdicts by construction.
    let lower = rendered.to_ascii_lowercase();
    let keyword = ["rm", "push", "destroy", "delete", "drop", "truncate"]
        .iter()
        .any(|k| lower.contains(k));
    if keyword
        && (DESTRUCTIVE.iter().any(|r| r.is_match(&rendered)) || delete_without_where(&rendered))
    {
        return SecurityClass::Destructive;
    }
    if ["vim", "vi", "nano", "less", "more", "top", "htop", "watch"].contains(&base.as_str()) {
        return SecurityClass::Interactive;
    }
    let tail_follow = base == "tail" && contains(args, "-f");
    let docker_follow = args.iter().any(|a| a == "-f" || a == "--follow")
        && lower.contains("docker")
        && DOCKER_LOGS.is_match(&rendered);
    let streaming_arg = args.iter().any(|a| a == "--watch" || a == "--follow");
    let streaming_pattern = [
        "spring-boot:run",
        " run dev",
        "npm dev",
        "ng serve",
        "vite dev",
        "webpack serve",
    ]
    .iter()
    .any(|p| rendered.contains(p));
    if tail_follow || docker_follow || streaming_arg || streaming_pattern {
        return SecurityClass::Streaming;
    }
    let commit_editor = base == "git"
        && args.first().map(String::as_str) == Some("commit")
        && !args.iter().any(|a| {
            a == "-m"
                || a == "--message"
                || a.starts_with("--message=")
                || a == "-F"
                || a == "--file"
        });
    let database_shell = ["psql", "mysql", "sqlite3"].contains(&base.as_str())
        && !args
            .iter()
            .any(|a| ["-c", "--command", "-e", "--execute"].contains(&a.as_str()));
    let repl = ["node", "python", "python3"].contains(&base.as_str()) && args.is_empty();
    if commit_editor || database_shell || repl {
        return SecurityClass::Interactive;
    }
    // `/^(?:env|printenv|set)$/i` on the already lowercased base name.
    if ["env", "printenv", "set"].contains(&base.as_str()) {
        return SecurityClass::Sensitive;
    }
    SecurityClass::Normal
}

/// `isAllowedViaMcp`.
pub fn allowed_via_mcp(executable: &str, args: &[String]) -> bool {
    let base = basename(executable).to_lowercase();
    if classify(executable, args) != SecurityClass::Normal {
        return false;
    }
    if ["mvn", "mvnw", "mvnw.cmd"].contains(&base.as_str()) {
        let flags = ["-B", "-q", "-o", "--offline", "--batch-mode", "-ntp"];
        if args
            .iter()
            .any(|a| a.starts_with('-') && !flags.contains(&a.as_str()))
        {
            return false;
        }
        let goals = [
            "validate",
            "compile",
            "test-compile",
            "test",
            "package",
            "verify",
            "surefire:test",
        ];
        let positional: Vec<&String> = args.iter().filter(|a| !a.starts_with('-')).collect();
        return !positional.is_empty() && positional.iter().all(|g| goals.contains(&g.as_str()));
    }
    if base == "rg" || base == "rg.exe" {
        let allowed = [
            "-n",
            "-i",
            "-F",
            "-l",
            "-w",
            "--line-number",
            "--ignore-case",
            "--fixed-strings",
        ];
        return args.iter().any(|a| !a.starts_with('-'))
            && args
                .iter()
                .all(|a| !a.starts_with('-') || allowed.contains(&a.as_str()));
    }
    if base == "git" || base == "git.exe" {
        let Some((sub, rest)) = args.split_first() else {
            return false;
        };
        let allowed: &[&str] = match sub.as_str() {
            "status" => &[
                "--porcelain",
                "--porcelain=v1",
                "--short",
                "-s",
                "-z",
                "--branch",
            ],
            "diff" => &[
                "--stat",
                "--name-only",
                "--cached",
                "--no-ext-diff",
                "--no-textconv",
            ],
            "log" => &["-1", "--oneline", "--no-decorate"],
            "show" => &["--stat", "--oneline", "HEAD"],
            "rev-parse" => &["HEAD", "--show-toplevel", "--abbrev-ref"],
            _ => return false,
        };
        return !sub.is_empty() && rest.iter().all(|a| allowed.contains(&a.as_str()));
    }
    false
}

/// `redactCommandArgs`: shape-preserving argv redaction.
/// `isPathWithinRoot(root, candidate)`: `path.relative` of the two resolved paths is empty or does
/// not start with `..` (a first segment such as `..cache` counts as outside, as in TypeScript) and
/// is not absolute (another drive on Windows).
pub fn is_path_within_root(root: &Path, candidate: &Path) -> bool {
    use std::path::Component;
    let parts = |p: &Path| -> (String, Vec<String>) {
        let resolved = crate::runtime::resolve(p);
        let mut prefix = String::new();
        let mut names = Vec::new();
        for c in resolved.components() {
            match c {
                Component::Prefix(x) => prefix = x.as_os_str().to_string_lossy().to_lowercase(),
                Component::Normal(n) => names.push(n.to_string_lossy().into_owned()),
                _ => {}
            }
        }
        (prefix, names)
    };
    let ((rp, rn), (cp, cn)) = (parts(root), parts(candidate));
    if rp != cp {
        return false;
    }
    let same = |a: &String, b: &String| {
        if cfg!(windows) {
            a.to_lowercase() == b.to_lowercase()
        } else {
            a == b
        }
    };
    let common = rn.iter().zip(&cn).take_while(|(a, b)| same(a, b)).count();
    if common < rn.len() {
        return false;
    }
    cn.get(common).is_none_or(|first| !first.starts_with(".."))
}

/// `isSafeMcpExecutablePath(command, root)`: a bare allow-listed tool, or a Maven wrapper inside
/// the root.
pub fn is_safe_mcp_executable_path(executable: &str, cwd: &Path, root: &Path) -> bool {
    let normalized = executable.replace('\\', "/");
    let base = basename(executable).to_lowercase();
    if !normalized.contains('/') {
        return ["mvn", "mvnw", "mvnw.cmd", "git", "git.exe", "rg", "rg.exe"]
            .contains(&base.as_str());
    }
    if !["mvnw", "mvnw.cmd"].contains(&base.as_str()) {
        return false;
    }
    is_path_within_root(root, &cwd.join(executable))
}

pub fn redact_command_args(args: &[String]) -> Vec<String> {
    const FLAGS: [&str; 9] = [
        "--password",
        "--passwd",
        "--secret",
        "--token",
        "--access-token",
        "--auth-token",
        "--api-key",
        "--apikey",
        "--client-secret",
    ];
    let mut out = Vec::with_capacity(args.len());
    let mut redact_next = false;
    for arg in args {
        if redact_next {
            out.push("[REDACTED]".to_owned());
            redact_next = false;
            continue;
        }
        if FLAGS.contains(&arg.to_lowercase().as_str()) {
            out.push(arg.clone());
            redact_next = true;
            continue;
        }
        out.push(crate::filters::redact(arg));
    }
    out
}

/// `mana internal security`: one JSON request per line `{"executable":…,"args":[…]}`, answers
/// `{"class":…,"mcp":bool,"argv":[…]}` for the parity contract.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    #[derive(serde::Deserialize)]
    struct Request {
        executable: String,
        args: Vec<String>,
    }
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let r: Request = serde_json::from_str(&line?)?;
        serde_json::to_writer(
            &mut out,
            &serde_json::json!({
                "class": classify(&r.executable, &r.args).as_str(),
                "mcp": allowed_via_mcp(&r.executable, &r.args),
                "argv": redact_command_args(&r.args),
            }),
        )?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod prefilter_tests {
    use super::*;

    /// The keyword prefilter never changes a verdict: compare with the regexes alone.
    #[test]
    fn keyword_prefilter_keeps_every_verdict() {
        let samples = [
            "rm -rf build",
            "RM -Rf /tmp/x",
            "git push --force",
            "git push origin main --force-with-lease",
            "git push origin main",
            "terraform destroy",
            "kubectl delete pod x",
            "psql -c DROP TABLE users",
            "psql -c 'delete from t'",
            "psql -c 'DELETE FROM t WHERE id=1'",
            "truncate -s 0 f",
            "TRUNCATE",
            "git status",
            "ls -la",
            "npm test",
            "mvn -B test",
            "docker logs -f api",
            "docker compose logs --follow web",
            "docker ps",
            "echo format",
            "grep -r term .",
            "drop",
            "firmware --pushover",
            "git push\u{a0}--force",
        ];
        for line in samples {
            let mut words = line.split(' ');
            let exe = words.next().unwrap();
            let args: Vec<String> = words.map(str::to_owned).collect();
            let base = basename(exe).to_lowercase();
            let rendered = format!("{base} {}", args.join(" "));
            let regex_destructive = DESTRUCTIVE.iter().any(|r| r.is_match(&rendered))
                || delete_without_where(&rendered);
            assert_eq!(
                classify(exe, &args) == SecurityClass::Destructive,
                regex_destructive,
                "{line}"
            );
            let regex_docker = DOCKER_LOGS.is_match(&rendered)
                && args.iter().any(|a| a == "-f" || a == "--follow");
            if regex_docker {
                assert_eq!(classify(exe, &args), SecurityClass::Streaming, "{line}");
            }
        }
    }
}
