//! Windows development shims for the native `mana run`, twin of `cross-spawn` 7.1.2 as used by
//! `launcher()` in `src/core/process/runner.ts` (R6, lot L2).
//!
//! On Windows, `mana run` resolves `mvn`, `mvnw`, `mvnd`, `npm`, `npx`, `tsc`, `ng`, `gradle`,
//! `gradlew` and `liquibase` (optionally `.cmd`/`.bat`) as `cross-spawn` does, so the child sees
//! exactly the command line TypeScript would give it:
//! - resolution by `which` 2.0.2: the working directory first, then each `PATH` entry (quotes
//!   stripped); `PATHEXT` extensions tried in order (plus the bare name first when the command has
//!   a dot); a candidate must be a file whose name ends with a `PATHEXT` extension (`isexe`); a
//!   second pass accepts the bare name without `PATHEXT`;
//! - a `.com`/`.exe` target runs directly; anything else runs through
//!   `%COMSPEC% /d /e:on /v:off /s /c "<command line>"` with verbatim arguments, batch files
//!   (`.bat`/`.cmd`) quoted the BatBadBut way (`""` for quotes, no `^`), other targets with `^`
//!   before every cmd.exe metacharacter; `%` becomes `%%cd:~,%` everywhere.
//!
//! The native path **delegates to TypeScript before spawning** whenever the outcome would depend
//! on behaviour outside this port: an unresolved command (cross-spawn then turns cmd.exe's exit 1
//! into ENOENT), a resolved file starting with a shebang, a line break in the command or an
//! argument (cross-spawn throws), or a `PATH`-less environment.
//!
//! The pure parts (escaping, `path.win32.normalize`/`join`) are tested on every platform against
//! `cross-spawn/lib/util/escape.js` and `path.win32`; the resolution against `cross-spawn/lib/parse.js`
//! runs on Windows only. Contract: `benchmarks/native/win-shim-parity.mjs`.

use crate::js_json::{self, JsValue};

/// `/^(?:mvn[wd]?|npm|npx|tsc|ng|gradlew?|liquibase)(?:\.cmd|\.bat)?$/i` on `path.basename`.
pub fn is_shim(executable: &str) -> bool {
    let base = executable.rsplit(['/', '\\']).next().unwrap_or("");
    let lower = base.to_ascii_lowercase();
    let stem = lower
        .strip_suffix(".cmd")
        .or_else(|| lower.strip_suffix(".bat"))
        .unwrap_or(&lower);
    matches!(
        stem,
        "mvn" | "mvnw" | "mvnd" | "npm" | "npx" | "tsc" | "ng" | "gradle" | "gradlew" | "liquibase"
    )
}

// ---------------------------------------------------------------------------------------------
// Escaping (`lib/util/escape.js`)
// ---------------------------------------------------------------------------------------------

fn escape_percent(arg: &str) -> String {
    arg.replace('%', "%%cd:~,%")
}

fn quote_argument(arg: &str, escaped_quote: &str) -> String {
    let mut quoted = String::from("\"");
    let mut backslashes = 0usize;
    for c in arg.chars() {
        if c == '\\' {
            backslashes += 1;
            continue;
        }
        if c == '"' {
            quoted.push_str(&"\\".repeat(backslashes * 2));
            quoted.push_str(escaped_quote);
        } else {
            quoted.push_str(&"\\".repeat(backslashes));
            quoted.push(c);
        }
        backslashes = 0;
    }
    quoted.push_str(&"\\".repeat(backslashes * 2));
    quoted.push('"');
    quoted
}

fn has_line_break(arg: &str) -> bool {
    arg.contains(['\r', '\n'])
}

/// `escapeCommand`.
pub fn escape_command(arg: &str) -> String {
    format!("\"{}\"", escape_percent(arg))
}

/// `escapeArgument`.
pub fn escape_argument(arg: &str) -> String {
    let quoted = quote_argument(arg, "\\\"");
    let mut meta = String::with_capacity(quoted.len() * 2);
    for c in quoted.chars() {
        if "()][!^\"`<>&|;, *?".contains(c) {
            meta.push('^');
        }
        meta.push(c);
    }
    escape_percent(&meta)
}

/// `escapeBatchCommand`.
pub fn escape_batch_command(arg: &str) -> String {
    format!("\"{}\"", escape_percent(arg))
}

