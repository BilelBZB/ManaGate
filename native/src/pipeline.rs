//! Text classification of a shell pipeline, native twin of `classifyPipeline`
//! (`src/core/execution/pipeline.ts`, R6 L3).
//!
//! The classifier never executes, expands or rewrites an argument: it only decides what shape an
//! already authorized command line has. The hook uses it for a long clean output of a command that
//! is not a plain word list; since no pipeline route is enabled, the outcome is the
//! `pipeline-<reason>` (or `pipeline-unqualified`) counter.
//!
//! JavaScript details reproduced: the scan walks UTF-16 code units (a non-BMP character never
//! raises a flag, so walking characters gives the same words), `\s` is the ECMAScript set,
//! `toLowerCase` is the full Unicode mapping, and every pattern is compiled through
//! [`crate::js_regex`] (ASCII `\d`, ASCII-only `/i` folding, `.` without line terminators).
//! Contract: `benchmarks/native/pipeline-parity.mjs`.

use crate::js_json::{from_entries, JsValue};
use regex::Regex;
use std::sync::OnceLock;

/// `PipelineShell`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shell {
    /// `"powershell"`.
    PowerShell,
    /// `"bash"`.
    Bash,
}

/// `PipelineVerdict`.
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    /// `form`.
    pub form: &'static str,
    /// `head`.
    pub head: String,
    /// `reducer` (only for a candidate).
    pub reducer: Option<(String, Vec<String>)>,
    /// `studyHead`; absent for the size limit.
    pub study_head: Option<(String, Vec<String>)>,
    /// `write`: `Some(bool)` or `null` (`None`).
    pub write: Option<bool>,
    /// `redirect`.
    pub redirect: bool,
    /// `variable`.
    pub variable: bool,
    /// `subexpression`.
    pub subexpression: bool,
    /// `machine`.
    pub machine: bool,
    /// `reason`.
    pub reason: &'static str,
    /// `candidate`.
    pub candidate: bool,
}

impl Verdict {
    /// The object `classifyPipeline` returns, members in its literal order.
    pub fn to_js(&self) -> JsValue {
        let call = |(e, a): &(String, Vec<String>)| {
            JsValue::Object(vec![
                ("executable".into(), JsValue::String(e.clone())),
                (
                    "args".into(),
                    JsValue::Array(a.iter().cloned().map(JsValue::String).collect()),
                ),
            ])
        };
        let mut m: Vec<(String, JsValue)> = vec![
            ("form".into(), JsValue::String(self.form.into())),
            ("head".into(), JsValue::String(self.head.clone())),
            (
                "write".into(),
                self.write.map_or(JsValue::Null, JsValue::Bool),
            ),
            ("redirect".into(), JsValue::Bool(self.redirect)),
            ("variable".into(), JsValue::Bool(self.variable)),
            ("subexpression".into(), JsValue::Bool(self.subexpression)),
            ("machine".into(), JsValue::Bool(self.machine)),
            ("reason".into(), JsValue::String(self.reason.into())),
        ];
        match &self.study_head {
            None => {
                m.push(("candidate".into(), JsValue::Bool(self.candidate)));
                m.push(("enabled".into(), JsValue::Bool(false)));
            }
            Some(study) => {
                m.push(("enabled".into(), JsValue::Bool(false)));
                m.push(("studyHead".into(), call(study)));
                m.push(("candidate".into(), JsValue::Bool(self.candidate)));
                if let Some(r) = &self.reducer {
                    m.push(("reducer".into(), call(r)));
                }
            }
        }
        from_entries(m)
    }
}

struct Stage {
    args: Vec<String>,
    after: String,
}

const READS: [&str; 8] = [
    "get-content",
    "gc",
    "cat",
    "type",
    "head",
    "tail",
    "nl",
    "sed",
];
const SEARCHES: [&str; 7] = [
    "rg",
    "grep",
    "select-string",
    "get-childitem",
    "ls",
    "find",
    "fd",
];
const FILTERS: [&str; 3] = ["rg", "grep", "select-string"];
const BUILDS: [&str; 10] = [
    "mvn", "mvnw", "mvnd", "npm", "ng", "tsc", "cargo", "dotnet", "gradle", "gradlew",
];
const WRITES: [&str; 14] = [
    "set-content",
    "add-content",
    "out-file",
    "tee-object",
    "tee",
    "remove-item",
    "copy-item",
    "move-item",
    "new-item",
    "rm",
    "mv",
    "cp",
    "mkdir",
    "touch",
];
const GIT_WRITE: [&str; 12] = [
    "add", "commit", "push", "merge", "rebase", "restore", "checkout", "switch", "reset", "clean",
    "apply", "pull",
];
const SELECT: [&str; 2] = ["select-object", "select"];

