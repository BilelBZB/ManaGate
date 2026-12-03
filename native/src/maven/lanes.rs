//! Maven lane and phase filters adapted from RTK v0.49.0, b1c0dc00649c50fbe8930f849c800d4d6ca12091.
//! See references/upstream/snapshots/rtk/LICENSE. Process launch and evidence handling belong to Mana.
use crate::filters::strip_ansi;
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};

const MAX_MVN_FAILING_CLASSES: usize = 10;

/// Hard cap on [`Lanes`] growth. Real reactors have a bounded module count
/// (dozens, not thousands); 256 is generous headroom above any real build.
/// Invariant: `Lanes::route`'s linear scan is O(`MAX_LANES`), never
/// O(distinct tags seen) — once the cap is hit, no further tag mints a new
/// lane, so neither the lane count nor the per-line scan can grow with a
/// pathological input (e.g. thousands of uniquely-tagged log lines).
const MAX_LANES: usize = 256;

// ── Shared regex patterns ────────────────────────────────────────────────────

/// `[INFO] Running com.example.app.FooTest`
static RUNNING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\[INFO\] Running ").unwrap());

/// Genuine mvnd module opener shape for `Running`: Surefire emits `"Running
/// " + clazz.getName()` — a single whitespace-free dotted FQCN, never
/// whitespace (a Java class name cannot contain a space). Confirmed against
/// all 22 `Running` lines across all 16 real fixtures. Used only in
/// [`is_lane_opener`] to narrow the never-seen-tag admission case; every
/// other `RUNNING` call site (block open/reset) is untouched — an app log
/// merely shaped `[main] [INFO] Running the widget pipeline` (multi-word
/// argument) no longer qualifies as a lane opener.
static RUNNING_MODULE_HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[INFO\] Running \S+\s*$").unwrap());

/// Surefire/Failsafe per-class close line. Captures `Failures` and `Errors`.
/// Tolerates the optional `<<< FAILURE!` / `<<< ERROR!` marker (3.5.5 emits
/// `<<< FAILURE!` even for errors-only classes — see
/// `mvn_test_multifail_slice_raw.txt`; `ERROR!` accepted defensively for
/// other Surefire versions; failure detection is via the captured counts,
/// not the marker). Separator is `-` (Surefire 2.x) or `--` (Surefire 3.x).
/// Prefix INFO/ERROR/WARNING (3.x emits WARNING for classes with only
/// skipped tests).
static CLOSE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^\[(?:INFO|ERROR|WARNING)\] Tests run: \d+, Failures: (\d+), Errors: (\d+), Skipped: \d+, Time elapsed: [^ ]+ s(?:\s+<<<\s*(?:FAILURE|ERROR)!)?\s+--?\s+in (.+)$"
    ).unwrap()
});

/// Final BUILD footer.
static BUILD_FOOT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[(?:INFO|ERROR)\] BUILD (?:SUCCESS|FAILURE)$").unwrap());

/// `[INFO] Results:` separator before the aggregate.
static RESULTS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\[INFO\] Results:\s*$").unwrap());

/// Aggregate counts line (no `Time elapsed`, no ` - in `).
static AGG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\[(?:INFO|ERROR)\] Tests run: \d+, Failures: \d+, Errors: \d+, Skipped: \d+\s*$")
        .unwrap()
});

/// Plugin banner line: `[INFO] --- plugin:goal (id) @ module ---`.
static PLUGIN_BANNER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[INFO\] --- .* @ .* ---$").unwrap());

/// Surefire/Failsafe plugin execution banner specifically — captures the
/// *plugin family* (`surefire` or `failsafe`) from
/// `[INFO] --- <plugin>:<version>:<goal> (<execution-id>) @ <module> ---`,
/// so a unit-test → integration-test transition can be detected independent
/// of lane/module identity (see
/// [`FailuresSummaryCap::observe_plugin_banner`]).
///
/// The family is the whole key on purpose: version, goal and execution id
/// are all per-module configuration, so keying on them would make two
/// modules that merely pin different Surefire versions — or name their
/// executions differently — look like separate phases and each collect a
/// fresh budget. Both coordinate spellings normalize to the same family, so
/// `maven-surefire-plugin:2.22.2:test` (Maven ≤3.8 / mvnd 0.x) and
/// `surefire:3.5.5:test` are one phase, not two.
///
/// The accepted cost is the other direction: a build that runs two *Surefire*
/// executions (unit tests, then integration tests without Failsafe) shares one
/// budget across both, so the second execution's entries can collapse into its
/// `… +N more failures` tail. The count is still reported; over-reporting a
/// phase boundary that isn't one was the worse failure, since it silently
/// multiplied the reactor-wide cap.
///
/// Neither key bounds a parallel `verify`, where one module can reach
/// Failsafe while another is still in Surefire: the families alternate and
/// each flip starts a fresh budget, so the cap multiplies. Keying on the goal
/// string flips at least as often, so this is no worse than before — but the
/// reactor-wide cap is not a guarantee under interleaved phases.
///
/// Deliberately narrower than [`PLUGIN_BANNER`], which matches *any*
/// plugin's banner (`compiler:…`, `resources:…`, `clean:…`, …) — those never
/// open a failures summary and must never trigger a budget reset.
static TEST_PLUGIN_BANNER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\[INFO\] --- (?:maven-)?(surefire|failsafe)(?:-plugin)?:\S+ \([^)]*\) @ .* ---$")
        .unwrap()
});

/// A genuine mvnd reactor module header: `Building <name> <version>
/// [n/m]` — the trailing `[n/m]` reactor-position counter is what a real
/// module's own `Building` line always carries (confirmed against
/// `mvnd_reactor_pass_raw.txt` / `mvnd_reactor_fail_raw.txt`) and an app log
/// coincidentally shaped `[pool-1] [INFO] Building segment N of the data
/// pipeline` never does. Used to gate the `[INFO] Building ` opener/keeper
/// on *tagged* lanes only — see [`is_lane_opener`] and
/// [`keep_outside_block`]. The root lane's own `Building` line (plain `mvn`,
/// single-module — never reactor-numbered) is unaffected: it's kept by the
/// unconditional `starts_with` check, not this one.
static BUILDING_MODULE_HEADER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[INFO\] Building .*\[\d+/\d+\]\s*$").unwrap());

/// Module banner with project name in brackets.
static MODULE_BANNER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[INFO\] -+< .+ >-+$").unwrap());

/// Reactor summary header that opens the per-module pass/fail block at
/// the end of a multi-module build.
static REACTOR_SUMMARY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[INFO\] Reactor Summary for ").unwrap());

/// Compile-error coordinate substring to strip when deduping warnings/errors.
static FILE_COORD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/[^:]+\.java:\[\d+,\d+\]").unwrap());

// ── Quiet-mode detection ────────────────────────────────────────────────────

/// `mvn -q` / `mvn --quiet` suppresses all `[INFO]` lines: no `BUILD SUCCESS`
/// footer, no `[INFO] Running` markers, no module banners. A passing run emits
/// **zero bytes**; a failing run emits only `[ERROR]`-prefixed lines plus the
/// stack trace. The standard filters key off `[INFO]` markers and the footer
/// guard, so they can't fire here — `filter_quiet` handles this case instead.
pub(super) fn is_quiet(args: &[String]) -> bool {
    args.iter().any(|a| a == "-q" || a == "--quiet")
}

// ── Phase detection ─────────────────────────────────────────────────────────

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum MvnPhase {
    Test,        // test, integration-test (Failsafe = Surefire shape)
    Compile,     // compile, test-compile
    Package,     // package, install, verify, deploy
    Passthrough, // clean, site, plugin goals, version/help, empty
}

/// Scan args left-to-right, skip flags + `-D…` system props, pick the LAST
/// remaining token. If empty, plugin-form (`:`), or `clean`/`site` → Passthrough.
pub fn detect_phase(args: &[String]) -> MvnPhase {
    let last = args
        .iter()
        .filter(|a| !a.starts_with('-'))
        .map(|s| s.as_str())
        .next_back()
        .unwrap_or("");

    if last.is_empty() || last.contains(':') {
        return MvnPhase::Passthrough;
    }
    match last {
        "clean" | "site" | "site-deploy" => MvnPhase::Passthrough,
        "test" | "integration-test" => MvnPhase::Test,
        "compile" | "test-compile" => MvnPhase::Compile,
        "package" | "install" | "verify" | "deploy" => MvnPhase::Package,
        _ => MvnPhase::Passthrough,
    }
}

// ── Stack-frame deny-list ────────────────────────────────────────────────────

const FRAMEWORK_FRAME_PREFIXES: &[&str] = &[
    "at org.junit.",
    "at junit.",
    "at org.apache.maven.surefire.",
    "at sun.reflect.",
    "at jdk.internal.reflect.",
    "at jdk.proxy",
    "at java.base/",
    "at java.lang.reflect.",
    "at java.util.",
];

fn is_framework_frame(trimmed: &str) -> bool {
    FRAMEWORK_FRAME_PREFIXES
        .iter()
        .any(|p| trimmed.starts_with(p))
}

/// Boilerplate `[ERROR]` lines Maven emits after `Failed to execute goal` —
/// pure noise pointing at log files and help URLs, no signal for the user/LLM.
/// Deliberately excludes `[ERROR] After correcting the problems` and
/// `[ERROR]   mvn <args> -rf :…` (the resume hint is actionable signal for a
/// multi-module build) and `[ERROR] Failed to execute goal` (signal).
const BOILER_PREFIXES: &[&str] = &[
    "[ERROR] See ",
    "[ERROR] -> [Help",
    "[ERROR] To see the full stack trace",
    "[ERROR] Re-run Maven",
    "[ERROR] For more information",
    "[ERROR] [Help",
];

