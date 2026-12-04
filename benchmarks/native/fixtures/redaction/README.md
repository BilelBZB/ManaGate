# Shared redaction fixture

The same inputs are replayed by two independent paths, which must agree:

- `benchmarks/native/parity.mjs` compares `redactSensitiveText` (TypeScript, complete text)
  with `filters::redact` (Rust) for every file here;
- `tests/redaction-pem.test.ts` streams them through `StreamingRedactor`, and
  `native/src/stream.rs` streams them through `copy`, in several chunk sizes.

`unterminated_pem.txt` is the one deliberate divergence: the TypeScript complete-text rule
needs a matching END marker, while the Rust `redact` also runs the state machine, which masks
an interrupted key. `parity.mjs` states that expectation explicitly.
