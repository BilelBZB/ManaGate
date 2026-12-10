# Prompt Codex — qualification Windows finale R6 et benchmark A/B/C/D

```
MANA GATE — R6 : qualification Windows du candidat figé claude/r6-final, puis benchmark A/B/C/D si et seulement si les conditions sont réunies

CANDIDAT
- Dépôt BilelBZB/ManaGate, branche claude/r6-final, SHA <SHA donné dans le message de clôture> (vérifie la tête distante ; s'il diffère, arrête-toi et signale-le).
- Base : gpt/r6-dev 6c03b21 (déjà qualifiée partiellement en debug sous 19ff59d, reçus conservés).
- Lire d'abord : AGENTS.md, docs/r2c/R6_FINAL_CLAUDE.md, docs/r2c/R6_WINDOWS_FOLLOWUP_19ff59d.md, docs/r2c/R6_GRAPH_INDEX_BATCH_DIAGNOSTIC.md, ton rapport R6_QUALIF_WINDOWS_19ff59d.md.
- Depuis 29c2900 (qualifié en debug Windows, commit local ab81aa3) n'ont changé que : native/src/graph_impact.rs, les fixtures impact-rules, graph-impact-rules-contract.mjs (option MANA_IMPACT_DUMP), les nouveaux outils benchmarks/native/graph-impact-diff.mjs et abcd.mjs, scripts/local-validation-env.mjs (remappage C du release) et package-privacy.mjs (RUSTUP_HOME). Les correctifs Windows de f7f7fd2 sont inchangés et déjà confirmés sur 29c2900.

RÈGLES IMPÉRATIVES
- Pas de merge dans main, pas de push forcé, pas de reset --hard, pas de git clean, aucune suppression.
- GitHub Actions reste désactivé ; aucun workflow exécutable, aucun runner hébergé.
- Ne déplacer ni nettoyer aucun worktree, C:\tmp, cache, store, reçu ou sauvegarde. Suivre docs/reprise/WORKTREES_TMP.md. Réutiliser .tmp-dist/rust-local, node_modules et les caches Maven existants.
- Magasin réel de Bilel : V1, jamais migré. V2 seulement sur copies isolées.
- Aucune activation PROD/MyPilot/MyERP, aucun appel fournisseur payant sans budget explicite de Bilel.
- Aucun contournement de permission (politique PowerShell, privilège de symlink) : un contrôle bloqué reste NON EXÉCUTÉ.
- N'affaiblir aucune assertion, ne retirer aucun cas de test, ne modifier aucun seuil pour faire passer un contrat.
- Un écart reste un écart : n'écris PASS que sur preuve déterministe.
- Ne relance pas un contrat déjà qualifié sur 19ff59d dont le périmètre n'a pas changé, sauf s'il fait partie de la liste ci-dessous.

0. PRÉPARATION (constat, aucune modification)
- git fetch ; worktree ou checkout détaché du SHA dans le dépôt canonique, sans toucher aux worktrees existants.
- Relever : espace libre sur C:, processus actifs, rustc/cargo (1.100.1 attendu), node, java, mvn, mvnd.
- Si C: < 25 Gio : AUCUN build release. Fais toute la partie debug (étapes 1 à 4), puis arrête-toi avant l'étape 5 et donne le chiffre exact ; ne nettoie rien toi-même.

1. BUILD
- npm run native:build -- --debug (Rust 1.100.1, prebuilt, --offline --locked, politique de masquage régénérée), sans --ignore-rust-version.
- Rapporter : version de rustc, taille et SHA-256 du binaire, avertissements, et cargo fmt --manifest-path native/Cargo.toml --all --check.
- cargo test --lib (prebuilt et défaut) : attendu 82 tests sous Linux (73 sous Windows, 9 tests Unix exclus par cfg) dont graph_ast::tests::java_restricted_keyword_parameter_is_declared.

2. GRAPH (binaire debug du SHA)
- node benchmarks/native/graph-impact-rules-contract.mjs <mana> --reference=dd343a0944d608fae33161b84253d85f312477c6 : attendu 584/584, 93/93 obligations, 0 divergence.
- node benchmarks/native/graph-impact-rules-contract.mjs <mana> (mode historique par sous-processus, PAS --batch-diagnostic) : attendu Linux 1 478/1 518 identiques, 40 refus natifs, 0 divergence, 297/297 obligations. Puis, avec MANA_IMPACT_DUMP=<fichier>, produire le dump du candidat et le comparer au dump de 29c2900 (même corpus, binaire 29c2900 déjà qualifié) : node benchmarks/native/graph-impact-diff.mjs <dump-29c2900> <dump-candidat> doit donner 0 perdue, 0 nouveau refus, 0 divergence. Toute divergence est bloquante ; tout refus supplémentaire par rapport à Linux doit être listé (fichier:ligne:colonne).
- graph-impact-scope-contract, graph-impact-composite-contract, graph-impact-result-contract, graph-impact-batch-boundary-contract.
- Graph strict réel, 150 tirages, REFUSED=40 : Angular a7a19c5 graines 11, 7, 99 ; Mana d0f22f8 (arbre ec6df5a) graines 11, 42, 99, 5. Utilise --batch-diagnostic pour les sept tirages (le mode historique a pris près de deux heures), puis le mode CLI ordinaire sur UNE graine Mana (11) comme recoupement. Attendu Mana Linux : 69/56/63/62 identiques, 0/2/2/2 refus supplémentaires, 0 divergence.
- Java : graph-ast-parity et graph-corpora. L'écart « paramètre to » (Lezer le perd, le natif le garde) est une correction de l'oracle documentée dans R6_FINAL_CLAUDE.md §B : classe-le à part, ne le compte ni comme régression ni comme PASS de parité.

3. CORRECTIONS WINDOWS DE f7f7fd2 — DÉJÀ QUALIFIÉES SUR 29c2900, NE PAS RELANCER (code inchangé) ; seulement sur le binaire release de l'étape 5, un passage unique de maven-real (CLI et MCP) et win-shim-parity :
- Maven réel hors ligne, CLI et MCP (mvn.cmd, Java 21, Maven 3.9.9 ; mvnd seulement s'il est installé) : succès, échec Surefire, échec Failsafe ; codes de sortie, preuves, rappel, empreintes des rapports. Le MCP doit lancer mvn.cmd via le plan de shim sans ENOENT, sans shell générique ni double exécution.
- win-shim-parity complet : rapporte les 7 cas exacts de 19ff59d et leur statut actuel (corrigé / persistant), avec le premier écart exact s'il en reste.
- mcp-parity (155 requêtes) et hook-replace-parity (18 cas) : vérifier que les 14 écarts de métadonnées et l'échec Hook Replace étaient bien des faux écarts d'échappement ; sinon, cas minimal.
- zod-mission-parity (imports par URL fichier).
- checkpoint-parity et integration-parity : si EPERM sur la création de symlink, NON EXÉCUTÉ (pas de contournement).

4. PAQUET DEBUG SANS NODE NI PYTHON
- npm run native:package -- <mana> <dossier neuf> ; extraction hors dépôt, PATH sans node ni python.
- SHA-256 du binaire = MANIFEST.json ; smoke ; run, reduce --memory, observe (valide et invalide), recall, result show, context pack, graph index puis map/search/impact, bridge import/export, skills discover/open-local, mcp initialize + tools/list, un hook Claude PostToolUse et un UserPromptSubmit.
- Licence et provenance bpe-openai présentes dans le paquet.
- Benchmark de développement possible avant release : node benchmarks/native/abcd.mjs --rust=<mana.exe extrait> --hybrid=<checkout 987de557 avec dist et .tmp-test compilés> [--rtk=<rtk.exe>] --runs=10 --out=<json> (il ne remplace pas l'étape 6).

5. RELEASE (seulement si C: ≥ 25 Gio)
- npm run native:build (release, remappage des chemins), paquet release, extraction.
- Le build release passe désormais -ffile-prefix-map aux dépendances C (correctif c245fc1 ; avant, les chemins tree-sitter fuyaient). Vérifier que CFLAGS/CXXFLAGS ne contiennent aucun chemin avec espace (avertissement du script).
- Confidentialité : rechercher en UTF-8 et UTF-16LE, dans le mana.exe release extrait, les chemins du profil, du checkout, de CARGO_HOME et de RUSTUP_HOME. Le constat de fuite concernait le debug : ne pas le nier, ne pas supposer le release conforme.
- Smoke et parcours de l'étape 4 sur le paquet release.

6. BENCHMARK A/B/C/D — CONDITIONNEL
Ne le lance que si TOUTES ces conditions sont vraies, sinon écris « benchmark non lancé » avec la condition manquante :
- étapes 1 à 5 vertes (aucune divergence, aucun contrat FAIL hors NON EXÉCUTÉ justifié par une permission) ;
- binaire release qualifié ;
- Bilel a explicitement accepté, par écrit, les refus Graph restants comme refus justifiés pour la clôture (15 synthétiques d'origine et 6 réels, listés dans R6_FINAL_CLAUDE.md).
Bras : A outils natifs sans Mana Gate ; B hybride au tag mana-hybrid-reference (987de557) ; C candidat Rust release ; D RTK 0.49.0 et Context Mode, uniquement sur les périmètres réellement comparables.
Mesurer : latences p50/p95, CPU, mémoire (RSS), taille du paquet, indexation Graph froide et incrémentale, tokens délivrés, rappels de contexte, conservation des informations critiques. Ne pas confondre économies locales de tokens et économies fournisseur (aucune campagne fournisseur sans budget explicite).

LIVRABLE
docs/r2c/R6_QUALIF_WINDOWS_FINAL.md, commit local sans push, avec :
- plateforme, toolchain, SHA testé, espace C: avant et après ;
- tableau de chaque contrat : PASS / FAIL / GAP / NON EXÉCUTÉ, compteurs, durée ;
- Graph : historique, élargi, scope/composite/result/boundary, sept tirages réels (identiques, refus communs, refus supplémentaires, divergences, couverture) ;
- Maven CLI/MCP, les 7 cas win-shim, métadonnées MCP/Hook Replace, Zod, symlinks ;
- paquet debug (et release si construit) : empreintes, smoke, parcours, confidentialité, licences ;
- benchmark ou raison exacte de non-lancement ;
- bilan de conservation (worktrees, caches, reçus) ;
- statut final en une ligne : « R6 qualifié sur Windows » ou la liste exacte des points bloquants.
```