fn has(set: &[&str], s: &str) -> bool {
    set.contains(&s)
}

/// `normal(s)`: `toLowerCase()` then `/\.exe$/` removed.
fn normal(s: &str) -> String {
    let lower = s.to_lowercase();
    match lower.strip_suffix(".exe") {
        Some(stem) => stem.to_owned(),
        None => lower,
    }
}

fn recognized(s: &str) -> bool {
    has(&READS, s)
        || has(&SEARCHES, s)
        || has(&BUILDS, s)
        || has(&WRITES, s)
        || has(&SELECT, s)
        || s == "git"
        || s.starts_with("format-")
        || s == "convertto-json"
}

fn re(cell: &'static OnceLock<Regex>, source: &str, ignore_case: bool) -> &'static Regex {
    cell.get_or_init(|| crate::js_regex::compile(source, ignore_case).expect("static pattern"))
}

macro_rules! pattern {
    ($source:expr, $ic:expr) => {{
        static CELL: OnceLock<Regex> = OnceLock::new();
        re(&CELL, $source, $ic)
    }};
}

struct Scan {
    stages: Vec<Stage>,
    unknown: bool,
    redirect: bool,
    variable: bool,
    subexpression: bool,
}

fn smart_quote(c: char) -> bool {
    matches!(c, '\u{2018}' | '\u{2019}' | '\u{201c}' | '\u{201d}')
}

/// `scan(input, shell)`.
fn scan(input: &str, shell: Shell) -> Scan {
    let ps = shell == Shell::PowerShell;
    let chars: Vec<char> = input.chars().collect();
    let mut stages: Vec<Stage> = Vec::new();
    let mut args: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut quote: Option<char> = None;
    let (mut started, mut unknown) = (false, false);
    let (mut redirect, mut variable, mut subexpression) = (false, false, false);
    let emit = |args: &mut Vec<String>, word: &mut String, started: &mut bool| {
        if *started {
            args.push(std::mem::take(word));
        }
        word.clear();
        *started = false;
    };
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        if let Some(q) = quote {
            if c == q {
                if ps && next == Some(c) {
                    word.push(c);
                    i += 1;
                } else {
                    quote = None;
                }
            } else if q == '"' && (c == '$' || c == '`' || (!ps && c == '\\')) {
                if c == '$' {
                    variable = true;
                    if next == Some('(') {
                        subexpression = true;
                    }
                }
                unknown = true;
                word.push(c);
            } else {
                word.push(c);
            }
            i += 1;
            continue;
        }
        if c == '\'' || c == '"' {
            quote = Some(c);
            started = true;
            i += 1;
            continue;
        }
        if c == ' ' || c == '\t' {
            emit(&mut args, &mut word, &mut started);
            i += 1;
            continue;
        }
        if c == '\r' && next == Some('\n') {
            i += 1;
            continue;
        }
        if matches!(c, '|' | ';' | '&' | '\n') {
            let mut op = c.to_string();
            if next == Some(c) || (c == '|' && next == Some('&')) {
                op.push(next.unwrap());
                i += 1;
            }
            if !["|", ";", "\n", "&&", "||"].contains(&op.as_str()) {
                unknown = true;
            }
            emit(&mut args, &mut word, &mut started);
            if !args.is_empty() {
                stages.push(Stage {
                    args: std::mem::take(&mut args),
                    after: op,
                });
            } else if op != "\n" {
                unknown = true;
            }
            i += 1;
            continue;
        }
        if c == '>' || c == '<' {
            redirect = true;
        }
        if c == '$' {
            variable = true;
        }
        if matches!(c, '(' | ')' | '{' | '}') || (c == '`' && !ps) {
            subexpression = true;
        }
        if c == '`'
            || (!ps && c == '\\')
            || c == '#'
            || matches!(c as u32, 0..=8 | 0x0b..=0x1f | 0x7f)
            || (crate::js_json::is_js_space(c) && c != ' ' && c != '\t')
            || smart_quote(c)
            || matches!(c, '*' | '?' | '[' | ']' | '@')
        {
            unknown = true;
        }
        if ((!ps && c == '\\') || (ps && c == '`')) && next.is_some() {
            word.push(next.unwrap());
            i += 1;
        } else {
            word.push(c);
        }
        started = true;
        i += 1;
    }
    emit(&mut args, &mut word, &mut started);
    if !args.is_empty() {
        stages.push(Stage {
            args,
            after: String::new(),
        });
    }
    if quote.is_some()
        || stages.last().is_some_and(|s| s.after == "|")
        || stages.iter().any(|s| s.after == "&&" || s.after == "||")
    {
        unknown = true;
    }
    Scan {
        stages,
        unknown,
        redirect,
        variable,
        subexpression,
    }
}

