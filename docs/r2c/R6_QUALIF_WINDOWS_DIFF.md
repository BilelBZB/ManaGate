# Mana Gate R6 — qualification Windows différentielle du candidat 98fd5c3

## Candidat et environnement

- La tête distante de `BilelBZB/ManaGate` sur `claude/r6-final` et le worktree détaché concordent sur `98fd5c3409786faa8fce2a7e5240f5f74b78ed86`, arbre `3273ffb754489744e0778291576bd52a9aca40c9`. Mandat lu depuis ce commit. Le rapport Windows antérieur est conservé dans `docs/r2c/R6_QUALIF_WINDOWS_FINAL.md`.
- Windows 11 x64 26H2 build 26300.10248. Rust/Cargo 1.100.1, rustc `20ddd01716a87c0fcf06ae4752d85a4abc15bcdf`, LLVM 23.1.5, cible `x86_64-pc-windows-gnu`. Zig 0.15.2, Node 22.21.1, npm 10.9.4.
- C: 37 474 874 688 octets (34,90 Gio) au relevé de préflight et 36 830 416 896 octets (34,30 Gio) avant le build release. Aucun processus Cargo, rustc, Zig ou Java au relevé initial. Des processus Node étaient actifs.
- Les reçus du candidat sont sous `.tmp-dist/r6-qualif-98fd5c3`. La recette Windows de référence `8aea58fffc42cee95442018421fff390e1396ea6` est réutilisée sans recompilation. Son dump CLI `graph-candidate.jsonl` a l'empreinte `9ed35802ca674413afa4f22bfc82af83bd7f1c91fd219f085deda4fdede3a76d`.

## Build Zig

`npm run native:build -- --debug` et `npm run native:build` utilisent Cargo hors ligne, le verrou Cargo et la fonctionnalité `prebuilt`. Les six entrées C spécifiques à la cible étaient absentes de l’environnement de départ. Le seul sélecteur de compilateur fourni est `MANA_ZIG`. Le script du candidat a produit les valeurs suivantes.

| Variable | Valeur effective |
|---|---|
| `CC_x86_64_pc_windows_gnu` | `<zig.exe> cc -target x86_64-windows-gnu` |
| `CXX_x86_64_pc_windows_gnu` | `<zig.exe> c++ -target x86_64-windows-gnu` |
| `AR_x86_64_pc_windows_gnu` | `<zig.exe> ar` |
| `CFLAGS_x86_64_pc_windows_gnu`, `CXXFLAGS_x86_64_pc_windows_gnu` | `-O2 -fno-sanitize=all` |
| `CRATE_CC_NO_DEFAULTS` | `1` |

Le build debug a abouti en 153,80 s et le build release en 1 175,13 s. Le compilateur n'a émis aucun avertissement durant ces builds. `CFLAGS` et `CXXFLAGS` comportent chacun huit options `-ffile-prefix-map` pour les quatre racines et les deux conventions de séparateurs, avec des chemins sans espaces. Reçus `zig-false.json` et `zig-true.json` issus de `localEnvironment`. `cargo fmt --all --check` passe en 2,81 s. Les profils lib prebuilt et par défaut passent chacun 74/74 tests, dont `java_syntax_error_marks_the_unit_incomplete`, en 37,33 s et 49,43 s. L'exemple `graph_snapshot` a été compilé depuis le candidat.

## Paquets Windows

| Profil | Taille de `mana.exe` | SHA-256 de `mana.exe` | Taille ZIP | SHA-256 ZIP |
|---|---:|---|---:|---|
| Debug | 255 349 853 octets | `9bbaddf5b4f33b98562b8dd7c270750973038fbdb6966416db249867bf738713` | 65 016 330 octets | `e4a32052d915e1b7a96805114cd31e5e46e489dc559af0bd6494b57e24312688` |
| Release | 56 642 560 octets | `778f0337fad9916b715de0903ea6e771ab98d3a50337831834231dd586deb398` | 27 692 700 octets | `e0e458bdd5de8f1f51f43d6d696966a1a50644f07ba0928fb4e3fbc7018ec897` |

