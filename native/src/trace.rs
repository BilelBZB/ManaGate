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
    phases: Vec<(&'static str, u128)>,
}

static STATE: OnceLock<Option<Mutex<State>>> = OnceLock::new();

fn state() -> Option<&'static Mutex<State>> {
    STATE
        .get_or_init(|| {
            std::env::var_os("MANA_NATIVE_TRACE")
                .filter(|v| !v.is_empty() && v != "0")
                .map(|_| {
                    Mutex::new(State {
                        start: Instant::now(),
                        path: "other",
                        phases: Vec::new(),
                    })
                })
        })
        .as_ref()
}

/// Start the clock. Call first thing in `main`.
pub fn start() {
    let _ = state();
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
pub fn flush() {
    if let Some(s) = state() {
        if let Ok(s) = s.lock() {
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
