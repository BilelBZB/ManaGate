# Mana Gate

[Activer Mana sur un projet, consulter ses statistiques et le désactiver](docs/usage-quotidien.md).

La compilation, la qualification et la distribution se font sur le poste local. [Commandes de validation et de publication](docs/validation-locale.md).

**Alpha native** · [Installer Mana sur Windows, Linux ou macOS et utiliser le terminal](docs/reprise/ALPHA_NATIVE.md) · [Recette fournisseur reproductible](docs/reprise/COHORTE_ALPHA.md)

Mana Gate is a local **developer-tool intelligence layer for AI coding agents**.

> Preserve evidence. Prefer structure. Send enough once. Measure everything.

Instead of pushing thousands of lines of build/test/search output into Codex or Claude, Mana executes the developer tool, stores redacted evidence locally, extracts reliable structured information and returns a compact result with a short retrieval handle.

The private platform alpha includes the native Git memory path and the TypeScript CLI and MCP server. [Installation, supported commands and roadmap](docs/reprise/ALPHA_NATIVE.md)

## Current v0.1 scope

Implemented foundation:

- TypeScript / Node.js 22;
- `mana run -- <command>` child-process runner;
- exact exit-code/signal preservation;
- streaming stdout/stderr redaction before storage;
- private-key and split-token redaction protection;
- short result IDs + unique-prefix and `last` retrieval;
- redacted local RAW store with TTL/LRU retention;
- per-session file locking;
- environment-normalization metadata;
- minimal MCP surface;
- MCP security classification + allow-list;
- bounded `grep` / `around` retrieval;
- deterministic session state re-anchoring;
- o200k BPE token counting (lazy-loaded);
- Maven/Surefire/Failsafe reducer with stale-report protection;
- `critical.yaml` benchmark truth harness;
- Codex/Claude JSONL post-session coverage analyzer.

Deferred until the Maven benchmark proves the core hypothesis:

- true streaming-process supervision (`ng serve`, `tail -f`, etc.);
- Git/`rg` specialized reducers;
- Angular/Liquibase/PostgreSQL adapters;
- embeddings / vector search;
- local LLM distillation;
- Rust rewrite.

## Install for development

```bash
npm install
npm run build
npm test
npm run bench:fixtures
```

Full check:

```bash
npm run check
```

## CLI

Run a finite command through Mana:

```bash
mana run -- ./mvnw test
```

Retrieve targeted evidence:

```bash
mana result show last
mana result grep last "SQLException"
mana result around last "OrderSchedulerTest" 25
```

Human/debug full RAW access:

```bash
mana debug raw last
```

Metrics:

```bash
mana stats
```

Post-session adoption coverage:

```bash
mana coverage codex ~/.codex/sessions/<...>/rollout-....jsonl
mana coverage claude ~/.claude/projects/<...>/<session>.jsonl
```

Repeated real-agent A/B benchmark summary (after collecting 3–5 runs per task/condition):

```bash
npm run bench:agent -- benchmarks/agent-runs.jsonl
```

The coverage metric counts shell/Mana **tool calls**, not individual shell subcommands hidden inside `&&`, pipes or shell scripts.

Optional deterministic goal:

```bash
mana state goal "Fix duplicate scheduler execution"
mana state
```

## MCP

The MVP exposes a deliberately small surface:

```text
mana_run
mana_result_grep
mana_result_around
mana_state
```

The MCP adapter contains no reducer/business logic. CLI and MCP call the same Mana Core services.

### Security warning

**Mana's MCP server does not inherit a coding agent's native shell sandbox or approval policy.**

For this reason the MCP execution path:

- rejects destructive commands;
- rejects sensitive/interactive/streaming commands;
- uses a strict allow-list;
- sends unsupported commands back to the agent's normal shell path.

The allow-list is **not a sandbox**. Maven builds can execute project code/plugins, so only enable MCP execution in trusted workspaces or an externally sandboxed environment.

See [`docs/security.md`](docs/security.md).

## Maven reducer

Mana prefers machine-readable Surefire/Failsafe XML over parsing terminal prose.

A report is trusted only when its modification time is newer than the command start time. This prevents a stale green report from a prior run from turning a current compilation failure into a false `PASS`.

Success is intentionally tiny:

```text
[MAVEN]
PASS
tests=388 failed=0 skipped=2
result=AB7KQ92M
```

Failure is intentionally more generous to avoid a second model turn:

```text
[MAVEN]
FAIL
tests=388 failed=1 skipped=2

com.example.OrderSchedulerTest.shouldNotDoubleExecute
org.opentest4j.AssertionFailedError: expected 1 but was 2
at com.example.OrderSchedulerTest.shouldNotDoubleExecute(OrderSchedulerTest.java:184)

result=AB7KQ92M
```

## Benchmark rule

Mana is **not** successful merely because output is shorter.

The v0.1 GO criteria are:

```text
critical evidence recall >= 99%
invented identifiers = 0
retrieval rate <= 25%
model turns <= baseline
coverage high enough to matter
latency overhead acceptable
```

See [`docs/benchmark-protocol.md`](docs/benchmark-protocol.md).

## Storage

Default cache location:

```text
~/.cache/mana/
```

Override:

```bash
MANA_HOME=/custom/path
```

Default retention policy:

```text
14 days
2 GiB
LRU-like size eviction
```

Stored command output is redacted before persistence.

## Outils Mana Gate

- `mana session hook` identifie une session à partir de l’événement transmis par le client.
- `mana graph validate graph.json` et `mana graph query graph.json ClientController 10` vérifient et interrogent un graphe local.
- `mana tools search "weather" /path/to/catalog.md 10` recherche dans un catalogue Markdown local.
- `mana run -- liquibase status` conserve les diagnostics et permet de retrouver la sortie complète.
- [Mana Bridge](docs/mana-bridge.md) transfère une mission entre agents avec ses preuves et ses versions.

### Optimisation du contexte et mesures

[Commandes Mana, moteur de contexte, hooks et preuves](docs/reprise/CONTEXT_2026-12-03.md) · [Recette interactive Java/Spring, Angular et PostgreSQL A–F](docs/reprise/BENCHMARK_AF.md)

[Activation Windows, limites des hooks et résultats du pilote adaptatif A/B/E](docs/reprise/ADAPTIVE_WINDOWS.md)

[Noyau Rust, résultats Windows/Linux et lecture seule](docs/reprise/NOYAU_NATIF.md) · [Parité mesurée, écarts des moteurs et parcours minimal de l’alpha](docs/reprise/PARITE_ALPHA.md) · [Correctifs Maven et recette de stabilisation](docs/reprise/STABILISATION_ALPHA.md)