Smoke 9/9 pour chaque paquet. Après extraction hors du dépôt, les empreintes des 44 entrées de MANIFEST.json concordent, y compris le binaire et les fichiers LICENSE et PROVENANCE.md de BPE OpenAI. Le PATH du produit excluait Node et Python et le paquet se compose du binaire et des ressources documentées. Parcours validés sur les deux archives : run, reduce, observe valide et invalide, recall, result show, context pack, Graph index natif par défaut et incrémental suivi de map, search et impact, Bridge import/export, Skills discover/open-local, MCP initialize et tools/list sur quatre profils et hooks Claude PostToolUse et UserPromptSubmit. Le test `run --memory -- outil-absent` donne le code 1 et `Error: spawn outil-absent ENOENT` sans pile.

| Contrôle | Debug (s) | Release (s) |
|---|---:|---:|
| Assemblage et smoke | 9,58 | 9,66 |
| Archivage | 8,73 | 5,88 |
| Extraction | 1,30 | 0,91 |
| Parcours autonome | ≈80,58 au rejeu | 26,12 |
| Scan de confidentialité | 2,59 | 0,75 |

Au premier parcours debug, l'activation Codex a rendu le code 0 et l'état `active`, mais l'assertion de chemin texte a comparé le chemin temporaire Windows court au chemin canonique. Le même binaire déjà extrait a réussi l'ensemble du parcours avec son chemin canonique. Le reçu initial et le rejeu sont conservés dans `debug-archive` et `debug-replay`.

Le scan du binaire **release extrait** donne **zéro occurrence en UTF‑8 et zéro en UTF‑16LE** pour le profil, le dépôt canonique et le worktree candidat, CARGO_HOME, RUSTUP_HOME, le dossier Zig et son cache, avec séparateurs Windows et Unix. Le binaire debug contient des chemins locaux en UTF‑8 et reste réservé à la qualification locale. Reçus `debug-archive/privacy.log` et `release-archive/privacy.log`.

## Maven sous Windows

Maven 3.9.9 utilise `mvn.cmd` et Java Corretto 21.0.10. Les six parcours release hors ligne donnent des codes Maven 0/1/1 pour succès, échec Surefire et échec Failsafe en CLI puis en MCP. Les trois transports MCP sortent à 0. La vérification des preuves rattache six index persistés, valide dix empreintes de rapports et rappelle les six rapports structurés avec un code 0. Les traces montrent une JVM de vérification par parcours et une JVM de version additionnelle pour la sonde CLI initiale. Shims release : 9 177 contrôles, 177 résolutions, 123 délégations, zéro écart. Reçus `release-archive/maven-real-windows.json`, `release-archive/maven-proofs.log` et `release-archive/win-shim-parity.log`.

Sondes `-o --version` dans le même répertoire que le scénario Maven CLI réussi, avec magasin Mana de diagnostic isolé. Le message direct est le texte OEM `Accès refusé.\r\n`, octets `4163638a73207265667573822e0d0a`.

| Cas | Code | stderr et présence du message |
|---|---:|---|
| a. `mvn.cmd` direct | 0 | `Accès refusé.\r\n` |
| b. `cmd.exe /d /e:on /v:off /s /c`, chemin complet de `mvn.cmd` | 0 | Même ligne et mêmes octets que a |
| c. `mana run -- mvn -o --version` | 0 | stderr CLI contient la trace `run-native`. Le stderr Maven conservé contient `Acc�s refus�.\r\n` en UTF‑8. |
| d. a avec `MAVEN_SKIP_RC=1` | 0 | Même ligne et mêmes octets que a |
| e. a depuis un nouveau dossier sous `C:\tmp` | — | **NON EXÉCUTÉ**. `EPERM: operation not permitted, mkdtemp 'C:\tmp\mana-r6-mvn-version-XXXXXX'`. |

La ligne apparaît dans Maven direct et dans la commande du shim indépendamment de Mana Gate, y compris avec `MAVEN_SKIP_RC=1`. Reçu brut `maven-diagnostic.log` avec les octets et la trace complète.

## Graph Corpora v3