/// Post-failure help boilerplate, plus the bare `[ERROR]` divider lines Maven
/// emits between boilerplate blocks (same drop rules as `filter_quiet`).
fn is_boilerplate(line: &str) -> bool {
    BOILER_PREFIXES.iter().any(|p| line.starts_with(p)) || line.trim_end() == "[ERROR]"
}

/// Blank separator line as emitted by both binaries: plain `mvn` writes a
/// truly empty line between a Surefire failure trail and the next section;
/// `mvnd` routes everything through the daemon logger, which prefixes even
/// blank lines with `[INFO] ` (see `mvnd_test_fail_raw.txt`). Both terminate
/// (or bridge, in the re-arm state) a failure trail.
fn is_blank_separator(line: &str) -> bool {
    line.is_empty() || line.trim_end() == "[INFO]"
}

// ── Parallel-reactor lanes ──────────────────────────────────────────────────

/// mvnd parallel reactors prefix per-module log lines with `[module] ` while
/// stack traces stay raw and reactor-level lines stay unprefixed — and lines
/// from different modules interleave freely (see
/// `mvnd_reactor_fail_raw.txt`). Classification must therefore happen on the
/// prefix-stripped view, and Surefire block state must be tracked per module.
///
/// Exhaustive contract, in order:
///
/// - `[tag] [LEVEL] …` (tag non-empty and not itself a level, second bracket
///   a genuine level) → `(Some(tag), core)`, lane-keyed. An *empty* tag
///   (`[] [LEVEL] …`) is excluded and falls to the raw case below — `""` is
///   the root lane's reserved key ([`Lanes::new`] seeds it there), so an
///   empty tag would impersonate root-keyed routing and bypass `raw_owner`
///   the same way the non-level-shaped cases below do; mvnd never emits an
///   empty module tag. Real mvnd module tags are
///   followed by `[INFO]`/`[ERROR]`/etc. That alone doesn't rule out
///   look-alikes: application logging shaped `[main] [INFO] started …` (a
///   thread-name tag followed by a level bracket) is syntactically identical
///   to a real `[module] [INFO] …` mvnd line — no per-line check can tell
///   them apart. [`Lanes::route`] resolves the ambiguity using state this
///   function doesn't have: a **never-seen** tag is only admitted as a new
///   lane when its line is also a genuine module-establishing line
///   ([`is_lane_opener`]); otherwise it falls back to ownership rules like a
///   raw line.
/// - `[LEVEL] …` (single bracket, Maven's own unprefixed output — the tag
///   itself is the level, with more content after it) → `(Some(""), line)`,
///   root-keyed.
/// - bare `[LEVEL]` (trailing whitespace tolerated; no `"] "` substring at
///   all — the daemon-prefixed trail terminator, e.g. `[INFO] ` or, once
///   `"] "` is absent, just `[INFO]`) → `(Some(""), line)`, root-keyed.
///   Keeps the root lane's blank-terminator contract (`is_blank_separator`)
///   intact.
/// - any other `[`-leading line (bracket-shaped but neither of the above —
///   e.g. `[boom] weird bracket assertion line`, `[1, 2] != [1, 3]`, or a
///   bare `[1, 2]`/`[boom]` with no `"] "` substring at all — a
///   bracket-leading fragment of a multi-line assertion message, not
///   Maven's own output) → `(None, line)`, raw. `Lanes::raw_owner` decides
///   ownership like any other raw line, instead of unconditionally landing
///   on the root keep-list (root-keyed bypasses `raw_owner` entirely, so
///   such a line inside a *tagged* lane's active failure trail/block was
///   dropped: it never reached the trail-keeping logic).
/// - non-bracket-leading line → `(None, line)`, raw (checked first, below).
///
/// `daemon` gates this whole lane layer (cold-preclear finding, upstream PR
/// #3199, third review round): plain `mvn` never interleaves module output —
/// there is nothing for lane tracking to protect against, and the bracket
/// heuristic above is exactly what let an SLF4J/Logback `[%thread] [%level]
/// %msg` line (or a `[timestamp] [LEVEL] …` layout) masquerade as a real
/// mvnd module tag, minting a phantom lane, opening a block that never
/// closes, and resurrecting or reordering content base would have dropped
/// or kept in place. `daemon == false` short-circuits to `(Some(""), line)`
/// unconditionally — every line, bracket-leading or not, root-keyed with
/// `core == line` — which is exactly base's (pre-lane) flat model: a single
/// always-keyed state machine, `is_lane_opener`/`Lanes::raw_owner`/
/// `MAX_LANES` never consulted at all (`Lanes::route` finds the pre-seeded
/// root lane on the first lookup). This makes *routing* byte-identical to
/// base *by construction*, not by case analysis.
///
/// Scope of that claim: it covers `split_lane`/`Lanes::route` only, not
/// every byte `filter_surefire`/`filter_package` can ever emit for plain
/// `mvn`. `SurefireBlock::step`'s in-block summary-header recovery (flushing
/// a stale open block when an `[ERROR] Failures:`/`Errors:` header arrives
/// mid-block — see its own doc comment) is a single shared fix that also
/// improves the root lane's handling of a malformed/truncated stream over
/// base's; that divergence is deliberate and orthogonal to routing, not a
/// gap in this function.
fn split_lane(line: &str, daemon: bool) -> (Option<&str>, &str) {
    if !daemon {
        return (Some(""), line);
    }
    if !line.starts_with('[') {
        return (None, line);
    }
    if let Some(end) = line.find("] ") {
        let tag = &line[1..end];
        let rest = &line[end + 2..];
        if tag.is_empty() {
            // `""` is the root lane's reserved key (`Lanes::new` seeds it
            // there) — an empty tag would impersonate root-keyed routing
            // and bypass `raw_owner` entirely. mvnd never emits an empty
            // module tag, so `[] [LEVEL] …` is raw, not root-keyed.
            return (None, line);
        }
        if !is_log_level(tag) {
            if lane_rest_level(rest).is_some() {
                return (Some(tag), rest);
            }
            return (None, line);
        }
        return (Some(""), line);
    }
    // No "] " substring: root-key only Maven's own bare `[LEVEL]` blank
    // (the daemon-prefixed trail terminator, trailing whitespace tolerated)
    // — everything else `[`-leading with no "] " (e.g. `[1, 2]`, `[boom]`,
    // a bracketed fragment of a multi-line assertion diff) is raw, not
    // Maven's own output, so `Lanes::raw_owner` decides ownership.
    let bare = line.trim_end();
    if bare
        .strip_prefix('[')
        .and_then(|r| r.strip_suffix(']'))
        .is_some_and(is_log_level)
    {
        return (Some(""), line);
    }
    (None, line)
}

fn is_log_level(tag: &str) -> bool {
    matches!(tag, "INFO" | "ERROR" | "WARNING" | "DEBUG" | "FATAL")
}

/// The bracketed tag at the start of `rest`, if it's a real log level —
/// i.e. `rest` looks like `[LEVEL] …` or (the no-trailing-space blank
/// spelling, `[tag] [INFO]` with nothing after) exactly `[LEVEL]`. Used to
/// confirm a candidate lane tag is genuinely followed by a level bracket,
/// not just any `[...]` — both spellings must be recognized so
/// `is_blank_separator`'s `[INFO]`-blank contract holds for a tagged lane
/// regardless of whether the daemon's trailing space survived.
fn lane_rest_level(rest: &str) -> Option<&str> {
    let rest = rest.strip_prefix('[')?;
    let level = match rest.find("] ") {
        Some(end) => &rest[..end],
        None => rest.strip_suffix(']')?,
    };
    is_log_level(level).then_some(level)
}

