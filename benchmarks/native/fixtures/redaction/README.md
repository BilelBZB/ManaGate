# Shared redaction fixture

The same inputs are replayed by two independent paths, which must agree:

- `benchmarks/native/parity.mjs` compares `redactSensitiveText` (TypeScript, complete text)
  with `filters::redact` (Rust) for every file here;
- `tests/redaction-pem.test.ts` streams them through `StreamingRedactor`, and
  `native/src/stream.rs` streams them through `copy`, in several chunk sizes.

`unterminated_pem.txt` has no exception any more: both engines run the same private-key state
machine, so TypeScript and Rust produce the same bytes for an interrupted key.
