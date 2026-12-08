//! Execution routing, native twin of `commandRoute` and `executableName` in
//! `src/core/execution/registry.ts` and of `filterProfile` in `src/reducers/filter-pipeline.ts`
//! (R6, lot L2).
//!
//! `reduceExecution` picks its reducer from this route, so the native `mana run` must route every
//! argv exactly as TypeScript does, including the declarative filter profiles and the
//! `MANA_FILTERS` allow-list. JavaScript semantics kept: `\d` is ASCII, `toLowerCase` is Unicode,
//! the executable name is split on both `/` and `\` on every platform, and `find` is specialized
//! only outside Windows (`process.platform`).
//!
//! Contract: `benchmarks/native/command-route-parity.mjs`.

use crate::filters::POLICY;
use crate::js_json::{self, JsValue};
use crate::security::{self, SecurityClass};

/// `RouteMode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// A structured reducer of its own.
    Specialized,
    /// A declarative filter profile.
    Filter,
    /// Line runs of a known tool.
    Generic,
    /// Output delivered as the tool printed it (security class, machine format, unknown tool).
    Native,
}

impl Mode {
    /// TypeScript spelling.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Specialized => "specialized",
            Self::Filter => "filter",
            Self::Generic => "generic",
            Self::Native => "native",
        }
    }
}

/// `Route`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Route {
    /// Reduction mode.
    pub mode: Mode,
    /// `family !== "GENERIC"`.
    pub recognized: bool,
    /// Tool family (`GIT`, `MAVEN`, a profile name in upper case, or `GENERIC`).
    pub family: String,
    /// Arguments after the global `git -C <dir>` / `--no-pager` options; the original argv otherwise.
    pub args: Vec<String>,
    /// Declarative profile, for `filter` routes only.
    pub profile: Option<String>,
    /// Why this mode was chosen.
    pub reason: String,
}

impl Route {
    /// The route as the JSON object TypeScript builds (keys in insertion order).
    pub fn to_js(&self) -> JsValue {
        let args = JsValue::Array(self.args.iter().cloned().map(JsValue::String).collect());
        let mut members = vec![
            (
                "mode".to_owned(),
                JsValue::String(self.mode.as_str().into()),
            ),
            ("reason".to_owned(), JsValue::String(self.reason.clone())),
            ("args".to_owned(), args),
            ("family".to_owned(), JsValue::String(self.family.clone())),
            ("recognized".to_owned(), JsValue::Bool(self.recognized)),
        ];
        if let Some(profile) = &self.profile {
            members.push(("profile".to_owned(), JsValue::String(profile.clone())));
        }
        JsValue::Object(members)
    }
}

/// `executableName`: last path segment on `/` or `\`, lower case, without `.exe`, `.cmd` or `.bat`.
pub fn executable_name(value: &str) -> String {
    let last = value.rsplit(['/', '\\']).next().unwrap_or("");
    let lower = last.to_lowercase();
    for ext in [".exe", ".cmd", ".bat"] {
        if let Some(stem) = lower.strip_suffix(ext) {
            return stem.to_owned();
        }
    }
    lower
}

/// `families`.
fn family_of(name: &str) -> &'static str {
    match name {
        "git" => "GIT",
        "rg" => "SEARCH",
        "tsc" => "TYPESCRIPT",
        "ng" => "ANGULAR",
        "docker" => "DOCKER",
        "psql" => "POSTGRESQL",
        "npm" => "NPM",
        "ls" => "LIST",
        "find" => "FIND",
        "cat" => "READ",
        "mvn" | "mvnd" | "mvnw" => "MAVEN",
        "liquibase" => "LIQUIBASE",
        _ => "GENERIC",
    }
}