Le contrat Windows est **PASS**. Les trois corpus ont 21 différences listées, zéro non listée et zéro disparue. Les écarts relèvent de quatre unités Java que le natif sait analyser entièrement. Ils se répartissent en sept différences liées au mot-clé restreint `to`, quatre unités incomplètes côté oracle et dix arêtes `type_ref` dont la même cible passe d'inférée à résolue. Lezer a réanalysé les quatre sources et n’a signalé que les défauts indiqués ci-dessous.

| Fichier sous `benchmarks/p3/fixtures` | Différences | Couverture des erreurs Lezer |
|---|---:|---|
| `downtime/StockController.java` | 6 | `to` deux fois |
| `downtime/StockRepository.java` | 4 | `>>` deux fois |
| `downtime/StockService.java` | 7 | `to` une fois |
| `freight/StockRepository.java` | 4 | `>>` deux fois |

Sur neuf appels d'impact appariés, deux sont des refus communs et sept donnent des réponses comparables. L'audit indépendant des 14 réponses brutes a contrôlé ces valeurs exactes dans chaque réponse.

| Moteur | `backend` | `scope` |
|---|---|---|
| Natif | `oxc-lexical` | `indexed project TypeScript sources, lexical bindings and explicit relative imports/exports` |
| Oracle | `typescript-language-service` | `indexed project sources, relative module resolution` |

Tous les champs autres que ces deux métadonnées sont identiques, y compris les tableaux `references` ordonnés, les fichiers, lignes, colonnes et indicateurs d'écriture. Les sept paires concordent également sur `total`, `omitted` et `tests`. Reçus `graph-corpora-parity.log`, `graph-corpora-impact-raw.jsonl` et `graph-corpora-audit-final.log`.

Le test négatif a retiré uniquement l'entrée `java.incomplete` de `downtime/StockController.java` dans le worktree détaché. Verdict **FAIL attendu**, code 1, avec le seul diagnostic suivant.

```text
mana-gate: unlisted node difference file:benchmarks/p3/fixtures/downtime/StockController.java (both: java.incomplete)
```

`git checkout -- benchmarks/native/graph-corpora-legitimate.json` a restauré la fixture à l’octet près. `git diff` et `git status --porcelain` étaient vides après restauration. Reçus `graph-corpora-negative.log` et `graph-corpora-negative-entry.json`.

## Graph synthétique

| Contrat | Verdict | Durée (s) | Positions | Exactes parmi les réponses oracle | Refus communs | Refus natifs supplémentaires | Divergences | Obligations |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Historique, CLI ordinaire, référence `dd343a0` | PASS | 3 009,08 | 617 | 584/584 | 33 | 0 | 0 | 93/93 |
| Élargi, groupé, recoupement de 16 appels par moteur | GAP documenté | 248,63 | 1 694 | 1 584/1 627 | 67 | 43 | 0 | 320/320 |
| Élargi, CLI ordinaire | GAP documenté | 5 701,72 | 1 694 | 1 584/1 627 | 67 | 43 | 0 | 320/320 |

Le différentiel des deux dumps **CLI ordinaires** contre Windows `8aea58f` donne zéro réponse perdue, zéro nouveau refus, zéro divergence, zéro changement oracle, zéro ancienne position manquante et six gains, en 0,17 s. Les 114 positions ajoutées sont hors référence. Les six réponses gagnées sont dans `src/discriminated-inline-negative.ts`, aux coordonnées 1:26, 1:44, 1:71, 1:89, 2:84 et 3:113. Le différentiel groupé donne les mêmes compteurs et les 43 refus du CLI concordent avec le total Linux. SHA-256 du nouveau dump `ff2ac20829aa7c40d876909095a28f2c7c00b2cf06d5c06fc7033a2fa46155e9`. Reçus `graph-historical.log`, `graph-current.log`, `graph-candidate.jsonl`, `graph-impact-diff.log` et leurs équivalents groupés.

## Graph réel

Angular est épinglé à `a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c`, arbre `b12cda66d61e77d4f393a582445f98c2210184bc`. Mana est le corpus `d0f22f8`, arbre `ec6df5a35f7acdf153ab21505cf891eb81e499c3`, réutilisé depuis la qualification précédente. Chaque graine compte 150 tirages. Le banc groupé recoupe 16 positions par le CLI de chaque moteur.

