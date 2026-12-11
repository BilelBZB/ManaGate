# Mana Gate development instructions

## Single application engine: Rust (permanent decision, 11 December 2026)

- Rust (`native/`) is the only maintained application engine. Every new feature and every
  intentional improvement is developed in Rust only. No TypeScript twin is written any more.
- The historical TypeScript runtime under `src/` is frozen at `1294a3fb414e523dea6216a571c65db86a16ca0a`
  (`scripts/verify-ts-freeze.mjs`, run by `validate.mjs`). A change under `src/` needs Bilel's
  approval and an entry in `docs/r2c/TS_FREEZE_EXCEPTIONS.txt`. The hybrid reference
  `mana-hybrid-reference` (`987de55`) and every historical proof stay untouched.
- Historical parity contracts stay for historical behaviour. New features and intentional
  changes are covered by functional contracts with fixtures and explicit expected results
  (for example `hard-delivery-quality.mjs`, `search-inventory-parity.mjs` functional checks).
  A parity difference caused by an intentional Rust improvement is documented as such, never
  hidden; any other difference is a regression.
- The product never depends on Node or on a `dist/` folder that happens to be present: the
  launcher delegates only in a package explicitly marked hybrid (`.mana-hybrid`, written by the
  hybrid alpha packaging only). The native package refuses unported paths with one clear line.
- JavaScript and TypeScript remain allowed for development, qualification and benchmark scripts;
  they are never a runtime dependency of the product.

## Stack

- Application engine: Rust (`native/`, `cargo` offline, locked dependencies).
- Historical runtime and tooling: Node.js 22+, TypeScript strict mode, ESM / NodeNext.
- Built-ins first; add dependencies only when they remove meaningful implementation risk.

## Architecture rules

- Keep transport layers (CLI, MCP) thin.
- Business logic belongs in the Rust engine (`native/src`); `src/core`, `src/strategies` and
  `src/reducers` are the frozen historical reference.
- Structured evidence is preferred over terminal-text parsing.
- Never claim `PASS` without deterministic evidence.
- Never expose unrestricted RAW as the easiest agent-facing retrieval path.
- MCP is not a sandbox; maintain command classification and allow-listing.
- Avoid LLM/embedding features until deterministic benchmarks justify them.

## Code style

- Keep `cargo fmt` and `cargo test` clean; keep `strict` TypeScript clean for the tooling.
- Add JSDoc to exported types, classes and functions, especially where invariants/safety behavior are non-obvious.
- Prefer small domain-specific files over large utility grab-bags.
- Preserve exact identifiers in reducer output.
- New reducer behavior requires a fixture with `critical.yaml`.

## Permanent Mana Gate validation policy

- GitHub is reserved for source control, branches, pull requests and releases. Keep Actions disabled for BilelBZB/ManaGate. Only the owner can explicitly authorize a future exception.
- Build, test, qualify, benchmark and package locally. Keep historical workflow definitions in docs/history/github-actions as plain text. Never create an executable workflow, dispatch a workflow, use a hosted runner or substitute a paid cloud service.
- Before a push, confirm the repository Actions permission is disabled and no executable YAML exists in .github/workflows. If either check fails or the permission cannot be read, suspend pushes.
- Use the fast local profile during development and full before publishing a milestone. The release profile includes full and tests the extracted archive on the actual host. Publish only verified artifacts from that commit. Record the platform and SHA of historical qualifications separately.
- Check available space, active processes and the current worktree. Reuse Cargo, Maven and Node dependencies. Preserve caches, worktrees, backups and local evidence. Follow docs/reprise/WORKTREES_TMP.md.
- Provider campaigns require an explicit budget and authorization. Local profiles make zero provider calls. No aesthetic TUI work until the core engines are qualified.
- Commands, logs, receipts, publication and rollback are documented in docs/validation-locale.md.

## Mana Gate naming

- Use Mana Gate names for product surfaces, current guides, new commit subjects, branch names and pull request titles.
- Keep third-party attribution and historical provenance in the dedicated notices, internal records and applicable source headers. Retain compatibility identifiers and upstream paths required by existing tools.
- Keep the existing engines and integrated third-party code. Assess Rust-first work through measured runtime benefits and compatibility tests.

## Verification

Run:

```bash
npm run validate -- fast
npm run validate -- full
```

A reducer change is incomplete until critical-evidence and no-invention checks pass.

## Mana Gate V2 — instructions prioritaires de reprise

- Lire `docs/reprise/PROMPT_CODEX_FINAL.md` et `docs/reprise/ETAT_REPRISE.md` avant tout travail. Le code effectivement présent prime sur les anciennes cartes de conception.
- Reuse First : importer les composants, règles et tests existants dans le dépôt, garder leur provenance, adapter seulement ce qui apporte de la valeur. Aucun sous-module ni installation séparée des composants intégrés.
- `references/upstream/sources.lock.json` contient les commits de référence. Les snapshots sont des copies exactes, non exécutées automatiquement ; le code adapté va dans `src/` (ou un module natif justifié).
- Ne pas déclencher des API externes, hooks globaux ou commandes dangereuses automatiquement. Les nouveaux modes graphe/catalogue sont CLI locaux uniquement à ce stade.
- Ne jamais déplacer ou nettoyer un worktree, `C:\tmp`, une base, un cache ou des fichiers ignorés sans vérification et accord ciblé. Voir `docs/reprise/WORKTREES_TMP.md`.
- Mesurer réellement les gains : baseline agent natif, overhead, retrieval, qualité, tokens de raisonnement/caches selon télémétrie disponible. Aucun chiffre estimé ne constitue un benchmark.
