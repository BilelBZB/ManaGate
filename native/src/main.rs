//! Platform alpha entry point. Dispatch happens exactly once, before the tool process starts.
use std::ffi::OsString;
use std::io::{self, Write};
use std::process::Command;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let text: Option<Vec<String>> = args.iter().map(|s| s.to_str().map(str::to_owned)).collect();
    if let Some(text) = text {
        let git = match text.as_slice() {
            [reduce, memory, dash, cmd, tail @ ..]
                if reduce == "reduce" && memory == "--memory" && dash == "--" && cmd == "git" =>
            {
                Some(tail)
            }
            [reduce, dash, cmd, tail @ ..]
                if reduce == "reduce"
                    && dash == "--"
                    && cmd == "git"
                    && std::env::var("MANA_STORAGE").as_deref() == Ok("memory") =>
            {
                Some(tail)
            }
            _ => None,
        };
        if let Some(git) = git.filter(|v| mana_core::registry::git(v).is_some()) {
            let mut request = vec!["memory".to_owned(), "git".to_owned()];
            request.extend_from_slice(git);
            let result = mana_core::capture::run(
                &request,
                |_| unreachable!("memory identity never needs BPE"),
                true,
            )?;
            io::stdout().write_all(result.stdout.as_bytes())?;
            io::stderr().write_all(result.stderr.as_bytes())?;
            std::process::exit(result.exit);
        }
    }
    let package = std::env::current_exe()?;
    // Windows canonicalize introduces a verbatim drive prefix rejected by Node's entry resolver.
    #[cfg(unix)]
    let package = package.canonicalize()?;
    let entry = package
        .parent()
        .ok_or("installation has no parent")?
        .join("dist/cli/index.js");
    if !entry.is_file() {
        return Err("missing Mana TypeScript entry in the installed package".into());
    }
    let mut node = Command::new("node");
    node.arg(entry).args(args);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(node.exec().into())
    }
    #[cfg(not(unix))]
    {
        std::process::exit(node.status()?.code().unwrap_or(1));
    }
}
