# Mana Gate · Qualification Windows des 11 et 12 décembre 2026

**Décision technique proposée à Bilel · clôtures ouvertes.** Aucune fusion, promotion ni publication. Le candidat retrieval `472a200` reste hors périmètre.

| Lot | Verdict Windows | Motif déterminant |
|---|---|---|
| R0 · consolidation | **ÉCHEC** | Reçu release en échec, 86 étapes réussies sur 94. Le conditionnement autonome réussit. Les contrôles bloqués et en échec empêchent la clôture. |
| R6 · moteur natif | **ÉCHEC** | Assertions Rust, parité run, inventaire de recherche et récupération MCP en défaut. Deux contrats bloqués par les liens Windows, rapport de valeur non portable et comparaison tokenizer non exécutée. |
| R2 · skills | **ÉCHEC du plafond livré**, preuve de sélection **PASS** | Corpus de sortie conforme, 10/10 sections, 13/13 faits, 29,12 %. Sur 36 réponses, une coûte 323 tokens pour 300 demandés. Décision de périmètre de Bilel encore ouverte sur les anciens contrôles. |
| Graph R2b | **FAIL** global, **PASS** des contrats fonctionnels | 24 réponses gagnées sur les règles et une sur le composite, aucun recul. Les deux tests Rust Windows en échec sur 119 interdisent un PASS global. |

Les verdicts sont séparés. L’échec d’une étape obligatoire ou son absence de résultat maintient le lot concerné ouvert. Les résultats Linux sont des attentes, les observations ci-dessous sont celles de Windows.

## A. Périmètre et preuves

