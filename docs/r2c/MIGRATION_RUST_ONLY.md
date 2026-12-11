# Migration Rust-only de l'exécution — plan de chantier et état

**Reprise Windows R6**. Voir [le jalon Windows](R6_WINDOWS_JALON.md) pour les résultats, le point de départ actif et les travaux qui conditionnent la livraison Rust-only.
Le jalon du 8 décembre porte la résolution lexicale expérimentale de L7, le renderer développeur du CLI et la reprise du prototype V2 après arrêt de processus. Les résultats différentiels et les limites de promotion figurent dans ce même rapport.

Orientation décidée le 7 décembre 2026 (propriétaire, sur proposition de ChatGPT, analysée par Claude) : Mana Gate doit fonctionner sans Node.js ni Python. Un exécutable principal porte la CLI, le MCP, les hooks et la TUI. Ce document est la référence de reprise du chantier entre sessions : chaque lot met à jour la matrice et l'état.

## Analyse technique (Claude)

**Orientation validée, avec quatre réserves.**

1. **Gain attendu.** L'autonomie (plus de prérequis Node.js, un seul binaire, installation simple) et la latence. Sous Windows, l'appel Node coûte 280 à 410 ms contre 160 à 200 ms pour le lanceur Rust : le plancher de création de processus du poste (environ 160 à 200 ms, aussi pour `hostname.exe`) reste incompressible. **Aucun gain de tokens n'est attendu de la migration elle-même** : le banc A/B/C/D doit le montrer, et les gains de tokens restent l'objet de R2 et R3.
2. **Volume.** 117 fichiers TypeScript, 10 988 lignes denses, contre 7 990 lignes Rust aujourd'hui. Le portage représente plusieurs sessions de travail. Il se fait par lots fusionnables et qualifiés un par un, jamais d'un bloc.
3. **Analyseurs du graphe (lot L7, le plus risqué).** Le graphe utilise l'API du compilateur TypeScript (fichiers TS/JS) et `@lezer/java` (Java). En Rust, il faudra d'autres analyseurs (`oxc_parser` pour TS/JS ; `tree-sitter-java` ou un analyseur Java dédié). Leurs arbres diffèrent : la parité se mesure sur le graphe produit (nœuds, arêtes, routes Spring) à partir des corpus existants. Toute divergence est documentée. `tree-sitter` demande un compilateur C pour Windows.
4. **Dépendances Rust nouvelles.** YAML (front-matter des skills, missions Bridge), XML (rapports Surefire) et les analyseurs ci-dessus imposent des crates absentes du cache Cargo du poste Windows. La compilation locale étant hors ligne, il faudra **un téléchargement unique autorisé par le propriétaire** (`cargo fetch` vers crates.io), ou bien un dossier `native/vendor` pour les plus petites. Le serveur MCP sera écrit à la main en JSON-RPC sur stdio, sans SDK. Les validations `zod` deviennent des contrôles `serde` explicites.

## Règles du chantier

- Référence figée : tag `mana-hybrid-reference` sur `987de55`. L'implémentation TypeScript reste l'**oracle** de chaque lot jusqu'à la qualification indépendante de Codex. Rien n'est supprimé avant.
- Chaque moteur porté a un **contrat différentiel** TypeScript/Rust (modèle : `hook-parity`, `status-short-parity`, `span-dedup-parity`), ajouté à `validate`.
- On conserve à l'identique les formats de stockage, les sessions, les preuves, les contrats CLI et MCP, les licences et les attributions (en-têtes de provenance repris dans les fichiers Rust).
- Un lot n'est fusionné dans `main` qu'après une qualification Windows verte par Codex. Le lanceur continue de déléguer à Node tout ce qui n'est pas encore porté : le produit reste utilisable à chaque étape.
- Bascule finale (L8) : retrait de Node de l'archive seulement quand la matrice est entièrement « porté et qualifié ».

## Lots

| Lot | Contenu | Dépend de |
|---|---|---|
| L0 | Référence figée, matrice, banc A/B de référence (natif, hybride) | — |
| L1 | Socle : stockage, chemins, verrous, état de session, masquage, sécurité, métriques et tokenizer, types du domaine | L0 |
| L2 | Exécution : processus, capture, stratégies, tous les réducteurs (Maven, Liquibase, génériques), couverture | L1 |
| L3 | Contexte : livraison, déduplication (**commencé** : `span_dedup.rs`), contrats de spans, deltas, codecs, Adaptive et coût des moteurs, paquets de reprise | L1, L2 |
| L4 | CLI complète et intégrations : activation, adoption, profils, hooks des trois clients | L1–L3 |
| L5 | Retrieval, Memory et Bridge (missions YAML), outils et skills (classement ECC porté depuis le CommonJS épinglé), catalogue | L1, L3 |
| L6 | Serveur MCP natif (JSON-RPC stdio), mêmes outils, schémas et profils `context`, `developer` et `full` | L3–L5 |
| L7 | Graph : indexation TS/JS et Java, routes Spring, impact, chemins de noms, SQL | L1 |
| L8 | Bascule : archive sans Node, installation et mise à jour, banc A/B/C/D complet, alpha autonome | tous |

## Matrice historique (état au démarrage du chantier, conservée telle quelle)

Statut de chaque module : « TS » (non porté), « en cours », « porté » (contrat vert sous Linux), « qualifié » (Windows vert par Codex), « bascule » (Node retiré pour ce module).