/// `gitArgs(args)`: global options that do not change what is read are skipped.
fn git_args(args: &[String]) -> &[String] {
    let safe = pattern!(r"^safe\.directory=.+$", true);
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--no-pager" {
            i += 1;
        } else if args[i] == "-C" && args.get(i + 1).is_some_and(|a| !a.is_empty()) {
            i += 2;
        } else if args[i] == "-c" && safe.is_match(args.get(i + 1).map_or("", String::as_str)) {
            i += 2;
        } else {
            break;
        }
    }
    &args[i.min(args.len())..]
}

fn before_double_dash(args: &[String]) -> &[String] {
    match args.iter().position(|a| a == "--") {
        Some(end) => &args[..end],
        None => args,
    }
}

/// `plainGit(args)`.
fn plain_git(args: &[String]) -> bool {
    let rest = git_args(args);
    let Some((sub, rest)) = rest.split_first() else {
        return false;
    };
    if sub.is_empty() || !["status", "diff", "log"].contains(&sub.as_str()) {
        return false;
    }
    let flag = pattern!(
        r"^(?:--no-color|--no-pager|--no-ext-diff|--cached|--staged|--untracked-files(?:=(?:all|normal|no))?|-n\d+|--max-count=\d+)$",
        false
    );
    before_double_dash(rest).iter().all(|a| flag.is_match(a))
}

/// `plainSearch(name, args)`.
fn plain_search(name: &str, args: &[String]) -> bool {
    if !has(&FILTERS, name) || args.is_empty() {
        return false;
    }
    let options = before_double_dash(args);
    let known = if name == "select-string" {
        pattern!(
            r"^(?:-Pattern|-SimpleMatch|-CaseSensitive|-LiteralPath|-Path)$",
            true
        )
    } else {
        pattern!(
            r"^(?:-[nHiFh]+|--line-number|--with-filename|--ignore-case|--fixed-strings|--no-heading|--color=never|--files)$",
            false
        )
    };
    let mut i = 0;
    while i < options.len() {
        let flag = &options[i];
        if name == "rg" && (flag == "-g" || flag == "--glob") {
            i += 1;
            if options.get(i).is_none_or(|v| v.is_empty()) {
                return false;
            }
        } else if flag.starts_with('-') && !known.is_match(flag) {
            return false;
        }
        i += 1;
    }
    true
}

/// `readBuild(head, args)`.
fn read_build(head: &str, args: &[String]) -> bool {
    if pattern!(r"^mvn(?:w|d)?$", false).is_match(head) {
        return !args.is_empty()
            && args.iter().all(|a| {
                [
                    "test",
                    "verify",
                    "compile",
                    "package",
                    "-o",
                    "--offline",
                    "-q",
                ]
                .contains(&a.as_str())
            });
    }
    let signature = args.join(" ");
    match head {
        "npm" => pattern!(r"^(test|run (test|build|typecheck))$", false).is_match(&signature),
        "ng" => pattern!(r"^(build|test|lint)$", false).is_match(&signature),
        "tsc" => signature == "--noEmit",
        "cargo" | "dotnet" | "gradle" | "gradlew" => {
            pattern!(r"^(test|build|check)$", false).is_match(&signature)
        }
        _ => false,
    }
}