/// Whether `core` (the tag-stripped remainder of a candidate lane-keyed
/// line) is a genuine Maven/mvnd module-establishing line: a test class
/// starting ([`RUNNING_MODULE_HEADER`]), a plugin or module banner, a
/// `Building` line, a
/// per-class result (`CLOSE`), or a genuine compiler diagnostic — a
/// `file.java:[line,col]`-coordinate `[ERROR]` line ([`FILE_COORD`]; compiler
/// errors are always the first line mvnd emits for a module that fails to
/// compile — there is no `RUNNING`/`Building` line first). `[tag] [LEVEL] …`
/// is syntactically identical whether `tag` is a real mvnd module or an
/// application thread/timestamp caught in test-captured stdout (see
/// `split_lane`); this heuristic only narrows the `[INFO]`-shaped case
/// (e.g. `[main] [INFO] …`), which is the common one in practice — real
/// module tags are always *introduced* by one of these lines before any
/// other content appears under them, so this is the signal
/// [`Lanes::route`] uses to admit a never-seen tag as a new lane rather
/// than falling back to raw-line ownership.
///
/// Enforced contract: every arm requires the tool's own emission shape for
/// that line kind, not just a matching prefix — `RUNNING`:
/// [`RUNNING_MODULE_HEADER`]'s single whitespace-free dotted FQCN (Surefire
/// emits `"Running " + clazz.getName()`; a Java class name cannot contain a
/// space — confirmed against all 22 `Running` lines across all 16 real
/// fixtures); `Building`: [`BUILDING_MODULE_HEADER`]'s trailing `[n/m]`
/// reactor-position counter; `[ERROR]`: [`FILE_COORD`]'s `file.java:[l,c]`
/// coordinate; `CLOSE`/`MODULE_BANNER`/`PLUGIN_BANNER` are already
/// structurally specific. An app log merely shaped like one of these (a
/// multi-word `[main] [INFO] Running the widget pipeline`, a `[pool-1]
/// [INFO] Building segment N of the data pipeline`, a `[Server] [ERROR]
/// connection refused`) never qualifies — it falls back to
/// [`Lanes::raw_owner`] like any other raw line instead of minting a
/// phantom lane.
///
/// Reviewer finding #1 (upstream PR #3199, second review round) established
/// this pattern for the `[ERROR]` arm: a blanket `[ERROR]`-prefix rule (no
/// `FILE_COORD` requirement) let *any* `[ERROR]`-shaped app log on a
/// never-seen tag (e.g. `[Server] [ERROR] connection refused`) mint a lane.
/// The claim it opens stays inert either way (a continuation only ever arms
/// on a genuine compiler diagnostic — see the `FILE_COORD` guard at each
/// `keep_continuation` arm site), but *minting the lane at all* was itself
/// observable: routed to its own fresh (empty, `in_block == false`) lane
/// instead of falling back to [`Lanes::raw_owner`], such a line bypassed
/// whichever other lane's buffered block was genuinely open around it —
/// written to `out` immediately via the outside-block keep-list while that
/// other block was still buffering, re-ordering it ahead of the `Running`
/// line it followed in the input, and on a green close (block discarded, not
/// written at all) letting it survive as a stray line the whole rest of the
/// passing block was correctly dropped for. Requiring `FILE_COORD` here
/// fixes both: a non-diagnostic `[ERROR]` line on a never-seen tag is no
/// longer an opener, so `route` falls back to `raw_owner`, which (with
/// exactly one lane's block open) buffers it into *that* lane at its correct
/// input position — preserved in order on a failing close, discarded with
/// the rest on a green one. A genuine `file.java:[line,col]` compiler
/// diagnostic is unaffected (mvnd's compile-error-first-sight case: no
/// `Running`/`Building` line ever precedes it). A Surefire close whose
/// module is never otherwise seen (`[ERROR] Tests run: … <<< FAILURE!`) is
/// unaffected too — it's admitted by the separate `CLOSE.is_match` arm
/// above, not this one.
///
/// Lane growth itself is bounded by [`MAX_LANES`] regardless, so an
/// adversarial run of uniquely-tagged opener-shaped lines can mint at most
/// that many lanes, keeping `route`'s scan O(`MAX_LANES`) regardless of how
/// many distinct tags the input contains.
fn is_lane_opener(core: &str) -> bool {
    RUNNING_MODULE_HEADER.is_match(core)
        || CLOSE.is_match(core)
        || MODULE_BANNER.is_match(core)
        || PLUGIN_BANNER.is_match(core)
        || BUILDING_MODULE_HEADER.is_match(core)
        || (core.starts_with("[ERROR]") && FILE_COORD.is_match(core))
}

/// `[ERROR] FQN.method -- Time elapsed: 0.030 s <<< FAILURE!` (or `<<< ERROR!`).
/// Distinguished from CLOSE by call position: only consulted when
/// `in_block == false` (CLOSE only occurs while a block is open). A
/// CLOSE-shaped line outside a block would match too — acceptable: the
/// disarm-on-take guard limits the effect to one stray line.
/// Note: the `[ERROR]   Class.test:25 …` failures-summary entries (3-space
/// indent, no `<<<` marker) do NOT match.
fn is_per_test_subline(line: &str) -> bool {
    line.starts_with("[ERROR] ") && (line.contains("<<< FAILURE!") || line.contains("<<< ERROR!"))
}

// ── English-footer guard ────────────────────────────────────────────────────

fn has_english_footer(stripped: &str) -> bool {
    stripped.lines().any(|l| {
        let t = l.trim();
        t.ends_with(" BUILD SUCCESS") || t.ends_with(" BUILD FAILURE")
    })
}

// ── Outside-block keep list (shared by surefire + package) ──────────────────

/// Multi-module reactor summary keeper. Reads `in_reactor_summary` and toggles
/// it on `[INFO] Reactor Summary for …` (enter) and `BUILD SUCCESS`/`BUILD
/// FAILURE` (exit). Returns `true` for every line while the flag is set so the
/// per-module status rows (`[INFO] foo ...... SUCCESS [  1.234 s]`, plain
/// `[INFO]` separators inside the summary, etc.) survive. Returns `false`
/// otherwise — the caller's outside-block keep-list still applies.
///
/// Designed to be called **before** `keep_outside_block` so the `BUILD_FOOT`
/// clears-flag side effect always runs regardless of `||` short-circuit.
fn reactor_summary_keep(line: &str, in_reactor_summary: &mut bool) -> bool {
    if REACTOR_SUMMARY.is_match(line) {
        *in_reactor_summary = true;
        return true;
    }
    if BUILD_FOOT.is_match(line) {
        *in_reactor_summary = false;
        return false;
    }
    *in_reactor_summary
}

/// `gate_building` narrows the `[INFO] Building ` keeper to
/// [`BUILDING_MODULE_HEADER`]'s reactor-numbered `[n/m]` shape. Callers pass
/// `daemon && is_tag_prefixed(line, core)`: a line that arrived under a
/// module tag can never be plain `mvn`'s own single-module `Building` header,
/// so requiring the real shape there rejects `[pool-1] [INFO] Building
/// segment N of the data pipeline` app logs while leaving untagged headers
/// (plain `mvn`, and mvnd's own unprefixed output) on the unconditional
/// check. `Building war:`/`jar:`/`ear:` are artifact-packaging lines, a
/// different shape entirely, and are never gated.
fn is_tag_prefixed(line: &str, core: &str) -> bool {
    core.len() != line.len()
}

fn keep_outside_block(line: &str, gate_building: bool) -> bool {
    // Help boilerplate must be rejected before the `[ERROR]` catch-all below
    // (non-quiet parity with `filter_quiet`'s boilerplate stripping).
    if is_boilerplate(line) {
        return false;
    }
    RESULTS.is_match(line)
        || AGG.is_match(line)
        || BUILD_FOOT.is_match(line)
        || MODULE_BANNER.is_match(line)
        || line.starts_with("[INFO] Total time:")
        || line.starts_with("[INFO] Finished at:")
        || (line.starts_with("[INFO] Building ")
            && (!gate_building || BUILDING_MODULE_HEADER.is_match(line)))
        || line.starts_with("[INFO] Scanning ")
        || line.starts_with("[INFO] Installing ")
        || line.starts_with("[ERROR] Failures:")
        || line.starts_with("[ERROR] Errors:")
        || (line.starts_with("[ERROR]") && !line.starts_with("[ERROR] Tests run:"))
        || line.starts_with("[INFO] Building war:")
        || line.starts_with("[INFO] Building jar:")
        || line.starts_with("[INFO] Building ear:")
}

// ── Surefire block filter ───────────────────────────────────────────────────

/// Shared state machine driving the inner Surefire block + failure-trail
/// behaviour for `filter_surefire` and `filter_package`. Each filter wraps it
/// with its own outside-block keep logic (`[WARNING]` dedup, module-banner
/// keep, `keep_continuation` for compile-error continuations, etc.) which is
/// applied on the [`SurefireStep::Passthrough`] arm.
///
/// Inner machine responsibilities:
///   - `[INFO] --- … @ … ---` plugin banner skip
///   - `[INFO] Running <FQN>` opens a buffered block (flushes any prior open
///     block as keep — happens on truncated output)
///   - in-block buffering until the next CLOSE line
///   - CLOSE with `Failures > 0` or `Errors > 0` → yields
///     [`SurefireStep::FailingClose`] so the outer loop can decide whether to
///     emit (this seam enforces [`MAX_MVN_FAILING_CLASSES`])
///   - failure-trail handling for the exception/user-frame trail Surefire 3.x
///     emits **after** the close line, terminated by a blank line. Framework
///     frames (junit, jdk.proxy, java.base, etc.) are stripped from both the
///     buffered block and the trail; user-code frames are preserved.
///   - multi-failure classes: Surefire 3.x emits one blank-separated detail
///     block per failing test under a single CLOSE line. When a trail ends at
///     a blank line, `trail_rearm` remembers the keep/drop decision so the
///     next per-test subline re-enters the trail with the same decision.
///     End-of-input with `trail_rearm` still `Some` is harmless (nothing
///     pending in `out`); `finish()` / `flush_open_block_as_keep` need no
///     special handling.
struct SurefireBlock<'a> {
    block_lines: Vec<&'a str>,
    block_running: Option<&'a str>,
    in_block: bool,
    failure_trail: bool,
    /// When set together with `failure_trail`, consumes the trail (per-test
    /// `<<< FAILURE!` subline, exception, user frames) without writing it to
    /// `out`. Used when the caller capped a failing block via `drop_failing`.
    drop_trail: bool,
    /// Set when a trail ends at a blank line; holds the `drop_trail` value so
    /// the next per-test subline of the same class re-enters the trail with
    /// the same keep/drop decision (a capped class must drop **all** its
    /// per-test blocks, not just the first). Cleared by the lane's own keyed
    /// non-blank non-subline lines, by `RUNNING`, and by
    /// `commit_failing`/`drop_failing` — never by raw lines, which reach the
    /// lane only via routing fallback and can't speak for the trail.
    trail_rearm: Option<bool>,
}

enum SurefireStep<'a> {
    /// Inner machine consumed the line; outer loop should `continue;`.
    Consumed,
    /// A CLOSE line with `Failures > 0` or `Errors > 0` was reached. Outer
    /// loop decides whether to commit (via [`SurefireBlock::commit_failing`]).
    FailingClose {
        running: Option<&'a str>,
        lines: Vec<&'a str>,
        close: &'a str,
    },
    /// Inner machine did not handle the line; outer loop applies its own
    /// outside-block keep logic.
    Passthrough,
}