/// `escapeBatchArgument`.
pub fn escape_batch_argument(arg: &str) -> String {
    escape_percent(&quote_argument(arg, "\"\""))
}

// ---------------------------------------------------------------------------------------------
// path.win32
// ---------------------------------------------------------------------------------------------

fn is_sep(c: char) -> bool {
    c == '\\' || c == '/'
}

/// `normalizeString` of Node's `path` module, Windows separators.
fn normalize_string(path: &str, allow_above_root: bool) -> String {
    let chars: Vec<char> = path.chars().collect();
    let mut res: Vec<char> = Vec::new();
    let mut last_segment_length = 0usize;
    let mut last_slash: isize = -1;
    let mut dots: isize = 0;
    let mut code = '\0';
    let mut i = 0usize;
    while i <= chars.len() {
        if i < chars.len() {
            code = chars[i];
        } else if is_sep(code) {
            break;
        } else {
            code = '/';
        }
        if is_sep(code) {
            if last_slash == i as isize - 1 || dots == 1 {
                // Nothing: repeated separator or `.`.
            } else if dots == 2 {
                let n = res.len();
                if n < 2 || last_segment_length != 2 || res[n - 1] != '.' || res[n - 2] != '.' {
                    if n > 2 {
                        match res.iter().rposition(|c| *c == '\\') {
                            None => {
                                res.clear();
                                last_segment_length = 0;
                            }
                            Some(idx) => {
                                res.truncate(idx);
                                let last = res
                                    .iter()
                                    .rposition(|c| *c == '\\')
                                    .map_or(-1, |x| x as isize);
                                last_segment_length = (res.len() as isize - 1 - last) as usize;
                            }
                        }
                        last_slash = i as isize;
                        dots = 0;
                        i += 1;
                        continue;
                    } else if n != 0 {
                        res.clear();
                        last_segment_length = 0;
                        last_slash = i as isize;
                        dots = 0;
                        i += 1;
                        continue;
                    }
                }
                if allow_above_root {
                    if res.is_empty() {
                        res.extend(['.', '.']);
                    } else {
                        res.extend(['\\', '.', '.']);
                    }
                    last_segment_length = 2;
                }
            } else {
                if !res.is_empty() {
                    res.push('\\');
                }
                res.extend_from_slice(&chars[(last_slash + 1) as usize..i]);
                last_segment_length = (i as isize - last_slash - 1) as usize;
            }
            last_slash = i as isize;
            dots = 0;
        } else if code == '.' && dots != -1 {
            dots += 1;
        } else {
            dots = -1;
        }
        i += 1;
    }
    res.into_iter().collect()
}

/// `path.win32.normalize` (Node 22), for drive, rooted and relative paths and UNC shares.
pub fn win_normalize(path: &str) -> String {
    let chars: Vec<char> = path.chars().collect();
    let len = chars.len();
    if len == 0 {
        return ".".to_owned();
    }
    let mut root_end = 0usize;
    let mut device: Option<String> = None;
    let mut is_absolute = false;
    let code = chars[0];
    if len == 1 {
        return if is_sep(code) {
            "\\".to_owned()
        } else {
            path.to_owned()
        };
    }
    if is_sep(code) {
        is_absolute = true;
        if is_sep(chars[1]) {
            // Possible UNC root.
            let mut j = 2;
            let mut last = j;
            while j < len && !is_sep(chars[j]) {
                j += 1;
            }
            if j < len && j != last {
                let first_part: String = chars[last..j].iter().collect();
                last = j;
                while j < len && is_sep(chars[j]) {
                    j += 1;
                }
                if j < len && j != last {
                    last = j;
                    while j < len && !is_sep(chars[j]) {
                        j += 1;
                    }
                    if j == len {
                        let share: String = chars[last..].iter().collect();
                        return format!("\\\\{first_part}\\{share}\\");
                    }
                    if j != last {
                        let share: String = chars[last..j].iter().collect();
                        device = Some(format!("\\\\{first_part}\\{share}"));
                        root_end = j;
                    }
                }
            }
        } else {
            root_end = 1;
        }
    } else if code.is_ascii_alphabetic() && chars[1] == ':' {
        device = Some(chars[..2].iter().collect());
        root_end = 2;
        if len > 2 && is_sep(chars[2]) {
            is_absolute = true;
            root_end = 3;
        }
    }
    let rest: String = chars[root_end..].iter().collect();
    let mut tail = if root_end < len {
        normalize_string(&rest, !is_absolute)
    } else {
        String::new()
    };
    if tail.is_empty() && !is_absolute {
        tail = ".".to_owned();
    }
    if !tail.is_empty() && is_sep(chars[len - 1]) {
        tail.push('\\');
    }
    // Node 22 (nodejs/node#56766): a relative tail that Windows could read as a drive or a stream
    // name is prefixed with `.\\`.
    if !is_absolute && device.is_none() && chars.contains(&':') {
        let t: Vec<char> = tail.chars().collect();
        if t.len() >= 2 && t[0].is_ascii_alphabetic() && t[1] == ':' {
            return format!(".\\{tail}");
        }
        for (index, c) in chars.iter().enumerate() {
            if *c == ':' && (index == len - 1 || is_sep(chars[index + 1])) {
                return format!(".\\{tail}");
            }
        }
    }
    match device {
        None => {
            if is_absolute {
                format!("\\{tail}")
            } else {
                tail
            }
        }
        Some(d) => {
            if is_absolute {
                format!("{d}\\{tail}")
            } else {
                format!("{d}{tail}")
            }
        }
    }
}