| Corpus et graine | Mode | Verdict | Durée (s) | Distinctes | Exactes | Refus communs | Refus natifs supplémentaires | Divergences | Couverture |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| Angular 11 | Groupé | PASS | 238,56 | 148 | 59 | 91 | 0 | 0 | 100 % |
| Angular 7 | Groupé | PASS | 228,66 | 147 | 60 | 90 | 0 | 0 | 100 % |
| Angular 99 | Groupé | PASS | 214,23 | 149 | 78 | 72 | 0 | 0 | 100 % |
| Mana 11 | Groupé | PASS | 341,12 | 150 | 69 | 81 | 0 | 0 | 100 % |
| Mana 42 | Groupé | GAP | 355,98 | 149 | 57 | 92 | 1 | 0 | 98,28 % |
| Mana 99 | Groupé | GAP | 251,83 | 150 | 64 | 85 | 1 | 0 | 98,46 % |
| Mana 5 | Groupé | GAP | 208,49 | 149 | 62 | 86 | 2 | 0 | 96,88 % |
| Mana 11 | CLI ordinaire | PASS | 1 823,42 | 150 | 69 | 81 | 0 | 0 | 100 % |

Les quatre tirages groupés Mana donnent 252 réponses exactes parmi les 256 réponses oracle, soit 98,44 % de couverture. Les compteurs et les divergences correspondent au mandat Linux. Les quatre refus sont les lacunes documentées de la résolution d'impact. L'index utilise par défaut `rust-ast-2`. Le contrat vérifie le maintien de cet index pendant l'impact délégué, la validation des coordonnées avant indexation et la ré-extraction lors du passage à Lezer avec `MANA_EXPERIMENTAL_GRAPH_AST=0`, puis lors du retour au natif. Le paquet autonome refuse explicitement le basculement faute d'extracteur Lezer.

Les trois tirages avec refus ont aussi été exécutés en mode strict avec `REFUSED=40`. Les reçus `mana-42-strict.log`, `mana-99-strict.log` et `mana-5-strict.log` donnent un code 1 de couverture avec exactitude PASS, aucune divergence et les quatre mêmes coordonnées que Linux.

- Graine 42, 188,99 s — `src/core/metrics/stats.ts:126:82`.
- Graine 99, 185,46 s — `src/core/context/recall-origin.ts:85:63`.
- Graine 5, 190,52 s — `src/core/context/line-anchors.ts:16:34` et `src/reducers/developer-tools.ts:73:86`.

## Contrats ciblés

| Contrat | Verdict | Durée (s) | Compteurs |
|---|---|---:|---|
| Build Graph snapshot | PASS | 12,27 | Candidat, prebuilt |
| Graph scope | PASS | 241,57 | 10 positions, 20 réponses, 0 refus, 0 écart |
| Graph composite | GAP documenté | 571,92 | 57 positions, 44 obligations, 46 exactes ou refus communs, 11 refus, 0 divergence |
| Graph result | PASS | 0,29 | 13 cas, 0 écart |
| Graph batch boundary | PASS | 30,07 | 10 contrôles, 0 écart |
| Graph AST | PASS | 21,03 | 3 fichiers, 0 écart, 3 ré-extractions entre moteurs |
| Graph Corpora v3 | PASS | 337,99 | 21 listées, 0 non listée, 0 disparue |
| Graph Corpora, test négatif | FAIL attendu | 308,41 | 1 différence non listée, restauration vérifiée |
| Graph natif par défaut | PASS | 34,80 | 7 contrôles, dont la réversibilité |
| Graph workspace, Lezer | PASS | 65,39 | 14/14, 0 écart |
| Run | PASS | 743,93 | 131 étapes, 130 natives, 0 écart |
| Native-only refusal | PASS | 16,24 | 13 cas, 4 secrets synthétiques |
| Observe error | PASS | 433,35 | 300 cas, 277 erreurs attendues natives, 0 écart |
| CLI usage, profil par défaut | NON EXÉCUTÉ côté oracle | 2,41 | `EPERM` au démarrage avant l'aide, échec brut `2 !== 1` |
| CLI usage, magasin isolé | PASS | 5,60 | 3 cas, 0 écart |
| MCP context | PASS | 30,22 | 4 profils, 52 cas, 0 écart |
| Maven CLI/MCP release | PASS | 164,89 | 6 scénarios, codes Maven 0/1/1 par mode |
| Intégrité des preuves Maven | PASS | 3,37 | 6 index, 10 empreintes, 6 rappels |
| Win-shim release | PASS | 2,55 | 9 177 contrôles, 0 écart |