/// `filterProfile(executable, args)`: first enabled profile of the command whose pattern matches.
pub fn filter_profile(executable: &str, args: &[String], enabled: Option<&str>) -> Option<String> {
    let cmd = executable_name(executable);
    if cmd.is_empty() {
        return None;
    }
    let names = POLICY.commands.get(&cmd)?;
    let rendered = std::iter::once(cmd.as_str())
        .chain(args.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ");
    // `if (enabled && …)`: an empty MANA_FILTERS enables everything.
    let enabled = enabled.filter(|e| !e.is_empty());
    names
        .iter()
        .find(|name| {
            if let Some(list) = enabled {
                if !list
                    .split(',')
                    .any(|s| js_json::js_trim(s) == name.as_str())
                {
                    return false;
                }
            }
            cmd == "g++"
                || POLICY
                    .profiles
                    .get(*name)
                    .is_some_and(|spec| spec.matches_command(&rendered))
        })
        .cloned()
}

fn ascii_digits(s: &str) -> bool {
    s.bytes().all(|b| b.is_ascii_digit())
}

/// `^(?:--untracked-files(?:=(?:all|normal|no))?|-u(?:all|normal|no)?)$`
fn status_flag(f: &str) -> bool {
    matches!(
        f,
        "--untracked-files"
            | "--untracked-files=all"
            | "--untracked-files=normal"
            | "--untracked-files=no"
            | "-u"
            | "-uall"
            | "-unormal"
            | "-uno"
    )
}

/// `^(?:--no-color|-n\d*|--max-count=\d+)$`
fn log_flag(f: &str) -> bool {
    f == "--no-color"
        || f.strip_prefix("-n").is_some_and(ascii_digits)
        || f.strip_prefix("--max-count=")
            .is_some_and(|d| !d.is_empty() && ascii_digits(d))
}

/// `^(?:-[rdt]+|--(?:name-only|name-status|full-tree|full-name|abbrev(?:=\d+)?))$`
fn tree_flag(f: &str) -> bool {
    if let Some(short) = f.strip_prefix('-').filter(|s| !s.starts_with('-')) {
        return !short.is_empty() && short.bytes().all(|b| matches!(b, b'r' | b'd' | b't'));
    }
    matches!(
        f,
        "--name-only" | "--name-status" | "--full-tree" | "--full-name" | "--abbrev"
    ) || f
        .strip_prefix("--abbrev=")
        .is_some_and(|d| !d.is_empty() && ascii_digits(d))
}

/// `^--(?:json|format|pretty|csv|porcelain|null|output)(?:=|$)`
fn explicit_format(a: &str) -> bool {
    let Some(rest) = a.strip_prefix("--") else {
        return false;
    };
    [
        "json",
        "format",
        "pretty",
        "csv",
        "porcelain",
        "null",
        "output",
    ]
    .iter()
    .any(|w| {
        rest.strip_prefix(w)
            .is_some_and(|t| t.is_empty() || t.starts_with('='))
    })
}

/// `^-[a-zA-Z]*[AHtFPRz0]`: some prefix of ASCII letters after `-` reaches one of the flags.
fn psql_machine_format(a: &str) -> bool {
    let Some(rest) = a.strip_prefix('-') else {
        return false;
    };
    for b in rest.bytes() {
        if b"AHtFPRz0".contains(&b) {
            return true;
        }
        if !b.is_ascii_alphabetic() {
            return false;
        }
    }
    false
}

/// `commandRoute(command)` on the original argv. `windows` stands for `process.platform === "win32"`.
pub fn command_route(
    executable: &str,
    original: &[String],
    windows: bool,
    filters_env: Option<&str>,
) -> Route {
    let name = executable_name(executable);
    let family = family_of(&name);
    let mut args: Vec<String> = original.to_vec();
    let make = |mode: Mode, reason: &str, args: &[String]| Route {
        mode,
        recognized: family != "GENERIC",
        family: family.to_owned(),
        args: args.to_vec(),
        profile: None,
        reason: reason.to_owned(),
    };
    let security = security::classify(&name, original);
    if security != SecurityClass::Normal {
        return make(Mode::Native, &security.as_str().to_lowercase(), &args);
    }
    if name == "git" {
        let mut i = 0;
        while i < args.len() {
            if args[i] == "-C" && args.get(i + 1).is_some_and(|d| !d.is_empty()) {
                i += 2;
            } else if args[i] == "--no-pager" {
                i += 1;
            } else {
                break;
            }
        }
        args.drain(..i);
        let sub = args.first().map(String::as_str).unwrap_or("");
        let end = args.iter().position(|a| a == "--");
        let upper = end.unwrap_or(args.len());
        let flags: Vec<&str> = if upper > 1 {
            args[1..upper]
                .iter()
                .map(String::as_str)
                .filter(|x| x.starts_with('-'))
                .collect()
        } else {
            Vec::new()
        };
        if sub == "ls-tree"
            && flags
                .iter()
                .any(|f| *f == "--name-only" || *f == "--name-status")
            && flags.iter().all(|f| tree_flag(f))
        {
            return make(Mode::Specialized, "git-tree", &args);
        }
        let plain: Option<fn(&str) -> bool> = match sub {
            "status" => Some(status_flag),
            "diff" => {
                Some(|f| matches!(f, "--cached" | "--staged" | "--no-color" | "--no-ext-diff"))
            }
            "log" => Some(log_flag),
            "branch" => Some(|f| matches!(f, "--list" | "-a" | "-r")),
            "stash" | "worktree" => Some(|f| f.is_empty()),
            _ => None,
        };
        let Some(plain) = plain.filter(|p| flags.iter().all(|f| p(f))) else {
            return make(Mode::Native, "explicit-format-or-subcommand", &args);
        };
        let _ = plain;
        let listing_only =
            (sub == "stash" || sub == "worktree") && (args.len() != 2 || args[1] != "list");
        let branch_target = sub == "branch"
            && args.len() > 1
            && !args.iter().any(|a| a == "--list")
            && args.iter().skip(1).any(|f| !f.starts_with('-'));
        if listing_only || branch_target {
            return make(Mode::Native, "not-a-listing", &args);
        }
        return make(Mode::Specialized, &format!("git-{sub}"), &args);
    }
    if name == "rg" {
        let flags: Vec<&str> = args
            .iter()
            .map(String::as_str)
            .filter(|a| a.starts_with('-'))
            .collect();
        if flags.contains(&"--files")
            && flags
                .iter()
                .all(|f| ["--files", "--hidden", "--"].contains(f))
        {
            return make(Mode::Specialized, "paths", &args);
        }
        let allowed = [
            "--line-number",
            "-n",
            "-F",
            "-i",
            "--",
            "--fixed-strings",
            "--ignore-case",
            "--with-filename",
            "-H",
        ];
        if flags.iter().any(|f| *f == "--line-number" || *f == "-n")
            && flags.iter().all(|f| allowed.contains(f))
        {
            return make(Mode::Specialized, "matches", &args);
        }
        return make(Mode::Native, "search-format", &args);
    }
    if name == "find" {
        let listing = !windows
            && args.last().is_some_and(|a| a == "-print")
            && args
                .iter()
                .all(|a| !a.starts_with('-') || ["-type", "-name", "-print"].contains(&a.as_str()));
        return make(
            if listing {
                Mode::Specialized
            } else {
                Mode::Native
            },
            "find-listing",
            &args,
        );
    }
    if name == "ls" {
        let listing =
            args.iter().any(|a| a == "-1") && args.iter().all(|a| !a.starts_with('-') || a == "-1");
        return make(
            if listing {
                Mode::Specialized
            } else {
                Mode::Native
            },
            "ls-format",
            &args,
        );
    }
    if name == "cat" {
        return make(Mode::Native, "exact-code-read", &args);
    }
    if args.iter().any(|a| explicit_format(a)) {
        return make(Mode::Native, "explicit-format", &args);
    }
    if name == "psql" && args.iter().any(|a| psql_machine_format(a)) {
        return make(Mode::Native, "explicit-format", &args);
    }
    if name == "ng"
        && !["build", "test", "lint"].contains(&args.first().map(String::as_str).unwrap_or(""))
    {
        return make(Mode::Native, "not-a-build", &args);
    }
    if ["mvn", "mvnw", "mvnd", "liquibase", "tsc", "ng", "psql"].contains(&name.as_str()) {
        return make(Mode::Specialized, "diagnostics", &args);
    }
    if name == "npm" || name == "docker" {
        return make(Mode::Generic, "line-runs", &args);
    }
    if let Some(profile) = filter_profile(executable, &args, filters_env) {
        return Route {
            mode: Mode::Filter,
            recognized: true,
            family: profile.to_uppercase(),
            args,
            profile: Some(profile),
            reason: "declarative".to_owned(),
        };
    }
    make(Mode::Native, "unregistered", &args)
}

/// `mana internal route`: one `{executable, args, windows?, filters?}` request per line.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        let reply = match js_json::parse(&line) {
            Ok(req) => {
                let text = |k| match req.get(k) {
                    Some(JsValue::String(s)) => Some(s.clone()),
                    _ => None,
                };
                let args: Vec<String> = match req.get("args") {
                    Some(JsValue::Array(items)) => items
                        .iter()
                        .map(|v| match v {
                            JsValue::String(s) => s.clone(),
                            _ => String::new(),
                        })
                        .collect(),
                    _ => Vec::new(),
                };
                let windows = matches!(req.get("windows"), Some(JsValue::Bool(true)));
                command_route(
                    &text("executable").unwrap_or_default(),
                    &args,
                    windows,
                    text("filters").as_deref(),
                )
                .to_js()
            }
            Err(e) => JsValue::Object(vec![("error".into(), JsValue::String(e.0))]),
        };
        out.write_all(js_json::stringify(&reply, "").as_bytes())?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_follow_javascript() {
        assert_eq!(executable_name("C:\\x\\MVN.CMD"), "mvn");
        assert_eq!(executable_name("a/b/git.exe.exe"), "git.exe");
        assert_eq!(executable_name("dir/"), "");
    }

    #[test]
    fn psql_formats() {
        assert!(psql_machine_format("-At"));
        assert!(psql_machine_format("-0"));
        assert!(!psql_machine_format("-c"));
        assert!(!psql_machine_format("-1A"));
    }
}