- `gh api repos/BilelBZB/ManaGate/actions/permissions` en lecture seule, attendu désactivé, **PASS**. Réponse exacte `{"enabled":false,"sha_pinning_required":false}`. `git ls-tree -r <SHA> -- .github/workflows` vide aux deux candidats et à la tête de preuve Graph. Aucun déclenchement d’Actions.
- `git fetch --no-tags origin claude/r1-r5-next claude/r2b-graph-closure 2c97d2fb257d160be553b1b9a04fd31f78fd2ef1`. Mandats lus via `git show 1a2b14a:docs/r2c/PROMPT_CODEX_QUALIF_NUIT_11DEC.md` et `git show 47b3b1e:docs/r2c/PROMPT_CODEX_QUALIF_GRAPH_R2B.md`. Sections E, G, I et J de `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` reprises au même premier SHA.
- Socle détaché `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, arbre propre. Preuve R2 `2c97d2fb257d160be553b1b9a04fd31f78fd2ef1` extraite séparément. Produit Graph `2b057e784ac2f02f028c0989f82c6fcb0000478c`, outillage `47b3b1e23ad2e4a6c0e53484b7d1266c83dcab1e`. Aucun changement de candidat. Branche de rapport locale `codex/qualif-11dec` issue du socle.
- Windows x64 10.0.26300, Node v22.21.1, Rust 1.100.1 GNU, Cargo 1.100.1, Zig 0.15.2. Aucun appel de fournisseur, aucune activation réelle ou migration du magasin personnel.
- Racine des preuves locales `.tmp-dist/qualif-11dec/`. Reçu `socle/.mana-validation/2026-12-11T23-46-36.602Z-15460/report.json`, état `failed`, SHA-256 `0ef73d688c8d096bcfffc0d2cd0bcfb772eca6d2596e295df9946efb3a45bb53`. Les résultats et les cas conservés restent locaux. Les scripts de validation gèrent eux-mêmes leurs verrous et certaines fixtures éphémères. Aucun nettoyage de fichiers antérieurs, caches, worktrees ou de `C:\tmp`.

| Objet | SHA-256 |
|---|---|
| Release ec3a023 et mana.exe du paquet | `4542bfd12b05168c73af9b312dd85b2ca17598007770d6a1ab0856ee1b58952b` |
| Paquet natif complet, manifeste compris | `6593ae593f7a09aff26d50018c1fcbf60eb42eb1c0abccbcbccf6f5e3022c0b8` |
| MANIFEST.json | `6e8361c3f9f0b70d3d2e6857d1c345662f080670dcc2d6819497ef4dfd47613e` |
| Node v24.15.0 portable, ZIP | `cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62` |
| node.exe extrait | `3331e1ffe19874215472217c5e94f5a0c6d8e18c4ac7111d3937aa0ad5e9b4a5` |
| Context Mode 2.2.11, tgz | `f0a02f3f231e9066fba7c975b799d057fb7e088a75ea6c5f99ca41cce534902c` |
| Graph debug, non distribuable | `300914a642096000a8a2afd6e27cf7ef2a7a72d443aa5538bdcb4318c1253514` |

L’empreinte du paquet est le SHA-256 de la liste UTF-8 triée par chemin relatif POSIX, une ligne par fichier, empreinte hexadécimale minuscule, deux espaces, chemin et LF. Le script produit un dossier, aucun ZIP natif n’a été créé.

## B. État du poste

`Get-Process node,mana,cargo,rustc,zig,java`, `git worktree list`, `Get-ChildItem C:/tmp -Directory` et `[IO.DriveInfo]::new('C').AvailableFreeSpace`. Avant compilation du socle et avant Graph, cinq processus Node et aucun compilateur Rust, Zig, Java ni Mana actif dans ces relevés. Réutilisation des caches du poste. L’espace a fluctué sans intervention de nettoyage. Les relevés sont en Gio, divisés par 2³⁰, arrondis au millième.

| Moment | Octets disponibles sur C: | Gio |
| --- | --- | --- |
| Premier relevé, release suspendue | — | 23,843 |
| Inventaire avant compilation | 34837057536 | 32,445 |
| Premier lancement release | 34839068672 | 32,446 |
| Reprise de liaison | 34777219072 | 32,389 |
| Reprise après interruption | 32103829504 | 29,899 |
| Fin de validate | 32700710912 | 30,455 |
| Reprise du contrat proofs | 32471891968 | 30,242 |
| Préparation Graph | 32299274240 | 30,081 |
| Build debug Graph | 32299282432 | 30,081 |
| Tests Rust Graph | 31051681792 | 28,919 |
| Fin de campagne | 31860158464 | 29,672 |

**PASS pour le seuil de compilation** sur les lancements observés. Aucun lancement release sous 25 Gio. Le script vérifie le seuil avant les groupes Cargo release. **NON EXÉCUTÉ** pour un relevé chiffré distinct avant chaque sous-compilation interne de validate. Le reçu expose seulement le début et la fin. Pour une traçabilité complète, inscrire les octets libres dans le reçu de chaque commande de compilation, y compris les sondes et fixtures.

**Inventaire partiel de C:\tmp.** `node ../inventory.mjs before` et `node ../inventory.mjs after`. Sommes logiques en lecture seule, fichiers de la racine inclus, liens non suivis. Avant, 20 worktrees, 138 dossiers, au moins 31519540055 octets (29,355 Gio), 16 erreurs et 76 liens ignorés. Après, 21 worktrees, 138 dossiers, au moins 32019286192 octets (29,820 Gio), 0 erreurs et 76 liens ignorés. **NON EXÉCUTÉ** pour la mesure exhaustive des répertoires protégés (EPERM). Ces tailles sont des bornes basses et ne remplacent pas le relevé d’espace libre du volume. Seul un relevé en lecture par un compte déjà habilité peut compléter les tailles. Détail en fin de rapport.

Le relevé initial a rencontré 16 refus d’accès. Le relevé final en environnement de qualification n’en a rencontré aucun. Les périmètres observés diffèrent, le delta des sommes ne mesure donc pas la consommation de la campagne. Après la sonde Maven complémentaire, 31 855 607 808 octets libres, 138 dossiers, 21 worktrees et les cinq mêmes processus Node. Les relevés ponctuels avant les diagnostics de liaison et de cycle de vie ne sont pas tous archivés. Le minimum constaté pendant les tests sans compilation était de 21,63 Gio. Aucune compilation du produit à ce niveau.

## C. Validation release du socle

Le profil `node scripts/validate.mjs release --keep-going` inclut le profil complet. Le reçu final est **en échec**. Sur 94 étapes, 86 ont un code nul, dont 20 reprises par le validateur, et 8 ont échoué. Les 94 empreintes de journaux et la SHA-256 du reçu ont été recalculées et correspondent. Une étape terminée ne vaut pas validation des cas ignorés.

**Traçabilité des reprises.** Tous les reçus restent dans `socle/.mana-validation/`. Le fichier `report.json` et son empreinte sont conservés pour chaque tentative. Les deux premiers reçus interrompus restent à l’état `running`. Leurs verrous orphelins ont été renommés et conservés après vérification des PID.

1. `2026-12-11T22-19-11.681Z-29804`. Le lien vers le cache portable n’a pas suffi pour l’éditeur de liens GNU. `ld: cannot find crt2.o`, `crtbegin.o` et bibliothèques système introuvables. Arrêt du passage après constat d’utilisation de l’ancien binaire dans le cache. Les contrôles natifs de cette tentative, dont Maven et le cycle de vie, ne prouvent rien sur le candidat.
2. `node scripts/validate.mjs release --keep-going --reuse=2026-12-11T22-19-11.681Z-29804`. Reçu `2026-12-11T22-24-01.183Z-19332`. Une sonde de liaison a confirmé `-Clink-self-contained=yes`. Compilation release réussie en 682 986 ms. Interruption du serveur au cours de `graph-impact-rules-contract`, sans résultat de cette étape.
3. `node scripts/validate.mjs release --keep-going --reuse=2026-12-11T22-24-01.183Z-19332`. Le validateur exclut les étapes de construction et les résultats déjà hérités de sa réutilisation. Il a donc répété automatiquement certains prérequis, dont les sept contrôles hérités. Cargo retrouve les artefacts en cache en 1,30 s, sans nouvelle compilation du produit. Même empreinte de bout en bout. L’horloge du poste a sauté de 03 h 20 à 06 h 01 pendant le conditionnement hybride. Sa durée inclut cette interruption.

**Environnement de compilation.** Dans le worktree détaché, jonctions vers le `node_modules` et le cache `.tmp-dist/rust-local` existants. Variables locales `CARGO_TARGET_DIR=<cache>/target`, `MANA_ZIG=<dépôt>/.tmp-dist/r6-tools/zig-x86_64-windows-0.15.2/zig.exe`, `ZIG_GLOBAL_CACHE_DIR=<cache>/zig-cache`, `MANA_KEEP_BENCH_EVIDENCE=1`, `npm_config_offline=true`. Pour les deux reprises, `RUSTFLAGS=-Clink-self-contained=yes --remap-path-prefix=<cache>=/build/rust-local`. Les variables C de Zig viennent du script. Le réglage supplémentaire de liaison Rust et le remappage du cache sont à intégrer ou à documenter pour reproduire ce build. Le validateur n’enregistre pas les versions Cargo et Rust dans son empreinte quand les exécutables sont hors PATH initial. Les versions ont été vérifiées dans l’environnement portable. Il faut relever ces versions dans le même environnement que la compilation. Pas de preuve de reproductibilité bit à bit sur une machine vierge.

### Échecs et contrôles incomplets

Les huit codes non nuls du reçu restent inchangés. Les reprises ciblées ci-dessous portent seulement sur des échecs. Les erreurs des étapes JSON figurent dans `recovery.err`, les sorties standard sous le nom indiqué par le reçu.

| Contrôle | Attendu et constat | Impact et correctif nécessaire |
| --- | --- | --- |
| Rust, `rust-tests` | **ÉCHEC**. 120/122, sortie 101. Dans `rust-tests.log`, `console_text.rs:150` produit U+00A0 au lieu de U+FFFD pour 0xFF en page 1. `stream.rs:650` donne é au lieu de U+FFFD sur 0x82 CR LF. La tentative précédente avait 121/122, seul le premier cas échouait. | Le test dit « page inconnue » emploie la constante Windows CP_OEMCP = 1 (en-tête winnls.h). Le second dépend de la console. Choisir une page réellement invalide, fixer la page du test UTF-8 et tester séparément la console OEM. |
| Cycle de vie et publication des preuves | **NON EXÉCUTÉ** dans le profil. Les appels directs à rustc pour `process_tree.rs` et `capture_streams.rs` échouent sur crt2.o. **PASS** isolés avec les chemins canoniques dans `localEnvironment`, même laboratoire release. Voir `extras/lifecycle-retry.json` (4 preuves) et `extras/proof-retry.log` (limite 64 Mio). | Le profil reste rouge. Résoudre le chemin réel du cache avant de préparer rustc, y compris pour les fixtures hors Cargo. Faire valider les deux contrats dans le profil. |
| Liens symboliques Windows | **NON EXÉCUTÉ**. `integration-parity.mjs:55` échoue à la création de GEMINI.md vers AGENTS.md dans s2, `checkpoint-parity` sur le lien no-node/git.exe. EPERM. Un test Maven de lien fichier ignoré parmi 212 tests Node (211 réussis). | Les protections sur ces liens et les scénarios suivants restent sans preuve. Exécuter les contrôles inchangés sur un hôte Windows déjà habilité à créer ces liens. |
| F. Portabilité | **DÉFAUT DE PORTABILITÉ**. `value-report-contract.mjs:30` attend 0 pour `mana run -- ls -la`, obtient 1. `Get-Command ls.exe` ne trouve rien. Les deux scripts utilisent désormais le parcours Node sans find. `learn-contract` v3 réussit. | Rapport de valeur non qualifié. Utiliser une commande d’inventaire portable équivalente dans la fixture. Aucune installation sur le poste. |
| MCP contexte | **ÉCHEC**. Requête context 9, id 10, `unable to open database file` au lieu de la ligne « [inventory] transaction verified ». Chemin search.sqlite de 252 caractères. Même contrat dans `MANA_VALIDATION_DIR=../extras`, **PASS** sur 52 cas, 4 profils sans Node. Voir `extras/mcp-context-short.log`. | L’accès à la recherche locale peut échouer avec une racine longue. Contrôler la longueur des chemins SQLite et de ses fichiers annexes, vérifier sur racines longues et courtes. La reprise ne démontre pas à elle seule la cause. |
| Exécution CLI | **ÉCHEC**. `run-parity`, 84 écarts au lieu de 0, sur 131 étapes et 24 scénarios. Détail ci-dessous. | La parité des journaux, coûts et empreintes ne tient plus sur les erreurs Windows. Corriger la construction des arguments cmd de la fixture et spécifier les écarts OEM ligne par ligne avant de requalifier. |

Le premier diagnostic détaillé a expiré sur le scénario 6 (`run-proof.err`, ETIMEDOUT). Le diagnostic abouti `node ../failed.mjs` reprend `node benchmarks/native/contract.mjs <lab>` puis `node --import ../read-run.mjs benchmarks/native/run-parity.mjs <M> --scenarios=24 --json`. Le relevé passif des sorties et `MANA_RUN_PARITY_DUMP` conservent les 262 appels et les 56 fichiers différents sous `extras/full-cli.jsonl` et `extras/full-files.jsonl`. `node ../read-deltas.cjs` produit `extras/run-analysis.json`. Les 28 paires CLI et 22 journaux correspondent après remplacement diagnostique de « r�pertoire » par « répertoire ». Les 22 reduced.json et 12 state.json présentent aussi des variations de compteurs ou d’empreintes. Aucune normalisation appliquée au verdict. Le libellé OEM est un **ÉCART ATTENDU**, la stricte parité reste en échec.

| Scénario | CLI, identifiants en écart | Fichiers en écart |
| --- | --- | --- |
| 0 | 22222225 | R4/reduced.json, R4/stderr.log, state.json |
| 1 | 2222222B, 2222222E | R1/reduced.json, R1/stderr.log, R4/reduced.json, R4/stderr.log, state.json |
| 2 | 2222222G, 2222222H, 2222222J | R2/reduced.json, R2/stderr.log, R3/reduced.json, R3/stderr.log, state.json |
| 3 | 2222222P | R4/reduced.json, R4/stderr.log, state.json |
| 5 | 22222233, 22222235 |  |
| 6 | 2222223B |  |
| 9 | 2222223N |  |
| 11 | 22222244, 22222246 | R5/reduced.json, R5/stderr.log, R7/reduced.json, R7/stderr.log, state.json |
| 13 | 2222224A, 2222224B | R1/reduced.json, R1/stderr.log, R2/reduced.json, R2/stderr.log, state.json |
| 14 | 2222224J, 2222224K | R5/reduced.json, R5/stderr.log, state.json |
| 15 | 2222224P | R4/reduced.json, R4/stderr.log, state.json |
| 18 | 22222253, 22222255, 22222257 | R2/reduced.json, R2/stderr.log, R4/reduced.json, R4/stderr.log, R6/reduced.json, R6/stderr.log, state.json |
| 19 | 22222259, 2222225B | R2/reduced.json, R2/stderr.log, R4/reduced.json, R4/stderr.log, state.json |
| 22 | 2222225P, 2222225T, 2222225U | R1/reduced.json, R1/stderr.log, R5/reduced.json, R5/stderr.log, R6/reduced.json, R6/stderr.log, state.json |
| 23 | 2222225Z, 22222262 | R5/reduced.json, R5/stderr.log, R6/reduced.json, R6/stderr.log, state.json |

### Reçu détaillé

Les durées sont celles du reçu final en millisecondes. Une durée reprise est celle du contrôle original. Chaque commande attend une sortie 0 et les assertions du contrat satisfaites. Les échecs de processus restent visibles même lorsque le verdict fonctionnel est NON EXÉCUTÉ. Les journaux sont retrouvables par le champ `file` du reçu. `<M>` et `<lab>` désignent les deux exécutables du dossier `<dépôt>/.tmp-dist/rust-local/target/release`. Les chemins `<work>` et `<output>` sont ceux du run final sous `socle/.tmp-dist/local-validation` et `socle/.mana-validation`. Le reçu JSON contient les arguments de la suite unitaire dans leur intégralité.

| Étape | Commande | Code | ms | Verdict |
| --- | --- | --- | --- | --- |
| filter-source | `node scripts/compile-filter-profiles.mjs --check` | 0 | 207 | PASS |
| context-source | `node scripts/verify-context-source.mjs` | 0 | 537 | PASS |
| ts-freeze | `node scripts/verify-ts-freeze.mjs` | 0 | 540 | PASS |
| typecheck | `node <dépôt>\node_modules\typescript\bin\tsc -p tsconfig.dev.json --incremental --tsBuildInfoFile .\.tmp-dist\local-validation\types.tsbuildinfo` | 0 | 1936 | PASS |
| typescript | `node <dépôt>\node_modules\typescript\bin\tsc -p tsconfig.json --listEmittedFiles` | 0 | 5117 | PASS |
| token-index | `node scripts/build-token-index.mjs` | 0 | 625 | PASS |
| p3-contracts | `node --test benchmarks/p3/comprehension/contracts.test.mjs benchmarks/p3/comprehension/review-v3.test.mjs benchmarks/p3/contracts.test.mjs benchmarks/p3/sealed.test.mjs benchmarks/p3/windows.test.mjs benchmarks/p3/qualification.test.mjs benchmarks/p3/f14.test.mjs benchmarks/replay/observed-loops.test.mjs` | 0 | 4884 | PASS |
| test-compile | `node <dépôt>\node_modules\typescript\bin\tsc -p tsconfig.test.json --incremental --tsBuildInfoFile .\.tmp-dist\local-validation\tests.tsbuildinfo` | 0 | 1784 | PASS |
| unit | `node --test <68 fichiers de tests compilés, report.json → unit.command>` | 0 | 76600 | PASS (1 ignoré) |
| fixtures | `node .\.tmp-test\benchmarks\run-fixtures.js` | 0 | 1059 | PASS |
| native-policy | `node benchmarks/native/export-policy.mjs .\.tmp-dist\rust-local\policy.json` | 0 | 187 | PASS |
| rust-version | `rustc -vV` | 0 | 262 | PASS |
| cargo-fmt | `cargo fmt --manifest-path native/Cargo.toml --all --check` | 0 | 2251 | PASS |
| rust-build | `cargo build --manifest-path native/Cargo.toml --offline --locked --release --no-default-features --features prebuilt` | 0 | 1570 | PASS |
| rust-tests | `cargo test --manifest-path native/Cargo.toml --offline --locked --release --no-default-features --features prebuilt` | 101 | 1558 | ÉCHEC |
| filter-token-redaction | `node benchmarks/native/parity.mjs <lab>` | 0 | 16030 repris | PASS |
| developer-reducers | `node benchmarks/native/reducer-contract.mjs <lab>` | 0 | 696 repris | PASS |
| maven-liquibase | `node .\.tmp-test\benchmarks\native\maven-parity.js <lab>` | 0 | 18683 repris | PASS |
| child-lifecycle | `node benchmarks/native/lifecycle-contract.mjs <lab>` | 1 | 1048 | NON EXÉCUTÉ |
| pipeline-streams | `node benchmarks/native/pipeline-contract.mjs <M> --check-only` | 0 | 44015 repris | PASS |
| l8-storage-v2-probe | `cargo build --manifest-path native/Cargo.toml --offline --locked --release --no-default-features --features prebuilt --example l8_storage_v2_probe` | 0 | 1188 | PASS |
| l8-storage-v2-copy-contract | `node benchmarks/native/l8-storage-v2-copy-contract.mjs <dépôt>\.tmp-dist\rust-local\target\release\examples\l8_storage_v2_probe.exe --json` | 0 | 5296 repris | PASS |
| profile-native-contract | `node benchmarks/native/profile-native-contract.mjs <M> --json` | 0 | 3617 repris | PASS |
| cli-usage-parity | `node benchmarks/native/cli-usage-parity.mjs <M> --json` | 0 | 14679 repris | PASS |
| doctor-native-contract | `node benchmarks/native/doctor-native-contract.mjs <M> --json` | 0 | 7920 repris | PASS |
| fixture-home-normalization-contract | `node benchmarks/native/fixture-home-normalization-contract.mjs` | 0 | 263 repris | PASS |
| mcp-maven-shim-contract | `node benchmarks/native/mcp-maven-shim-contract.mjs <M>` | 0 | 1690 repris | PASS |
| graph-ast-parity | `node benchmarks/native/graph-ast-parity.mjs <M> --json` | 0 | 15891 repris | PASS |
| native-developer-renderer-contract | `node benchmarks/native/native-developer-renderer-contract.mjs <M>` | 0 | 6965 repris | PASS |
| hook-parity | `node benchmarks/native/hook-parity.mjs <M> --json` | 0 | 101054 repris | PASS |
| file-lock-parity | `node benchmarks/native/file-lock-parity.mjs <M> --json` | 0 | 53864 repris | PASS |
| js-json-parity | `node benchmarks/native/js-json-parity.mjs <M> --cases=20000 --json` | 0 | 3962 repris | PASS |
| v8-json-parity | `node benchmarks/native/v8-json-parity.mjs <M> --cases=20000 --json` | 0 | 1189 repris | PASS |
| graph-impact-result-contract | `node benchmarks/native/graph-impact-result-contract.mjs` | 0 | 312 repris | PASS |
| graph-impact-scope-contract | `node benchmarks/native/graph-impact-scope-contract.mjs <M> --json` | 0 | 100810 repris | PASS |
| graph-impact-composite-contract | `node benchmarks/native/graph-impact-composite-contract.mjs <M>` | 0 | 289900 repris | PASS |
| graph-impact-batch-boundary-contract | `node benchmarks/native/graph-impact-batch-boundary-contract.mjs <M>` | 0 | 24793 repris | PASS |
| graph-impact-rules-contract | `node benchmarks/native/graph-impact-rules-contract.mjs <M>` | 0 | 5420595 | PASS |
| zod-mission-parity | `node benchmarks/native/zod-mission-parity.mjs <M> --cases=5000 --json` | 0 | 1558 | PASS |
| session-state-parity | `node benchmarks/native/session-state-parity.mjs <M> --scenarios=150 --json` | 0 | 509592 | PASS |
| retention-parity | `node benchmarks/native/retention-parity.mjs <M> --stores=60 --json` | 0 | 49054 | PASS |
| security-parity | `node benchmarks/native/security-parity.mjs <M> --cases=20000 --json` | 0 | 2938 | PASS |
| generic-parity | `node benchmarks/native/generic-parity.mjs <M> --cases=400 --json` | 0 | 6802 | PASS |
| developer-tool-parity | `node benchmarks/native/developer-tool-parity.mjs <M> --cases=3000 --json` | 0 | 33323 | PASS |
| hook-replace-parity | `node benchmarks/native/hook-replace-parity.mjs <M> --json` | 0 | 30882 | PASS |
| pipeline-parity | `node benchmarks/native/pipeline-parity.mjs <M> --cases=10000 --json` | 0 | 1104 | PASS |
| coverage-parity | `node benchmarks/native/coverage-parity.mjs <M> --cases=80 --json` | 0 | 87599 | PASS |
| native-only-refusal-contract | `node benchmarks/native/native-only-refusal-contract.mjs <M>` | 0 | 6443 | PASS |
| observe-error-parity | `node benchmarks/native/observe-error-parity.mjs <M> --cases=200 --json` | 0 | 222139 | PASS |
| metrics-parity | `node benchmarks/native/metrics-parity.mjs <M> --cases=120 --json` | 0 | 131127 | PASS |
| integration-parity | `node benchmarks/native/integration-parity.mjs <M> --scenarios=30 --json` | 1 | 13710 | NON EXÉCUTÉ |
| activation-native-contract | `node benchmarks/native/activation-native-contract.mjs <M> --json` | 0 | 114726 | PASS |
| learn-contract | `node benchmarks/native/learn-contract.mjs <M>` | 0 | 15636 | PASS |
| context-find-sessions-contract | `node benchmarks/native/context-find-sessions-contract.mjs <M>` | 0 | 3327 | PASS |
| memory-contract | `node benchmarks/native/memory-contract.mjs <M>` | 0 | 9923 | PASS |
| skills-compose-contract | `node benchmarks/native/skills-compose-contract.mjs <M>` | 0 | 2331 | PASS |
| repeats-contract | `node benchmarks/native/repeats-contract.mjs <M>` | 0 | 21637 | PASS |
| repeats-reuse-mcp-contract | `node benchmarks/native/repeats-reuse-mcp-contract.mjs <M>` | 0 | 15113 | PASS |
| value-report-contract | `node benchmarks/native/value-report-contract.mjs <M>` | 1 | 8564 | DÉFAUT DE PORTABILITÉ |
| delivery-digest-contract | `node benchmarks/native/delivery-digest-contract.mjs <M>` | 0 | 11715 | PASS |
| graph-default-backend-contract | `node benchmarks/native/graph-default-backend-contract.mjs <M>` | 0 | 21721 | PASS |
| hard-delivery-quality-regression | `node benchmarks/native/hard-delivery-quality.mjs <M> --corpus=regression --json` | 0 | 47018 | PASS |
| hard-delivery-quality-qualification | `node benchmarks/native/hard-delivery-quality.mjs <M> --corpus=qualification --json` | 0 | 47533 | PASS |
| session-hook-parity | `node benchmarks/native/session-hook-parity.mjs <M> --json` | 0 | 228470 | PASS |
| catalog-parity | `node benchmarks/native/catalog-parity.mjs <M> --json` | 0 | 114547 | PASS |
| skills-parity | `node benchmarks/native/skills-parity.mjs <M> --json` | 0 | 269099 | PASS |
| bridge-parity | `node benchmarks/native/bridge-parity.mjs <M> --json` | 0 | 248980 | PASS |
| graph-workspace-parity | `node benchmarks/native/graph-workspace-parity.mjs <M> --json` | 0 | 42779 | PASS |
| checkpoint-parity | `node benchmarks/native/checkpoint-parity.mjs <M> --scenarios=40 --json` | 1 | 770 | NON EXÉCUTÉ |
| mcp-parity | `node benchmarks/native/mcp-parity.mjs <M> --calls=150 --json` | 0 | 25592 | PASS |
| mcp-context-parity | `node benchmarks/native/mcp-context-parity.mjs <M> --json` | 1 | 12773 | ÉCHEC |
| retrieval-parity | `node benchmarks/native/retrieval-parity.mjs <M> --commands=400 --json` | 0 | 471482 | PASS |
| win-shim-parity | `node benchmarks/native/win-shim-parity.mjs <M> --cases=3000 --json` | 0 | 2654 | PASS |
| span-dedup-parity | `node benchmarks/native/span-dedup-parity.mjs <M> --cases=2000 --json` | 0 | 1151 | PASS |
| signals-parity | `node benchmarks/native/signals-parity.mjs <M> --cases=500 --json` | 0 | 8821 | PASS |
| codec-parity | `node benchmarks/native/codec-parity.mjs <M> --cases=600 --json` | 0 | 4711 | PASS |
| raw-delta-parity | `node benchmarks/native/raw-delta-parity.mjs <M> --cases=400 --json` | 0 | 11548 | PASS |
| novelty-parity | `node benchmarks/native/novelty-parity.mjs <M> --cases=800 --json` | 0 | 60476 | PASS |
| engine-cost-parity | `node benchmarks/native/engine-cost-parity.mjs <M> --cases=300 --json` | 0 | 39078 | PASS |
| pack-parity | `node benchmarks/native/pack-parity.mjs <M> --cases=400 --json` | 0 | 2146 | PASS |
| span-contract-parity | `node benchmarks/native/span-contract-parity.mjs <M> --cases=500 --json` | 0 | 26689 | PASS |
| delivery-parity | `node benchmarks/native/delivery-parity.mjs <M> --cases=600 --json` | 0 | 43631 | PASS |
| deliver-parity | `node benchmarks/native/deliver-parity.mjs <M> --cases=60 --json` | 0 | 72515 | PASS |
| command-route-parity | `node benchmarks/native/command-route-parity.mjs <M> --cases=5000 --json` | 0 | 1920 | PASS |
| session-resolve-parity | `node benchmarks/native/session-resolve-parity.mjs <M> --rounds=45 --json` | 0 | 2997 | PASS |
| run-parity | `node benchmarks/native/run-parity.mjs <M> --scenarios=24 --json` | 1 | 304340 | ÉCHEC |
| status-short-parity | `node benchmarks/native/status-short-parity.mjs <M> --json` | 0 | 33475 | PASS |
| hot-path-profile | `node benchmarks/native/hot-path-profile.mjs <M> 15 --json` | 0 | 199033 | PASS |
| hook-windows | `node benchmarks/native/hook-windows.mjs <M>` | 0 | 21175 | PASS |
| proofs | `node benchmarks/native/contract.mjs <lab>` | 1 | 3145 | NON EXÉCUTÉ |
| explore | `node benchmarks/native/explore-contract.mjs <lab>` | 0 | 31555 | PASS |
| packlist | `npm pack --offline --ignore-scripts --dry-run --json --cache .\.tmp-dist\npm-pack-cache` | 0 | 12910 | PASS |
| package | `node benchmarks/native/alpha-package.mjs <M> <work>\qualified-packlist.json <work> <output>\release ec3a0230f2634d92ba9d3c133667c74aefcc6975` | 0 | 9706003 | PASS |
| native-package | `node scripts/package-native.mjs <M> <output>\native-package --smoke` | 0 | 4191 | PASS |

### Verrou système

**PASS** pour `file-lock-parity.json`. Huit concurrents, 320 incréments puis 620 incréments sur 20 cycles, verrou abandonné récupéré et verrou mal formé conservé. Pas de défaut de concurrence relevé sur ce contrôle. La décision sur le report de `File::lock` appartient à Bilel.

## D et J. Paquet natif et installation

Le profil inclut déjà `node scripts/package-native.mjs <M> <output>/native-package --smoke`. Il écrit un dossier et non un fichier compressé. Le paquet conservé dans le répertoire de preuves ignoré, hors sources suivies, est celui de ce passage. Le second conditionnement externe n’a pas été répété conformément à la consigne de passage unique. Le paquet hybride reste une référence. Les neuf parcours du smoke sans Node ni Python réussissent, notamment doctor, exécution, rappels, skills, catalogue, hooks de fixture et MCP.

**PASS** pour `node ../check-package.cjs <output>/native-package <M>`. Aucune marque `.mana-hybrid`, 44 entrées contrôlées en taille et SHA-256, 43 ressources attendues, 25 licences et 7 fichiers de notice. Zéro occurrence des préfixes locaux recherchés en UTF-8 et UTF-16LE. Preuves dans `package-evidence/summary.json`, `inventory.json` et les 14 reçus CLI. Les erreurs sont vérifiées sur une seule ligne, avec le canal opposé vide.

| Commande du paquet | Code et canal | Attendu et observé | Verdict |
| --- | --- | --- | --- |
| `mana graph validate absent.json` | 1 stderr | `Error: Cannot read graph file absent.json (missing, unreadable or over 16 MiB)` | PASS |
| `mana graph validate malformed.json` | 1 stderr | `Error: Graph file is not valid JSON: EOF while parsing an object at line 1 column 1` | PASS |
| `mana graph validate wrong-schema.json` | 1 stderr | `Error: Invalid graph: nodes must be an array; edges must be an array (2 errors)` | PASS |
| `mana graph query absent.json x` | 1 stderr | `Error: Cannot read graph file absent.json (missing, unreadable or over 16 MiB)` | PASS |
| `mana graph query malformed.json x` | 1 stderr | `Error: Graph file is not valid JSON: EOF while parsing an object at line 1 column 1` | PASS |
| `mana graph query wrong-schema.json x` | 1 stderr | `Error: Invalid graph: nodes must be an array; edges must be an array (2 errors)` | PASS |
| `mana tools search x absent.md` | 1 stderr | `Error: Cannot read the API catalog <dépôt>\.tmp-dist\qualif-11dec\package-evidence\workspace\absent.md (missing, unreadable or over 16 MiB); pass a catalog file or set MANA_API_CATALOG` | PASS |
| `mana tools search x empty-catalog.md` | 1 stderr | `Error: No API metadata parsed; check the catalog format and source` | PASS |
| `mana graph map x` | 1 stderr | `Error: No Graph index for this workspace; run mana graph index from its root` | PASS |
| `mana no-such-command` | 1 stderr | `Error: not available in the native-only package: this command (unported variant, or stored data this version cannot read exactly; run mana doctor and report both)` | PASS |
| `mana help` | 0 stdout | `Mana Gate (native) / Usage: / mana help` | PASS |
| `mana help learn` | 0 stdout | `mana learn / Usage: / mana learn audit` | PASS |
| `mana learn --help` | 0 stdout | `mana learn / Usage: / mana learn audit` | PASS |
| `mana ` | 2 stderr | `Mana Gate (native) / Usage: / mana help` | PASS |

**PASS** pour `node benchmarks/native/self-install-contract.mjs <output>/native-package/mana.exe`. Vérification du manifeste, installation isolée, trois refus d’update, mise à jour par l’exécutable en cours, contrôle de la version et du démarrage, rollback vérifié, refus de désinstallation sans accord puis désinstallation du seul bac d’essai, données préservées. Preuve `extras/self-install-contract.log`. Le contrat crée ses deux paquets de fixture à partir du lanceur qualifié. Il ne distribue rien. Aucune modification du PATH permanent. Le contrat ne trace pas directement les écritures registre ni l’opération de renommage au niveau système.

## E. Contrôles complémentaires du socle

Les commandes ci-dessous partent de `socle/`, au SHA `ec3a0230f2634d92ba9d3c133667c74aefcc6975`. Les preuves se trouvent sous `.tmp-dist/qualif-11dec/`. Dans les commandes, `<M>` désigne `../../rust-local/target/release/mana.exe`, `<R6>` désigne `../../r6-qualif-98fd5c3/mana-release.exe` et `<E>` désigne `../extras`, résolus en chemins absolus. `run.cjs` a consigné les arguments, codes de sortie, durées et empreintes dans `extras/runs.jsonl`. Il vérifie l’empreinte du binaire avant chaque appel.

### Tokenizer et inventaire de recherche

| Contrôle et commande | Attendu | Observé et preuve | Verdict |
|---|---|---|---|
| `node benchmarks/native/token-count-diff.mjs <R6> <M> --json` | 0 différence sur 140 textes | Sortie 1 après 890 ms. Le premier comptage, sur `98fd5c3`, échoue à `token-count-diff.mjs:17–18`. Voir `extras/token-count-diff.err`. | NON EXÉCUTÉ pour le différentiel |
| `node benchmarks/native/token-unicode-parity.mjs <M>` | 0 écart avec gpt-tokenizer | 0 sur 62 588 textes, dont 4 184 issus des fichiers, en 5 359 ms. Voir `extras/token-unicode-parity.log`. | PASS |
| `node benchmarks/native/search-inventory-parity.mjs <M>` | 0 écart | 1 sur 6 cas, sortie 1 en 325 169 ms. Voir `extras/search-inventory-parity.log`. | ÉCHEC |

**Comparaison avec R6.** Le binaire conservé a bien la SHA-256 `778f0337fad9916b715de0903ea6e771ab98d3a50337831834231dd586deb398`. Il refuse `internal token-count` avec `Error: not available in the native-only package: this command`. Le lot comprend 58 fichiers de fixtures, 74 documents et 8 cas limites. Aucun des 140 résultats n’est comparable par cette voie. Il faut une référence vérifiée exposant le comptage de cette version ou une méthode compatible démontrée sur le même corpus. Le succès Unicode ne tranche pas la comparaison avant/après.

**Inventaire.** Sur `error-words-in-matches` (`rg --sort path -n "Exception|Error" .`), le natif et l’oracle livrent `counts` au lieu de `detailed`. Le reçu confirme 60 fichiers exacts sur 60 et 720 correspondances. Les numéros de ligne manquent à la première livraison de 723 tokens. La relecture groupée retrouve les 60 fichiers en 3 appels, pour 20 160 tokens. Il faut mesurer le coût de la liste détaillée avec les chemins Windows et corriger la sélection ou le rendu pour satisfaire le contrat de détail. Vérifier en particulier le plafond de trois fois le budget dans `native/src/delivery.rs:721` et `src/core/context/delivery.ts:262`. Les autres cas correspondent à l’attendu (`over-budget`, `very-large`, `stderr-error`, `medium-keeps-text`, `small`).

### Recherche annotée

| Commande | Attendu après relecture, dans l’ordre ligne, passage, hybride, grep | Observé | Verdict |
|---|---|---|---|
| `node benchmarks/retrieval-eval.mjs <M> benchmarks/retrieval/annotated-v1.json --revision=b2677d9 --out=<E>/annotated.json` | 21, 21, 21, 21 sur 24 | 21, 21, 21, 21 en 29 639 ms | PASS |
| `node benchmarks/retrieval-eval.mjs <M> benchmarks/retrieval/tuning-v1.json --out=<E>/tuning.json` | 9, 11, 11, 14 sur 14 et 4/4 intersessions | 9, 11, 11, 14 et 4/4 en 25 002 ms, sources `0a00019` | PASS |

Les questions incomplètes sont identifiées dans `extras/annotated.log` et `extras/tuning.log`. Sur le premier corpus, la ligne, le passage et l’hybride manquent q08, q14, q20, et grep manque q08, q17, q20. Sur le second, la ligne manque t03, t04, t05, t06, t09, le passage et l’hybride manquent t03, t04, t06, et grep retrouve tout. La recherche limitée à la session manque t15 à t18, toutes retrouvées avec `find --sessions` et `find --sessions --here`.

### R2. Sélection et composition

| Commande | Attendu | Observé | Verdict |
|---|---|---|---|
| `node benchmarks/skill-selection-v3.mjs` | 2 138 / 7 341 tokens, 13/13 faits critiques | 29,12 % et 13/13 dans `skills-reference.log` | PASS |
| `node --import ../capture.mjs ../proof/benchmarks/skill-closure-native.mjs <M> --out=<E>/r2.json` | 10/10 sections, 13/13 faits, 29,12 %, contrôles négatifs détectés, 5 615 tokens annoncés et 6 365 reçus | Toutes ces valeurs sont retrouvées en 71 956 ms. Sur les 8 questions de `oj4-control-v3`, parité octet par octet, 11 passages verbatim et une abstention. | PASS du script |
| `<M> skills compose <objectif> --budget <budget>`, puis `<M> internal token-count` | Déterminer pour chaque réponse si son coût complet respecte le plafond demandé | 36/36 sommes de parties dans le budget, 35/36 réponses complètes dans le budget | ÉCHEC du plafond complet pour l’appel 15 |

La preuve a été extraite avec `git show 2c97d2f:benchmarks/skill-closure-native.mjs` depuis `2c97d2fb257d160be553b1b9a04fd31f78fd2ef1`. Le blob Git `3ba95dc8dc9c0421373305fd56cfb4355c008943` est identique après extraction. Les jonctions vers `dist/`, `references/` et `benchmarks/fixtures/` réutilisent le socle, le diff entre les deux SHA étant vide pour `src/`, `references/` et les fixtures. Dans `extras/r2.json`, les passages inventés dans les deux formats, la suppression d’un fait critique, le rappel inférieur à 90 % et le coût supérieur à 30 % sont tous détectés. La borne de 30 % est acceptée.

Les contrôles antérieurs restent sous le seuil de rappel de 90 % malgré la parité avec l’oracle. Sur `oj4-multi-control`, la sélection simple atteint 8/14 sections et 12/23 faits critiques, la sélection multiple 12/14 (85,7 %) et 23/23. Deux sections dans une réponse intégrale sont exclues du rappel des passages selon sa définition. Le coût simulé de 46 % provient de `CLOTURE_R0_R6_R2.md` à `2c97d2f`. Sur `oj4-section-control`, le rappel vaut 7/8 (87,5 %). Ces limites empêchent de généraliser le résultat de sortie. Il revient à Bilel de confirmer le périmètre du corpus de sortie. Si le seuil s’applique aussi aux anciens contrôles, il faudra améliorer le rappel et le vérifier sur ces corpus.

**Coût complet.** `capture.mjs` enregistre le comptage effectué par la preuve lorsque son entrée correspond exactement à la sortie complète de `compose` encodée en chaîne JSON. `compose.jsonl` contient les arguments et sorties, y compris séparateurs, ligne récapitulative et saut de ligne final. Les 36 compositions et les 36 comptages ont renvoyé 0. Le champ `withinBudget` du script porte sur la somme des parties. Sur les 16 parties, les textes insérés coûtent au total 7 tokens de moins que les envois `select` annoncés. Les réponses complètes coûtent 750 tokens de plus que la somme annoncée.

**Réserve R2.** Pour `java-double` au budget 300, `springboot-tdd` annonce 297 tokens et `webapp-testing` est omis. Les 323 tokens reçus dépassent le plafond de 23. Un agent qui s’en tient à la somme annoncée sous-estime le contexte nécessaire. Pour garantir le plafond final, compter la réponse assemblée avant l’envoi, réévaluer les omissions avec leur coût et tester cette limite. Distinguer dans l’aide le coût des parties et celui de la réponse complète.

| Appel | Question | Budget | Parties annoncées | Réponse complète | Dépassement |
|---:|---|---:|---:|---:|---|
| 1 | `web-static` | 300 | 247 | 268 | Non |
| 2 | `web-static` | 1500 | 247 | 269 | Non |
| 3 | `web-two` | 300 | 0 | 17 | Non |
| 4 | `web-two` | 1500 | 0 | 18 | Non |
| 5 | `web-inspect` | 300 | 0 | 17 | Non |
| 6 | `web-inspect` | 1500 | 0 | 18 | Non |
| 7 | `web-clean` | 300 | 189 | 210 | Non |
| 8 | `web-clean` | 1500 | 189 | 211 | Non |
| 9 | `web-examples` | 300 | 0 | 21 | Non |
| 10 | `web-examples` | 1500 | 341 | 364 | Non |
| 11 | `web-none` | 300 | 0 | 17 | Non |
| 12 | `web-none` | 1500 | 0 | 18 | Non |
| 13 | `sql-lock` | 300 | 262 | 283 | Non |
| 14 | `sql-lock` | 1500 | 262 | 284 | Non |
| 15 | `java-double` | 300 | 297 | 323 | **Oui (+23)** |
| 16 | `java-double` | 1500 | 1221 | 1252 | Non |
| 17 | `java-mock-data` | 300 | 0 | 31 | Non |
| 18 | `java-mock-data` | 1500 | 1430 | 1463 | Non |
| 19 | `java-integration-assert` | 300 | 0 | 19 | Non |
| 20 | `java-integration-assert` | 1500 | 0 | 20 | Non |
| 21 | `java-ci` | 300 | 271 | 295 | Non |
| 22 | `java-ci` | 1500 | 271 | 296 | Non |
| 23 | `java-workflow-ci` | 300 | 194 | 218 | Non |
| 24 | `java-workflow-ci` | 1500 | 194 | 219 | Non |
| 25 | `sql-queue-timeout` | 300 | 0 | 17 | Non |
| 26 | `sql-queue-timeout` | 1500 | 0 | 18 | Non |
| 27 | `sql-money-index` | 300 | 0 | 19 | Non |
| 28 | `sql-money-index` | 1500 | 0 | 20 | Non |
| 29 | `sql-policy-bloat` | 300 | 0 | 17 | Non |
| 30 | `sql-policy-bloat` | 1500 | 0 | 18 | Non |
| 31 | `sql-configuration` | 300 | 0 | 17 | Non |
| 32 | `sql-configuration` | 1500 | 0 | 18 | Non |
| 33 | `java-no` | 300 | 0 | 17 | Non |
| 34 | `java-no` | 1500 | 0 | 18 | Non |
| 35 | `sql-no` | 300 | 0 | 17 | Non |
| 36 | `sql-no` | 1500 | 0 | 18 | Non |

## G. Répétition à blanc R3

`node benchmarks/agent-dry-run.mjs <M> --out=<E>/dry-run.json` a utilisé le JDK 21, Maven 3.9.9 (`MAVEN_ARGS=-o`, répertoire Maven ajouté au PATH du seul processus enfant) et Node 22.21.1. Le reçu `extras/dry-run.json` identifie le dépôt de contrôle `4ee8f6f9c11f290713855dff7ba46a19a1b9e1da` et indique zéro appel fournisseur. Les neuf verdicts attendus et les seize vérifications de comptabilité native sont conformes en 141 429 ms, soit 25/25. Le calcul refuse les doublons et les compteurs de cache invalides et tient compte des échecs injectés.

| Tâche | Attendu sans correction / référence / mauvaise correction | Observé | Verdict |
|---|---|---|---|
| Spring, `Math.abs` | FAIL / PASS / FAIL | FAIL / PASS / FAIL | PASS |
| SQL, perte du traitement des valeurs nulles | FAIL / PASS / FAIL | FAIL / PASS / FAIL | PASS |
| Angular, comparaison à `undefined` | FAIL / PASS / FAIL | FAIL / PASS / FAIL | PASS |

**Profil C — PASS.** `node benchmarks/arm-profile.mjs C <E>/arm-C --mana=<M>` a produit en 368 ms un seul serveur `mana mcp`, comme demandé. La lecture de `arm-profile.mjs` et des fichiers générés confirme les trois destinations d’écriture sous `extras/arm-C/` (`codex-home/config.toml`, `.mcp.json`, `env.json`). Les répertoires Codex et Mana sont isolés dans ce dossier. Aucune activation d’agent.

## H. Encodage et fidélité des captures Windows

Depuis `socle/`, les pilotes locaux `node ../encoding.cjs` et `node ../observe.cjs` ont conservé les flux dans `encoding/<cas>.raw` hors de Mana et les résultats dans `encoding/results.jsonl` et `encoding/json-observe.jsonl`. `cmd /d /c chcp` et la valeur OEMCP de Windows indiquent 850. Le cas ANSI utilise `MANA_OUTPUT_CODEPAGE=1252`. Pour chaque cas, comparaison de la commande directe avec `<M> run -- <commande>`, sa variante avec `MANA_OUTPUT_CODEPAGE=65001`, `<M> run --observe -- <commande>`, `<M> observe -` sur capture JSON et `node dist/cli/index.js run -- <commande>`.

Les sept cas synthétiques exécutent `node <répertoire de preuve>/encoding/emit.cjs <hex>`. Les octets sont ceux des fichiers `.raw`. Les autres commandes, lancées dans le dépôt temporaire `encoding/répertoire/`, sont `cmd.exe /d /c dir /b <dossier accentué>`, `git -c core.quotepath=false status --short`, `git log -1 --format=%s`, `cmd.exe /d /c type absent-é.txt` et `cmd.exe /d /c C:\tmp\apache-maven-3.9.9\bin\mvn.cmd -v > .`.

**Texte de `run` — PASS.** Sur 12/12 sorties, texte livré et journal correspondent à l’attendu, UTF-8 valide inchangé, lignes non UTF-8 décodées selon la page, aucun U+FFFD. **Mode 65001 — PASS.** Les 12 journaux retrouvent le décodage UTF-8 historique, avec U+FFFD sur les 8 flux non UTF-8, comme l’oracle TypeScript.

**Fidélité binaire — ÉCHEC sur 8/12 flux.** La colonne `observe` compare le SHA-256 du journal importé au SHA-256 brut exigé. `run --observe` présente le même bilan d’égalité pour le flux affiché. Pour les 8 entrées non UTF-8, le pilote a dû fournir à `observe -` le texte décodé avant sa sérialisation JSON. Les 12 textes soumis sont conservés à l’identique. La conversion préalable interdit de conclure à une altération par l’importeur et ne prouve pas la conservation des octets sources. Il faut une entrée binaire réversible et une vérification d’empreinte de bout en bout si le brut est requis. À défaut, spécifier la garantie sur le texte UTF-8 et conserver les octets séparément.

**Portée du cas Maven.** La ligne mvn du tableau concerne le refus à la redirection dans `cmd.exe`, avant lancement de Maven. Deux sondes de cause locale (dossiers à la place de java.exe et de jvm.config) ont produit des messages différents. Une sonde complémentaire a reproduit la situation réelle du rapport Windows précédent avec le Maven 3.9.9 du wrapper, un HOME temporaire et `MAVEN_SKIP_RC=1`.

**Maven réel, en complément des douze sorties.** `node ../maven-real.cjs` lance `mvn.cmd -o --version` via cmd avec le chemin complet. Code 0, message OEM « Accès refusé. » (hexadécimal `4163638a73207265667573822e0d0a`) et mêmes SHA-256 que la ligne mvn plus bas. `<M> run -- mvn -o --version` enregistre la bonne phrase dans stderr.log. Son résumé Maven reste UNKNOWN, sans rapport de build ni erreur décodée dans le résumé. `run --observe` affiche le texte correct. L’oracle et le mode 65001 enregistrent « Acc�s refus�. ». **PASS** pour le décodage natif et **ÉCART ATTENDU** de l’oracle. **ÉCHEC** pour l’égalité avec les octets OEM après conversion en texte JSON et import par `observe -`. Le jeu étendu donne 4 empreintes brutes conservées sur 13, avec la même limite de représentation. Preuves dans `encoding/mvn-real/maven.stderr`, `maven.stdout` et `result.jsonl`.

| Cas | Flux et code | Texte de `run` | SHA brut de `observe` | Oracle TypeScript |
|---|---|---|---|---|
| `oem` · CP850 | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `ansi` · CP1252 | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `utf` · UTF-8 et emoji | stdout, 0 | PASS | PASS | PASS |
| `mixed` · UTF-8 puis CP850 | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `bom` · BOM UTF-8 | stdout, 0 | PASS | PASS | PASS |
| `invalid` · 0x81 → ü | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `eof` · CP850 sans saut final | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `dir` · Dossier accentué | stdout, 0 | PASS | ÉCHEC | ÉCART ATTENDU |
| `status` · Statut Git | stdout, 0 | PASS | PASS | PASS |
| `log` · Journal Git | stdout, 0 | PASS | PASS | PASS |
| `error` · Erreur localisée | stderr, 1 | PASS | ÉCHEC | ÉCART ATTENDU |
| `mvn` · Accès refusé | stderr, 1 | PASS | ÉCHEC | ÉCART ATTENDU |

```text
Cas      SHA-256 du flux brut                                              SHA-256 du journal observe
oem      9413fde41564ef279b1f8240eedf8efae44f6ef4d079e8d6d4ba70ca50c0f52d  1ae4323fe4f175da840a95ac7c65780c3b15287ad28f4d7e315fa73e5a0318cf
ansi     170314b42802b6276abc85e0f5e9ab2fc3e92c72da4a33ca0c17f034e5119553  1ae4323fe4f175da840a95ac7c65780c3b15287ad28f4d7e315fa73e5a0318cf
utf      2e0ab3afc06e5215d7d739fe6b7fb1fad377627430ff3eab3e2aa3c3c6308d6d  identique
mixed    af62bfca3cdb17cca3b03122418e3f5efb78a4392d4724c1da9824de27328049  ae884d0e7ac23ecced2607172182cc8831cbc17467f383659774ba1b84093bba
bom      f098aeb5cf54b91c2d6693f6789fe68e633b037c9bddfb0fdff5d7d0619042d3  identique
invalid  591b7cc95037822dec5a4d593a2e2e8b19c07ddd2570e5699003d17f14c440a6  607474ca475a9724d7360aba71a56d5df77e61350e3f724cfa1f46e857e2d85f
eof      afed9f756ac186a0e38e942ad743a5bc6500e7ab548f9e0163bfab6e32bdfc71  de7917cff2e736e69c6c8da4bde89f1f2b6fd7d896234c2d3091bdd07c7b6066
dir      56f8c6e403688b691e00c82371aced4df6022b5d7fc41ce0dbdeb9c2fcfd9875  6981282b426ba24d6b32b5e2716ca0562cccdee901b76b07af913b23a4a1d534
status   5f621eb3d2a459292107eb5a5dd95d4d7cf58d406cc8e4dfca01e034994f1447  identique
log      cd88bbc5961b0a9239c060b2081fd4d1c27582af347b7d7e37f42da39434c101  identique
error    1eeb21832164995ed800af83812b4e48017a7dcee7b288b7c223ae2d061b623a  2a21c9c57519cf2ee183e59f09e6637412031363f65204ac4f66aec9b7fc8ed3
mvn      bda94be98beb68e4fc8841ec4c5665da6860d553741cbe93e6f0223d38a9cfc5  768a173eb40183c20c8428a3a6af9f697f991dcb25b4786ad4cfda74c6ad6443
```

## J. Intégrité des outils portables

- **Node v24.15.0 Windows x64 — PASS.** [Archive officielle](https://nodejs.org/dist/v24.15.0/node-v24.15.0-win-x64.zip) vérifiée contre [SHASUMS256.txt](https://nodejs.org/dist/v24.15.0/SHASUMS256.txt) avec `Get-FileHash ../portable/node-v24.15.0-win-x64.zip -Algorithm SHA256`. SHA-256 du ZIP `cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62`, du `node.exe` extrait `3331e1ffe19874215472217c5e94f5a0c6d8e18c4ac7111d3937aa0ad5e9b4a5`.
- **Context Mode 2.2.11 — PASS.** [Archive npm](https://registry.npmjs.org/context-mode/-/context-mode-2.2.11.tgz) récupérée avec `npm pack context-mode@2.2.11 --ignore-scripts --json` dans `portable/`. Le reçu `portable/pack.json` et `node ../prepare.cjs` confirment les empreintes du mandat et les 39/39 entrées de `package/SHA256SUMS`. SHA-256 `f0a02f3f231e9066fba7c975b799d057fb7e088a75ea6c5f99ca41cce534902c`, SHA-1 `cf4934a7f63d720b9f1a4c88cf6780354d16572f`, intégrité `sha512-s7sDDhUbYIkDMHUcQkjiNYXUzXH5Lb7cm0UY4901qkTBTGI0Mqt/n2Oe1nhFNKNZQ5tfBMdkwLz23iHqmGwuJw==`.

Ces deux outils restent sous `portable/`, sans installation globale ni ajout au PATH.
## E et J. Lancement Windows et serveurs MCP persistants

Ces mesures concernent la release Windows x64 `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, SHA-256 `4542bfd12b05168c73af9b312dd85b2ca17598007770d6a1ab0856ee1b58952b`. Les commandes de `post.cjs` partent de `socle/`. `<M>` représente `../../rust-local/target/release/mana.exe`, `<P>` représente `../portable` et `<E>` représente `../extras`, tous résolus en chemins absolus. Les codes de sortie et durées figurent dans `extras/runs.jsonl`.