/// `path.win32.join(a, b)` for two parts.
pub fn win_join(a: &str, b: &str) -> String {
    let parts: Vec<&str> = [a, b].into_iter().filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return ".".to_owned();
    }
    let joined = parts.join("\\");
    let first = parts[0];
    let fc: Vec<char> = first.chars().collect();
    let mut needs_replace = true;
    let mut slash_count = 0usize;
    if fc.first().is_some_and(|c| is_sep(*c)) {
        slash_count += 1;
        if fc.len() > 1 && is_sep(fc[1]) {
            slash_count += 1;
            if fc.len() > 2 {
                if is_sep(fc[2]) {
                    slash_count += 1;
                } else {
                    needs_replace = false;
                }
            }
        }
    }
    let mut joined: Vec<char> = joined.chars().collect();
    if needs_replace {
        while slash_count < joined.len() && is_sep(joined[slash_count]) {
            slash_count += 1;
        }
        if slash_count >= 2 {
            let mut v: Vec<char> = vec!['\\'];
            v.extend_from_slice(&joined[slash_count..]);
            joined = v;
        }
    }
    win_normalize(&joined.into_iter().collect::<String>())
}

fn win_is_absolute(p: &str) -> bool {
    let c: Vec<char> = p.chars().collect();
    match c.as_slice() {
        [] => false,
        [a, ..] if is_sep(*a) => true,
        [d, ':', s, ..] if d.is_ascii_alphabetic() && is_sep(*s) => true,
        _ => false,
    }
}

/// `path.win32.resolve(cwd, p)` for an absolute `cwd` with a drive letter: drive-absolute `p`
/// stands alone, a rooted `p` takes the drive of `cwd`, anything else is joined to `cwd`; the
/// result keeps no trailing separator except at a root.
fn win_resolve(cwd: &str, p: &str) -> String {
    let joined = if win_is_absolute(p) && !p.starts_with(['\\', '/']) {
        win_normalize(p)
    } else if p.starts_with(['\\', '/']) && !p[1..].starts_with(['\\', '/']) {
        let drive: String = cwd.chars().take(2).collect();
        win_normalize(&format!("{drive}{p}"))
    } else if win_is_absolute(p) {
        win_normalize(p)
    } else {
        win_join(cwd, p)
    };
    let root = joined.len() <= 3 && joined.ends_with('\\');
    if root {
        joined
    } else {
        joined.trim_end_matches('\\').to_owned()
    }
}

// ---------------------------------------------------------------------------------------------
// Resolution (`which` 2.0.2, `isexe` windows) and `parseNonShell`
// ---------------------------------------------------------------------------------------------

/// What the resolver may ask of the file system.
pub trait Files {
    /// `fs.statSync(p).isFile()` (links followed); `false` when it does not exist.
    fn is_file(&self, p: &str) -> bool;
    /// The first 150 bytes of a file.
    fn head(&self, p: &str) -> Vec<u8>;
}