impl<'a> SurefireBlock<'a> {
    fn new() -> Self {
        Self {
            block_lines: Vec::new(),
            block_running: None,
            in_block: false,
            failure_trail: false,
            drop_trail: false,
            trail_rearm: None,
        }
    }

    /// Matching is done on `core` (the module-prefix-stripped view of the
    /// line — identical to `line` outside mvnd parallel reactors); `line` is
    /// the original, which is what gets buffered and emitted so module
    /// identity survives in the output. `keyed` is whether this line was
    /// routed by its own module tag (see [`Lanes::route`]) rather than
    /// falling back to ownership rules; `is_root` is whether this lane is
    /// the root (untagged) lane, the only one plain `mvn` ever uses.
    fn step(
        &mut self,
        line: &'a str,
        core: &str,
        keyed: bool,
        is_root: bool,
        out: &mut String,
    ) -> SurefireStep<'a> {
        // PLUGIN_BANNER/RUNNING/CLOSE only mean anything as *this lane's own*
        // state transitions. A fallback-routed line (keyed == false) landed
        // here via raw-line ownership rules, not because it's genuinely
        // this lane's banner/class-start/class-end — treating its core as
        // one anyway (e.g. a lane-cap-overflow module's own `Running`/close
        // line, misrouted to an unrelated lane) would flush or discard that
        // lane's real open block, or open a block that never closes. Not
        // keyed: fall through and treat it as ordinary content instead.
        if keyed && PLUGIN_BANNER.is_match(core) {
            return SurefireStep::Consumed;
        }

        if keyed && RUNNING.is_match(core) {
            if self.in_block {
                self.flush_open_block_as_keep(out);
            }
            self.block_lines.clear();
            self.block_running = Some(line);
            self.in_block = true;
            self.failure_trail = false;
            // Load-bearing: a capped multi-failure class followed by a kept
            // class must not re-arm into the new class's trail decision.
            self.trail_rearm = None;
            return SurefireStep::Consumed;
        }

        // A `[ERROR] Failures:` / `[ERROR] Errors:` summary header can never
        // legitimately appear while a per-class block is genuinely still
        // open — Maven only emits it after every class in the module has
        // already closed (see `mvnd_reactor_fail_raw.txt`: the last class's
        // own close line always precedes it). If one reaches here anyway —
        // nothing closed the last class explicitly — swallowing it (and the
        // entries/AGG that follow) into `block_lines` would dump the whole
        // summary uncapped at end-of-stream, bypassing `FailuresSummaryCap`
        // entirely. Flush the stale block as keep (the same recovery
        // `RUNNING` already gets, right above) and fall through to
        // `Passthrough` so the header actually reaches the summary-cap
        // machinery. Invariant: the reactor-wide budget is keyed to summary
        // blocks (`[ERROR] Failures:`/`Errors:` … the `AGG` aggregate),
        // never to whether the carrying lane's last per-class block
        // happened to close first.
        if keyed
            && self.in_block
            && (core.starts_with("[ERROR] Failures:") || core.starts_with("[ERROR] Errors:"))
        {
            self.flush_open_block_as_keep(out);
            return SurefireStep::Passthrough;
        }

        if self.in_block {
            if keyed {
                if let Some(caps) = CLOSE.captures(core) {
                    let fail = caps.get(1).map(|m| m.as_str() != "0").unwrap_or(false);
                    let err = caps.get(2).map(|m| m.as_str() != "0").unwrap_or(false);
                    if fail || err {
                        let lines = std::mem::take(&mut self.block_lines);
                        let running = self.block_running.take();
                        self.in_block = false;
                        return SurefireStep::FailingClose {
                            running,
                            lines,
                            close: line,
                        };
                    }
                    self.block_lines.clear();
                    self.block_running = None;
                    self.in_block = false;
                    return SurefireStep::Consumed;
                }
            }
            self.block_lines.push(line);
            return SurefireStep::Consumed;
        }

        if self.failure_trail {
            // Invariant: a trail terminates on a blank line only when that
            // blank is genuinely this lane's own — keyed (a tagged lane's
            // `[tag] [INFO] ` blank, or any other keyed line reaching here)
            // or the root lane (plain `mvn`'s terminator is *always* a raw,
            // unkeyed empty line — mvnd is the only binary that prefixes
            // blanks, so a tagged lane's real terminator is always keyed).
            // A raw blank landing in a *tagged* lane's trail is foreign
            // (another module's stray blank println, or a blank line inside
            // a multi-line assertion message) and must not end the trail —
            // it's just more trail content.
            if is_blank_separator(core) && (keyed || is_root) {
                if !self.drop_trail {
                    out.push('\n');
                }
                // Arm re-entry: a following per-test subline belongs to the
                // same class and must inherit this trail's keep/drop decision.
                self.trail_rearm = Some(self.drop_trail);
                self.failure_trail = false;
                self.drop_trail = false;
                return SurefireStep::Consumed;
            }
            let t = core.trim_start();
            if t.starts_with("at ") && is_framework_frame(t) {
                return SurefireStep::Consumed;
            }
            if self.drop_trail {
                return SurefireStep::Consumed;
            }
            out.push_str(line);
            out.push('\n');
            return SurefireStep::Consumed;
        }

        if let Some(dropped) = self.trail_rearm {
            if is_blank_separator(core) {
                // Tolerate extra blanks between per-test blocks: stay armed,
                // let the blank fall through (outer keep-lists drop it).
                return SurefireStep::Passthrough;
            }
            if keyed {
                // Only the lane's own keyed lines disarm (load-bearing for
                // the sequential stale-rearm case: `[INFO] Results:` etc.).
                self.trail_rearm = None;
                if is_per_test_subline(core) {
                    self.failure_trail = true;
                    self.drop_trail = dropped;
                    if !dropped {
                        out.push_str(line);
                        out.push('\n');
                    }
                    return SurefireStep::Consumed;
                }
                // Keyed non-subline: trail is over; already disarmed — fall
                // through.
            }
            // Raw line: leave the rearm armed. A raw line reached this lane
            // only via the routing fallback; per-test sublines are always
            // keyed, so a raw stray can neither be the re-entry line nor
            // prove the trail is over — letting it disarm would drop (kept
            // class) or leak (capped class) every detail block after it.
        }

        SurefireStep::Passthrough
    }

    /// Mark a `FailingClose` as dropped (cap exceeded). The block itself is
    /// already extracted by `step()`; this sets `failure_trail` so the
    /// post-close trail (per-test subline, exception, user frames) is
    /// consumed and silently dropped until the next blank line.
    fn drop_failing(&mut self) {
        self.failure_trail = true;
        self.drop_trail = true;
        // Belt-and-suspenders: a CLOSE can only follow a RUNNING (which
        // already cleared `trail_rearm`), but keep the invariant local too.
        self.trail_rearm = None;
    }

    /// Commit a `FailingClose` to `out`: writes `running`, then `lines` (with
    /// framework frames stripped), then `close`. Enables `failure_trail` so
    /// the post-close exception/user-frame trail is preserved.
    fn commit_failing(
        &mut self,
        out: &mut String,
        running: Option<&str>,
        lines: &[&str],
        close: &str,
    ) {
        if let Some(r) = running {
            out.push_str(r);
            out.push('\n');
        }
        for l in lines {
            let t = l.trim_start();
            if t.starts_with("at ") && is_framework_frame(t) {
                continue;
            }
            out.push_str(l);
            out.push('\n');
        }
        out.push_str(close);
        out.push('\n');
        self.failure_trail = true;
        // Belt-and-suspenders: see `drop_failing`.
        self.trail_rearm = None;
    }

    /// End-of-stream flush: if a block opened and never closed (truncated
    /// output), surface what we have rather than dropping it silently.
    fn finish(&mut self, out: &mut String) {
        if self.in_block {
            self.flush_open_block_as_keep(out);
        }
    }

    fn flush_open_block_as_keep(&mut self, out: &mut String) {
        if let Some(r) = self.block_running.take() {
            out.push_str(r);
            out.push('\n');
        }
        for l in self.block_lines.drain(..) {
            out.push_str(l);
            out.push('\n');
        }
        self.in_block = false;
    }
}