| Module | Fichiers | Lignes TS | Dépendances npm à remplacer | Lot | Statut |
|---|---:|---:|---|---|---|
| `src/core/environment` | 1 | 26 | — | L1 | porté (`normalizeEnvironment` dans `execute.rs`) |
| `src/core/locking` | 1 | 100 | — | L1 | qualifié (`file_lock.rs`, correctif `4fa1ba1` : 0 perte sur 6 200 incréments sous Windows) ; verrou système reporté à L8 |
| `src/core/metrics` | 7 | 507 | gpt-tokenizer/encodingParams/constants, zod | L1 | porté et raccordé (tokenizer o200k, `stats.rs`, `session_policy`, `metrics_cli.rs` : summarizeTrials, transcriptMetrics, ExecCoverage) ; écart U+FEFF délégué, qualification à L8 |
| `src/core/redaction` | 3 | 365 | — | L1 | qualifié (déjà natif ; redactCommandArgs ajouté ; traduction des classes `\s`, `\d`, `\w` corrigée) |
| `src/core/result` | 1 | 27 | — | L1 | TS |
| `src/core/security` | 1 | 115 | — | L1 | qualifié pour classifyCommand, isAllowedViaMcp (`security.rs`) ; reste isPathWithinRoot et isSafeMcpExecutablePath, avec L6 |
| `src/core/state` | 6 | 590 | — | L1 | porté et raccordé (`session_state.rs`, `session.rs` ; `checkpoint.rs` : revisionEvidence, checkpointReceipts, verifyReceipts, checkpoint, resume, recentEvidence) ; restent `deliver` hors `mana run`, missions (L5) |
| `src/core/storage` | 4 | 391 | — | L1 | porté et raccordé (preuves, rétention, `createShortId`, recordRetrieval, resolveResultId, touchResult dans `retrieval.rs`) |
| `src/domain` | 1 | 83 | — | L1 | TS |
| `src/core/coverage` | 2 | 136 | — | L2 | porté et raccordé (`preservesIntegrity` dans `pack.rs`, `inspectIntegrity` dans `retrieval.rs`, `analyzeCoverage` dans `coverage.rs`) |
| `src/core/execution` | 4 | 414 | zod | L2 | porté et raccordé (`exec_route.rs`, `execute.rs`, `observe_cli.rs`, `pipeline.rs` : classifyPipeline bash/PowerShell) |
| `src/core/process` | 3 | 310 | — | L2 | porté et raccordé (`runCommand`, `runPassthroughCommand`, `runInMemory`, shims Windows `cross-spawn` → `win_shim.rs`) ; flux décodés comme `StringDecoder` (`stream::copy_text`) |
| `src/reducers` | 10 | 1777 | — | L2 | porté et raccordé (`dev_tools.rs` : `reduceDeveloperTool`, git, rg, find, ls, psql, tsc/ng, profils déclaratifs ; `js_regex.rs`) ; reste le rendu opt-in `MANA_RENDERER=native` (déjà natif, délégué) |
| `src/reducers/generic` | 1 | 95 | — | L2 | qualifié et raccordé (`generic.rs`, utilisé par `mana run` natif) |
| `src/reducers/liquibase` | 2 | 63 | — | L2 | porté et raccordé (`reduceLiquibase`, chemin TypeScript par défaut, `execute.rs`) |
| `src/reducers/maven` | 4 | 293 | fast-xml-parser | L2 | porté et raccordé (`maven_run.rs` : `reportFiles`, `collectReports`, rendu TypeScript ; projection XML `maven/xml.rs` ; `collate.rs`) |
| `src/strategies` | 1 | 13 | — | L2 | porté et raccordé (`isMaven`, `prepareMaven`) |
| `src/core/context` | 21 | 1917 | zod | L3 | porté et raccordé (y compris `promptPack` dans le hook) |
| `src/cli` | 4 | 591 | — | L4 | porté et raccordé sauf `activate`/`deactivate`, `doctor` complet, `adoption report --verify`, `bridge`, `skills`, `tools`, `graph`, `context find/search` (L5/L7/L8) |
| `src/core/integration` | 5 | 563 | — | L4 | en cours (`integration.rs` : activeClient, adoptionCheck, reçus d'adoption, instructionCost) ; `configureClient`, `clientVersions`, `clientAdoption --verify` attendent la décision L8 sur la commande installée |
| `src/core/bridge` | 3 | 360 | yaml, zod | L5 | TS |
| `src/core/retrieval` | 12 | 706 | zod | L5 | porté et raccordé (`retrieval.rs`, `search.rs` sur SQLite FTS5 embarqué : searchEvidence ligne/passages/auto/hybride, suggestTerms, findEvidence ; index `search.sqlite` partagé avec TypeScript) |
| `src/core/tools` | 7 | 352 | yaml | L5 | en cours (`catalog.rs` : tools search ; `skills.rs` : skills search/show/sections) ; restent skills select (classeur ECC), discover/open-local (YAML) |
| `src/mcp` | 2 | 231 | @modelcontextprotocol/sdk/server/mcp.js, @modelcontextprotocol/sdk/server/stdio.js, zod | L6 | porté et raccordé pour le profil `developer` et `auto` (`mcp.rs`) ; profils `context` et `full` attendent L5 |
| `src/core/graph` | 11 | 963 | @lezer/java, typescript | L7 | TS |

Déjà natifs avant ce chantier : capture et cycle de vie des processus, filtres et registre des routes, Git (status, diff), Maven (collecte, lanes, XML), Liquibase, Postgres, preuves, tokenizer o200k, TUI, hook Claude (cas courants), `git status -s`.

Hors exécution, à conserver en TypeScript ou JavaScript : `benchmarks/`, `tests/`, `scripts/` de validation et `references/`, qui servent d'oracles et d'outils.

## Matrice de clôture R6 (11 décembre 2026, candidat `ec3a023`)

**Règle.** Une qualification Windows n'est reportée sur un module que si son code Rust est **identique** entre `98fd5c3` et `ec3a023` : comparaison `git diff 98fd5c3 ec3a023 -- <fichiers>`. Tout module modifié ou nouveau est « testé sous Linux, restant à qualifier sous Windows », quels que soient ses résultats Linux.

Même un module inchangé est recompilé dans un nouveau binaire. Le profil Windows de `ec3a023` reconfirme donc chacun d'eux, sans qu'il s'agisse d'une nouvelle qualification de leur logique.

**Bases de preuve :**
- **Windows :** qualification de `98fd5c3` par Codex (« R6 qualifié sur Windows », rapport `docs/r2c/R6_QUALIF_WINDOWS_DIFF.md`, commit `8588ca9` de `codex/r6-qualif-98fd5c3`). C'est un différentiel sur la recette complète de `8aea58f`, complété par les qualifications de lots consignées dans le journal (`4fa1ba1`, `9bcd6fe`, `ae18551`, `7feddd7`).
- **Linux :** contrats du profil `validate`, lancés un par un sur le binaire du code de `ec3a023`. `ec3a023` ne diffère de `76a840d` que par un fichier de test.

**Légende du verdict :**
- **W** : qualifié sous Windows sur `98fd5c3`, code inchangé depuis ;
- **L** : modifié depuis `98fd5c3`, testé sous Linux, restant à qualifier sous Windows ;
- **N** : nouveau depuis `98fd5c3`, testé sous Linux, restant à qualifier sous Windows ;
- **W\*** : code Windows seul (`cfg(windows)`), non exercé sous Linux, restant à qualifier sous Windows.

| Module (TypeScript d'origine → Rust) | Fichiers Rust | Changé depuis `98fd5c3` | Dernier SHA testé | Plateforme | Contrats | Verdict |
|---|---|---|---|---|---|---|
| Verrou (`core/locking`) | `file_lock.rs`, `l8_os_lock.rs` | non | `98fd5c3` (Windows), `ec3a023` (Linux) | Windows + Linux | `file-lock-parity` (stress), `l8-os-lock-contract` | **W**. Revalider sur `ec3a023` (décision File::lock ci-dessous) |
| Masquage (`core/redaction`) | `filters.rs` | non | `98fd5c3` | Windows | `security-parity` (masquage), parités run et observe | **W** |
| Sécurité (`core/security`) | `security.rs` | **oui** (+71) | `ec3a023` | Linux | `security-parity`, `native-only-refusal-contract` | **L** |
| Environnement, processus (`core/process`) | `capture.rs`, `stream.rs`, `lifecycle.rs`, `win_shim.rs` | **oui** : `capture.rs` (4), `stream.rs` (74) ; `win_shim.rs` inchangé | `ec3a023` | Linux | `run-parity`, `pipeline-streams`, `win-shim-parity` | **L** (`capture`, `stream`), **W** (`win_shim`) |
| Décodage console Windows | `console_text.rs` (nouveau), `capture.rs` (`cfg(windows)`), features `windows-sys` Console et Globalization | **oui** (`cf55d36`) | — | — | Encodage CP850, CP1252, UTF-8, BOM, octet invalide (prompt H) | **W\*** |
| Exécution (`core/execution`) | `execute.rs`, `exec_route.rs`, `observe_cli.rs`, `pipeline.rs` | **oui** : `execute.rs` (24) ; les autres inchangés | `ec3a023` | Linux | `run-parity`, `observe-error-parity`, `pipeline-parity` | **L** (`execute`), **W** (autres) |
| Réducteurs génériques et signaux | `generic.rs`, `signals.rs` | non | `98fd5c3` | Windows | `generic-parity`, `signals-parity` | **W** |
| Outils de développement | `dev_tools.rs`, `developer.rs`, `js_regex.rs` | **oui** : `dev_tools.rs` (9), `developer.rs` (17) | `ec3a023` | Linux | `developer-tool-parity`, `native-developer-renderer-contract` | **L** |
| Maven, Liquibase, PostgreSQL, Git diff | `maven/`, `maven_run.rs`, `collate.rs`, `liquibase.rs`, `postgres.rs`, `git_diff.rs` | non | `98fd5c3` | Windows | Maven CLI et MCP release (6 scénarios), `mcp-maven-shim-contract`, intégrité des preuves | **W** |
| Index Git | `git_index.rs` (nouveau) | **oui** | `ec3a023` | Linux | `status-short-parity`, `run-parity` | **N** |
| Livraison (`core/context`, choix du moteur) | `delivery.rs` | **oui** (+196 : condensats, politique apprise) | `ec3a023` | Linux | `delivery-parity`, `deliver-parity`, `delivery-digest-contract`, `hard-delivery-quality` (2 corpus) | **L** |
| Condensat critique | `critical_digest.rs` (nouveau) | **oui** | `ec3a023` | Linux | `delivery-digest-contract`, `hard-delivery-quality`, 8 tests unitaires | **N** |
| Paquets, spans, codecs, deltas, nouveauté, coût des moteurs | `pack.rs`, `span_contract.rs`, `span_dedup.rs`, `codec.rs`, `raw_delta.rs`, `novelty.rs`, `engine_cost.rs` | non | `98fd5c3` (lots `9bcd6fe`, `ae18551`, `7feddd7`) | Windows | parités `pack`, `span-contract`, `span-dedup`, `codec`, `raw-delta`, `novelty`, `engine-cost` | **W** |
| État de session, points de contrôle (`core/state`) | `session_state.rs`, `session.rs`, `checkpoint.rs` | **oui** : `checkpoint.rs` (2, visibilité) ; les autres inchangés | `ec3a023` | Linux | `session-state-parity`, `session-hook-parity`, `session-resolve-parity`, `checkpoint-parity` | **L** (`checkpoint`), **W** (autres) |
| Stockage, récupération (`core/storage`, `core/retrieval`) | `retrieval.rs`, `search.rs`, `indexed.rs`, `search_inventory.rs` (nouveau) | **oui** : `retrieval.rs` (66), `search.rs` (192 : `find --sessions`, mots vides), `indexed.rs` (89) | `ec3a023` | Linux | `retrieval-parity`, `context-find-sessions-contract`, `search-inventory-parity` (nécessite `rg`), banc `retrieval-eval` | **L** ; **N** (`search_inventory`) |
| Couverture (`core/coverage`) | `coverage.rs` | non | `98fd5c3` | Windows | `coverage-parity` | **W** |
| Métriques (`core/metrics`) | `stats.rs`, `metrics_cli.rs` | **oui** : `metrics_cli.rs` (3) | `ec3a023` | Linux | `metrics-parity` | **L** |
| Tokenizer o200k | `indexed.rs`, `lib.rs` (`tokens`) | **oui** (`indexed.rs`) | `ec3a023` | Linux | `token-count-diff` (140 textes, 0 différence), `token-unicode-parity` | **L** |
| Répétitions, réutilisation, valeur | `repeats.rs`, `reuse.rs`, `value.rs` (nouveaux) | **oui** | `ec3a023` | Linux | `repeats-contract`, `repeats-reuse-mcp-contract`, `value-report-contract` | **N** |
| Apprentissage local | `learn.rs` (nouveau) | **oui** | `ec3a023` | Linux | `learn-contract` v3, 12 tests unitaires | **N** |
| Mémoire entre sessions | `memory.rs` (nouveau) | **oui** | `ec3a023` | Linux | `memory-contract` | **N** |
| CLI, lanceur, aide (`src/cli`) | `main.rs`, `lib.rs`, `runtime.rs`, `help.rs` (nouveau), `trace.rs` | **oui** : `main.rs` (77), `lib.rs` (27), `runtime.rs` (20 : marqueur `.mana-hybrid`) | `ec3a023` | Linux | `cli-usage-parity` (fonctionnel), `native-only-refusal-contract`, `hook-parity`, `hook-replace-parity` | **L** ; **N** (`help`) |
| Hook Windows | `hook_fast.rs`, `main.rs` | **oui** (`main.rs`) | `98fd5c3` (Windows) | Windows | `hook-windows` (Windows seulement) | **L**, à rejouer sous Windows |
| Tableau de bord, TUI | `dashboard/` | **oui** (9 : activation par l'exécutable courant) | `ec3a023` | Linux | `activation-native-contract` | **L** |
| Intégration et activation (`core/integration`) | `integration.rs`, `integration/` | non | `98fd5c3` | Windows | `integration-parity`, `activation-native-contract` | **W** |
| Installation native (`mana self`) | `self_install.rs` (nouveau) | **oui** | `ec3a023` | Linux | `self-install-contract` (paquet réel) | **N** ; renommage de `mana.exe` en cours d'exécution, partie Windows à qualifier (prompt D) |
| Bridge (`core/bridge`) | `bridge.rs`, `bridge_markdown.rs` | non | `98fd5c3` | Windows | `bridge-parity` | **W** |
| Skills et catalogue (`core/tools`) | `skills.rs`, `catalog.rs`, `local_skills.rs`, `metadata_yaml.rs` | **oui** : `skills.rs` (185 : v2, `compose`), `catalog.rs` (16 : erreurs natives) | `ec3a023` | Linux | `skills-parity`, `catalog-parity`, `skills-compose-contract`, `skill-closure-native` | **L** |
| MCP (`src/mcp`) | `mcp.rs`, `lookup.rs` | **oui** : `mcp.rs` (34), `lookup.rs` (7) | `ec3a023` | Linux | `mcp-parity`, `mcp-context-parity`, `repeats-reuse-mcp-contract` ; mesure persistante (référence Linux) | **L** |
| Graph, impact et espace (`core/graph`) | `graph_impact.rs`, `graph_workspace.rs` | **oui** : `graph_impact.rs` (263), `graph_workspace.rs` (50) | `ec3a023` | Linux | `graph-impact-rules-contract` (1 687/1 728, 0 divergence), `scope`, `composite`, `batch-boundary`, `graph-workspace-parity`, `graph-default-backend-contract` | **L** |
| Graph, extraction et noyau | `graph_ast.rs`, `graph_core/`, `graph_selection.rs`, `explore.rs`, `ranking.rs` | non | `98fd5c3` | Windows | `graph-ast-parity`, Graph Corpora v3, Graph réel Angular et Mana | **W** |
| Missions (zod) | `zod.rs`, `zod_schema.rs` | **oui** : `zod.rs` (37) | `ec3a023` | Linux | `zod-mission-parity` | **L** |
| Preuves, rétention, registre, réservation | `proof.rs`, `retention.rs`, `registry.rs`, `reservation.rs`, `file_identity.rs`, `octet.rs` | non | `98fd5c3` | Windows | parités run et retrieval, intégrité des preuves Maven | **W** |
| JSON, regex JS | `js_json.rs`, `v8_json.rs`, `js_regex.rs` | non | `98fd5c3` | Windows | `js-json-parity`, `v8-json-parity` | **W** |

**Synthèse : 34 lignes.**
- **W** seul (qualifié, code inchangé) : 11 lignes ;
- mixtes (une partie modifiée **L**, le reste **W**) : 3 lignes ;
- **L** (modifié depuis, testé sous Linux), dont 2 avec une partie nouvelle : 13 lignes ;
- **N** (nouveau) : 6 lignes ;
- **W\*** (code Windows seul) : 1 ligne.

Les lignes **L**, **N** et **W\*** restent à qualifier sous Windows, sur `ec3a023`, par le prompt unique (points C à J). La matrice n'est donc **pas** entièrement « qualifié » : le critère de sortie R6 reste ouvert jusqu'au rapport Windows.

**Périmètre de clôture (décisions de Bilel, 11 décembre 2026) :**
- **Archive d'utilisation** : le paquet Rust autonome. Le paquet hybride (`.mana-hybrid`, tag `mana-hybrid-reference`) reste une référence de qualification, jamais l'archive distribuée.
- **Verrou système `File::lock`** : il est reporté après la 1.0, à deux conditions :
  - le verrou actuel (`file_lock.rs`, protocole par fichier PID) est revalidé sur `ec3a023`. Sous Linux, c'est fait (`file-lock-parity` et sa phase de stress PASS) ; sous Windows, c'est prévu au profil C ;
  - aucun défaut de concurrence n'est ouvert : aucun n'est connu à ce jour, et `learn-contract` vérifie des écritures concurrentes sans perte.

  Si la revalidation Windows révèle un défaut, ce report est annulé.
- **Context Mode** reste dans la campagne (bras du banc D). Codex peut récupérer ponctuellement, dans un dossier isolé, le paquet 2.2.11 et un Node 24 portable, vérifiés par empreinte, sans installation globale.

## Banc A/B/C/D (L0 puis L8)

A : outils natifs sans Mana Gate. B : Mana Gate hybride (`mana-hybrid-reference`). C : Mana Gate Rust. D : outils tiers déjà présents dans les bancs (RTK 0.49.0, Context Mode), quand la comparaison a du sens. Mêmes corpus, paramètres et poste. Mesures : démarrage à froid et à chaud, latence CLI et MCP, CPU, mémoire, taille du binaire et de l'installation, tokens de sortie, coût des rappels, qualité des réductions et rappel des faits critiques, précision du graphe et du retrieval, skills, intégrité des preuves. Réduction locale de tokens et économie fournisseur restent séparées. Aucune campagne fournisseur sans autorisation.

## Report à L8

- Verrou : remplacer le protocole par fichier PID par le verrou du système (`File::lock` / `try_lock` de la bibliothèque standard Rust, comme Codex CLI), dès que Node.js ne partage plus les verrous. `file-lock-parity` et sa phase de stress restent la preuve.

## Décision du 11 décembre 2026 : Rust seul moteur maintenu

- Rust est désormais l'unique moteur applicatif maintenu. Les nouvelles fonctionnalités et les améliorations volontaires ne reçoivent plus de jumeau TypeScript.
- Référence TypeScript figée : `src/` à `1294a3fb414e523dea6216a571c65db86a16ca0a`, dernier commit où les jumeaux ont été tenus à jour. `scripts/verify-ts-freeze.mjs` (étape `ts-freeze` du profil `sources` de `validate.mjs`) échoue si un fichier de `src/` en diffère sans exception approuvée (`docs/r2c/TS_FREEZE_EXCEPTIONS.txt`). La référence hybride `mana-hybrid-reference` (`987de55`) reste inchangée.
- Délégation : le lanceur ne délègue plus à Node du simple fait qu'un `dist/cli/index.js` existe à côté de lui. Il faut un paquet explicitement hybride (`.mana-hybrid`, écrit par `alpha-package.mjs` uniquement : `runtime::hybrid_entry`). Mêmes règles pour `graph_workspace::native_only`. Le tableau de bord lance l'activation native (le lanceur lui-même) au lieu de `node dist/cli/index.js`.
- Contrôle : sans marqueur, les 14 contrats qui construisent un paquet avec `dist/` restent verts (`checkpoint`, `coverage`, `hook`, `hook-replace`, `integration`, `mcp`, `metrics`, `retrieval`, `run` (130/131 étapes natives, la dernière est un refus natif attendu), `session-hook`, `status-short`, `search-inventory`, `delivery-digest`, `repeats`) : plus aucune délégation n'est nécessaire sur leurs périmètres.
- Contrats : les contrats de parité restent pour le comportement historique ; les nouveautés sont couvertes par des contrats fonctionnels à résultats attendus explicites.

### Chemins Node restants (sondage du 11 décembre 2026, paquet natif seul)

Sondage de chaque ligne de l'aide (`mana --help`), avec des entrées valides, dans un dépôt Git neuf et un `MANA_HOME` vierge.
- **Toutes les familles sont servies nativement** : run, reduce, observe, result, recall, context, stats, gain, repeats, reuse, value, learn, self, activate, adoption, doctor, codec, benchmark, discover, session, coverage, state, skills, bridge, graph, tools et mcp.
- **Trois commandes retombaient sur « not available in the native-only package »** sur une entrée invalide : `graph validate` et `graph query` (fichier illisible, JSON invalide, graphe invalide), et `tools search` (catalogue absent). Corrigé le 11 décembre (`a54d089`) : dans le paquet natif, elles donnent la raison exacte en une ligne. Le paquet hybride garde la délégation historique.
- **Reste** : un état stocké que le binaire ne sait pas reproduire exactement (par exemple des reçus d'adoption incohérents) est encore délégué. Le paquet natif l'affiche alors comme « not available ». Les cas sont rares et bornés par les contrats de parité ; il reste à remplacer ce message par une erreur native explicite, famille par famille.
- **Contrats** : les 6 contrats qui construisent un paquet hybride (`dist/` lié) écrivent désormais le marqueur `.mana-hybrid`, conformément à la décision : `graph-workspace`, `graph-default-backend`, `bridge`, `catalog`, `mcp-context` et `skills`. Leurs assertions sont inchangées. Ils sont verts : 14/0, PASS, 188/0, 99/0, 52/0 et 201/0.

## Journal

- 2026-12-11 (journée) :
  - aide native Rust (`0a00019`, aucune exception au gel) ;
  - apprentissage sécurisé (`c9fb6db`) ;
  - recherche entre sessions et banc v2 (`1f51e6d`) ;
  - `mana memory` (`4c72720`) et `mana skills compose` (`75f576b`) ;
  - Graph : union réaffectée (`76a840d`) ;
  - candidat recommandé `ec3a023`.

  Toutes ces nouveautés sont Rust-only et couvertes par des contrats fonctionnels inscrits dans `validate`.
- 2026-12-11 (nuit) : Rust seul moteur (`a173629`), apprentissage R5 par contexte et politique promue, auditée, désactivable et réinitialisable (`96c5d0a`), répétition à blanc R3 (`b3c8e33`), évaluation annotée de la récupération (`b2677d9`), erreurs natives explicites et marqueur hybride dans les contrats (`a54d089`), guide d'adoption Claude/Codex.

- 2026-12-07 (session 5, fin) : **décisions de Bilel** (22 h 06) : nouvelles crates autorisées (SQLite FTS5, YAML, analyseurs TS/JS et Java, dépendances de compilation) ; `mana activate` configurera le binaire natif `mana mcp` ; `mana doctor` deviendra intégralement natif ; Node.js et Python ne seront plus requis qu'aux bancs. L7 et L8 sont confiés en parallèle à une autre session (GPT). Livré ici : `rusqlite =0.43.0` (SQLite 3.54.1 embarqué, même version que `node:sqlite`) et `url =2.5.9`, verrouillés ; recherche native `context find|search` (`search.rs`), `promptPack` dans le hook (Claude, Codex), `tools search` (`catalog.rs`), `skills search|show|sections` (`skills.rs`). Contrats : `retrieval-parity` étendu (0 écart ; l'avertissement expérimental SQLite de Node est retiré des comparaisons), `checkpoint-parity` (invites citant des preuves), `catalog-parity` (99 cas), `skills-parity` (63 cas). Restent en L5 : `skills select` (classeur ECC), `skills discover|open-local` et `bridge` (YAML), `mana_lookup` et profils MCP `context`/`full` (dépendent aussi du graph L7).
- 2026-12-07 (session 5, suite) : **L3 et L4 avancés** sur `claude/r6-l2-run` (`aaadc4c` à `e086abf`, tous poussés) : `mana reduce` hors routes Alpha ; retrieval natif (`recall`, `result show|page|grep|around|report|diagnostics|delta|restore`, `debug raw`, `context pack`) ; `stats`, `gain`, `session`, `state`, `state goal` ; `mana observe` ; serveur MCP natif profil `developer` (`mcp.rs`) puis `auto` (`session policy`) ; hook natif pour les sorties longues propres (remplacement), les pipelines (`pipeline.rs`), `PreCompact`/`PreCompress`, `SessionStart` (paquet de continuité, `checkpoint.rs`) et l'invite vide, pour Claude, Codex et Gemini ; `state checkpoint|resume` ; `coverage result` et `coverage codex|claude` ; `codec decode` ; `benchmark` et `benchmark transcript` ; `doctor --context` et `adoption report|label`. Contrats ajoutés au profil `processes` : `retrieval-parity` (400 commandes, 257 natives), `mcp-parity`, `hook-replace-parity`, `checkpoint-parity` (60 scénarios, 478 étapes, 351 natives), `pipeline-parity` (20 000 cas, 770 candidats), `coverage-parity` (120 cas), `metrics-parity` (200 cas), `integration-parity` (40 scénarios, 282 étapes) ; `hook-parity` passe à 37 cas natifs sur 42. Profil `processes` complet vert sous Linux (41 contrôles, 5 min 29 s). Règle commune : toute entrée que TypeScript rejetterait est déléguée **avant écriture**. **Bloqués** : L5 (recherche FTS5, skills et bridge YAML), donc `promptPack` et les profils MCP `context`/`full`, et L7 (graph) attendent l'autorisation de nouvelles crates ; `activate`/`deactivate` et `doctor` complet attendent la décision L8 sur ce que la configuration client lance. Rust : 65,8 % des octets de sources (`native/src` contre `src`).
- 2026-12-07 (session 5) : **correctif `56581cf`** (branche `claude/r6-l2-run-fix`, parent `8286a4e`) après la qualification Codex de `8286a4e` (`run-parity` FAIL, 157 écarts sous Windows) : les journaux de `mana run` conservaient les octets UTF-8 invalides (`82 0D 0A`) quand TypeScript écrit U+FFFD (`StringDecoder`). `execute.rs` passe par `stream::copy_text` (`octet::append_lossy`) ; `stream::copy`, capture et hook inchangés. Régression : `stream::text_tests` et octets invalides injectés dans `run-parity` (l'ancien chemin échoue : 16 écarts sur 20 scénarios ; nouveau : 0 sur 24/130 et 80/444). Le banc masque aussi l'expiration des baux de spans (horloge). En attente de requalification Windows ; fusionné dans `claude/r6-l2-run`.
- 2026-12-07 (session 5) : **L2 étendu** sur `claude/r6-l2-run` (`a0dfe5e`, `8c27b5c`, `eab26e9`, `995bb65`) — `mana run` ne délègue plus : outils de développement (`dev_tools.rs`, `js_regex.rs` ; `developer-tool-parity` 5 000 cas, 59 familles, 50 profils, 0 écart), Maven (`maven_run.rs`, `collate.rs` ; rapports frais/périmés via un faux `mvn` qui copie les espaces des fixtures), shims Windows (`win_shim.rs`, `cross-spawn` 7.1.2 ; `win-shim-parity` 60 000 contrôles purs, 0 écart sous Linux, résolution réelle à qualifier sous Windows), `--memory` et `--observe` (`delivery::record_simulation`). `run-parity` : 100 scénarios, 548 étapes dont Maven, outils, `--memory`, `--observe`, 0 écart. **Écart outil préexistant constaté, hors périmètre** : `gpt-tokenizer` compte U+FEFF en deux jetons, l'encodeur natif en un (une sortie avec BOM peut différer d'un jeton) ; à traiter avec la qualification des tokenizers en L8. Restent délégués : rendu opt-in `MANA_RENDERER=native`, shim non résolu ou à shebang, `MANA_PROFILE_FILE`, `mana reduce` hors routes natives existantes.
- 2026-12-07 (session 4, suite) : **L3 livraison qualifiée** par Codex sous Windows x64 au SHA `7feddd7` (6 étapes sur 6 : span-contract 500 cas, delivery 600 cas, deliver 605 livraisons sur 60 séquences, span-dedup 2 005 cas, 0 écart partout, 0 bascule du compresseur, Cargo par défaut hors ligne PASS, 3 min 31 s, aucun changement applicatif). **Fusionné dans `main`** (`5d34160`) ; l'arbre fusionné est identique à `7feddd7`, aucun rejeu nécessaire.

- 2026-12-07 (session 4) : **qualification Windows reçue** (Codex) pour `ae18551` (span-dedup), `4fa1ba1` (L1 + correctif du verrou) et `9bcd6fe` (L1 + L2/L3 : générique, signaux, codecs, deltas RAW, nouveauté, coût des moteurs, paquets) : cinq profils verts dont `full` et Cargo hors ligne sans feature explicite, 0 perte sur 6 200 incréments pour chacun des deux SHA corrigés, sept contrats L2/L3 validés, hook natif 216,3 ms contre 371,6 ms via Node au p50, binaire release 38,38 Mio. Réserves documentées dans le rapport Codex : un échec ponctuel SessionStart sur L1 (relance réussie, deux reçus conservés), deux vérifications de clôture refusées par le compte restreint. **Fusionnés dans `main`** (`65afe5e`) : `ae18551` puis `9bcd6fe`, conflits d'empilement résolus (`lib.rs`, profil `processes`), puis `validate fast`, `span-dedup-parity`, `hook-parity`, `file-lock-parity`, `session-state-parity`, `generic-parity`, `security-parity` et `signals-parity` verts sous Linux sur le résultat.
- 2026-12-07 (session 4) : **L2 raccordé — `mana run` natif** (branche `claude/r6-l2-run`). Le lanceur exécute sans Node toute commande qui aboutit au réducteur générique ou Liquibase, et les commandes interactives ou continues (passthrough) : session (`session.rs`), allocation du résultat, normalisation de l'environnement, lancement sans shell, masquage en flux vers les journaux (0600), délai de 30 min avec arrêt de l'arbre, `metadata.json`, rétention, réduction, `SessionStateStore.deliver` et rendu CLI (`execute.rs`). Routage fidèle (`exec_route.rs`). Restent délégués **avant toute exécution** : Maven, réducteurs des outils de développement, shims Windows, `--memory`, `--observe`, `MANA_PROFILE_FILE` et toute erreur avant le lancement. Contrats ajoutés au profil `processes` : `command-route-parity` (6 957 routes, 0 écart), `session-resolve-parity` (224 vérifications, 0 écart), `run-parity` (30 scénarios, 160 commandes exécutées par les deux moteurs, sorties et magasins identiques horloges masquées, 0 écart ; garde `NODE_OPTIONS` qui fait échouer toute délégation cachée). Écarts voulus, documentés dans `execute.rs` : arrêt de tout le groupe de processus au délai (TypeScript ne signale que le parent), Ctrl+C sort en 130 sans publier. Crochet de test `MANA_TEST_RESULT_ID` (identifiant du premier essai, ignoré s'il n'est pas dans l'alphabet, jamais d'écrasement).

- 2026-12-07 (session 3, suite) : **défaut de concurrence du verrou, préexistant sur `main`**. Codex a vu 1 incrément perdu sur 320 sous Windows à `47bde08` (`file-lock-parity`). Cause : un concurrent lisait le PID du détenteur ; celui-ci libérait puis se terminait normalement ; un nouveau détenteur recréait le verrou ; le concurrent, voyant le premier PID mort, supprimait le verrou du nouveau. Reproduit sous Linux : 68 pertes sur 3 120 en mixte, 2 sur 2 080 en TypeScript seul. Correctif identique TS/Rust (`4fa1ba1` sur L1, fusionné dans L2/L3) : un verrou à PID mort n'est récupéré qu'après `DEAD_OWNER_GRACE_MS` = 1 s et s'il a gardé le même contenu et la même date de modification. 0 perte sur 5 200 incréments ensuite. `file-lock-parity` gagne une phase de stress par sortie de processus (échoue 3 fois sur 3 sur l'ancien code).
- 2026-12-07 (session 3) : L3 — feuilles de la livraison portées, chacune avec son contrat dans le profil `processes` : `codec.rs` (tables v1 à v4, 1 274 documents, 1 328 décodages dont 566 rejets, 0 écart), `raw_delta.rs` (402 paires, 222 deltas multi-épissures, 2 010 restaurations dont deltas corrompus, 0 écart), `novelty.rs` (6 632 ensembles de lignes, 0 écart de logique ; **divergence documentée** : le deflate niveau 1 de miniz_oxide diffère de la zlib de Node, 16 décisions sur 2 749 basculent le seuil 0,15, écart moyen de ratio 0,013, effet borné à k contre ⌊1,2k⌋ lignes d'un aperçu récupérable), `engine_cost.rs` (Adaptive : 20 000 collations `localeCompare` reproduites pour l'alphabet des clés, 1 260 événements, carnets identiques octet pour octet), `pack.rs` (`packObservations` et `preservesIntegrity`, 400 packs et 2 000 contrôles, 0 écart). Nouvelle dépendance directe `flate2 = "=1.1.11"` : déjà verrouillée et en cache (dépendance de build de `bpe-openai`), aucun téléchargement ; `Cargo.lock` gagne une ligne. **Anomalie corrigée** : `generic` n'était compilé qu'avec `prebuilt` alors que `main.rs` l'appelle toujours ; le profil `tiktoken` par défaut ne compilait plus. **Constat préexistant, non modifié** : un delta RAW dont la zone changée contient de l'UTF-8 invalide ne se restaure jamais (l'insertion est stockée décodée avec U+FFFD) ; TypeScript et Rust le rejettent pareillement par « target mismatch », la récupération retombe alors sur le RAW complet. `span-contract.ts` attend la fusion de `claude/r2c-span-dedup` (il appelle `dedupBlocks`).
- 2026-12-07 : L2 — `generic.rs` (629 cas, 0 écart). L3 — `signals.rs` (829 cas, 32 223 lignes critiques, extraits, 0 écart).
- 2026-12-07 : L1 — `retention.rs` (200 magasins synthétiques, 3 467 entrées supprimées, arbres identiques) ; `security.rs` (20 067 commandes, 0 écart). **Écart préexistant corrigé** : le masquage Rust traitait `U+FEFF` comme un caractère de secret (le `\s` de Rust diffère de celui de JavaScript) ; `policy-rules.mjs` traduit désormais `\s`, `\S`, `\d` et `\w` dans leur sens JavaScript. Défauts préexistants de la sandbox Linux, sans lien : test unitaire Maven `launches.txt`, cas `memory` du banc `parity`, contrat `child-lifecycle` intermittent.
- 2026-12-07 : L1 — `file_lock.rs` (verrou interopérable, contrat mixte TS/Rust), `js_json.rs` (JSON fidèle à JavaScript : nombres, égalités décimales, ordre des clés ; 22 031 documents, 0 écart), `session_state.rs` (2 400 opérations comparées, 0 écart) ; le hook Claude passe par le registre générique : 27 cas natifs sur 36 au lieu de 12, plus de délégation pour les décimaux ni le premier événement d'une session. Branche `claude/r6-l1-socle`.
- 2026-12-07 : L0 ouvert (tag, matrice). L3 commencé : `native/src/span_dedup.rs` et le contrat `span-dedup-parity` (2 005 cas, 0 écart sous Linux), branche `claude/r2c-span-dedup` en attente de qualification Windows.