/// The variables `cross-spawn` reads from the child environment.
#[derive(Debug, Clone, Default)]
pub struct ShimEnv {
    /// Value of the last key equal to `PATH` ignoring case (`path-key`).
    pub path: Option<String>,
    /// `PATHEXT` of the child environment (first matching key).
    pub pathext: Option<String>,
    /// `PATHEXT` of the parent process (`which`'s fallback).
    pub process_pathext: Option<String>,
    /// `PATH` of the parent process (`which`'s fallback when the child's is empty).
    pub process_path: Option<String>,
    /// `process.env.comspec`.
    pub comspec: Option<String>,
}

fn check_path_ext(p: &str, pathext: Option<&str>) -> bool {
    let Some(pathext) = pathext.filter(|s| !s.is_empty()) else {
        return true;
    };
    let list: Vec<&str> = pathext.split(';').collect();
    if list.contains(&"") {
        return true;
    }
    let lower = p.to_lowercase();
    list.iter().any(|e| {
        let e = e.to_lowercase();
        !e.is_empty() && lower.ends_with(&e)
    })
}

fn which(
    cmd: &str,
    cwd: &str,
    env: &ShimEnv,
    path_ext: Option<&str>,
    fs: &dyn Files,
) -> Option<String> {
    let path_env: Vec<String> = if cmd.contains(['/', '\\']) {
        vec![String::new()]
    } else {
        let path = env
            .path
            .clone()
            .filter(|p| !p.is_empty())
            .or_else(|| env.process_path.clone())
            .unwrap_or_default();
        std::iter::once(cwd.to_owned())
            .chain(path.split(';').map(str::to_owned))
            .collect()
    };
    let exe = path_ext
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(|| env.process_pathext.clone().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| ".EXE;.CMD;.BAT;.COM".to_owned());
    let mut exts: Vec<String> = exe.split(';').map(str::to_owned).collect();
    if cmd.contains('.') && exts.first().is_some_and(|e| !e.is_empty()) {
        exts.insert(0, String::new());
    }
    for raw in &path_env {
        let part = if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
            &raw[1..raw.len() - 1]
        } else {
            raw.as_str()
        };
        let p_cmd = win_join(part, cmd);
        let p = if part.is_empty() && (cmd.starts_with(".\\") || cmd.starts_with("./")) {
            format!("{}{}", &cmd[..2], p_cmd)
        } else {
            p_cmd
        };
        for ext in &exts {
            let cur = format!("{p}{ext}");
            if fs.is_file(&cur) && check_path_ext(&cur, Some(&exe)) {
                return Some(cur);
            }
        }
    }
    None
}

/// Spawn plan for one shim invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// Resolved executable (before selecting the batch interpreter). Used by MCP to
    /// verify the actual target rather than only the original command spelling.
    pub resolved_file: String,
    /// Program to start.
    pub command: String,
    /// Arguments; verbatim (already escaped for cmd.exe) when `verbatim`.
    pub args: Vec<String>,
    /// `windowsVerbatimArguments`.
    pub verbatim: bool,
}

/// `parseNonShell` on Windows, or `None` when the native path must delegate (see module docs).
pub fn parse(
    command: &str,
    args: &[String],
    cwd: &str,
    env: &ShimEnv,
    fs: &dyn Files,
) -> Option<Plan> {
    if env.path.is_none() && env.process_path.is_none() {
        return None;
    }
    let command = command.replace('"', "");
    // Win32 filesystem lookup can silently strip trailing dots/spaces while `which`
    // still checks the lexical suffix. Do not treat that alias as a resolved batch file:
    // cross-spawn may refuse it, and choosing the wrong escaping rules is unsafe.
    if command.ends_with(|c: char| c == '.' || js_json::is_js_space(c)) {
        return None;
    }
    let resolve = |c: &str| {
        which(c, cwd, env, env.pathext.as_deref(), fs)
            .or_else(|| which(c, cwd, env, Some(";"), fs))
            .map(|r| win_resolve(cwd, &r))
    };
    let file = resolve(&command)?;
    if file.ends_with(|c: char| c == '.' || js_json::is_js_space(c)) {
        return None;
    }
    let head = fs.head(&file);
    if head.starts_with(b"#!") {
        return None;
    }
    let lower = file.to_ascii_lowercase();
    if lower.ends_with(".com") || lower.ends_with(".exe") {
        return Some(Plan {
            resolved_file: file,
            command,
            args: args.to_vec(),
            verbatim: false,
        });
    }
    if has_line_break(&command) || args.iter().any(|a| has_line_break(a)) {
        return None;
    }
    let batch = lower.ends_with(".bat") || lower.ends_with(".cmd");
    let mut line = Vec::with_capacity(args.len() + 1);
    if batch {
        line.push(escape_batch_command(&win_normalize(&file)));
        line.extend(args.iter().map(|a| escape_batch_argument(a)));
    } else {
        line.push(escape_command(&win_normalize(&command)));
        line.extend(args.iter().map(|a| escape_argument(a)));
    }
    Some(shell_plan(
        file,
        line,
        env.comspec.clone().unwrap_or_else(|| "cmd.exe".to_owned()),
    ))
}

