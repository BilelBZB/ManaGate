# Provenance — bpe-openai (trimmed)

- Upstream: crate `bpe-openai` 0.3.0, crates.io, repository https://github.com/github/rust-gems, license MIT (crate metadata).
- License text: `LICENSE`, copied verbatim from https://raw.githubusercontent.com/github/rust-gems/main/LICENSE (MIT, "Copyright (c) 2023 GitHub Inc.", SHA-256 `4f886642f9e8d99eeadd484acdac011c3fde8a338faf52f5ca1408c13b9a9b63`). The published crate archive ships no license file; the repository root license applies to it.
- Copied files: `src/lib.rs`, `src/normalizer.rs`, `build.rs`, `data/o200k_base.tiktoken.gz` (SHA-256 identical to the crate archive), `README.md` (as `README.upstream.md`).
- Changes, deletions only: the `cl100k_base` and `voyage3_base` statics, their accessors, their build steps and data files, and the upstream test module (it compared all three encoders with `tiktoken-rs`). `crate-type = "staticlib"` and dev-dependencies removed.
- Unchanged: the `o200k_base` static (dictionary, hash factor, pre-tokenization regexes), `Tokenizer`, `Pretokenizer`, normalizer.
- Why: Mana counts tokens with `o200k_base` only (`native/src/lib.rs::tokens`). The Windows release binary measured 75.3 MiB, 68.1 MiB of which were the three serialized dictionaries.
- Parity: `cargo test token_parity` (native/tests) and the existing Node/Rust token parity contracts must stay green.
- Wired through `[patch.crates-io]` in `native/Cargo.toml`.
