//! Declarative order and captures follow RTK's TOML engine. Specs come from Mana's pinned registry.
use regex::Regex;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::{LazyLock, OnceLock};

#[derive(Deserialize)]
pub struct Rule {
    pub pattern: String,
    pub replacement: String,
}
#[derive(Deserialize)]
pub struct Message {
    pub pattern: String,
    pub unless: Option<String>,
    pub message: String,
}
#[derive(Deserialize)]
pub struct Spec {
    pub command: String,
    #[serde(skip)]
    compiled: OnceLock<Result<Stages, regex::Error>>,
    #[serde(skip)]
    matcher: OnceLock<Result<Regex, regex::Error>>,
    pub strip: Vec<String>,
    pub keep: Vec<String>,
    pub matches: Vec<Message>,
    pub replace: Vec<Rule>,
    pub ansi: bool,
    pub stderr: bool,
    pub head: usize,
    pub tail: usize,
    pub max: usize,
    pub width: usize,
    pub empty: String,
}
impl Spec {
    /// Whether the profile's `command` pattern matches the rendered argv (`[cmd,...args].join(" ")`).
    /// An invalid pattern never matches, as a profile that cannot compile cannot be selected.
    pub fn matches_command(&self, rendered: &str) -> bool {
        self.matcher
            .get_or_init(|| Regex::new(&self.command))
            .as_ref()
            .is_ok_and(|r| r.is_match(rendered))
    }
}
struct Stages {
    strip: Vec<Regex>,
    keep: Vec<Regex>,
    replace: Vec<Regex>,
    matches: Vec<(Regex, Option<Regex>)>,
}
impl Spec {
    fn stages(&self) -> Result<&Stages, regex::Error> {
        self.compiled
            .get_or_init(|| {
                let list = |v: &[String]| {
                    v.iter()
                        .map(|p| Regex::new(p))
                        .collect::<Result<Vec<_>, _>>()
                };
                Ok(Stages {
                    strip: list(&self.strip)?,
                    keep: list(&self.keep)?,
                    replace: self
                        .replace
                        .iter()
                        .map(|r| Regex::new(&r.pattern))
                        .collect::<Result<_, _>>()?,
                    matches: self
                        .matches
                        .iter()
                        .map(|r| {
                            Ok((
                                Regex::new(&r.pattern)?,
                                r.unless.as_deref().map(Regex::new).transpose()?,
                            ))
                        })
                        .collect::<Result<_, regex::Error>>()?,
                })
            })
            .as_ref()
            .map_err(Clone::clone)
    }
}
#[derive(Deserialize)]
pub struct LiquibasePolicy {
    pub noise: Vec<String>,
    pub critical: String,
}
#[derive(Deserialize)]
pub struct Policy {
    pub liquibase: LiquibasePolicy,
    pub profiles: BTreeMap<String, Spec>,
    pub commands: BTreeMap<String, Vec<String>>,
    pub redaction: Vec<Rule>,
}
pub static POLICY: LazyLock<Policy> = LazyLock::new(|| {
    serde_json::from_str(include_str!(env!("MANA_LAB_POLICY"))).expect("compiled policy")
});
pub(crate) fn strip_ansi(raw: &str) -> std::borrow::Cow<'_, str> {
    ANSI.replace_all(raw, "")
}
static ANSI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x1b\[[0-?]*[ -/]*[@-~]").unwrap());
static SECRET: LazyLock<Vec<(Regex, String)>> = LazyLock::new(|| {
    POLICY
        .redaction
        .iter()
        .map(|r| {
            (
                Regex::new(&r.pattern).expect("redaction regex"),
                r.replacement.clone(),
            )
        })
        .collect()
});
/// Digest of the redaction rules this binary was compiled with, in order.
///
/// `benchmarks/native/policy-rules.mjs` computes the same digest from `credentialRules`, and the
/// parity suite compares the two. A rule added, reordered or reworded in `value.ts` without a
/// rebuild of this binary changes one side only, and the suite fails instead of silently
/// redacting with a stale policy.
pub fn policy_digest() -> String {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    for rule in &POLICY.redaction {
        hash.update(rule.pattern.as_bytes());
        hash.update(b"\0");
        hash.update(rule.replacement.as_bytes());
        hash.update(b"\0");
    }
    format!("{:x}", hash.finalize())
}
pub fn redact(raw: &str) -> String {
    let mut text = raw.to_owned();
    for (re, replace) in SECRET.iter() {
        if re.is_match(&text) {
            text = re.replace_all(&text, replace.as_str()).into_owned();
        }
    }
    // An interrupted key must stay confidential even without its END marker, and a marker quoted in
    // an error message must keep the text after it. Only `stream` knows what a key looks like; it
    // returns the text untouched when there is nothing to decide.
    crate::stream::redact_private_keys(&text)
}
pub fn body(raw: &str, s: &Spec) -> Result<String, regex::Error> {
    let stages = s.stages()?;
    let text = if s.ansi {
        ANSI.replace_all(raw, "")
    } else {
        std::borrow::Cow::Borrowed(raw)
    };
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    for (rule, re) in s.replace.iter().zip(&stages.replace) {
        for line in &mut lines {
            if let std::borrow::Cow::Owned(new) = re.replace_all(line, rule.replacement.as_str()) {
                *line = new;
            }
        }
    }
    if !stages.matches.is_empty() {
        let joined = lines.join("\n");
        for (rule, (pattern, unless)) in s.matches.iter().zip(&stages.matches) {
            if pattern.is_match(&joined) && !unless.as_ref().is_some_and(|r| r.is_match(&joined)) {
                return Ok(rule.message.clone());
            }
        }
    }
    let (strip, keep) = (&stages.strip, &stages.keep);
    lines.retain(|l| {
        !strip.iter().any(|r| r.is_match(l))
            && (keep.is_empty() || keep.iter().any(|r| r.is_match(l)))
    });
    if s.width > 0 {
        for line in &mut lines {
            // Distill truncate.rs uses a cheap byte bound followed by Unicode scalar boundaries.
            if line.len() > s.width && line.chars().count() > s.width {
                *line = line
                    .chars()
                    .take(s.width.saturating_sub(3))
                    .collect::<String>()
                    + "...";
            }
        }
    }
    let n = lines.len();
    if s.head + s.tail > 0 && n > s.head + s.tail {
        lines.splice(
            s.head..n - s.tail,
            [format!("... ({} lines omitted)", n - s.head - s.tail)],
        );
    }
    if s.max > 0 && lines.len() > s.max {
        let omitted = lines.len() - s.max;
        lines.truncate(s.max);
        lines.push(format!("... ({omitted} lines truncated)"));
    }
    let result = lines.join("\n");
    Ok(if result.trim().is_empty() && !s.empty.is_empty() {
        s.empty.clone()
    } else {
        result
    })
}
pub fn route(command: &str, args: &[String]) -> Option<&'static str> {
    let rendered = std::iter::once(command)
        .chain(args.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ");
    POLICY
        .commands
        .get(command)?
        .iter()
        .find(|name| {
            command == "g++" || {
                let spec = &POLICY.profiles[*name];
                spec.matcher
                    .get_or_init(|| Regex::new(&spec.command))
                    .as_ref()
                    .is_ok_and(|r| r.is_match(&rendered))
            }
        })
        .map(String::as_str)
}

/// Preserve exact diagnostic lines elided by any declarative stage.
pub fn protected(raw: &str, s: &Spec) -> Result<String, regex::Error> {
    static CRITICAL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(error|warning|fatal|sqlstate|failed|denied|caused by)\b|\w+(Exception|Error)\b|\b(TS|NG|MD)\d{3,}").unwrap()
    });
    static EMPTY_COUNT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?i)^\s*(0 (errors?|warnings?)(\(s\))?[.!]?|\d+ (errors?|warnings?) generated\.)\s*$",
        )
        .unwrap()
    });
    let mut text = body(raw, s)?;
    let mut known: std::collections::HashSet<String> =
        text.lines().map(|l| l.trim().to_owned()).collect();
    for line in ANSI.replace_all(raw, "").lines() {
        if CRITICAL.is_match(line)
            && !EMPTY_COUNT.is_match(line)
            && known.insert(line.trim().to_owned())
        {
            text.push('\n');
            text.push_str(line);
        }
    }
    Ok(text)
}

pub fn streams(
    out: &str,
    err: &str,
    s: &Spec,
    success: bool,
) -> Result<(String, String), regex::Error> {
    if !success {
        return Ok((out.to_owned(), err.to_owned()));
    }
    if !s.stderr {
        return Ok((protected(out, s)?, err.to_owned()));
    }
    let mut merged = out.to_owned();
    if !out.is_empty() && !err.is_empty() && !out.ends_with('\n') {
        merged.push('\n');
    }
    merged.push_str(err);
    Ok((protected(&merged, s)?, String::new()))
}