L'oracle CLI TypeScript a tenté de créer `%LOCALAPPDATA%\Mana\workspaces\deb746990208ad5a` et reçu `EPERM`. Le diagnostic reproduit cette erreur sur les trois variantes d'aide, aussi bien avec l'oracle candidat qu'avec le dist conservé de 8aea58f. Les deux exécutables natifs rendent l'aide et le code 2. Le contrat inchangé réussit en fournissant un `MANA_HOME` de recette dans le workspace, sans changer les permissions du poste ni toucher au magasin réel.

## Autorisation du benchmark

> Cette autorisation concerne uniquement les mesures de performance. Ce n'est ni une acceptation définitive des refus, ni une validation de la clôture de R6.

Le benchmark a démarré après réception et vérification des contrats CLI ordinaires et du différentiel. Il utilise un corpus Git synthétique commun et dix répétitions. A mesure Git directement, B le tag hybride `mana-hybrid-reference` (`987de557`), C le binaire Rust extrait de l’archive release et D RTK 0.49.0. Les profils et magasins dédiés sont isolés. Le comptage o200k porte sur les sorties livrées localement.

Le bras E est **NON EXÉCUTÉ**. Le paquet Context Mode 2.2.11 (Elastic-2.0) a renvoyé `ENOTCACHED` lors de la vérification npm en mode hors ligne. Les installations locales sont Node 22.21.1 et 20.19.5, en dessous du minimum 24.15 du bras E. Reçu `context-mode-offline.log`.

### Commandes vivantes

| Commande | Bras | p50 ms | p95 ms | Tokens livrés | CPU s | Pic mémoire Mio |
|---|---|---:|---:|---:|---:|---:|
| git status | A | 244,6 | 264,1 | 12 | 0,016 | 7,234 |
| git status | B | 748,9 | 779,5 | 12 | 0,391 | 86,77 |
| git status | C | 440,9 | 487,4 | 12 | 0,188 | 10,703 |
| git status | D | 562,8 | 604,2 | 7 | 0,125 | 12,074 |
| git log | A | 303,9 | 326 | 662 | 0,031 | 6,73 |
| git log | B | 808,5 | 834 | 662 | 0,484 | 86,941 |
| git log | C | 483,4 | 620,8 | 662 | 0,172 | 10,773 |
| git log | D | 423,8 | 450,7 | 662 | 0,063 | 11,953 |
| git diff | A | 315,4 | 329,8 | 1 524 | 0,047 | 6,73 |
| git diff | B | 817,9 | 853,7 | 61 | 0,516 | 88,289 |
| git diff | C | 465,7 | 513 | 60 | 0,125 | 10,813 |
| git diff | D | 659,6 | 705,9 | 1 203 | 0,078 | 13,184 |
| git ls-files | A | 263,1 | 271,9 | 200 | 0,031 | 6,734 |
| git ls-files | B | 858,1 | 948,1 | 200 | 0,531 | 86,543 |
| git ls-files | C | 440 | 476,7 | 200 | 0,156 | 11,18 |
| git ls-files | D | 426,2 | 444 | 200 | 0,063 | 11,926 |

Le CPU et le pic mémoire concernent le processus lancé, sur une exécution séparée. Windows PowerShell 5.1 ne fournit pas `ProcessStartInfo.ArgumentList`. Le relevé complémentaire Windows utilise la chaîne d’arguments passée à `ProcessStartInfo.Arguments` et vérifie le code de chaque commande. Les latences et les tokens proviennent du banc du candidat.

### Index et requêtes Graph

L’index incrémental ré-extrait un fichier et en réutilise 39. L’index chaud réutilise les 40 fichiers. Les timings d’index de ce tableau proviennent du relevé complémentaire. Les requêtes proviennent du banc du candidat.

