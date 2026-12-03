use crate::project;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Read},
    path::{Path, PathBuf},
};

const MAX_RESULTS: usize = 256;
fn bytes(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let f = fs::File::open(path)?;
    if f.metadata()?.len() > limit as u64 {
        return Err(io::Error::other("file exceeds dashboard read budget"));
    }
    let mut b = Vec::new();
    f.take(limit as u64 + 1).read_to_end(&mut b)?;
    if b.len() > limit {
        return Err(io::Error::other("file grew during refresh"));
    }
    Ok(b)
}
fn json(path: &Path, limit: usize) -> io::Result<Value> {
    serde_json::from_slice(&bytes(path, limit)?).map_err(io::Error::other)
}
fn string(v: &Value) -> String {
    v.as_str()
        .unwrap_or("—")
        .chars()
        .filter(|c| !c.is_control())
        .take(160)
        .collect()
}
pub struct Snapshot {
    pub project: String,
    pub session: String,
    pub home: PathBuf,
    pub agents: [bool; 2],
    pub state: Value,
    pub commands: usize,
    pub measured: usize,
    pub raw: i64,
    pub delivered: i64,
    pub overhead: i64,
    pub unknown: usize,
    pub recent: Vec<(String, String)>,
    pub provider: Vec<(String, String)>,
    pub notices: Vec<String>,
}
impl Snapshot {
    pub fn load() -> Self {
        let cwd = env::current_dir().unwrap_or_default();
        let home = project::home().unwrap_or_default();
        let mut s = Self {
            project: cwd.display().to_string(),
            home,
            session: String::new(),
            state: Value::Null,
            agents: [false; 2],
            commands: 0,
            measured: 0,
            raw: 0,
            delivered: 0,
            overhead: 0,
            unknown: 0,
            recent: Vec::new(),
            provider: Vec::new(),
            notices: Vec::new(),
        };
        let key = if cfg!(windows) {
            s.project.to_lowercase()
        } else {
            s.project.clone()
        };
        let activation = s
            .home
            .join("activations")
            .join(format!("{:x}", Sha256::digest(key.as_bytes())));
        for (i, name) in ["codex.json", "claude.json"].iter().enumerate() {
            s.agents[i] = activation.join(name).is_file()
        }
        if let Some(scope) = project::existing(false) {
            s.session = scope.session;
            let dir = scope.home.join("sessions").join(&s.session);
            match json(&dir.join("state.json"), 1024 * 1024) {
                Ok(value) => s.state = value,
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => s.notices.push(format!("State unavailable · {e}")),
            }
            if let Err(e) = s.results(&dir) {
                if e.kind() != io::ErrorKind::NotFound {
                    s.notices.push(format!("Results unavailable · {e}"));
                }
            }
            match bytes(&dir.join("retrievals.jsonl"), 1024 * 1024) {
                Ok(data) => {
                    for row in data.split(|c| *c == b'\n').filter(|l| !l.is_empty()) {
                        let v = serde_json::from_slice::<Value>(row).ok();
                        if let Some(n) = v.and_then(|r| r["tokens"].as_i64()).filter(|n| *n >= 0) {
                            s.overhead = s.overhead.saturating_add(n)
                        } else {
                            s.unknown += 1;
                        }
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => s
                    .notices
                    .push(format!("Retrieval totals unavailable · {e}")),
            }
        }
        let source = env::var_os("MANA_BENCH_REPORT");
        let report = if let Some(file) = source {
            bytes(Path::new(&file), 1024 * 1024)
        } else {
            Ok(
                include_bytes!("../../../benchmarks/reports/adaptive-sol-abe-2026-12-03.json")
                    .to_vec(),
            )
        };
        match report.and_then(|data| provider_rows(&data)) {
            Ok(rows) => s.provider = rows,
            Err(e) => s
                .notices
                .push(format!("Benchmark report unavailable · {e}")),
        }
        s
    }
    fn results(&mut self, dir: &Path) -> io::Result<()> {
        let mut budget = 8 * 1024 * 1024;
        for (n, item) in fs::read_dir(dir.join("results"))?.enumerate() {
            if n == MAX_RESULTS {
                self.notices.push(format!(
                    "Partial totals · first {MAX_RESULTS} result entries"
                ));
                break;
            }
            let item = item?;
            if !item.file_type()?.is_dir() {
                continue;
            }
            let path = item.path();
            let m = match json(&path.join("metadata.json"), 65536) {
                Ok(v) => v,
                Err(_) => {
                    self.unknown += 1;
                    continue;
                }
            };
            if m["sessionId"] != self.session || m["id"].as_str() != item.file_name().to_str() {
                self.unknown += 1;
                continue;
            }
            self.commands += 1;
            self.recent.push((
                string(&m["finishedAt"]),
                format!(
                    "{}   {}   exit {}",
                    string(&m["id"]),
                    string(&m["executable"]),
                    m["exitCode"]
                ),
            ));
            let reduced = path.join("reduced.json");
            if let Ok(meta) = fs::metadata(&reduced) {
                let size = meta.len() as usize;
                if size > budget {
                    self.notices
                        .push("Partial totals · read budget reached".into());
                    break;
                }
                budget -= size;
                match json(&reduced, 1024 * 1024) {
                    Ok(r) if r["resultId"] == m["id"] && r["sessionId"] == self.session => {
                        if let (Some(a), Some(b)) = (
                            r["rawTokenEstimate"].as_i64(),
                            r["delivery"]["tokens"]
                                .as_i64()
                                .or(r["returnedTokenEstimate"].as_i64()),
                        ) {
                            if a >= 0 && b >= 0 {
                                self.measured += 1;
                                self.raw = self.raw.saturating_add(a);
                                self.delivered = self.delivered.saturating_add(b);
                            }
                        } else {
                            self.unknown += 1
                        }
                    }
                    _ => self.unknown += 1,
                }
            }
        }
        self.recent.sort_by(|a, b| b.0.cmp(&a.0));
        self.recent.truncate(20);
        Ok(())
    }
    pub fn rows(&self, screen: usize) -> Vec<(String, String)> {
        let row = |a: &str, b: String| (a.to_owned(), b);
        let sid = if self.session.is_empty() {
            "No recorded session"
        } else {
            &self.session
        };
        let count = |v: &Value| v.as_array().map_or(0, Vec::len).to_string();
        match screen {
            0 => vec![
                row("Project", self.project.clone()),
                row("Session", sid.into()),
                row("Recorded commands", self.commands.to_string()),
                row("Measured outputs", self.measured.to_string()),
                row(
                    "Latest execution",
                    self.recent
                        .first()
                        .map_or_else(|| "—".into(), |v| v.0.clone()),
                ),
            ],
            1 => vec![
                row("Project", self.project.clone()),
                row("Codex", journal(self.agents[0])),
                row("Claude Code", journal(self.agents[1])),
                row("Actions", "c  Codex minimal     a  Claude Code".into()),
            ],
            2 => {
                let mut rows = vec![
                    row("Current session", sid.into()),
                    row("Recorded commands", self.commands.to_string()),
                ];
                rows.extend(self.recent.clone());
                rows
            }
            3 => vec![
                row("Session observations", self.measured.to_string()),
                row("Local o200k · raw", self.raw.to_string()),
                row("Local o200k · delivered", self.delivered.to_string()),
                row("Retrieval & other overhead", self.overhead.to_string()),
                row(
                    "Local net tokens",
                    (i128::from(self.raw) - i128::from(self.delivered) - i128::from(self.overhead))
                        .to_string(),
                ),
                row("Unmeasured records", self.unknown.to_string()),
                row(
                    "Provider usage",
                    "See measured trials in Benchmark Lab".into(),
                ),
            ],
            4 => vec![
                row("Session", sid.into()),
                row("Goal", string(&self.state["goal"])),
                row(
                    "Revision",
                    self.state["revision"].as_u64().unwrap_or(0).to_string(),
                ),
                row("Changed files", count(&self.state["changedFiles"])),
                row("Checkpoint", string(&self.state["checkpoint"]["createdAt"])),
                row("Observations", count(&self.state["observations"])),
            ],
            5 => {
                let mut rows = vec![
                    row("Session", sid.into()),
                    row("Mission revisions", count(&self.state["missions"])),
                ];
                if let Some(m) = self.state["missions"].as_array().and_then(|v| v.last()) {
                    rows.extend([
                        row("Mission", string(&m["id"])),
                        row("Title", string(&m["spec"]["title"])),
                        row("Version", m["version"].to_string()),
                        row("Acceptance criteria", count(&m["spec"]["acceptance"])),
                    ]);
                }
                rows
            }
            6 => self.provider.clone(),
            _ => vec![
                row(
                    "Platform",
                    format!("{} / {}", env::consts::OS, env::consts::ARCH),
                ),
                row("Store", self.home.display().to_string()),
                row(
                    "Storage policy",
                    env::var("MANA_STORAGE").unwrap_or_else(|_| "auto".into()),
                ),
                row("Token counter", "o200k_base".into()),
                row("TypeScript runtime", "mana doctor".into()),
            ],
        }
    }
}
fn journal(installed: bool) -> String {
    if installed {
        "Managed · recovery journal present"
    } else {
        "No project activation"
    }
    .into()
}
fn provider_rows(data: &[u8]) -> io::Result<Vec<(String, String)>> {
    let v = serde_json::from_slice::<Value>(data).ok();
    let trials: Vec<Value> = if let Some(arr) = v.as_ref().and_then(|v| v["rows"].as_array()) {
        arr.clone()
    } else {
        data.split(|c| *c == b'\n')
            .filter(|r| !r.is_empty())
            .map(serde_json::from_slice)
            .collect::<Result<_, _>>()
            .map_err(io::Error::other)?
    };
    let mut rows = Vec::new();
    for r in trials.iter().take(100) {
        let usage = r["usage"].as_array().and_then(|events| {
            events.iter().try_fold(0u64, |sum, e| {
                sum.checked_add(e["input_tokens"].as_u64()?)?
                    .checked_add(e["output_tokens"].as_u64()?)
            })
        });
        let total = usage.or_else(|| r["providerTotal"].as_u64());
        let arm = r["label"].as_str().or(r["arm"].as_str()).unwrap_or("?");
        let status = if r["success"] == true {
            "verified"
        } else {
            "unverified"
        };
        rows.push((
            format!("{} · {arm} · {}", string(&r["model"]), r["repeat"]),
            format!(
                "{} provider tokens · {status}",
                total.map_or_else(|| "unavailable".into(), |n| n.to_string())
            ),
        ))
    }
    if rows.is_empty() {
        return Err(io::Error::other("no trials"));
    }
    Ok(rows)
}