/// `[ERROR] Failures:` summary block cap. Maven emits a summary at the end of
/// a failing test run:
///
/// ```text
/// [ERROR] Failures:
/// [ERROR]   ClassA.testFoo:25 expected: <a> but was: <b>
/// [ERROR]   ClassB.testBar:42 expected: <c> but was: <d>
/// [INFO]
/// [ERROR] Tests run: 100, Failures: 50, Errors: 0, Skipped: 0
/// ```
///
/// The aggregate `[ERROR] Tests run:` line is matched by `AGG` and kept; the
/// `[ERROR]   ` entries are kept by the catch-all `[ERROR]` keeper. On builds
/// with hundreds of failures this can be quite large. Cap entries at
/// [`MAX_MVN_FAILING_CLASSES`] and emit `\n… +N more failures\n` immediately
/// before the `Tests run:` aggregate when entries were dropped.
///
/// The *budget* (`emitted`, how many entries may still be kept) behaves
/// differently by mode ([`FailuresSummaryCap::daemon`]):
///
/// - **Plain `mvn`** (`daemon == false`): matches base (pre-lane) semantics
///   exactly — every `[ERROR] Failures:`/`Errors:` header, however many a
///   sequential multi-module build shows, gets its own unconditionally
///   fresh budget. Plain `mvn` has no reactor-wide sharing concept; there is
///   only ever one (root) lane, so there is nothing to share *between*.
/// - **mvnd** (`daemon == true`): **reactor-wide within one generation**, not
///   per module — a parallel reactor emits one summary block per failing
///   module, and each module's *first* summary in a generation shares that
///   generation's one running budget: a 20-module reactor still keeps at
///   most `cap` entries total for that pass, never `modules × cap`, whether
///   the modules' summaries interleave or run back-to-back. But `mvn
///   verify`/`install` runs Surefire's summary then Failsafe's as two
///   independent generations — a new generation gets a fresh `cap`. The
///   boundary between generations is an explicit phase marker
///   ([`FailuresSummaryCap::observe_plugin_banner`]), not lane-repeat
///   inference (cold-preclear finding, upstream PR #3199, third review
///   round): inferring "new generation" from a lane's header *repeating*
///   silently failed to reset the budget when a module's only failures were
///   integration-test ones — its Failsafe header was its first-ever
///   sighting, never a repeat, so it shared whatever Surefire's phase had
///   already spent (potentially zero) instead of a fresh `cap`.
///
/// The *dropped-entry count* backing each `… +N more failures` tail is
/// **per lane** ([`SurefireLane::dropped`]) in both modes — the budget says
/// how many entries total may survive, but which module's entries got
/// dropped while spending that budget is per-module information, and each
/// module's own tail must report only its own drops, flushed at its own AGG
/// line. Reactor-wide `dropped` (an earlier design) let whichever lane's AGG
/// happened to arrive first flush *everyone's* outstanding drops under its
/// own header and zero the counter for every lane after it — dropping a
/// module's only failure with no tail to show for it, or crediting one
/// module's drops to another's summary. Attribution invariant: **a lane's
/// `… +N more failures` tail reports exactly the entries dropped while that
/// lane's own summary block was open, no more and no less** — even when
/// several lanes' summaries interleave and share one budget.
struct FailuresSummaryCap {
    cap: usize,
    emitted: usize,
    /// `false` for plain `mvn`: every header resets unconditionally (base
    /// parity — see the struct doc). `true` for mvnd: resets only at a
    /// plugin-banner phase transition ([`FailuresSummaryCap::
    /// observe_plugin_banner`]).
    daemon: bool,
    /// mvnd only: the plugin family (`surefire` / `failsafe`) captured from
    /// the most recent test-plugin banner. `None` until the first banner is
    /// seen.
    phase: Option<String>,
}

impl FailuresSummaryCap {
    fn new(cap: usize, daemon: bool) -> Self {
        Self {
            cap,
            emitted: 0,
            daemon,
            phase: None,
        }
    }

    /// If `core` is an `[ERROR]   ` entry inside the calling lane's failures
    /// summary, write `line` (the original, module prefix included) — or
    /// increment `dropped` (the calling lane's own pending-drop count) —
    /// and return `true` so the caller skips its own keep-list. Returns
    /// `false` otherwise. `emitted` is the only thing that decides
    /// keep-vs-drop; `dropped` only tracks *whose* tail reports the drop.
    fn handle_entry(
        &mut self,
        in_summary: bool,
        dropped: &mut usize,
        core: &str,
        line: &str,
        out: &mut String,
    ) -> bool {
        if !in_summary || !core.starts_with("[ERROR]   ") {
            return false;
        }
        // Per core cap policy, `0` means summary-only: no entries, tail still counts.
        if self.emitted < self.cap {
            out.push_str(line);
            out.push('\n');
            self.emitted += 1;
        } else {
            *dropped += 1;
        }
        true
    }

    /// Detect the `[ERROR] Failures:` or `[ERROR] Errors:` header so
    /// subsequent `[ERROR]   ` lines get capped — a run whose failures are
    /// all thrown exceptions (no assertion failures) gets an `Errors:`-only
    /// summary with no `Failures:` header at all, and must be capped the
    /// same way. Caller is responsible for writing the header to `out`.
    ///
    /// Plain `mvn` (`!self.daemon`): every header resets `emitted` and the
    /// caller's `dropped` unconditionally — base parity, see the struct doc.
    /// mvnd: no reset here at all — generation boundaries are driven
    /// exclusively by [`FailuresSummaryCap::observe_plugin_banner`]. The
    /// `*in_summary` guard above already prevents a mid-block `Errors:`
    /// header (Maven can emit `Failures:` then `Errors:` as two sections of
    /// one summary) from being treated as a new generation at all.
    fn handle_header(&mut self, line: &str, in_summary: &mut bool, dropped: &mut usize) {
        let is_header =
            line.starts_with("[ERROR] Failures:") || line.starts_with("[ERROR] Errors:");
        if !is_header || *in_summary {
            return;
        }
        *in_summary = true;
        if !self.daemon {
            self.emitted = 0;
            *dropped = 0;
        }
    }

    /// mvnd only (no-op for plain `mvn`): `family` is the plugin family
    /// captured from a Surefire/Failsafe banner (see
    /// [`TEST_PLUGIN_BANNER`]). Entering a family other than the one
    /// currently tracked is a genuine unit → integration phase boundary and
    /// starts a fresh reactor-wide budget; every module's banner within one
    /// phase carries the same family, so repeated banners across modules
    /// never reset, regardless of the versions or execution ids those
    /// modules configure.
    fn observe_plugin_banner(&mut self, family: &str) {
        if !self.daemon {
            return;
        }
        if self.phase.as_deref() != Some(family) {
            self.phase = Some(family.to_string());
            self.emitted = 0;
        }
    }

    /// Pre-emit the calling lane's own `… +N more failures` tail (from
    /// `dropped`, that lane's own pending-drop count — never another lane's)
    /// when the aggregate `[ERROR] Tests run:` line is about to be written,
    /// then close this lane's summary and zero its `dropped`. Caller writes
    /// the AGG line itself afterwards.
    fn handle_aggregate(
        &mut self,
        line: &str,
        dropped: &mut usize,
        out: &mut String,
        in_summary: &mut bool,
    ) {
        if !*in_summary || !AGG.is_match(line) {
            return;
        }
        if *dropped > 0 {
            out.push_str(&format!("\n… +{} more failures\n", dropped));
            *dropped = 0;
        }
        *in_summary = false;
    }
}

/// Per-module filter state for parallel reactors: each module gets its own
/// Surefire block machine, continuation flag, and summary-open flag, because
/// mvnd interleaves module output line-by-line (a `[child-b]` close can land
/// between a `[child-a]` `Running` and its close). The failures-summary
/// *shared budget* (`emitted`/`cap`) is deliberately not here — see
/// [`FailuresSummaryCap`] — but each lane's own *pending-drop count*
/// (`dropped`) is: it must be flushed as that lane's own `… +N more
/// failures` tail at that lane's own AGG line, never folded into or flushed
/// by another lane's.
struct SurefireLane<'a> {
    block: SurefireBlock<'a>,
    keep_continuation: bool,
    in_summary: bool,
    /// Entries dropped (cap exceeded) while *this* lane's failures summary
    /// was open, not yet reported in a `… +N more failures` tail. Flushed
    /// and reset to `0` by [`FailuresSummaryCap::handle_aggregate`] at this
    /// lane's own AGG line — see the attribution invariant on
    /// [`FailuresSummaryCap`].
    dropped: usize,
}

impl<'a> SurefireLane<'a> {
    fn new() -> Self {
        Self {
            block: SurefireBlock::new(),
            keep_continuation: false,
            in_summary: false,
            dropped: 0,
        }
    }
}

/// The set of per-module lanes plus the "hot" lane raw lines fall back to
/// when no block, trail, or armed continuation exists anywhere. `hot` has a
/// single writer — a failing close (stray raw lines after its trail ends
/// attribute to the failing lane's keep-list); every other ownership claim
/// (trails, open blocks, armed continuations) is resolved by
/// [`Lanes::raw_owner`] scanning per-lane state for a unique owner. Lane 0
/// (`""`) is the root lane, the only one a plain-`mvn` (or single-module
/// mvnd) run ever uses. Insertion order is preserved so end-of-stream
/// flushes are deterministic; lookups are a linear scan (a reactor has a
/// handful of modules, not thousands).
struct Lanes<'a> {
    lanes: Vec<(&'a str, SurefireLane<'a>)>,
    hot: usize,
}

/// Index of the root (untagged, `""`) lane — always 0, by construction of
/// [`Lanes::new`]; never reassigned since lanes are only ever appended.
const ROOT_LANE: usize = 0;

impl<'a> Lanes<'a> {
    fn new() -> Self {
        Self {
            lanes: vec![("", SurefireLane::new())],
            hot: 0,
        }
    }

