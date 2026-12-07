//! Route argv vectors before execution. Machine formats and unqualified invocations are delegated.
use crate::{explore, filters, git_diff, postgres};
use regex::Regex;
use std::fmt::Write;

use std::sync::LazyLock;
pub(crate) static CRITICAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(conflict|warning|error|fatal|fixes|reverts|breaking change|sqlstate)\b")
        .unwrap()
});

pub enum Route {
    Status,
    Diff,
    Log,
    Tree,
    Search,
    Paths,
    Read,
    Build,
    Postgres,
    Profile(&'static str),
}

pub fn git(args: &[String]) -> Option<Route> {
    let (sub, rest) = args.split_first()?;
    match sub.as_str() {
        // `-s`/`--short` is the human short format (not porcelain). The long-format reducer never
        // matches it, exactly like `compactGitStatus` in TypeScript, so output passes through raw.
        "status" if rest.is_empty() || matches!(rest, [f] if f == "-s" || f == "--short") => {
            Some(Route::Status)
        }
        "diff" if rest.is_empty() => Some(Route::Diff),
        "log"
            if rest.is_empty()
                || matches!(rest,[n] if n.strip_prefix("--max-count=").is_some_and(|v|!v.is_empty()&&v.bytes().all(|b|b.is_ascii_digit()))) =>
        {
            Some(Route::Log)
        }
        "ls-tree"
            if matches!(rest,[rev] if rev=="HEAD")
                || matches!(rest,[flag,rev] if flag=="-r"&&rev=="HEAD") =>
        {
            Some(Route::Tree)
        }
        _ => None,
    }
}
pub fn classify(command: &str, args: &[String]) -> Option<Route> {
    match command {
        "git" => git(args),
        "rg" | "grep" if matches!(args,[n,f,sep,_,file] if n=="-nH"&&f=="-F"&&sep=="--"&&!file.is_empty()) => {
            Some(Route::Search)
        }
        "rg" if matches!(args,[f,sep,path] if f=="--files"&&sep=="--"&&!path.is_empty()) => {
            Some(Route::Paths)
        }
        "cat" if matches!(args,[sep,path] if sep=="--"&&!path.is_empty()&&path!="-") => {
            Some(Route::Read)
        }
        "npm"
            if matches!(args,[s] if s=="test")
                || matches!(args,[s,task] if s=="run"&&matches!(task.as_str(),"test"|"build"|"typecheck")) =>
        {
            Some(Route::Build)
        }
        "tsc" if matches!(args,[s] if s=="--noEmit") => Some(Route::Build),
        "ng" if matches!(args,[s] if s=="build") => Some(Route::Build),
        "psql" if matches!(args,[s] if s=="--list"||s=="--version") => Some(Route::Postgres),
        "make" | "gcc" if matches!(args,[s] if s=="--version") => {
            filters::route(command, args).map(Route::Profile)
        }
        _ => None,
    }
}
fn repeats(raw: &str) -> Option<String> {
    let mut input = raw.split('\n').peekable();
    let mut out = String::new();
    let mut folded = false;
    while let Some(line) = input.next() {
        let mut n = 1;
        while input.peek() == Some(&line) {
            input.next();
            n += 1;
        }
        if n > 1 {
            write!(out, "{line} [repeated {n} times]").ok()?;
            folded = true;
        } else {
            out.push_str(line);
        }
        if input.peek().is_some() {
            out.push('\n');
        }
    }
    folded.then_some(out)
}
pub fn reduce(route: &Route, raw: &str) -> Option<String> {
    match route {
        Route::Status => crate::capture::status_body(raw),
        Route::Diff => git_diff::compact(raw, &CRITICAL),
        Route::Log => explore::log(raw),
        Route::Tree => explore::tree(raw),
        Route::Search => explore::search(raw),
        Route::Paths => explore::paths(raw),
        Route::Read | Route::Build => repeats(raw),
        Route::Postgres => postgres::compact(raw),
        Route::Profile(name) => filters::protected(raw, &filters::POLICY.profiles[*name]).ok(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn git_status_short_is_native_but_porcelain_stays_delegated() {
        for ok in [&["status"][..], &["status", "-s"], &["status", "--short"]] {
            assert!(matches!(git(&argv(ok)), Some(Route::Status)), "{ok:?}");
        }
        for no in [
            &["status", "-sb"][..],
            &["status", "--porcelain"],
            &["status", "-s", "-z"],
            &["status", "-s", "--", "src"],
        ] {
            assert!(git(&argv(no)).is_none(), "{no:?}");
        }
    }

    #[test]
    fn short_status_lines_pass_through() {
        let short = "?? a1.txt\n?? a2.txt\n?? a3.txt\n?? a4.txt\n?? a5.txt\n M src/x.rs\n";
        assert_eq!(reduce(&Route::Status, short), None);
    }
}