### E. Profilage de la CLI

`node benchmarks/native/launch-phases.mjs <M> 15` — **PASS pour les mesures disponibles**, code 0 en 50 132 ms. Preuve dans `extras/launch-phases.log`. Les colonnes donnent les médianes de 15 passages de `mana --version` et de `mana run -- git` avec `status`, `diff`, `log --oneline` et `ls-files`. Chaque phase a sa propre médiane. Le tiret indique une phase absente de la trace.

| Phase (ms) | Version | Status | Diff | Log | Ls-files |
| --- | ---: | ---: | ---: | ---: | ---: |
| Temps mur | 215,21 | 560,3 | 624,66 | 523,83 | 533 |
| Hors processus | 214,99 | 213,34 | 205,95 | 200,45 | 204,66 |
| `pre-package` | 0,01 | 0,01 | 0,01 | 0,02 | 0,01 |
| `pre-run` | 0,01 | 0,02 | 0,02 | 0,01 | 0,01 |
| `run-cli` | — | 0,01 | 0,01 | 0,01 | 0,01 |
| `classify` | — | 0,03 | 0,02 | 0,03 | 0,02 |
| `reducer-route` | — | 3,26 | 3,01 | 2,88 | 2,88 |
| `dispatch` | — | 0,01 | 0 | 0 | 0 |
| `session` | — | 0,37 | 0,34 | 0,34 | 0,34 |
| `shim-plan` | — | 0,01 | 0,01 | 0,01 | 0,01 |
| `allocate` | — | 0,58 | 0,53 | 0,5 | 0,51 |
| `process-drained` | — | 323,82 | 359,68 | 298,54 | 285,72 |
| `metadata` | — | 3,17 | 3,63 | 2,98 | 9,57 |
| `git-index` | — | 3,1 | 11,56 | 11,56 | 2,98 |
| `read-logs` | — | 0,76 | 0,71 | 0,68 | 0,65 |
| `reducer` | — | 0,51 | 1,39 | 0,21 | 0,22 |
| `deliver` | — | 8,77 | 36,26 | 9,57 | 21,03 |
| `output` | — | 0,05 | 0,08 | 0,05 | 0,05 |
| `total` | 0,22 | 346,96 | 418,71 | 323,38 | 328,34 |

