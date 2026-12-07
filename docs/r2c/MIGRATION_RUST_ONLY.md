# Migration Rust-only de l'exécution — plan de chantier et état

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

## Matrice (état au démarrage)

Statut de chaque module : « TS » (non porté), « en cours », « porté » (contrat vert sous Linux), « qualifié » (Windows vert par Codex), « bascule » (Node retiré pour ce module).

| Module | Fichiers | Lignes TS | Dépendances npm à remplacer | Lot | Statut |
|---|---:|---:|---|---|---|
| `src/core/environment` | 1 | 26 | — | L1 | porté (`normalizeEnvironment` dans `execute.rs`) |
| `src/core/locking` | 1 | 100 | — | L1 | qualifié (`file_lock.rs`, correctif `4fa1ba1` : 0 perte sur 6 200 incréments sous Windows) ; verrou système reporté à L8 |
| `src/core/metrics` | 7 | 507 | gpt-tokenizer/encodingParams/constants, zod | L1 | TS |
| `src/core/redaction` | 3 | 365 | — | L1 | qualifié (déjà natif ; redactCommandArgs ajouté ; traduction des classes `\s`, `\d`, `\w` corrigée) |
| `src/core/result` | 1 | 27 | — | L1 | TS |
| `src/core/security` | 1 | 115 | — | L1 | qualifié pour classifyCommand, isAllowedViaMcp (`security.rs`) ; reste isPathWithinRoot et isSafeMcpExecutablePath, avec L6 |
| `src/core/state` | 6 | 590 | — | L1 | en cours (`session_state.rs` qualifié : lecture/écriture, countHook, setGoal, recordResult, forgetPresentations, markNotPresented, renderHeader ; `session.rs` porté et raccordé : resolveSessionId, namedSession, hook, mission ; restent checkpoint, resume, pack, missions) |
| `src/core/storage` | 4 | 391 | — | L1 | en cours (preuves natives, `proof.rs` ; rétention qualifiée, `retention.rs` ; `createShortId`, `getManaHome`, `create`, `writeJson`, `pruneIfDue` portés et raccordés dans `execute.rs`/`runtime.rs` ; restent recordRetrieval, resolveResultId, touchResult, lease, holdTargets côté retrieval) |
| `src/domain` | 1 | 83 | — | L1 | TS |
| `src/core/coverage` | 2 | 136 | — | L2 | en cours (`preservesIntegrity` porté dans `pack.rs` ; restent `inspectIntegrity` et `analyzer.ts`) |
| `src/core/execution` | 4 | 414 | zod | L2 | porté et raccordé pour `mana run` (`exec_route.rs`, `execute.rs` : générique, Liquibase, outils de développement, Maven, `--observe`) ; restent `observe()` (MCP/hook client, L6), `pipeline` |
| `src/core/process` | 3 | 310 | — | L2 | porté et raccordé (`runCommand`, `runPassthroughCommand`, `runInMemory`, shims Windows `cross-spawn` → `win_shim.rs`) ; flux décodés comme `StringDecoder` (`stream::copy_text`) |
| `src/reducers` | 10 | 1777 | — | L2 | porté et raccordé (`dev_tools.rs` : `reduceDeveloperTool`, git, rg, find, ls, psql, tsc/ng, profils déclaratifs ; `js_regex.rs`) ; reste le rendu opt-in `MANA_RENDERER=native` (déjà natif, délégué) |
| `src/reducers/generic` | 1 | 95 | — | L2 | qualifié et raccordé (`generic.rs`, utilisé par `mana run` natif) |
| `src/reducers/liquibase` | 2 | 63 | — | L2 | porté et raccordé (`reduceLiquibase`, chemin TypeScript par défaut, `execute.rs`) |
| `src/reducers/maven` | 4 | 293 | fast-xml-parser | L2 | porté et raccordé (`maven_run.rs` : `reportFiles`, `collectReports`, rendu TypeScript ; projection XML `maven/xml.rs` ; `collate.rs`) |
| `src/strategies` | 1 | 13 | — | L2 | porté et raccordé (`isMaven`, `prepareMaven`) |
| `src/core/context` | 21 | 1917 | zod | L3 | en cours — **qualifiés** : `signals.rs`, `codec.rs` (+ json-layout, nested-table), `raw_delta.rs` (+ line-anchors), `novelty.rs`, `engine_cost.rs`, `pack.rs`, `span_dedup.rs`, `span_contract.rs`, `delivery.rs` (makeAnchor, chooseDelivery, minimalDelivery, holdTargets, `SessionStateStore.deliver`) ; **raccordé** : `delivery::deliver` via `mana run` natif ; restent recall-origin, resume-pack, native-hook, session-policy, observation |
| `src/cli` | 4 | 591 | — | L4 | en cours (`mana run` natif pour générique, Liquibase et passthrough ; le reste délégué avant exécution) |
| `src/core/integration` | 5 | 563 | — | L4 | TS |
| `src/core/bridge` | 3 | 360 | yaml, zod | L5 | TS |
| `src/core/retrieval` | 12 | 706 | zod | L5 | TS |
| `src/core/tools` | 7 | 352 | yaml | L5 | TS |
| `src/mcp` | 2 | 231 | @modelcontextprotocol/sdk/server/mcp.js, @modelcontextprotocol/sdk/server/stdio.js, zod | L6 | TS |
| `src/core/graph` | 11 | 963 | @lezer/java, typescript | L7 | TS |

Déjà natifs avant ce chantier : capture et cycle de vie des processus, filtres et registre des routes, Git (status, diff), Maven (collecte, lanes, XML), Liquibase, Postgres, preuves, tokenizer o200k, TUI, hook Claude (cas courants), `git status -s`.

Hors exécution, à conserver en TypeScript ou JavaScript : `benchmarks/`, `tests/`, `scripts/` de validation et `references/`, qui servent d'oracles et d'outils.

## Banc A/B/C/D (L0 puis L8)

A : outils natifs sans Mana Gate. B : Mana Gate hybride (`mana-hybrid-reference`). C : Mana Gate Rust. D : outils tiers déjà présents dans les bancs (RTK 0.49.0, Context Mode), quand la comparaison a du sens. Mêmes corpus, paramètres et poste. Mesures : démarrage à froid et à chaud, latence CLI et MCP, CPU, mémoire, taille du binaire et de l'installation, tokens de sortie, coût des rappels, qualité des réductions et rappel des faits critiques, précision du graphe et du retrieval, skills, intégrité des preuves. Réduction locale de tokens et économie fournisseur restent séparées. Aucune campagne fournisseur sans autorisation.

## Report à L8

- Verrou : remplacer le protocole par fichier PID par le verrou du système (`File::lock` / `try_lock` de la bibliothèque standard Rust, comme Codex CLI), dès que Node.js ne partage plus les verrous. `file-lock-parity` et sa phase de stress restent la preuve.

## Journal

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