    fn get(&mut self, idx: usize) -> &mut SurefireLane<'a> {
        &mut self.lanes[idx].1
    }

    /// Lane index for a line, plus whether it was routed *by its own key*
    /// (`true`) or fell back to ownership rules (`false`) — the latter must
    /// be treated exactly like a raw line by callers (it may disarm a claim
    /// or re-enter a trail only a genuinely keyed line for that lane may
    /// touch). Keyed routing creates the lane on first sight, but only for a
    /// tag whose line is a genuine module-establishing line per
    /// [`is_lane_opener`] *and* only while under [`MAX_LANES`]; a never-seen
    /// tag on an ordinary line falls back to ownership rules, since it may
    /// be an application log line whose bracketed thread/timestamp only
    /// looks like a module tag. `None` means the line's ownership is
    /// genuinely ambiguous (a raw line with no unique claimant, or a
    /// confirmed new module that can't be routed because the lane cap is
    /// full) and the caller must preserve it verbatim rather than guess a
    /// lane that may drop or corrupt it.
    fn route(&mut self, key: Option<&'a str>, core: &str) -> Option<(usize, bool)> {
        match key {
            Some(k) => {
                if let Some(i) = self.lanes.iter().position(|(t, _)| *t == k) {
                    return Some((i, true));
                }
                if !is_lane_opener(core) {
                    // Never-seen tag on an ordinary line: not a confirmed
                    // module — fall back to ownership rules instead of
                    // minting a phantom lane that would divert this line
                    // away from whichever lane's block/trail it actually
                    // belongs to.
                    return self.raw_owner().map(|i| (i, false));
                }
                if self.lanes.len() < MAX_LANES {
                    self.lanes.push((k, SurefireLane::new()));
                    return Some((self.lanes.len() - 1, true));
                }
                // A confirmed new module, but the lane cap is already full:
                // preserve verbatim rather than guess an owner via
                // raw_owner. Unlike the phantom-tag case above, this line's
                // core genuinely looks like a state transition (`Running`,
                // a close, a banner) — routing it onto an unrelated
                // existing lane would corrupt that lane's block/trail, not
                // just misattribute a bystander line. Ceiling cost: a 257th
                // genuine module's own lines are preserved but ungrouped
                // (over-keep), never dropped or misattributed onto another
                // module's block (never data loss).
                None
            }
            None => self.raw_owner().map(|i| (i, false)),
        }
    }

    /// Lane owning an unprefixed raw line (stack trace, stray stdout — mvnd
    /// emits these without a module tag even in parallel builds).
    ///
    /// One rule, applied literally: a raw line is routed only when its owner
    /// is **unique** — exactly one lane in a failure trail (trails outrank
    /// open blocks: that's where actionable diagnostics land), else exactly
    /// one lane with an open block. Any tie is genuine ambiguity → `None`,
    /// and the caller preserves the line verbatim rather than guessing a lane
    /// that may drop it. With nothing open at all there is no block or trail
    /// to misroute into, so the hot lane's outside-block keep-list decides.
    ///
    /// An armed compile continuation is itself a competing claim, wherever
    /// its lane sits — the arming lane need not be `hot`, since a failing
    /// close elsewhere steals `hot` unconditionally. Its raw `symbol:` /
    /// `location:` lines must be neither buffered into another lane's open
    /// block (destroyed on a green close) nor consumed by a trail (silently,
    /// if that trail is dropping), so any block or trail open alongside an
    /// armed lane is a tie too, and several armed lanes are a tie on their
    /// own. With nothing open, a unique armed lane outranks the hot lane —
    /// its continuations are the only raw lines anyone is expecting.
    ///
    /// Deliberate over-keep, never loss: when a tie preserves verbatim, a
    /// capped class's framework frames (or a passing block's stack chatter)
    /// can leak into the output for the duration of the tie — and an armed
    /// claim persists until its lane's next keyed line, so the tie window
    /// can outlive the continuations themselves. That trades a few noise
    /// lines for the guarantee that actionable diagnostics are never routed
    /// into a lane that discards them.
    ///
    /// A unique *dropping* trail consuming raw lines silently is loss-free
    /// even with blocks open concurrently: a dropping trail exists only once
    /// the class cap is exhausted ([`FailingClassCap::admit`] is monotonic),
    /// so a concurrent block's failing close would be capped and dropped
    /// too, and a green close discards its buffer by definition.
    fn raw_owner(&self) -> Option<usize> {
        let mut armed_lanes = self
            .lanes
            .iter()
            .enumerate()
            .filter(|(_, (_, l))| l.keep_continuation);
        let armed = match (armed_lanes.next(), armed_lanes.next()) {
            (Some((i, _)), None) => Some(i),
            (Some(_), Some(_)) => return None,
            _ => None,
        };
        let mut trails = self
            .lanes
            .iter()
            .enumerate()
            .filter(|(_, (_, l))| l.block.failure_trail);
        match (trails.next(), trails.next()) {
            (Some((i, _)), None) if armed.is_none() => return Some(i),
            (Some(_), _) => return None,
            _ => {}
        }
        let mut open = self
            .lanes
            .iter()
            .enumerate()
            .filter(|(_, (_, l))| l.block.in_block);
        match (open.next(), open.next()) {
            (Some((i, _)), None) if armed.is_none() => Some(i),
            (Some(_), _) => None,
            // Nothing open: the unique armed lane's continuation handling,
            // else the hot lane's outside-block keep-list, decides.
            _ => Some(armed.unwrap_or(self.hot)),
        }
    }

    /// End-of-stream flush of every lane's block machine, in lane order.
    fn finish(&mut self, out: &mut String) {
        for (_, lane) in &mut self.lanes {
            lane.block.finish(out);
        }
    }

    /// End-of-stream flush of every lane's own pending failures-summary
    /// `dropped` count — covers truncated output where a lane's `[ERROR]
    /// Failures:` block opened, entries were capped, but its own AGG line
    /// never arrived. Per-lane, in lane order — see the attribution
    /// invariant on [`FailuresSummaryCap`].
    fn finish_summaries(&mut self, out: &mut String) {
        for (_, lane) in &mut self.lanes {
            if lane.dropped > 0 {
                out.push_str(&format!("\n… +{} more failures\n", lane.dropped));
                lane.dropped = 0;
            }
        }
    }
}

/// Reactor-wide cap on emitted failing test classes, with the
/// `… +N more failing test classes` tail. Shared by
/// `filter_surefire_with_cap` and `filter_package_with_cap`.
struct FailingClassCap {
    cap: usize,
    emitted: usize,
    dropped: usize,
}

impl FailingClassCap {
    fn new(cap: usize) -> Self {
        Self {
            cap,
            emitted: 0,
            dropped: 0,
        }
    }

    /// `true` when the next failing class still fits under the cap.
    fn admit(&mut self) -> bool {
        if self.emitted < self.cap {
            self.emitted += 1;
            true
        } else {
            self.dropped += 1;
            false
        }
    }

    fn finish(&self, out: &mut String) {
        if self.dropped > 0 {
            out.push_str(&format!(
                "\n… +{} more failing test classes\n",
                self.dropped
            ));
        }
    }
}

/// Shared per-line front half of `filter_surefire_with_cap` and
/// `filter_package_with_cap`: route the line to its lane, drive the lane's
/// Surefire block machine, and commit/drop failing closes against the
/// reactor-wide class cap. Returns `Some((lane index, core, keyed))` when
/// the line fell through to the caller's outside-block keep-list — `keyed`
/// is whether the line was routed *by its own module tag* (see
/// [`Lanes::route`]) or fell back to ownership rules, whether raw or a
/// never-established tag; callers must only disarm a lane's armed
/// continuation on that lane's own keyed lines, since a raw line reached
/// the lane *because of* the claim. `None` when the line was consumed — or
/// preserved verbatim on ambiguous raw-line ownership.
fn drive_surefire_line<'a>(
    lanes: &mut Lanes<'a>,
    line: &'a str,
    classes: &mut FailingClassCap,
    summary: &mut FailuresSummaryCap,
    daemon: bool,
    out: &mut String,
) -> Option<(usize, &'a str, bool)> {
    let (key, core) = split_lane(line, daemon);
    let (idx, keyed) = match lanes.route(key, core) {
        Some(v) => v,
        None => {
            // Ambiguous ownership: preserve rather than risk dropping a
            // failing module's diagnostics into a passing block.
            out.push_str(line);
            out.push('\n');
            return None;
        }
    };

    // Surefire/Failsafe plugin banners are swallowed silently by
    // `block.step()` below (never surface to the outer loop's keep-list),
    // so this is the only point that can observe a phase transition —
    // needed before the swallow so `FailuresSummaryCap` can reset the
    // budget at an unambiguous boundary instead of inferring one from lane
    // repetition (cold-preclear finding, upstream PR #3199, third review
    // round: that inference silently shared Surefire's leftover budget with
    // a module whose only failures were integration-test ones).
    if keyed {
        if let Some(caps) = TEST_PLUGIN_BANNER.captures(core) {
            summary.observe_plugin_banner(caps.get(1).map_or("", |m| m.as_str()));
        }
    }

    let step = lanes
        .get(idx)
        .block
        .step(line, core, keyed, idx == ROOT_LANE, out);
    // A lane inside a Surefire block has no pending javac continuations:
    // entering a block retires any stale armed claim, so a single lane can't
    // hold a permanent armed-vs-block tie against raw-line routing.
    if lanes.get(idx).block.in_block {
        lanes.get(idx).keep_continuation = false;
    }
    match step {
        SurefireStep::Consumed => None,
        SurefireStep::FailingClose {
            running,
            lines,
            close,
        } => {
            if classes.admit() {
                lanes
                    .get(idx)
                    .block
                    .commit_failing(out, running, &lines, close);
            } else {
                lanes.get(idx).block.drop_failing();
            }
            // While the trail is active, raw_owner routes by trail uniqueness;
            // `hot` claims only the nothing-open fallback for stray raw lines
            // after the trail ends.
            lanes.hot = idx;
            lanes.get(idx).keep_continuation = false;
            None
        }
        SurefireStep::Passthrough => Some((idx, core, keyed)),
    }
}

/// Buffered single-pass filter for `mvn test` / `mvn integration-test`.
///
/// Drives [`SurefireBlock`] for the inner block/trail machine; applies the
/// outside-block keep-list with `keep_continuation` for indented compile-error
/// continuations (`symbol:` / `location:` after a `[ERROR] cannot find symbol`
/// line).
///
/// English-footer guard: if no `BUILD SUCCESS`/`BUILD FAILURE` line is present,
/// return the ANSI-stripped raw input (non-English locale or truncated output).
pub fn filter_surefire(raw: &str, daemon: bool) -> String {
    filter_surefire_with_cap(raw, MAX_MVN_FAILING_CLASSES, daemon)
}