Le plancher Git direct vaut **333,23 ms** pour `status` et **388,34 ms** pour `diff`. Le passage par Mana Gate ajoute respectivement **227,07 ms** et **236,32 ms** au temps mur médian. Le banc n’inclut aucun témoin direct pour `log` ou `ls-files`.

**NON EXÉCUTÉ pour la ventilation du temps hors processus.** Le banc soustrait au temps mur la médiane interne `total`. Ce résidu de 200,45 à 214,99 ms agrège le lancement, le chargement de l’image, la fin du processus et les coûts du lanceur. La phase `output` mesure l’écriture de la sortie. Impossible d’imputer ce résidu à une cause précise. Il faudrait corréler des traces de création et de fin de processus et de chargement d’image Windows aux mesures internes pour le décomposer.

### J. MCP persistant dans les deux ordres

**PASS pour l’exécution des deux mesures.** Le pilote Node 22.21.1 lance Mana Gate et Context Mode 2.2.11, ce dernier avec Node 24.15.0 portable. Les deux commandes sortent avec le code 0, en 112 442 ms puis 100 594 ms. Le lancement à froid inclut la connexion, l’initialisation et la liste des outils. Le banc a déjà lu le dépôt deux fois avant de mesurer les serveurs.

```text
node benchmarks/native/mcp-persistent.mjs --rust=<M> --runs=20 --order=mana-first --context-mode=<P>/package --context-node=<P>/node-v24.15.0-win-x64/node.exe --context-agent=codex --out=<E>/mana-first.json
node benchmarks/native/mcp-persistent.mjs --rust=<M> --runs=20 --order=context-first --context-mode=<P>/package --context-node=<P>/node-v24.15.0-win-x64/node.exe --context-agent=codex --out=<E>/context-first.json
```