/// Construct the exact quoting for a canonical, already validated batch target.
/// MCP uses this only after checking the actual file and the system interpreter.
pub(crate) fn checked_batch_plan(file: String, args: &[String], shell: String) -> Option<Plan> {
    let lower = file.to_ascii_lowercase();
    if !(lower.ends_with(".bat") || lower.ends_with(".cmd"))
        || has_line_break(&file)
        || args.iter().any(|a| has_line_break(a))
    {
        return None;
    }
    let mut line = Vec::with_capacity(args.len() + 1);
    line.push(escape_batch_command(&win_normalize(&file)));
    line.extend(args.iter().map(|a| escape_batch_argument(a)));
    Some(shell_plan(file, line, shell))
}

fn shell_plan(file: String, line: Vec<String>, interpreter: String) -> Plan {
    let shell = line.join(" ");
    Plan {
        resolved_file: file,
        command: interpreter,
        args: vec![
            "/d".into(),
            "/e:on".into(),
            "/v:off".into(),
            "/s".into(),
            "/c".into(),
            format!("\"{shell}\""),
        ],
        verbatim: true,
    }
}

/// The real file system.
pub struct RealFiles;

impl Files for RealFiles {
    fn is_file(&self, p: &str) -> bool {
        std::fs::metadata(p).is_ok_and(|m| m.is_file())
    }
    fn head(&self, p: &str) -> Vec<u8> {
        use std::io::Read;
        let mut buf = vec![0u8; 150];
        let n = std::fs::File::open(p)
            .and_then(|mut f| f.read(&mut buf))
            .unwrap_or(0);
        buf.truncate(n);
        buf
    }
}

impl ShimEnv {
    /// Read from the environment the child will receive (`vars` in OS order).
    pub fn from_vars(vars: &[(String, String)]) -> Self {
        let path = vars
            .iter()
            .rev()
            .find(|(k, _)| k.eq_ignore_ascii_case("PATH"))
            .map(|(_, v)| v.clone());
        let pathext = vars
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("PATHEXT"))
            .map(|(_, v)| v.clone());
        let comspec = vars
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("COMSPEC"))
            .map(|(_, v)| v.clone());
        Self {
            path: path.clone(),
            pathext: pathext.clone(),
            process_pathext: pathext,
            process_path: path,
            comspec,
        }
    }
}

