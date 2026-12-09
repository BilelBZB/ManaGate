# ManaGate Community preview

ManaGate is a local command-output and context tool for AI-assisted development. It can compact ordinary output, retain diagnostics and changes, and retrieve details from stored results when you need more context. It can prepare a context pack for an assistant without issuing a model request itself.

Start with a read-only command from a disposable repository.

```sh
mana --help
mana reduce -- git status --short
```

Local qualification requires Node.js 22 and Rust/Cargo with a native linker for the target platform. Use the repository's build scripts to generate the redaction policy from the same commit before compiling Rust. Run the synthetic fixture checks and verify any artifact on its target platform. A fixture check establishes behavior on that fixture. It does not establish a general token or latency gain.

The dashboard can read an operator-selected benchmark report from `MANA_BENCH_REPORT`. It ships with no default provider report. Share measured results only with their fixture provenance, command, revision and measurement method. Use synthetic input for a shareable example.

Review third-party notices and the approved licence before redistribution. The public release candidate is pending completion of provenance and dependency review.
