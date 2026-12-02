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

## Mana Gate V2 — instructions prioritaires de reprise

- Lire `docs/reprise/PROMPT_CODEX_FINAL.md` et `docs/reprise/ETAT_REPRISE.md` avant tout travail. Le code effectivement présent prime sur les anciennes cartes de conception.
- Reuse First : importer les composants, règles et tests existants dans le dépôt, garder leur provenance, adapter seulement ce qui apporte de la valeur. Aucun sous-module ni installation séparée de Graphify/ECC/RTK.
- `references/upstream/sources.lock.json` contient les commits de référence. Les snapshots sont des copies exactes, non exécutées automatiquement ; le code adapté va dans `src/` (ou un module natif justifié).
- Ne pas déclencher des API externes, hooks globaux ou commandes dangereuses automatiquement. Les nouveaux modes graphe/catalogue sont CLI locaux uniquement à ce stade.
- Ne jamais déplacer ou nettoyer un worktree, `C:\tmp`, une base, un cache ou des fichiers ignorés sans vérification et accord ciblé. Voir `docs/reprise/WORKTREES_TMP.md`.
- Mesurer réellement les gains : baseline agent natif, overhead, retrieval, qualité, tokens de raisonnement/caches selon télémétrie disponible. Aucun chiffre estimé ne constitue un benchmark.
