pub mod bridge;
mod bridge_markdown;
pub mod capture;
pub mod cascade;
pub mod catalog;
pub mod checkpoint;
pub mod codec;
pub mod collate;
pub mod console_text;
pub mod coverage;
pub mod critical_digest;
pub mod delivery;
pub mod dev_tools;
mod developer;
pub mod engine_cost;
pub mod exec_route;
pub mod execute;
mod explore;
pub mod file_identity;
pub mod file_lock;
pub mod filters;
pub mod generic;
mod git_diff;
pub mod git_index;
mod graph_ast;
pub mod graph_core;
pub mod graph_impact;
pub mod graph_selection;
pub mod graph_workspace;
pub mod indexed;
pub mod integration;
pub mod js_json;
pub mod js_regex;
pub mod l8_doctor_probe;
pub mod learn;
mod lifecycle;
pub mod liquibase;
pub mod local_skills;
pub mod lookup;
pub mod maven;
pub mod maven_run;
pub mod mcp;
mod metadata_yaml;
pub mod metrics_cli;
pub mod novelty;
pub mod observe_cli;
mod octet;
pub mod pack;
pub mod pipeline;
mod postgres;
pub mod proof;
pub mod ranking;
pub mod raw_delta;
pub mod registry;
pub mod renderer;
pub mod repeats;
mod reservation;
pub mod retention;
pub mod retrieval;
pub mod reuse;
pub mod runtime;
pub mod search;
pub mod search_inventory;
pub mod security;
pub mod self_install;
pub mod session;
pub mod session_state;
pub mod signals;
pub mod skills;
pub mod span_contract;
pub mod span_dedup;
pub mod stats;
pub mod stream;
pub mod trace;
pub mod v8_json;
pub mod value;
pub mod win_shim;
pub mod zod;
pub mod zod_schema;

/// Exact ordinary-token count for the installed o200k_base policy.
///
/// Mana's TypeScript runtime counts with gpt-tokenizer, whose pre-tokenizer follows ECMAScript
/// `\s` (U+FEFF is whitespace, U+0085 is not) and whose merge table drops a leading BOM from
/// merge keys. Text containing either character is counted with those rules
/// ([`indexed::count_ecmascript`]); everything else with the plain encoder.
pub fn tokens(text: &str) -> usize {
    if indexed::needs_ecmascript_whitespace(text) {
        return indexed::count_ecmascript_whitespace(text)
            .unwrap_or_else(|| indexed::count_ecmascript(text));
    }
    plain_tokens(text)
}

/// The plain o200k encoder (Rust pre-tokenizer), exact for text without U+FEFF and U+0085.
pub(crate) fn plain_tokens(text: &str) -> usize {
    #[cfg(feature = "prebuilt")]
    {
        indexed::count(text)
            .or_else(|| indexed::count_unicode(text))
            .unwrap_or_else(|| bpe_openai::o200k_base().count(text))
    }
    #[cfg(not(feature = "prebuilt"))]
    {
        static ENCODER: std::sync::LazyLock<tiktoken_rs::CoreBPE> =
            std::sync::LazyLock::new(|| tiktoken_rs::o200k_base().expect("embedded encoder"));
        ENCODER.encode_ordinary(text).len()
    }
}

/// The shared CLI usage text (`src/cli/usage.ts`), as the TypeScript CLI prints it.
pub fn usage_text() -> String {
    include_str!("../../src/cli/usage.ts")
        .split_once('`')
        .and_then(|(_, tail)| tail.rsplit_once('`').map(|(value, _)| value))
        .unwrap_or("Mana Gate")
        .replace("\r\n", "\n")
}

/// `usage()` in the TypeScript CLI: the usage text on stderr, exit code 2.
pub fn usage_exit() -> i32 {
    eprintln!("{}", usage_text());
    2
}

/// The TypeScript CLI's top-level catch for an `Error`: `Error: <message>` on stderr (the stack
/// frames that follow it in Node are not reproduced), exit code 1.
///
/// The message may echo an argument (an ID, a pattern): it is redacted like every other output,
/// so a secret passed by mistake is never printed back.
pub fn error_exit(message: &str) -> i32 {
    eprintln!("Error: {}", crate::filters::redact(message));
    1
}

/// The `ZodError` zod v3 throws for a string that is not a UUID (`z.string().uuid()`), as the
/// CLI's top-level catch prints it (one line, see [`zod::error_text`]), exit code 1.
pub fn zod_uuid_exit() -> i32 {
    eprintln!("{}", zod_uuid_text());
    1
}

/// The text of [`zod_uuid_exit`].
pub fn zod_uuid_text() -> &'static str {
    "Error: Invalid input: Invalid uuid"
}
