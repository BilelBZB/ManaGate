//! Opt-in phase timing for the launcher (`MANA_NATIVE_TRACE=1`).
//!
//! R2c needs to know where the time of one launcher call goes on Windows: process creation and
//! loading (outside this process, measured by the caller as wall time minus `total`), then the
//! phases marked here. When the variable is unset nothing is recorded and nothing is printed, so
//! stdout, stderr and every file written stay byte-identical to an untraced run.
//!
//! Output: one stderr line `{"manaNativeTrace":{"path":"hook","phases":[["stdin",412],…],"total":1830}}`
//! with microseconds since `main` started.

use std::sync::{Mutex, OnceLock};
use std::time::Instant;

struct State {
    start: Instant,
    path: &'static str,
    trace: bool,
    profile: Option<std::ffi::OsString>,
    phases: Vec<(&'static str, u128)>,
}

static STATE: OnceLock<Option<Mutex<State>>> = OnceLock::new();

fn state() -> Option<&'static Mutex<State>> {
    STATE.get().and_then(Option::as_ref)
}

/// Start the clock only when trace or profile output was requested.
pub fn start() {
    STATE.get_or_init(|| {
        let trace =
            std::env::var_os("MANA_NATIVE_TRACE").is_some_and(|v| !v.is_empty() && v != "0");
        let profile = std::env::var_os("MANA_PROFILE_FILE").filter(|v| !v.is_empty());
        (trace || profile.is_some()).then(|| {
            Mutex::new(State {
                start: Instant::now(),
                path: "other",
                trace,
                profile,
                phases: Vec::new(),
            })
        })
    });
}
/// Name the dispatch path taken (`hook`, `reduce-native`, `delegate`…).
pub fn path(name: &'static str) {
    if let Some(s) = state() {
        if let Ok(mut s) = s.lock() {
            s.path = name;
        }
    }
}

/// Record the end of a phase.
pub fn mark(phase: &'static str) {
    if let Some(s) = state() {
        if let Ok(mut s) = s.lock() {
            let at = s.start.elapsed().as_micros();
            s.phases.push((phase, at));
        }
    }
}

/// Print the trace line. Call right before any exit, `std::process::exit` skips destructors.
pub fn flush_trace() {
    if let Some(s) = state() {
        if let Ok(s) = s.lock() {
            if !s.trace {
                return;
            }
            let phases: Vec<String> = s
                .phases
                .iter()
                .map(|(p, at)| format!("[\"{p}\",{at}]"))
                .collect();
            eprintln!(
                "{{\"manaNativeTrace\":{{\"path\":\"{}\",\"phases\":[{}],\"total\":{}}}}}",
                s.path,
                phases.join(","),
                s.start.elapsed().as_micros()
            );
        }
    }
}

// The JS profile schema supplies a Node-only bootstrap duration. Native rows leave
// it unknown and use separate phase names so aggregate tools can keep the engines apart.
pub fn flush_profile() {
    let Some(state) = state() else { return };
    let Ok(s) = &mut state.lock() else { return };
    if !s.path.ends_with("-native") {
        return;
    }
    let Some(file) = s.profile.take() else { return };
    let duration = s.start.elapsed().as_secs_f64() * 1000.0;
    let mut stages = serde_json::Map::new();
    let mut previous = 0;
    for (phase, at) in &s.phases {
        let key = format!("native.{phase}");
        let entry = stages
            .entry(key)
            .or_insert_with(|| serde_json::json!({"calls":0,"ms":0.0}));
        let calls = entry["calls"].as_u64().unwrap_or(0) + 1;
        let elapsed = at.saturating_sub(previous) as f64 / 1000.0;
        let ms = entry["ms"].as_f64().unwrap_or(0.0) + elapsed;
        *entry = serde_json::json!({"calls":calls,"ms":ms});
        previous = *at;
    }
    let record = serde_json::json!({
        "runtime":"rust","pid":std::process::id(),"bootstrapMs":null,"uptimeMs":duration,
        "route":s.path,"stages":stages,
    });
    let row = format!("{record}\n");
    if std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .and_then(|mut out| std::io::Write::write_all(&mut out, row.as_bytes()))
        .is_err()
    {
        eprintln!("Mana profile unavailable");
    }
}

/// Suppress inherited profiling on Run and Reduce routes that promise no storage.
pub fn disable_profile_file() {
    if let Some(state) = state() {
        if let Ok(mut s) = state.lock() {
            s.profile = None;
        }
    }
}

pub fn flush() {
    flush_trace();
    flush_profile();
}