Dans les tableaux, **A** désigne `mana-first` et **B** `context-first`. **M** désigne Mana Gate et **C** Context Mode. Les valeurs CPU et mémoire concernent le serveur seul. Les champs enfants `childCpuSeconds` et `childPeakMiBSampled` valent `null` dans les quatre cas, comme prévu sur Windows. Aucun total serveur et enfants ne peut être déduit.

| Ordre et serveur | Outils | Démarrage (ms) | CPU (s) | Pic (Mio) |
| --- | ---: | ---: | ---: | ---: |
| A·M | 4 | 236,1 | 13,469 | 21,6 |
| A·C | 9 | 753,4 | 5,75 | 99,8 |
| B·C | 9 | 501,6 | 5,047 | 99,3 |
| B·M | 4 | 184,1 | 10,984 | 21,5 |

Par rapport au repère Linux du mandat du 11 décembre (11 à 13 ms et 20,6 Mio), Mana Gate démarre ici en 184,1 à 236,1 ms et utilise 0,9 à 1,0 Mio de plus. Le repère Linux de `BENCH_MCP_PERSISTANT_LINUX.md` vient d’un binaire antérieur (`1294a3f`, dépôt `0939005`). La comparaison historique à deux serveurs donnait 16 à 20 ms et environ 20 Mio pour Mana Gate, 290 à 440 ms et environ 121 Mio pour Context Mode. Sur Windows, Context Mode démarre en 501,6 à 753,4 ms pour un pic inférieur à 100 Mio. Ces écarts justifient un profilage à démarrage comparable. Ils ne suffisent pas à établir une régression entre versions.

#### Latence, coût et rappel des faits

Le premier appel précède 20 répétitions. Les percentiles portent sur les répétitions. Le dernier rappel inclut les renvois résolus. Les appels guidés repartent du premier résultat et ciblent les faits manquants connus du banc. La colonne « Appels guidés / ms » donne leur nombre et leur durée totale. Le cumul de tokens additionne le premier appel et ces relectures, sans les répétitions. Ce guidage représente une borne favorable.

| Scénario | Faits de référence | Tokens bruts |
|---|---:|---:|
| `git status` | 5 | 124 |
| `git diff` | 3 | 292 |
| `git show --stat` | 2 | 99 |
| `git log --oneline` | 443 | 8 954 |
| `rg pub fn` | 87 | 11 977 |