fn filter_surefire_with_cap(raw: &str, cap: usize, daemon: bool) -> String {
    let stripped = strip_ansi(raw);
    if !has_english_footer(&stripped) {
        return stripped.into_owned();
    }

    let mut out = String::new();
    let mut lanes = Lanes::new();
    let mut classes = FailingClassCap::new(cap);
    let mut summary = FailuresSummaryCap::new(cap, daemon);
    let mut in_reactor_summary = false;

    for line in stripped.lines() {
        let (idx, core, keyed) = match drive_surefire_line(
            &mut lanes,
            line,
            &mut classes,
            &mut summary,
            daemon,
            &mut out,
        ) {
            Some(v) => v,
            None => continue,
        };
        if lanes.get(idx).keep_continuation && (core.starts_with(' ') || core.starts_with('\t')) {
            out.push_str(line);
            out.push('\n');
            continue;
        }

        // Failures-summary cap: gate `[ERROR]   ` entries, emit `+N more` tail
        // before AGG. The helper consumes only summary entries — other lines
        // (header, AGG) fall through to the keep-list below.
        {
            let lane = lanes.get(idx);
            if summary.handle_entry(lane.in_summary, &mut lane.dropped, core, line, &mut out) {
                continue;
            }
        }

        // Order matters: call reactor_summary_keep first so its BUILD_FOOT
        // clears-flag side effect always runs regardless of `||` short-circuit.
        let reactor_keep = reactor_summary_keep(core, &mut in_reactor_summary);
        if reactor_keep || keep_outside_block(core, daemon && is_tag_prefixed(line, core)) {
            let lane = lanes.get(idx);
            // Pre-emit this lane's own summary tail when we're about to
            // write its own AGG (never another lane's — see the attribution
            // invariant on `FailuresSummaryCap`).
            summary.handle_aggregate(core, &mut lane.dropped, &mut out, &mut lane.in_summary);
            // Detect summary header so subsequent `[ERROR]   ` entries get capped.
            summary.handle_header(core, &mut lane.in_summary, &mut lane.dropped);
            out.push_str(line);
            out.push('\n');
            // The armed per-lane flag is an owner claim in its own right:
            // raw_owner routes (or verbatim-preserves) the raw indented
            // continuations by scanning all lanes for it. Only this lane's
            // own keyed lines may rewrite the claim (a kept raw line can't
            // arm anyway — starting with `[ERROR]` would have keyed it).
            if keyed {
                // Invariant: on the root (untagged) lane, any `[ERROR]` line
                // arms the claim — plain `mvn` never mints tagged lanes, so
                // there is no phantom-tag risk there, and this preserves the
                // pre-PR arming behavior exactly. On a tagged (mvnd module)
                // lane, only a genuine compiler diagnostic
                // (`file.java:[line,col]`) arms it — an `[ERROR]`-shaped app
                // log (or the Surefire summary/close lines excluded below)
                // can open a lane but can never arm it, so a one-off stray
                // line can't hold a claim open.
                lanes.get(idx).keep_continuation = core.starts_with("[ERROR]")
                    && !core.starts_with("[ERROR] Tests run:")
                    && !core.starts_with("[ERROR] Failures:")
                    && !core.starts_with("[ERROR] Errors:")
                    && (idx == ROOT_LANE || FILE_COORD.is_match(core));
            }
            continue;
        }
        // Dropped keyed line (e.g. help boilerplate): reset so a stale flag
        // can't keep an indented line that follows a dropped `[ERROR]` line.
        // Parity with filter_package's fall-through reset. On a *tagged*
        // (mvnd module) lane, raw fall-through lines never disarm: a raw
        // line only routed here *because of* the armed claim, so letting it
        // clear that claim would drop the `symbol:` / `location:`
        // continuations whenever another module's stray stdout lands in the
        // arm window. The root (untagged) lane has no such ambiguity — it's
        // the only lane a plain `mvn` run ever uses, so every raw line is
        // genuinely this lane's own content — and disarms on any
        // fall-through line, keyed or not: this is pre-d602a3b behavior,
        // restored so a stale root-lane claim can't survive an intervening
        // raw line (e.g. an exception message) and wrongly keep unrelated
        // indented lines (e.g. stack frames) that follow it.
        if keyed || idx == ROOT_LANE {
            lanes.get(idx).keep_continuation = false;
        }
    }

    lanes.finish(&mut out);
    lanes.finish_summaries(&mut out);
    classes.finish(&mut out);
    out
}

// ── Compile filter ──────────────────────────────────────────────────────────