/// `classifyPipeline(input, shell)`. Only the final visible stream is considered; no route is
/// enabled, so a candidate still needs corpus qualification.
pub fn classify(input: &str, shell: Shell) -> Verdict {
    if crate::js_json::utf16_len(input) > 65536 {
        return Verdict {
            form: "mixed",
            head: "other".into(),
            reducer: None,
            study_head: None,
            write: None,
            redirect: false,
            variable: false,
            subexpression: false,
            machine: false,
            reason: "size-limit",
            candidate: false,
        };
    }
    let Scan {
        stages,
        unknown,
        redirect,
        variable,
        subexpression,
    } = scan(input, shell);
    let names: Vec<String> = stages
        .iter()
        .map(|s| normal(s.args.first().map_or("", String::as_str)))
        .collect();
    let first = names.first().cloned().unwrap_or_default();
    let head = if recognized(&first) {
        first.clone()
    } else {
        "other".to_owned()
    };
    let machine_flag = pattern!(
        r"^--(?:json|porcelain|null|format|pretty|csv|name-only|name-status|stat|numstat|raw|short)(?:=|$)|^-z$|^-ojson$",
        true
    );
    let machine = stages.iter().enumerate().any(|(i, s)| {
        names[i] == "convertto-json"
            || names[i].starts_with("format-")
            || s.args.iter().enumerate().skip(1).any(|(k, v)| {
                machine_flag.is_match(v)
                    || (v == "-o"
                        && s.args
                            .get(k + 1)
                            .is_some_and(|n| n.to_lowercase() == "json"))
            })
    });
    let writing = redirect
        || stages.iter().enumerate().any(|(i, s)| {
            has(&WRITES, &names[i])
                || (names[i] == "git"
                    && git_args(&s.args[1..])
                        .first()
                        .is_some_and(|a| has(&GIT_WRITE, a)))
                || (names[i] == "find" && s.args.iter().any(|a| a == "-delete"))
        });
    let window_flag = pattern!(
        r"^(?:-first|-last|-skip|-totalcount|-tail|-head|--max-count(?:=.+)?|-m\d*)$",
        true
    );
    let window = stages.iter().enumerate().any(|(i, s)| {
        ["head", "tail", "sed"].contains(&names[i].as_str())
            || s.args.iter().any(|v| window_flag.is_match(v))
    });
    let has_read = names.iter().any(|n| has(&READS, n));
    let seq = stages
        .iter()
        .take(stages.len().saturating_sub(1))
        .any(|s| s.after != "|");
    let source_args: Vec<String> = stages
        .first()
        .map(|s| s.args[1..].to_vec())
        .unwrap_or_default();
    let form = if stages.len() < 2 {
        "single"
    } else if has_read {
        if window {
            "windowed-read"
        } else {
            "read"
        }
    } else if has(&SEARCHES, &first) && names.iter().all(|n| has(&SEARCHES, n) || has(&SELECT, n)) {
        "search"
    } else if first == "git"
        && names
            .iter()
            .all(|n| n == "git" || has(&FILTERS, n) || has(&SELECT, n))
    {
        "git-read"
    } else if has(&BUILDS, &first)
        && !seq
        && names[1..]
            .iter()
            .all(|n| has(&FILTERS, n) || has(&SELECT, n))
    {
        "filtered-build"
    } else {
        "mixed"
    };
    let literal = stages.iter().enumerate().all(|(i, s)| {
        let n = names[i].as_str();
        let args = &s.args[1..];
        if n == "git" {
            plain_git(args)
        } else if has(&BUILDS, n) {
            i == 0 && read_build(n, args)
        } else {
            plain_search(n, args)
        }
    });
    let first_sub = git_args(&source_args).first().cloned();
    let consistent = if seq {
        names.iter().enumerate().all(|(i, n)| {
            *n == first
                && (n != "git" || git_args(&stages[i].args[1..]).first().cloned() == first_sub)
        })
    } else {
        names.iter().skip(1).all(|n| has(&FILTERS, n))
    };
    let bash_case = shell == Shell::Bash
        && stages.iter().any(|s| {
            let a = s.args.first().map_or("", String::as_str);
            a != normal(a)
        });
    let reason = if writing {
        "write-or-redirect"
    } else if machine {
        "explicit-format"
    } else if subexpression {
        "subexpression"
    } else if variable {
        "variable"
    } else if unknown || bash_case {
        "unknown-syntax"
    } else if window {
        "explicit-window"
    } else if has_read {
        "preserve-source"
    } else if form == "single" {
        "separate-command"
    } else if !literal || !consistent || form == "mixed" {
        "unproven-shape"
    } else {
        "candidate"
    };
    let projected = if first == "git" {
        git_args(&source_args).to_vec()
    } else {
        source_args.clone()
    };
    let study_head = if head == "other" {
        ("opaque-shell".to_owned(), vec![])
    } else {
        (head.clone(), projected.clone())
    };
    let candidate = reason == "candidate";
    Verdict {
        form,
        head,
        write: if writing {
            Some(true)
        } else if unknown || variable || subexpression || !literal {
            None
        } else {
            Some(false)
        },
        redirect,
        variable,
        subexpression,
        machine,
        reason,
        candidate,
        study_head: Some(study_head),
        reducer: candidate.then(|| (first.clone(), projected)),
    }
}

/// `mana internal pipeline-classify`: one JSON request per stdin line,
/// `{"input":"…","shell":"bash"|"powershell"}`, one verdict per stdout line.
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lock().lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let request = crate::js_json::parse(&line).map_err(|e| e.0)?;
        let input = match request.get("input") {
            Some(JsValue::String(s)) => s.clone(),
            _ => return Err("input".into()),
        };
        let shell = match request.get("shell") {
            Some(JsValue::String(s)) if s == "powershell" => Shell::PowerShell,
            _ => Shell::Bash,
        };
        writeln!(
            out,
            "{}",
            crate::js_json::stringify(&classify(&input, shell).to_js(), "")
        )?;
    }
    out.flush()?;
    Ok(())
}