| Ordre et serveur | Scénario | 1er (ms) | p50 / p95 (ms) | Tokens 1er / dernier | Rappel 1er / dernier (%) | Appels guidés / ms | Tokens cumulés | Rappel final (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A·M | `git status` | 420,4 | 389,1 / 411,5 | 139 / 138 | 80 / 80 | 1 / 5,3 | 139 | 80 |
| A·M | `git diff` | 400,3 | 354,6 / 391,7 | 307 / 33 | 100 / 100 | 0 / 0 | 307 | 100 |
| A·M | `git show --stat` | 376,4 | 318,7 / 338,4 | 114 / 37 | 100 / 100 | 0 / 0 | 114 | 100 |
| A·M | `git log --oneline` | 451,5 | 500,2 / 524,2 | 8 968 / 3 301 | 100 / 100 | 0 / 0 | 8 968 | 100 |
| A·M | `rg pub fn` | 237,5 | 230,8 / 260 | 1 664 / 849 | 100 / 100 | 0 / 0 | 1 664 | 100 |
| A·C | `git status` | 648,3 | 568,5 / 607,5 | 124 / 124 | 80 / 80 | 1 / 17,1 | 137 | 80 |
| A·C | `git diff` | 557 | 537,1 / 565,4 | 292 / 292 | 100 / 100 | 0 / 0 | 292 | 100 |
| A·C | `git show --stat` | 493,7 | 473,6 / 510,8 | 99 / 99 | 100 / 100 | 0 / 0 | 99 | 100 |
| A·C | `git log --oneline` | 661,2 | 638,6 / 691,5 | 81 / 81 | 0,45 / 0,45 | 45 / 1 197,5 | 71 714 | 100 |
| A·C | `rg pub fn` | 488,5 | 497,4 / 579,6 | 814 / 832 | 6,9 / 9,2 | 9 / 240,6 | 39 252 | 100 |
| B·C | `git status` | 628,4 | 540,5 / 570,1 | 124 / 124 | 80 / 80 | 1 / 30,9 | 137 | 80 |
| B·C | `git diff` | 518,9 | 498,8 / 554,2 | 292 / 292 | 100 / 100 | 0 / 0 | 292 | 100 |
| B·C | `git show --stat` | 434,5 | 433,8 / 458,4 | 99 / 99 | 100 / 100 | 0 / 0 | 99 | 100 |
| B·C | `git log --oneline` | 645,9 | 629,4 / 678,1 | 81 / 81 | 0,45 / 0,45 | 45 / 989,8 | 71 714 | 100 |
| B·C | `rg pub fn` | 409,9 | 410,5 / 439,4 | 842 / 818 | 9,2 / 6,9 | 8 / 249,6 | 38 811 | 100 |
| B·M | `git status` | 367,7 | 348,4 / 384,1 | 138 / 138 | 80 / 80 | 1 / 5,8 | 138 | 80 |
| B·M | `git diff` | 355,2 | 321 / 343,8 | 306 / 35 | 100 / 100 | 0 / 0 | 306 | 100 |
| B·M | `git show --stat` | 221,9 | 244,9 / 269,7 | 114 / 34 | 100 / 100 | 0 / 0 | 114 | 100 |
| B·M | `git log --oneline` | 386,3 | 397,9 / 422,5 | 8 968 / 3 300 | 100 / 100 | 0 / 0 | 8 968 | 100 |
| B·M | `rg pub fn` | 174,4 | 175,2 / 205,3 | 1 666 / 849 | 100 / 100 | 0 / 0 | 1 666 | 100 |

**PASS pour les renvois.** Mana Gate émet un renvoi dans chacune des 20 répétitions de `diff`, `show` et `log`, dans chaque ordre. Les 120 réponses avec renvoi sont résolues, y compris les références `unchanged=`, et le rappel final des répétitions vaut 100 % sur ces trois commandes. Le dernier `diff` inchangé coûte 33 ou 35 tokens contre 292 pour Context Mode (repère Linux de la section J consolidée, 36 contre 289). Sur `log`, Context Mode retrouve 2 des 443 faits au premier appel, puis tous en 45 relectures guidées.

**DÉFAUT DE PORTABILITÉ du scénario `git status`.** Les deux serveurs restent à 4/5 dans les deux ordres, même après relecture. Le banc attend le nom de branche produit par `git rev-parse --abbrev-ref HEAD` (`mcp-persistent.mjs:98–101`). Les clones sont détachés. Les deux journaux de Mana Gate indiquent `Not currently on any branch.`, sans la chaîne `HEAD`. Les quatre chemins figurent bien dans la sortie. Il faut représenter explicitement l’état détaché dans la référence et vérifier son rendu dans les deux serveurs.

#### Recherche et récupération du texte

Les deux ordres donnent les **87 fichiers sur 87** dès le premier appel pour Mana Gate. Context Mode en livre 6 puis 8 selon l’ordre et atteint 87/87 après 9 ou 8 recherches guidées. La référence Linux consolidée donnait tous les fichiers en 1 543 tokens avec Mana Gate, aucun fichier en 30 tokens avec Context Mode puis tous en 9 recherches et 38 033 tokens cumulés.

La mesure suivante évalue séparément le **texte exact des lignes**. Elle repart du premier appel et interroge chaque fichier, par lots de 20 avec Mana Gate et de 10 avec Context Mode. Le temps et les tokens ajoutés concernent ces appels de récupération seuls.

| Ordre et serveur | Rappel initial (%) | Appels | Temps (ms) | Tokens ajoutés | Tokens cumulés | Lignes retrouvées | Rappel final (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A·M | 0 | 5 | 58,5 | 670 | 2 334 | 0/481 | 0 |
| A·C | 6,44 | 9 | 244,6 | 42 409 | 43 223 | 346/481 | 71,93 |
| B·C | 7,07 | 9 | 276,5 | 42 986 | 43 828 | 384/481 | 79,83 |
| B·M | 0 | 5 | 60,4 | 670 | 2 336 | 0/481 | 0 |

**ÉCHEC de la récupération de texte par Mana Gate dans les deux ordres.** Le banc retrouve 0 ligne sur 481, contre 449/449 en 84 recherches et 12 528 tokens sous Linux. Les journaux `stdout.log` des premiers résultats `EG7UTMGY` et `RYEFFNFV` dans `extras/mana-mcp-persistent-UupQim` et `extras/mana-mcp-persistent-wphOJg` contiennent chacun les 481 lignes pour 87 fichiers. Toutes utilisent le séparateur mixte `native/src\fichier.rs:`. Le banc transforme les chemins en `native/src/fichier.rs:` avant de former les motifs (`mcp-persistent.mjs:109–111,292–293`). Le moteur cherche une sous-chaîne littérale dans les lignes brutes (`native/src/retrieval.rs:843`). L’inventaire est utilisable, mais le parcours guidé échoue à restituer le contenu. Il faut préserver les séparateurs observés lors de la recherche, réserver la normalisation à la comparaison, puis vérifier les 481 lignes sans assouplir les assertions. Les faibles coûts mesurés avec zéro ligne récupérée ne constituent pas une économie à qualité égale.

**Rappel partiel de Context Mode.** Le texte manque pour 135 lignes en A et 97 en B. La référence Linux donnait 73,5 % sur 449 lignes, en 9 recherches et 38 033 tokens. Les corpus et le regroupement des requêtes diffèrent. Il faut contrôler les lignes manquantes et prévoir une récupération exacte des extraits absents avant d’exploiter un résumé comme preuve exhaustive.

## I. Graph du socle ec3a023

**PASS.** Le contrat en CLI ordinaire du profil, `node benchmarks/native/graph-impact-rules-contract.mjs <M>`, a duré 5 420 595 ms. Les résultats dans `graph-impact-rules-contract.json` sont exactement les cibles Linux. Sur 1 806 positions, 1 728 réponses de l’oracle, 1 687 identiques, 41 refus, 347/347 obligations et aucune divergence. Les refus restent explicites. Le contrat ne prouve pas une couverture complète. Le périmètre donne 10 positions, 20 réponses sans refus ni écart. Résultat et frontière donnent 13 et 10 contrôles sans écart. Le composite compte 57 positions, 44 obligations, 46 réponses identiques et 11 refus.

**Historique.** `MANA_IMPACT_DUMP=<E>/historical.jsonl node benchmarks/native/graph-impact-rules-contract.mjs <M> --reference=dd343a0944d608fae33161b84253d85f312477c6 --json`. 617 positions, 584/584, 93/93 obligations, aucune divergence. **PASS**. Les sept refus historiques du corpus de règles élargi ne sont pas des réponses approchées. Ils sont distincts du corpus figé dd343a0.

**Différentiel R6.** La CLI du profil n’écrit pas de dump par défaut. La collecte distincte `MANA_IMPACT_DUMP=<E>/dump.jsonl node benchmarks/native/graph-impact-rules-contract.mjs <M> --batch-diagnostic` donne les mêmes chiffres et 16 recoupements CLI. Le fichier conservé de 98fd5c3 `graph-candidate.jsonl`, SHA-256 `ff2ac20829aa7c40d876909095a28f2c7c00b2cf06d5c06fc7033a2fa46155e9`, portait sur 1 694 positions. `node benchmarks/native/graph-impact-diff.mjs <ancien dump> <E>/dump.jsonl` échoue sur quatre changements d’oracle, `src/un.ts:1:22`, `src/un.ts:1:40`, `src/un.ts:2:17`, `src/un2.ts:1:17`. La nouvelle fixture ajoute la référence `src/spread-any.ts:4:26`. Cette comparaison ne permet pas de conclure à périmètre constant.

**Comparaison corrigée, PASS.** Même collecte avec le binaire 98fd5c3 vérifié et sans le reconstruire, sur les fixtures ec3a023. L’ancien produit manque 12 obligations et donne 1 675 identiques, 53 refus et 0 divergence (`extras/old-current.log`). `node benchmarks/native/graph-impact-diff.mjs <E>/old-current.jsonl <E>/dump.jsonl` donne 0 perte, 0 nouveau refus, 0 divergence, 0 changement d’oracle et 0 position manquante, avec 12 gains. Les positions gagnées sont .

**Corpus réels, PASS.** Mana Gate 256/256 et Angular 197/197 sur les sept graines. Les commandes et les SHA sont communs avec la référence R du sous-lot ci-dessous. Le script de mesure de parité lu à `47b3b1e` ajoute cinq lignes pour conserver les dumps. Le code de comparaison et le moteur TypeScript sont identiques. Les cibles sont atteintes avec la référence locale de repli.

## Matrice R6 sous Windows

Les 23 lignes sont celles de la matrice figée à `2c97d2f`. Pour les lignes mixtes, le verdict ne porte que sur la partie modifiée. Un échec de contrat partagé maintient ouverte la ligne qui le requiert, sans imputer le défaut à tous les modules.

| № | Domaine | Contrôles | Verdict | Preuve ou réserve |
|---:|---|---|---|---|
| 1 | Sécurité (`core/security`) | `security-parity`, `native-only-refusal-contract` | PASS | security-parity et refus natifs sans fuite. |
| 2 | Environnement, processus (`core/process`) | `run-parity`, `pipeline-streams`, `win-shim-parity` | ÉCHEC | Pipeline et shim Windows réussis. Écarts OEM en capture et flux, voir H et run-parity. |
| 3 | Décodage console Windows | Encodage CP850, CP1252, UTF-8, BOM, octet invalide (prompt H) | ÉCHEC | Décodage natif correct. Deux assertions Rust échouent. Neuf flux sur treize, sonde Maven incluse, changent d’empreinte au passage en texte. |
| 4 | Exécution (`core/execution`) | `run-parity`, `observe-error-parity`, `pipeline-parity` | ÉCHEC | execute modifié. 84 écarts dans run-parity, erreurs observe et pipeline conformes. |
| 5 | Outils de développement | `developer-tool-parity`, `native-developer-renderer-contract` | PASS | Parité et contrat du rendu natif. |
| 6 | Index Git | `status-short-parity`, `run-parity` | ÉCHEC | status-short conforme, run-parity en échec. Aucun écart isolé de l’index démontré. |
| 7 | Livraison (`core/context`, choix du moteur) | `delivery-parity`, `deliver-parity`, `delivery-digest-contract`, `hard-delivery-quality` (2 corpus) | PASS | Les deux parités, le digest et les deux corpus réussissent. Rappel final guidé moyen 100 %. |
| 8 | Condensat critique | `delivery-digest-contract`, `hard-delivery-quality`, 8 tests unitaires | PASS | 8 tests critical_digest réussis, deux corpus sans problème signalé. |
| 9 | État de session, points de contrôle (`core/state`) | `session-state-parity`, `session-hook-parity`, `session-resolve-parity`, `checkpoint-parity` | NON EXÉCUTÉ | checkpoint bloqué par EPERM. État de session, résolution et hooks réussis. |
| 10 | Stockage, récupération (`core/storage`, `core/retrieval`) | `retrieval-parity`, `context-find-sessions-contract`, `search-inventory-parity` (nécessite `rg`), banc `retrieval-eval` | ÉCHEC | Parité et recherche de sessions réussies, inventaire en échec sur un cas. |
| 11 | Métriques (`core/metrics`) | `metrics-parity` | PASS | metrics-parity terminé sans écart. |
| 12 | Tokenizer o200k | `token-count-diff` (140 textes, 0 différence), `token-unicode-parity` | NON EXÉCUTÉ | Unicode conforme. Différentiel 140 textes impossible sur le lanceur antérieur. |
| 13 | Répétitions, réutilisation, valeur | `repeats-contract`, `repeats-reuse-mcp-contract`, `value-report-contract` | DÉFAUT DE PORTABILITÉ | Répétitions et réutilisation MCP conformes. ls absent pour le rapport de valeur. |
| 14 | Apprentissage local | `learn-contract` v3, 12 tests unitaires | PASS | v3, 8 échantillons, 3 contextes, 12 tests learn réussis. Aucune politique activée sur le poste. |
| 15 | Mémoire entre sessions | `memory-contract` | PASS | memory-contract réussi. |
| 16 | CLI, lanceur, aide (`src/cli`) | `cli-usage-parity` (fonctionnel), `native-only-refusal-contract`, `hook-parity`, `hook-replace-parity` | PASS | Aide fonctionnelle, 32 familles et 143 cas sans écart, refus et deux contrôles de hooks réussis. |
| 17 | Hook Windows | `hook-windows` (Windows seulement) | PASS | hook-windows réussi. |
| 18 | Tableau de bord, TUI | `activation-native-contract` | PASS | activation-native-contract sur fixtures isolées. |
| 19 | Installation native (`mana self`) | `self-install-contract` (paquet réel) | PASS | Installation, mise à jour par le lanceur, vérification, retour arrière et désinstallation isolés. |
| 20 | Skills et catalogue (`core/tools`) | `skills-parity`, `catalog-parity`, `skills-compose-contract`, `skill-closure-native` | ÉCHEC | Parités et contrats réussis. Un coût complet au-dessus du budget sur 36 appels. |
| 21 | MCP (`src/mcp`) | `mcp-parity`, `mcp-context-parity`, `repeats-reuse-mcp-contract` ; mesure persistante (référence Linux) | ÉCHEC | Parité générale et réutilisation réussies. Base inaccessible en chemin long, texte rg non récupéré en MCP persistant. |
| 22 | Graph, impact et espace (`core/graph`) | `graph-impact-rules-contract` (1 687/1 728, 0 divergence), `scope`, `composite`, `batch-boundary`, `graph-workspace-parity`, `graph-default-backend-contract` | PASS | Seuils du socle atteints, dont 347 obligations. Les refus restent explicites. |
| 23 | Missions (zod) | `zod-mission-parity` | PASS | zod-mission-parity réussi. |

## Sous-lot Graph R2b

**FAIL pour la qualification complète** à cause de deux tests Rust. **PASS pour les contrats Graph fonctionnels**. Cette section ne change pas les verdicts R0, R6 ou R2.

La totalité des commandes du sous-lot a été lancée sur Windows x64 depuis le worktree détaché `graph/` avec `MANA_KEEP_BENCH_EVIDENCE=1` et `MANA_VALIDATION_DIR=<G>`, où `<G>` désigne `.tmp-dist/qualif-11dec/graph-evidence`. Les arguments, heures de départ, durées, codes et empreintes des journaux se trouvent dans `<G>/runs.jsonl`. Les fichiers `<nom>.log`, `<nom>.err` et `<nom>.json` documentent chaque appel. Les résultats de référence réutilisés sont dans `<E> = .tmp-dist/qualif-11dec/extras`, avec leurs SHA-256 dans `<G>/reuse.jsonl`. Les journaux, les deux binaires et les dumps réutilisés ont été revérifiés.

| Repère | Produit et outillage | SHA-256 du binaire |
|---|---|---|
| C | Debug `2b057e784ac2f02f028c0989f82c6fcb0000478c`, compilé à `47b3b1e23ad2e4a6c0e53484b7d1266c83dcab1e` après vérification de `git diff 2b057e7 HEAD -- native/` vide | `300914a642096000a8a2afd6e27cf7ef2a7a72d443aa5538bdcb4318c1253514` |
| R | Release `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, strictement celle du socle | `4542bfd12b05168c73af9b312dd85b2ca17598007770d6a1ab0856ee1b58952b` |

Les symboles C et R dans les commandes représentent respectivement `../../rust-local/target/debug/mana.exe` et `../../rust-local/target/release/mana.exe`. `B` désigne `benchmarks/native/graph-impact-`. Les commandes sont celles de `node ../graph.mjs build`, `node ../graph.mjs contracts` et `node ../rerun.mjs again new ref mana-42 mana-99`. Le profil de référence et le candidat diffèrent, ces contrôles n’établissent aucune comparaison de vitesse.

| Contrôle | Commande ou preuve | Attendu | Observé | Verdict |
| --- | --- | --- | --- | --- |
| Préparation | `git worktree add --quiet --detach ../graph 47b3b1e23ad2e4a6c0e53484b7d1266c83dcab1e` et `git diff 2b057e7 HEAD -- native/` | Sources natives identiques, au moins 25 Gio | Écart nul, 32 299 274 240 octets libres au relevé initial. Node 22.21.1, rustc et Cargo 1.100.1. | PASS |
| C, compilation | `npm.cmd run native:build -- --debug` · build.log | prebuilt, offline, locked | Sortie 0 en 110 250 ms, 32 299 282 432 octets libres avant lancement | PASS |
| C, formatage | `cargo fmt --check` dans native/ | Sortie 0 | 0 en 2 782 ms | PASS |
| C, bibliothèque | `cargo test --lib --offline --locked` dans native/ | Sans échec, 131 sous Linux avant exclusions | 119 sous Windows, 117 réussis, deux échecs. 31 051 681 792 octets avant compilation. | FAIL |
| C, corrections | `node Bsubset.mjs C guard-related fixed-tuple-negative rr.ts` | Aucun refus natif ni divergence | 103 identiques, 3 refus oracle, 0 refus natif et 0 divergence | PASS |
| C, périmètre | `node Bscope-contract.mjs C --json` | 10 positions, 20 réponses, 0 refus | 10 / 20 / 0, aucun écart | PASS |
| Résultat | `node Bresult-contract.mjs` | 13 cas | 13 sans écart, test de décodage sans lancement de binaire | PASS |
| C, frontière | `node Bbatch-boundary-contract.mjs C --json` | 10 contrôles | 10 sans écart | PASS |

**Réserve bibliothèque.** `rust-tests.log` et `rust-tests.err`, sortie 101. Les deux mêmes échecs d’encodage que sur le socle apparaissent en debug, dans `console_text.rs:150` et `stream.rs:650`. Aucun échec Graph dans cette suite. Il reste à rendre les assertions portables, puis à vérifier le profil sur Windows. Le delta de 12 tests avec Linux ne constitue pas un décompte de tests réussis.

**Interruptions.** Les premiers passages élargis se sont arrêtés avant tout dump avec `Graph impact oracle: unexpected exit 1` sur R et `Graph impact native: unexpected exit 1` sur C. Les essais Mana Gate 42 et 99 ont donné `Graph impact native: subprocess did not complete normally` lors du contrôle CLI. Preuves dans `wide-ref.err`, `wide-new.err`, `mana-42-new.err` et `mana-99-new.err`. Ces quatre passages sont NON EXÉCUTÉS, le contrat n’a pas consigné les coordonnées de l’interruption. Le saut de l’horloge du poste rend leurs durées impropres à une comparaison. Reprise ciblée avec `node --import ../inspect-cli.mjs` devant les mêmes scripts. Cet observateur conserve les retours du processus, sans modifier la commande, les résultats ni les assertions. Sur C, une autre interruption à `src/index-parameter.ts:6:14` a rendu `Error: Git source visibility timed out` (`again-wide-new.jsonl.cli`, sans dump complet). La reprise intégrale `node ../rerun.mjs final new` a gardé le délai et les assertions. Une requête Windows temporaire a suspendu la veille automatique pendant les deux calculs, sans changer l’écran, le verrouillage ni les paramètres permanents. Les traces retenues portent les préfixes `again-` pour R et les deux graines, `final-` pour les règles C. `node ../finish-diff.cjs` a comparé les deux dumps complets. Pour faciliter les futures reprises, conserver le dernier triplet en cas d’arrêt dans le banc.

### Règles et composite

Pour X = C puis R, `MANA_IMPACT_REPORT_REFUSALS=1` et `MANA_IMPACT_DUMP=<G>/<nom>.jsonl`. Les règles utilisent `node Brules-contract.mjs X --json`, avec `--reference=dd343a0944d608fae33161b84253d85f312477c6` pour l’historique. Le composite utilise `node Bcomposite-contract.mjs X --json`. Le reçu historique R du socle est réutilisable puisque l’arbre de fixtures `14c5e8744c492a2ab49d732025d35cefb8a7c5d3`, les obligations, l’oracle et le binaire sont les mêmes. Le composite R a dû être capturé car le profil du socle ne produit pas son dump. Aucun diagnostic groupé n’a remplacé la CLI ordinaire sur les règles.

| Preuve | Attendu | Observé | Verdict |
| --- | --- | --- | --- |
| C · final-wide-new | 2 040 positions, 1 956 réponses, 1 894 identiques, 62 refus, 370 obligations | 2 040 / 1 956 / 1 894 / 62, 370/370, 0 divergence, 62 limites, prudentAnswered = prudentOracleRefused = unexpectedRefusals = 0, sortie 0 | PASS |
| R · again-wide-ref | Sortie 1, nouvelles obligations manquantes et 24 refus hors liste | 1870 identiques, 86 refus, 19 obligations manquantes, 24 refus hors liste, sortie 1 | PASS du témoin négatif |
| C · historical-new et R · extras/historical | 584/584, 93 obligations, aucune divergence | 617 positions, 584/584, 93/93, aucun refus natif sur les réponses de l’oracle, aucune divergence pour les deux | PASS |
| C · composite-new et R · composite-ref | 57 positions, 47/10 et 46/11 | 47 identiques et 10 refus pour C, 46 et 11 pour R. Aucune divergence. | PASS |

Les traces des deux passages élargis comprennent 4 080 appels par binaire. Les 7 676 sorties réussies portent exactement les constantes `backend` et `scope` de leur moteur. Le natif déclare `oxc-lexical` et `indexed project TypeScript sources, lexical bindings and explicit relative imports/exports`. L’oracle déclare `typescript-language-service` et `indexed project sources, relative module resolution`. La comparaison conserve `references` (fichier, ligne, colonne, écriture), `total`, `omitted`, `tests` et leur ordre. Les 62 refus connus restent des limites, sans acceptation implicite. Les positions figurent dans `final-wide-new.err` et les dumps.

Les sept positions ci-dessous étaient toutes refusées par le socle, avec réponse de l’oracle dans `extras/dump.jsonl`. Elles sont vérifiées dans la CLI du candidat avec `MANA_EXPERIMENTAL_GRAPH_IMPACT=1` et `MANA_EXPERIMENTAL_GRAPH_AST=0`. La reprise à `src/index-parameter.ts:6:14` donne également la même référence que l’oracle, écriture à 6:14. Les durées murales des deux passages élargis incluent des interruptions du poste. La requête temporaire de maintien en activité s’est terminée avec les calculs.

| Correction CLI C | Références attendues et retrouvées | Verdict |
| --- | --- | --- |
| `src/guard-related.ts:14:23` | 14:23, 17:56 | PASS |
| `src/guard-related.ts:15:46` | 15:46, 17:56 | PASS |
| `src/guard-related.ts:17:56` | 14:23, 15:46, 17:56 | PASS |
| `src/fixed-tuple-negative.ts:4:36` | 4:36, 5:84 | PASS |
| `src/fixed-tuple-negative.ts:5:84` | 4:36, 5:84 | PASS |
| `src/fixed-tuple-negative.ts:6:36` | 6:36 | PASS |
| `src/rr.ts:6:49` | 6:49 | PASS |

### Différentiels et corpus réels

`node Bdiff.mjs <dump-R> <dump-C>`. Pour chaque graine s, `MANA_IMPACT_SEED=s MANA_IMPACT_DUMP=<dump> node Bparity.mjs X <corpus> --batch-diagnostic` avec 150 tirages et 16 recoupements CLI. Le fichier de preuve de parité du commit `47b3b1e` ajoute au socle l’écriture du dump sans changer l’échantillon. Le SHA `285bba9` n’étant pas résolu sur le poste, le repli prévu utilise le précédent corpus Windows `d0f22f8ee40767aeca27905367391ecfecaef6dd`. Angular est à `a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c`. Les deux moteurs utilisent les mêmes arbres et graines.

Les cinq compteurs sont, dans l’ordre, les pertes, nouveaux refus, divergences, changements d’oracle et positions manquantes. Attendu zéro dans chaque colonne. Les gains sont comptés séparément.

| Dump différentiel | Identiques attendues et observées pour C | Positions distinctes | Cinq compteurs | Gains attendus et observés | Verdict |
| --- | --- | --- | --- | --- | --- |
| `again-diff-wide` | 1894 | 2040 | 0 / 0 / 0 / 0 / 0 | 24 | PASS |
| `diff-historical` | 584 | 617 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `diff-composite` | 47 | 57 | 0 / 0 / 0 / 0 / 0 | 1 | PASS |
| `diff-mana-11` | 69 | 150 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `again-diff-mana-42` | 58 | 149 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `again-diff-mana-99` | 65 | 150 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `diff-mana-5` | 64 | 149 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `diff-angular-11` | 59 | 148 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `diff-angular-7` | 60 | 147 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |
| `diff-angular-99` | 78 | 149 | 0 / 0 / 0 / 0 / 0 | 0 | PASS |

Mana Gate totalise 256/256 et Angular 197/197. Le gain composite est `opaque-tuple-shapes:src/a.ts:3:12`. Les 24 réponses gagnées sur les règles, correspondant aux refus supplémentaires du témoin R, sont `src/assertion-intersection.ts:1:23`, `src/assertion-intersection.ts:2:55`, `src/assertion-intersection.ts:4:60`, `src/assertion-intersection.ts:8:61`, `src/fixed-tuple-negative.ts:4:36`, `src/fixed-tuple-negative.ts:5:84`, `src/fixed-tuple-negative.ts:6:36`, `src/guard-related.ts:14:23`, `src/guard-related.ts:15:46`, `src/guard-related.ts:17:56`, `src/rr.ts:6:49`, `src/tuple-open-shapes.ts:1:27`, `src/tuple-open-shapes.ts:2:26`, `src/tuple-open-shapes.ts:3:27`, `src/tuple-open-shapes.ts:8:86`, `src/tuple-open-shapes.ts:8:102`, `src/tuple-open-shapes.ts:8:123`, `src/tuple-open-shapes.ts:9:68`, `src/tuple-open-shapes.ts:9:89`, `src/tuple-open-shapes.ts:10:90`, `src/tuple-open-shapes.ts:15:74`, `src/tuple-open-shapes.ts:18:95`, `src/tuple-open-shapes.ts:18:111`, `src/tuple-open-shapes.ts:18:126`. Aucun écart numérique aux cibles fonctionnelles Linux.

## Inventaires locaux détaillés

Les chemins des worktrees sont relatifs au dossier parent du dépôt. Les entrées marquées prunable restent intactes. Les nouveaux worktrees sont ceux des deux lots.

| Worktrees avant | Après |
| --- | --- |
| `ManaGate db71d03 [codex/mana-gate-r6-windows-8aea58f]` | `ManaGate db71d03 [codex/mana-gate-r6-windows-8aea58f]` |
| `ManaGate/.tmp-dist/qualif-11dec/socle ec3a023 (detached HEAD)` | — |
| `ManaGate/.tmp-dist/r6-qualif-98fd5c3/hybrid 987de55 (detached HEAD)` | `ManaGate/.tmp-dist/r6-qualif-98fd5c3/hybrid 987de55 (detached HEAD)` |
| `ManaGate/.tmp-dist/r6-qualif-98fd5c3/work 8588ca9 [codex/mana-gate-r6-windows-98fd5c3]` | `ManaGate/.tmp-dist/r6-qualif-98fd5c3/work 8588ca9 [codex/mana-gate-r6-windows-98fd5c3]` |
| `ManaGate-claude-reprise 0270fa2 [claude/reprise-038bd18] prunable` | `ManaGate-claude-reprise 0270fa2 [claude/reprise-038bd18] prunable` |
| `ManaGate-p1 b9f11c1 [codex/finalisation-p1] prunable` | `ManaGate-p1 b9f11c1 [codex/finalisation-p1] prunable` |
| `ManaGate-p2-0-replay be0f390 [codex/p3-isolation-wip] prunable` | `ManaGate-p2-0-replay be0f390 [codex/p3-isolation-wip] prunable` |
| `ManaGate-r6-47bde08 47bde08 (detached HEAD) prunable` | `ManaGate-r6-47bde08 47bde08 (detached HEAD) prunable` |
| `ManaGate-r6-4fa1ba1 4fa1ba1 (detached HEAD) prunable` | `ManaGate-r6-4fa1ba1 4fa1ba1 (detached HEAD) prunable` |
| `ManaGate-r6-56581cf 56581cf (detached HEAD) prunable` | `ManaGate-r6-56581cf 56581cf (detached HEAD) prunable` |
| `ManaGate-r6-7feddd7 7feddd7 (detached HEAD) prunable` | `ManaGate-r6-7feddd7 7feddd7 (detached HEAD) prunable` |
| `ManaGate-r6-8286a4e 8286a4e (detached HEAD) prunable` | `ManaGate-r6-8286a4e 8286a4e (detached HEAD) prunable` |
| `ManaGate-r6-9bcd6fe 9bcd6fe (detached HEAD) prunable` | `ManaGate-r6-9bcd6fe 9bcd6fe (detached HEAD) prunable` |
| `ManaGate-r6-a8283dd a8283dd (detached HEAD) prunable` | `ManaGate-r6-a8283dd a8283dd (detached HEAD) prunable` |
| `ManaGate-r6-ae18551 ae18551 (detached HEAD) prunable` | `ManaGate-r6-ae18551 ae18551 (detached HEAD) prunable` |
| `ManaGate-r6-b367f80 b367f80 (detached HEAD) prunable` | `ManaGate-r6-b367f80 b367f80 (detached HEAD) prunable` |
| `ManaGate-r6-d4a11bd d4a11bd (detached HEAD) prunable` | `ManaGate-r6-d4a11bd d4a11bd (detached HEAD) prunable` |
| `ManaGate-r6-dc8188f dc8188f (detached HEAD) prunable` | `ManaGate-r6-dc8188f dc8188f (detached HEAD) prunable` |
| `ManaGate-r6-final 584860e [codex/r6-rust-only-final] prunable` | `ManaGate-r6-final 584860e [codex/r6-rust-only-final] prunable` |
| `ManaGate-r6-finish f811622 (detached HEAD) prunable` | `ManaGate-r6-finish f811622 (detached HEAD) prunable` |
| — | `ManaGate/.tmp-dist/qualif-11dec/graph 47b3b1e (detached HEAD)` |
| — | `ManaGate/.tmp-dist/qualif-11dec/socle ec3a023 [codex/qualif-11dec]` |

Les numéros ci-dessous suivent l’ordre des clés de `dirs` dans `inventory-before.json`, puis les ajouts de `inventory-after.json`. Ces deux preuves locales conservent les noms et chemins complets. Un astérisque indique une erreur d’accès sous ce dossier. Le tiret indique une absence lors du relevé. Les liens ne sont pas suivis.

| Dossier | Avant (octets) | Après (octets) |
| --- | --- | --- |
| 1 | 10635235 | 10635235 |
| 2 | 10773 | 10773 |
| 3 | 0 * | 18457565 |
| 4 | 207179 | 207179 |
| 5 | 9439 | 9439 |
| 6 | 34399 | 34399 |
| 7 | 0 | 0 |
| 8 | 68330875 | 68330875 |
| 9 | 0 * | 55719977 |
| 10 | 46162897 | 46162897 |
| 11 | 59825 | 59825 |
| 12 | 36684031 | 36684031 |
| 13 | 24689 | 24689 |
| 14 | 351701800 | 351701800 |
| 15 | 124788482 | 124788482 |
| 16 | 13452973 | 13452973 |
| 17 | 1815693912 | 1815693912 |
| 18 | 43008 | 43008 |
| 19 | 7470016 | 7470016 |
| 20 | 347364971 | 347364971 |
| 21 | 359590936 | 359590936 |
| 22 | 356886101 | 356886101 |
| 23 | 368676343 | 368676343 |
| 24 | 357250992 | 357250992 |
| 25 | 348936761 | 348936761 |
| 26 | 358150603 | 358150603 |
| 27 | 44682412 | 44682412 |
| 28 | 659244766 | 659244766 |
| 29 | 24417490 | 24417490 |
| 30 | 476717645 | 476717645 |
| 31 | 476947508 | 476947508 |
| 32 | 476845638 | 476845638 |
| 33 | 532413095 | 532413095 |
| 34 | 873546710 | 873546710 |
| 35 | 406668095 | 406668095 |
| 36 | 55321628 | 55321628 |
| 37 | 477108089 | 477108089 |
| 38 | 358096747 | 358096747 |
| 39 | 342952605 | 342952605 |
| 40 | 25689398 | 25689398 |
| 41 | 506684373 | 506684373 |
| 42 | 340585310 | 340585310 |
| 43 | 459322626 | 459322626 |
| 44 | 68471514 | 68471514 |
| 45 | 376155978 | 376155978 |
| 46 | 484544140 | 484544140 |
| 47 | 68417162 | 68417162 |
| 48 | 432416538 | 432416538 |
| 49 | 372894160 | 372894160 |
| 50 | 376836361 | 376836361 |
| 51 | 362024786 | 362024786 |
| 52 | 13553648 | 13553648 |
| 53 | 438186518 | 438186518 |
| 54 | 413537171 | 413537171 |
| 55 | 4328897 | 4328897 |
| 56 | 362050720 | 362050720 |
| 57 | 461230227 | 461230227 |
| 58 | 375529481 | 375529481 |
| 59 | 789622111 | 789622111 |
| 60 | 77664116 | 77664116 |
| 61 | 391990677 | 391990677 |
| 62 | 429586549 | 429586549 |
| 63 | 372875900 | 372875900 |
| 64 | 359642764 | 359642764 |
| 65 | 473844502 | 473844502 |
| 66 | 367725713 | 367725713 |
| 67 | 736479739 | 736479739 |
| 68 | 78123551 | 78123551 |
| 69 | 479542213 | 479542213 |
| 70 | 59445581 | 59445581 |
| 71 | 151973363 | 151973363 |
| 72 | 359390769 | 359390769 |
| 73 | 394615906 | 394615906 |
| 74 | 14536435 | 14536435 |
| 75 | 213292336 | 213292336 |
| 76 | 152190428 | 152190428 |
| 77 | 13737201 | 13737201 |
| 78 | 345464671 | 345464671 |
| 79 | 237324712 | 237324712 |
| 80 | 23085 | 23085 |
| 81 | 22583513 | 22583513 |
| 82 | 22417986 | 22417986 |
| 83 | 435625115 | 435625115 |
| 84 | 119803646 | 119803646 |
| 85 | 81825144 | 81825144 |
| 86 | 0 * | 55719977 |
| 87 | 117632850 | 117632850 |
| 88 | 110845011 | 110845011 |
| 89 | 1720015 | 1720015 |
| 90 | 363516215 | 363516215 |
| 91 | 2460682062 * | 2755750273 |
| 92 | 798927327 | 798927327 |
| 93 | 23920449 | 23920449 |
| 94 | 524776927 | 524776927 |
| 95 | 364338622 | 364338622 |
| 96 | 176311289 | 176311289 |
| 97 | 305386748 | 305386748 |
| 98 | 110960804 | 110960804 |
| 99 | 14919333 | 14919333 |
| 100 | 97030984 | 97030984 |
| 101 | 193649169 | 193649169 |
| 102 | 304125605 | 304125605 |
| 103 | 20601181 | 20601181 |
| 104 | 261 | 261 |
| 105 | 9486 | 9486 |
| 106 | 78177288 | 78177288 |
| 107 | 179026394 | 179026394 |
| 108 | 17603329 | 17603329 |
| 109 | 9720997 | 9720997 |
| 110 | 64592 | 64592 |
| 111 | 97315050 | 97315050 |
| 112 | 334633 | 334633 |
| 113 | 159133512 | 159133512 |
| 114 | 2275748 | 2275748 |
| 115 | 18605567 | 18605567 |
| 116 | 27187011 | 27187011 |
| 117 | 705282494 | 705282494 |
| 118 | 72083123 | 72083123 |
| 119 | 129803929 | 129803929 |
| 120 | 7302786 | 7302786 |
| 121 | 31882805 | 31882805 |
| 122 | 7301205 | 7301205 |
| 123 | 7302827 | 7302827 |
| 124 | 137784495 | 137784495 |
| 125 | 607843 | 607843 |
| 126 | 158103 | 158103 |
| 127 | 4306211 | 4306211 |
| 128 | 7258097 | 7258097 |
| 129 | 0 * | 74780407 |
| 130 | 3770685 | 3770685 |
| 131 | 4302191 | 4302191 |
| 132 | 25610493 | 25610493 |
| 133 | 6854143 | 6854143 |
| 134 | 20133 | 20133 |
| 135 | 5235222 | 5235222 |
| 136 | 3948060 | 3948060 |
| 137 | 8294 | 8294 |
| 138 | 28307 | 28307 |