/// Buffered single-pass filter for `mvn compile` / `test-compile`.
///
/// Keeps module banners, `[INFO] Building …`, `[INFO] BUILD …`, totals, finish
/// time, scanning line, install lines, and `[ERROR]` blocks with indented
/// continuation (`  symbol:`, `  ^`, `  required:`). Deduplicates `[WARNING]`
/// lines by normalised message (strip file coordinates).
pub fn filter_compile(raw: &str, daemon: bool) -> String {
    let stripped = strip_ansi(raw);
    if !has_english_footer(&stripped) {
        return stripped.into_owned();
    }

    let mut out = String::new();
    // Continuation ownership is per module: javac emits `symbol:` / `location:`
    // as raw indented lines *after* the `[ERROR] … cannot find symbol` line, and
    // mvnd interleaves reactor modules, so a `[child-b] [INFO]` line landing in
    // between must not clear the flag armed by `[child-a] [ERROR]`. Compile
    // never opens Surefire blocks, so `route` resolves raw lines to the unique
    // armed lane (or preserves them verbatim when several lanes are armed).
    // `daemon` gates the whole lane layer — see `split_lane`.
    let mut lanes = Lanes::new();
    let mut seen_warnings: HashSet<String> = HashSet::new();

    for line in stripped.lines() {
        // Classify on the module-prefix-stripped view; emit the original so
        // module identity survives in mvnd parallel reactors.
        let (key, core) = split_lane(line, daemon);
        let (idx, keyed) = match lanes.route(key, core) {
            Some(v) => v,
            // Reachable when two modules are armed concurrently (a tie):
            // preserve the raw line verbatim rather than guess an owner.
            None => {
                out.push_str(line);
                out.push('\n');
                continue;
            }
        };
        if MODULE_BANNER.is_match(core) {
            out.push_str(line);
            out.push('\n');
            // Uniform with every other disarm site: only this lane's own
            // keyed line may rewrite its claim. Provably unreachable with
            // `keyed == false` today (`is_lane_opener` already requires a
            // `MODULE_BANNER` match to establish a lane), but guarded here
            // too so that invariant doesn't have to hold forever for safety.
            if keyed {
                lanes.get(idx).keep_continuation = false;
            }
            continue;
        }
        // `[INFO] Building ` gated the same way as `keep_outside_block` —
        // see the cold-preclear finding on that function's doc comment.
        if BUILD_FOOT.is_match(core)
            || (core.starts_with("[INFO] Building ")
                && (!(daemon && is_tag_prefixed(line, core))
                    || BUILDING_MODULE_HEADER.is_match(core)))
            || core.starts_with("[INFO] Total time:")
            || core.starts_with("[INFO] Finished at:")
            || core.starts_with("[INFO] Scanning ")
        {
            out.push_str(line);
            out.push('\n');
            if keyed {
                lanes.get(idx).keep_continuation = false;
            }
            continue;
        }
        // Help boilerplate: drop before the `[ERROR]` catch-all (parity with
        // keep_outside_block / filter_quiet). Raw boilerplate must not
        // disarm the claim that routed it here — see the fall-through reset.
        if is_boilerplate(core) {
            if keyed {
                lanes.get(idx).keep_continuation = false;
            }
            continue;
        }
        if core.starts_with("[ERROR]") {
            out.push_str(line);
            out.push('\n');
            // Armed flag is an owner claim scanned by raw_owner — no `hot`
            // bookkeeping needed. Root lane: any `[ERROR]` arms (pre-PR
            // behavior, no phantom-tag risk on plain `mvn`). Tagged lane:
            // only a genuine compiler diagnostic (`file.java:[line,col]`)
            // arms — see the matching invariant on the Surefire/package arm
            // sites. Only this lane's own keyed line may rewrite its claim
            // (parity with every other disarm/arm site in this function): a
            // never-established tag's `[ERROR]` app log (e.g. `[main]
            // [ERROR] connection pool exhausted`) reaches here via
            // `raw_owner`'s fallback with `keyed == false` whenever this
            // lane is the uniquely armed one, and rewriting the claim on
            // that raw-routed line would silently disarm it, dropping the
            // `symbol:`/`location:` continuations that follow.
            if keyed {
                lanes.get(idx).keep_continuation = idx == ROOT_LANE || FILE_COORD.is_match(core);
            }
            continue;
        }
        if lanes.get(idx).keep_continuation && (core.starts_with(' ') || core.starts_with('\t')) {
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if core.starts_with("[WARNING]") {
            let payload = core.strip_prefix("[WARNING] ").unwrap_or(core);
            let norm = FILE_COORD.replace_all(payload, "").to_string();
            if seen_warnings.insert(norm) {
                out.push_str(line);
                out.push('\n');
            }
            // Only this lane's own keyed line may rewrite its claim — a
            // `[tag] [WARNING] …` line for a never-established tag routes
            // here (via raw_owner's fallback) with `keyed == false` when
            // this lane happens to be armed, and clearing the claim on that
            // raw-routed line would drop the `symbol:` / `location:`
            // continuations that follow. See the fall-through reset below.
            if keyed {
                lanes.get(idx).keep_continuation = false;
            }
            continue;
        }
        // Drop everything else. On a *tagged* lane, only keyed lines disarm:
        // a raw stray only routed to this lane because of its armed claim,
        // and clearing it would drop the `symbol:` / `location:`
        // continuations that follow. The root lane disarms on any
        // fall-through line — see the matching comment in
        // `filter_surefire_with_cap`.
        if keyed || idx == ROOT_LANE {
            lanes.get(idx).keep_continuation = false;
        }
    }

    out
}

// ── Package filter ──────────────────────────────────────────────────────────

/// Buffered single-pass filter for `mvn package`/`install`/`verify`/`deploy`.
///
/// Mode toggle: starts in `Compile` mode, switches to `Surefire` when a
/// `[INFO] Running …` line is seen, switches back on `Tests run:` close.
/// Outside any Surefire block, applies the unified keep-list (compile keepers
/// + install/artifact lines).
pub fn filter_package(raw: &str, daemon: bool) -> String {
    filter_package_with_cap(raw, MAX_MVN_FAILING_CLASSES, daemon)
}

fn filter_package_with_cap(raw: &str, cap: usize, daemon: bool) -> String {
    let stripped = strip_ansi(raw);
    if !has_english_footer(&stripped) {
        return stripped.into_owned();
    }

    let mut out = String::new();
    // Per-module lanes + raw-line routing: see drive_surefire_line.
    let mut lanes = Lanes::new();
    let mut classes = FailingClassCap::new(cap);
    let mut summary = FailuresSummaryCap::new(cap, daemon);
    let mut in_reactor_summary = false;
    // Warning dedup is deliberately global: the same warning surfacing from
    // several reactor modules is still the same warning.
    let mut seen_warnings: HashSet<String> = HashSet::new();

    for line in stripped.lines() {
        let (idx, core, keyed) = match drive_surefire_line(
            &mut lanes,
            line,
            &mut classes,
            &mut summary,
            daemon,
            &mut out,
        ) {
            Some(v) => v,
            None => continue,
        };
        // Failures-summary cap (see filter_surefire_with_cap for details).
        {
            let lane = lanes.get(idx);
            if summary.handle_entry(lane.in_summary, &mut lane.dropped, core, line, &mut out) {
                continue;
            }
        }

        // Order matters: call reactor_summary_keep first so its BUILD_FOOT
        // clears-flag side effect always runs regardless of `||` short-circuit.
        let reactor_keep = reactor_summary_keep(core, &mut in_reactor_summary);
        // Outside any Surefire block: compile-keep AND surefire-outside-keep merge.
        if reactor_keep
            || MODULE_BANNER.is_match(core)
            || keep_outside_block(core, daemon && is_tag_prefixed(line, core))
        {
            let lane = lanes.get(idx);
            summary.handle_aggregate(core, &mut lane.dropped, &mut out, &mut lane.in_summary);
            summary.handle_header(core, &mut lane.in_summary, &mut lane.dropped);
            out.push_str(line);
            out.push('\n');
            // Armed flag is an owner claim scanned by raw_owner; only keyed
            // lines rewrite it — see filter_surefire_with_cap.
            if keyed {
                // Invariant: on the root (untagged) lane, any `[ERROR]` line
                // arms the claim — plain `mvn` never mints tagged lanes, so
                // there is no phantom-tag risk there, and this preserves the
                // pre-PR arming behavior exactly. On a tagged (mvnd module)
                // lane, only a genuine compiler diagnostic
                // (`file.java:[line,col]`) arms it — an `[ERROR]`-shaped app
                // log (or the Surefire summary/close lines excluded below)
                // can open a lane but can never arm it, so a one-off stray
                // line can't hold a claim open.
                lanes.get(idx).keep_continuation = core.starts_with("[ERROR]")
                    && !core.starts_with("[ERROR] Tests run:")
                    && !core.starts_with("[ERROR] Failures:")
                    && !core.starts_with("[ERROR] Errors:")
                    && (idx == ROOT_LANE || FILE_COORD.is_match(core));
            }
            continue;
        }
        if lanes.get(idx).keep_continuation && (core.starts_with(' ') || core.starts_with('\t')) {
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if core.starts_with("[WARNING]") {
            let payload = core.strip_prefix("[WARNING] ").unwrap_or(core);
            let norm = FILE_COORD.replace_all(payload, "").to_string();
            if seen_warnings.insert(norm) {
                out.push_str(line);
                out.push('\n');
            }
            // Only this lane's own keyed line may rewrite its claim — a
            // `[tag] [WARNING] …` line for a never-established tag reaches
            // here via raw_owner's fallback (`keyed == false`) whenever this
            // lane is the one currently armed, and clearing the claim on
            // that raw-routed line would drop the `symbol:` / `location:`
            // continuations that follow. See the fall-through reset below.
            if keyed {
                lanes.get(idx).keep_continuation = false;
            }
            continue;
        }
        // Tagged-lane raw fall-through lines never disarm; the root lane
        // disarms on any fall-through line — see filter_surefire_with_cap.
        if keyed || idx == ROOT_LANE {
            lanes.get(idx).keep_continuation = false;
        }
    }

    lanes.finish(&mut out);
    lanes.finish_summaries(&mut out);
    classes.finish(&mut out);
    out
}

// ── Quiet-mode filter ───────────────────────────────────────────────────────

/// Strip an mvnd module prefix (`[module] `) so quiet-mode classification
/// sees the same line shape it does for unprefixed output. Module tags are
/// artifactIds — non-empty and whitespace-free — so a bracketed fragment
/// that holds whitespace, or that is itself a log level, is left alone.
/// Callers always emit the *original* line; this only decides how the line
/// is classified.
///
/// Gated on `daemon` for the same reason [`split_lane`] is: `[tag] [LEVEL] …`
/// is byte-identical whether `tag` is an mvnd module or an application thread
/// name from `[%thread] [%level]` logging, and only the daemon emits the
/// former. Applying the heuristic to plain `mvn` would let ordinary test
/// stdout be classified — and therefore dropped — as Maven's own boilerplate.
fn strip_module_tag(line: &str, daemon: bool) -> &str {
    if !daemon {
        return line;
    }
    let Some(rest) = line.strip_prefix('[') else {
        return line;
    };
    let Some(end) = rest.find("] ") else {
        return line;
    };
    let tag = &rest[..end];
    if tag.is_empty() || tag.chars().any(char::is_whitespace) || is_log_level(tag) {
        return line;
    }
    &rest[end + 2..]
}

/// Filter for `mvn -q` invocations.
///
/// Under `-q`, Maven 3.x suppresses all `[INFO]` lines, so the standard
/// `filter_surefire` / `filter_compile` / `filter_package` pipelines (which
/// key off the English `BUILD SUCCESS` footer and `[INFO] Running` markers)
/// can't fire. This filter handles the residual `-q` output shape:
///
/// - Green run: input is empty → output is empty (0 → 0, no overhead).
/// - Failure run: keeps the Surefire close-line (`[ERROR] Tests run: …
///   <<< FAILURE! -- in FQN`), the per-test failure subline, exception class,
///   user-code stack frames, the failure summary block (`[ERROR] Failures:`,
///   indented entries, aggregate `Tests run: N, Failures: F, …`), and the
///   `[ERROR] Failed to execute goal` terminator. Drops framework stack
///   frames and the post-failure boilerplate block (`See …`, `[Help 1]`,
///   `Re-run Maven`, `To see the full stack trace`, etc.).
pub fn filter_quiet(raw: &str, daemon: bool) -> String {
    let stripped = strip_ansi(raw);
    if stripped.trim().is_empty() {
        return String::new();
    }

    let mut out = String::new();
    let mut failure_trail = false;

    for line in stripped.lines() {
        // mvnd prefixes each parallel module's own log lines with `[module] `;
        // classify on the unprefixed shape, emit the line as it arrived.
        let core = strip_module_tag(line, daemon);

        // Surefire close-line for a failed class — keep + enter failure trail.
        if CLOSE.is_match(core) {
            out.push_str(line);
            out.push('\n');
            failure_trail = core.contains("<<< FAILURE!") || core.contains("<<< ERROR!");
            continue;
        }

        // Per-test failure subline: `[ERROR] FQN.method -- Time elapsed: … <<< FAILURE!`
        // (or `<<< ERROR!` for thrown exceptions).
        if is_per_test_subline(core) {
            out.push_str(line);
            out.push('\n');
            failure_trail = true;
            continue;
        }

        // Failure-trail body: exception class, user-code frames; drop framework frames.
        if failure_trail {
            // A module's own blank line terminates its trail. mvnd's
            // terminator carries the module prefix and is emitted as it
            // arrived; plain `mvn`'s is a bare blank line, and base parity
            // means emitting exactly that — including when the terminator is
            // whitespace-only rather than empty.
            if core.trim().is_empty() {
                if daemon {
                    out.push_str(line);
                }
                out.push('\n');
                failure_trail = false;
                continue;
            }
            let t = core.trim_start();
            if t.starts_with("at ") && is_framework_frame(t) {
                continue;
            }
            out.push_str(line);
            out.push('\n');
            continue;
        }

        // Failure summary keepers.
        if core.starts_with("[ERROR] Tests run:")
            || core.starts_with("[ERROR] Failures:")
            || core.starts_with("[ERROR] Errors:")
            || core.starts_with("[ERROR]   ")
            || core.starts_with("[ERROR] Failed to execute goal")
        {
            out.push_str(line);
            out.push('\n');
            continue;
        }

        // Drop post-failure help boilerplate and bare `[ERROR]` dividers
        // (shared with the non-quiet filters — see BOILER_PREFIXES).
        if is_boilerplate(core) {
            continue;
        }

        // Safety net: keep anything else (unexpected output under `-q` is rare;
        // do not silently drop signal we haven't classified).
        out.push_str(line);
        out.push('\n');
    }

    out
}