/// `mana internal win-shim`: one request per line.
/// `{"op":"escape","kind":"command|argument|batchCommand|batchArgument","value":…}`,
/// `{"op":"normalize","value":…}`, `{"op":"join","a":…,"b":…}`, or
/// `{"op":"parse","command":…,"args":[…],"cwd":…,"env":{…}}` (real file system).
pub fn run_internal() -> Result<(), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Write};
    let stdin = std::io::stdin().lock();
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    for line in stdin.lines() {
        let line = line?;
        if line.is_empty() {
            continue;
        }
        let v = js_json::parse(&line).map_err(|e| format!("{e:?}"))?;
        let s = |k: &str| match v.get(k) {
            Some(JsValue::String(x)) => x.clone(),
            _ => String::new(),
        };
        let answer = match s("op").as_str() {
            "escape" => JsValue::String(match s("kind").as_str() {
                "command" => escape_command(&s("value")),
                "argument" => escape_argument(&s("value")),
                "batchCommand" => escape_batch_command(&s("value")),
                _ => escape_batch_argument(&s("value")),
            }),
            "normalize" => JsValue::String(win_normalize(&s("value"))),
            "join" => JsValue::String(win_join(&s("a"), &s("b"))),
            _ => {
                let args: Vec<String> = match v.get("args") {
                    Some(JsValue::Array(a)) => a
                        .iter()
                        .map(|x| match x {
                            JsValue::String(s) => s.clone(),
                            _ => String::new(),
                        })
                        .collect(),
                    _ => Vec::new(),
                };
                let vars: Vec<(String, String)> = match v.get("env") {
                    Some(JsValue::Object(m)) => m
                        .iter()
                        .filter_map(|(k, x)| match x {
                            JsValue::String(s) => Some((k.clone(), s.clone())),
                            _ => None,
                        })
                        .collect(),
                    _ => Vec::new(),
                };
                match parse(
                    &s("command"),
                    &args,
                    &s("cwd"),
                    &ShimEnv::from_vars(&vars),
                    &RealFiles,
                ) {
                    None => JsValue::Object(vec![("delegate".into(), JsValue::Bool(true))]),
                    Some(p) => JsValue::Object(vec![
                        ("command".into(), JsValue::String(p.command)),
                        (
                            "args".into(),
                            JsValue::Array(p.args.into_iter().map(JsValue::String).collect()),
                        ),
                        ("verbatim".into(), JsValue::Bool(p.verbatim)),
                    ]),
                }
            }
        };
        writeln!(out, "{}", js_json::stringify(&answer, ""))?;
        out.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fake(Vec<&'static str>);
    impl Files for Fake {
        fn is_file(&self, p: &str) -> bool {
            self.0.iter().any(|f| f.eq_ignore_ascii_case(p))
        }
        fn head(&self, _: &str) -> Vec<u8> {
            b"@echo off".to_vec()
        }
    }

    #[test]
    fn escaping_matches_cross_spawn() {
        assert_eq!(escape_batch_argument("a b\"c%"), "\"a b\"\"c%%cd:~,%\"");
        assert_eq!(escape_argument("a&b"), "^\"a^&b^\"");
        assert_eq!(win_normalize("C:/x/./y/../z/"), "C:\\x\\z\\");
        assert_eq!(win_join("C:\\w", "mvn"), "C:\\w\\mvn");
    }

    #[test]
    fn resolves_cmd_in_path() {
        let env = ShimEnv {
            path: Some("C:\\tools;C:\\m\\bin".into()),
            pathext: Some(".COM;.EXE;.BAT;.CMD".into()),
            process_pathext: Some(".COM;.EXE;.BAT;.CMD".into()),
            process_path: None,
            comspec: Some("C:\\Windows\\system32\\cmd.exe".into()),
        };
        let fs = Fake(vec!["C:\\m\\bin\\mvn.cmd"]);
        let plan = parse("mvn", &["-B".into(), "test".into()], "C:\\w", &env, &fs).unwrap();
        assert!(plan.verbatim);
        assert_eq!(plan.args[5], "\"\"C:\\m\\bin\\mvn.CMD\" \"-B\" \"test\"\"");
        assert!(parse("ng", &[], "C:\\w", &env, &fs).is_none());
    }

    #[test]
    fn refuses_ambiguous_trailing_windows_aliases_even_when_metadata_resolves_them() {
        struct WindowsAliases;
        impl Files for WindowsAliases {
            fn is_file(&self, p: &str) -> bool {
                p.trim_end_matches(|c: char| c == '.' || js_json::is_js_space(c))
                    .eq_ignore_ascii_case("C:\\w\\mvnw.cmd")
            }
            fn head(&self, _: &str) -> Vec<u8> {
                b"@echo off".to_vec()
            }
        }
        let env = ShimEnv {
            path: Some("C:\\w".into()),
            pathext: Some(".CMD;.EXE".into()),
            ..Default::default()
        };
        let args = ["é\t`".into()];
        assert!(parse("mvnw.cmd", &args, "C:\\w", &env, &WindowsAliases).is_some());
        for command in ["mvnw.cmd ", "mvnw.cmd.", "mvnw.cmd\t", r#""mvnw.cmd ""#] {
            assert!(parse(command, &args, "C:\\w", &env, &WindowsAliases).is_none());
        }
    }
}
