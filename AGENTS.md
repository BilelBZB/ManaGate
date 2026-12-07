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
