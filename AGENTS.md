# Mana Gate development instructions

## Stack

- Node.js 22+
- TypeScript strict mode
- ESM / NodeNext
- Node built-ins first; add dependencies only when they remove meaningful implementation risk

## Architecture rules

- Keep transport layers (`cli/`, `mcp/`) thin.
- Business logic belongs in `src/core`, `src/strategies` or `src/reducers`.
- Structured evidence is preferred over terminal-text parsing.
- Never claim `PASS` without deterministic evidence.
- Never expose unrestricted RAW as the easiest agent-facing retrieval path.
- MCP is not a sandbox; maintain command classification and allow-listing.
- Avoid LLM/embedding features until deterministic benchmarks justify them.

## Code style

- Keep `strict` TypeScript clean.
- Add JSDoc to exported types, classes and functions, especially where invariants/safety behavior are non-obvious.
- Prefer small domain-specific files over large utility grab-bags.
- Preserve exact identifiers in reducer output.
- New reducer behavior requires a fixture with `critical.yaml`.

## Verification

Run:

```bash
npm run check
```

A reducer change is incomplete until critical-evidence and no-invention checks pass.
