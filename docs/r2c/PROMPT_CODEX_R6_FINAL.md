# Prompt Codex — qualification Windows différentielle R6 et benchmark A/B/C/D

```
MANA GATE — R6 : UNE qualification Windows différentielle du candidat figé claude/r6-final contre la recette 8aea58f, puis le benchmark A/B/C/D si et seulement si les conditions sont réunies

CANDIDAT
- Dépôt BilelBZB/ManaGate, branche claude/r6-final, SHA <SHA donné dans le message de clôture>. Vérifie la tête distante : si elle diffère, arrête-toi et signale-le.
- Référence de non-régression : ta recette de 8aea58f (R6_QUALIF_WINDOWS_FINAL.md). Conserve tous ses reçus et ses dumps.
- Lire d'abord : AGENTS.md, puis docs/r2c/R6_FINAL_CLAUDE.md, section « Mandat du 10 décembre » (ce qui a changé, valeurs Linux attendues, refus restants).
- Changements depuis 8aea58f :
  - Java : unité incomplète au lieu d'un index en échec ;
  - extracteur Graph natif par défaut (réversible par MANA_EXPERIMENTAL_GRAPH_AST=0) ;
  - src/core/graph/index.ts (MANA_GRAPH_INDEX_FRESH) ;
  - run --memory sur exécutable absent ;
  - trois règles Graph impact ;
  - scripts/local-validation-env.mjs (chaîne Zig) ;
  - contrats graph-corpora v3, graph-default-backend, run-parity, graph-workspace-parity (=0) ;
  - abcd.mjs (bras Context Mode).
  Les correctifs Windows f7f7fd2 et le remappage release c245fc1 sont inchangés.

RÈGLES IMPÉRATIVES
- Pas de merge dans main, pas de push forcé, pas de reset --hard, pas de git clean, aucune suppression.
- GitHub Actions reste désactivé : aucun workflow exécutable, aucun runner hébergé.
- Ne déplacer ni nettoyer aucun worktree, C:\tmp, cache, store, reçu ou sauvegarde. Suivre docs/reprise/WORKTREES_TMP.md. Réutiliser .tmp-dist/rust-local, node_modules et les caches Maven.
- Magasin réel de Bilel : V1, jamais migré. V2 seulement sur copies isolées.
- Aucune activation PROD/MyPilot/MyERP, aucun appel fournisseur payant.
- Aucune modification du poste : pas d'installation globale, pas de variable système, pas de changement de politique PowerShell, pas de privilège de symlink. Un contrôle bloqué (EPERM) reste NON EXÉCUTÉ, sans contournement.
- N'affaiblis aucune assertion, ne retire aucun cas, ne modifie aucun seuil ni aucune liste de différences légitimes. Un écart reste un écart.
- Ne distribue jamais le paquet debug : il contient des chemins locaux.
- Ne relance pas un contrat dont le périmètre n'a pas changé depuis 8aea58f, sauf s'il figure ci-dessous.

0. PRÉPARATION (constat seulement)
- git fetch, puis worktree ou checkout détaché du SHA, sans toucher aux worktrees existants.
- Relever : espace libre sur C:, processus actifs, rustc/cargo (1.100.1), node, zig, java, mvn.
- Si C: < 25 Gio : aucun build release. Fais les étapes 1 à 4, puis arrête-toi et donne le chiffre exact. Ne nettoie rien.

1. BUILD — reproductibilité Zig
- Ne pose plus à la main CC_x86_64_pc_windows_gnu, AR_*, CFLAGS_* ni CRATE_CC_NO_DEFAULTS. Laisse scripts/local-validation-env.mjs les poser, avec zig.exe dans le PATH de session ou MANA_ZIG=<chemin sans espace>.
- Rapporte les valeurs effectivement obtenues : triplet x86_64-windows-gnu, -O2 -fno-sanitize=all, CRATE_CC_NO_DEFAULTS=1.
- Si le build échoue encore sur le triplet ou sur UBSan : FAIL, avec la première erreur exacte. Ne corrige pas à la main en silence.
- Commandes : npm run native:build -- --debug (prebuilt, --offline --locked, sans --ignore-rust-version) ; cargo fmt --check ; cargo test --lib.
- Attendu : 83 tests sous Linux, donc 74 sous Windows (9 tests Unix exclus), dont java_syntax_error_marks_the_unit_incomplete.

2. GRAPH (binaire debug du SHA)
- Historique (--reference=dd343a0944d608fae33161b84253d85f312477c6) : attendu 584/584, 93/93, 0 divergence.
- Élargi, en mode CLI ordinaire, avec MANA_IMPACT_DUMP=<dump-candidat> :
  - attendu (Linux) 1 584/1 627 identiques, 43 refus, 0 divergence, 320/320 obligations ;
  - puis node benchmarks/native/graph-impact-diff.mjs <dump-8aea58f> <dump-candidat> : attendu 0 perdue, 0 nouveau refus, 0 divergence (les positions nouvelles comptent comme « missing » côté référence et ne sont pas des pertes) ;
  - tout refus de plus que sous Linux doit être listé en fichier:ligne:colonne.
- graph-impact-scope, composite, result et batch-boundary : seulement si leur verdict diffère de 8aea58f, cas minimal.
- Graph strict réel, --batch-diagnostic, 150 tirages :
  - Mana d0f22f8 (arbre ec6df5a), graines 11/42/99/5 : attendu 69/57/64/62 identiques, refus supplémentaires 0/1/1/2, 0 divergence ;
  - Angular a7a19c5, graines 11/7/99 : attendu 59/60/78, 0 refus supplémentaire, 0 divergence ;
  - puis le mode CLI ordinaire sur la graine Mana 11 en recoupement.
- Java et index par défaut :
  - graph-ast-parity ;
  - graph-corpora-parity : attendu PASS, verdict v3, 21 différences listées, 0 non listée, 0 disparue. Une différence non listée est un FAIL : rapporte-la telle quelle ;
  - graph-default-backend-contract : attendu PASS ;
  - graph-workspace-parity : attendu 14/14.

3. CONTRÔLES CIBLÉS
- run-parity : attendu 0 écart, avec l'étape run --memory -- mana-missing-tool-0 sous garde sans Node.
- native-only-refusal-contract, observe-error-parity, cli-usage-parity, mcp-context-parity.
- Maven « Accès refusé. » : comparaison sans changer de code, même cwd et même environnement que la recette Maven réelle. Pour chaque cas, rapporte le stderr exact, le code de sortie et la présence du message :
  a. mvn.cmd -o --version, lancé directement ;
  b. "%SystemRoot%\System32\cmd.exe" /d /e:on /v:off /s /c ""<chemin complet>\mvn.cmd" -o --version" (la ligne exacte du shim) ;
  c. mana run -- mvn -o --version ;
  d. a. avec MAVEN_SKIP_RC=1 (session seulement) ;
  e. a. depuis un dossier de travail situé sous C:\tmp\<neuf>.
  Conclus : message propre à Mana (présent en c., absent en a. et b.) ou propre à mvn.cmd / au bac à sable.
- Maven réel CLI et MCP, et win-shim-parity : un passage unique, sur le binaire release de l'étape 5.

4. PAQUET DEBUG (local, jamais distribué)
- npm run native:package, extraction hors dépôt, PATH sans node ni python.
- Smoke et parcours de 8aea58f, plus : graph index (index natif par défaut), puis map, search, impact ; run --memory -- outil-absent (attendu : « Error: spawn outil-absent ENOENT », code 1, aucune pile).

5. RELEASE (seulement si C: ≥ 25 Gio)
- npm run native:build (release), paquet release, extraction.
- Confidentialité dans le mana.exe release extrait, en UTF-8 et en UTF-16LE : chemins du profil, du checkout, de CARGO_HOME, de RUSTUP_HOME et du dossier Zig. Attendu : zéro occurrence, comme pour 8aea58f.
- Maven réel CLI/MCP et win-shim-parity sur ce binaire.

6. BENCHMARK A/B/C/D(/E) — CONDITIONNEL
Ne le lance que si TOUTES ces conditions sont vraies. Sinon, écris « benchmark non lancé » et la condition manquante :
- étapes 1 à 5 vertes (aucune divergence, aucun FAIL hors NON EXÉCUTÉ justifié par une permission) ;
- binaire release qualifié ;
- Bilel a accepté par écrit les refus Graph restants, listés dans R6_FINAL_CLAUDE.md : 4 réels, 9 synthétiques d'origine et 34 négatifs volontaires.
Commande : node node_modules/typescript/bin/tsc -p tsconfig.test.json, puis node benchmarks/native/abcd.mjs avec les options :
  --rust=<mana.exe release extrait>
  --hybrid=<checkout 987de557 avec dist et .tmp-test compilés>
  --package=<dossier extrait>
  --rtk=<rtk.exe 0.49.0>
  --context-mode=<paquet context-mode déballé> --context-node=<node.exe ≥ 24.15>
  --runs=10 --out=<json>
- Context Mode : version exacte et licence (Elastic-2.0) dans le rapport. Paquet déballé (npm pack, puis extraction) dans un dossier neuf sous C:\tmp, Node ≥ 24.15 portable dans ce même dossier, rien d'installé globalement. Si l'un manque, bras E non lancé et raison exacte. Le banc isole déjà son dossier de données, HOME et USERPROFILE, et n'utilise que le langage shell.
- Bras : A outils natifs, B hybride 987de557, C candidat release, D RTK (commandes vivantes), E Context Mode (commandes vivantes et conservation sur fixtures). Aucun Graph pour D et E.
- Mesures : p50/p95, CPU, mémoire maximale, taille des paquets, index Graph froid et incrémental, tokens délivrés (o200k, économies locales et non fournisseur), conservation des faits critiques.

LIVRABLE
docs/r2c/R6_QUALIF_WINDOWS_DIFF.md, en commit local sans push :
- plateforme, toolchain (dont zig et les variables C obtenues), SHA, espace C: avant et après ;
- tableau des contrats (PASS / FAIL / GAP / NON EXÉCUTÉ), compteurs et durée ;
- différentiel Graph contre 8aea58f : perdues, nouveaux refus, divergences, gagnées ;
- graph-corpora : classement v3 ;
- défaut natif et réversibilité ;
- les cinq cas Maven « Accès refusé. » et la conclusion ;
- paquets : empreintes, smoke, confidentialité ;
- benchmark, ou raison exacte de non-lancement ;
- conservation des worktrees, caches et reçus ;
- statut final en une ligne : « R6 qualifié sur Windows » ou la liste exacte des points bloquants.
```