| Bras | Index | p50 ms | p95 ms | CPU s | Pic mémoire Mio |
|---|---|---:|---:|---:|---:|
| B | Froid | 1 286,3 | 1 467,5 | 0,844 | 83,449 |
| B | Chaud, index inchangé | 1 293,8 | 1 355,3 | — | — |
| B | Incrémental, un fichier modifié | 1 252 | 1 523,5 | — | — |
| C | Froid | 610,2 | 686,1 | 0,109 | 10,355 |
| C | Chaud, index inchangé | 604,1 | 647,1 | — | — |
| C | Incrémental, un fichier modifié | 592,3 | 633,3 | — | — |

| Bras | Requête | p50 ms | p95 ms | Tokens livrés |
|---|---|---:|---:|---:|
| B | map | 833,9 | 974,1 | 0 |
| B | search | 784,5 | 860,8 | 2 390 |
| B | impact | 1 489,5 | 1 602,4 | 71 |
| C | map | 189,3 | 215,3 | 0 |
| C | search | 183,4 | 190,2 | 2 390 |
| C | impact | 984,9 | 1 055 | 80 |

La requête `map` du banc rend zéro token sur ce corpus dans les deux bras. Les latences mesurent cet appel avec une sortie vide.

### Conservation des preuves critiques

| Bras | Faits conservés/attendus | Fixtures en écart | Tokens bruts | Tokens livrés | Temps de réduction ms |
|---|---:|---:|---:|---:|---:|
| A | 52/94 | 16 | 44 579 | 44 579 | 0 |
| B | 94/94 | 0 | 44 579 | 3 807 | 97 |
| C | 94/94 | 0 | 44 579 | 3 807 | 4 391 |

Le contrôle du bras A s’applique à la sortie brute seule. Plusieurs assertions demandent des lignes de synthèse produites à partir des rapports structurés par B et C. Le temps de réduction du bras C inclut le passage par l’exécutable de qualification.

Les 16 écarts du bras A sont détaillés dans le reçu JSON. Ils incluent des compteurs de tests Maven, des diagnostics et des lignes tabulaires PostgreSQL attendues dans la sortie structurée.

Tailles logiques mesurées. Release extraite 57 304 087 octets, binaire Rust 56 642 560 octets, hybride dist 4 398 359 octets, dépendances Node partagées 110 068 515 octets, binaire RTK 10 023 424 octets.

Reçus des mesures retenues `benchmark-abcd-replay.json` et `benchmark-windows-stats-replay.log`. Le premier passage est conservé dans `benchmark-abcd.json`. RTK y sortait à 1 avec `Cannot determine Claude config directory. Set $CLAUDE_CONFIG_DIR or $HOME.` Le rejeu complet fournit à RTK un `CLAUDE_CONFIG_DIR` dédié dans le workspace. Les tokens et les latences mesurés sont locaux.

## Conservation

| Répertoire | Révision source | Taille logique | Destination |
|---|---|---:|---|
| `.tmp-dist/r6-qualif-98fd5c3/work` | `98fd5c3` | 0,053 Gio | Worktree de qualification et rapport local |
| `.tmp-dist/r6-qualif-98fd5c3/hybrid` | `987de557` | 0,018 Gio | Worktree détaché B avec dist et harness compilés |
| `.tmp-dist/r6-qualif-98fd5c3`, worktrees compris | Reçus et artefacts | 4,382 Gio | Conservation locale |

Les tailles ignorent les jonctions. Les deux worktrees réutilisent le node_modules canonique. Les profils Rust partagent le cache Cargo. Les archives extraites restent hors dépôt et leurs chemins figurent dans les reçus. Le rapport Windows de référence, les dumps, les worktrees antérieurs et leurs données restent conservés. Le dépôt canonique pointe sur `db71d03` et le worktree candidat était propre avant l’écriture du rapport.

Espace libre C: relevé en fin de qualification, 30 023 884 800 octets (27,962 Gio). Le seuil d’alerte de 30 Gio a été franchi après le build release. La variation de l’espace libre inclut l’activité de l’hôte.

L’arbre candidat ne contient aucun workflow GitHub Actions exécutable. Aucun appel fournisseur, envoi d’archive ou push n’a été effectué.

**Statut final — R6 qualifié sur Windows.**
