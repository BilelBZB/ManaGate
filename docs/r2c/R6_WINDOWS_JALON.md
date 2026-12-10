# R6 — Jalon de recette Windows

## Jalon du 8 décembre 2026

**Verdict Windows x64.** R6 reste un candidat hybride. La résolution typée des propriétés TypeScript, la parité complète du graphe Mana Gate, la bascule coordonnée du stockage et les derniers replis Node conditionnent la livraison autonome.

- **L1 à L4.** Les contrats antérieurs restent dans leurs reçus. Le contrôle `run-parity` rejoué après le travail Graph donne 24 scénarios, 130 étapes, 128 étapes attendues natives et zéro écart. La batterie couvre notamment le traitement des octets invalides par remplacement U+FFFD. Reçu `.tmp-dist/run-parity-20261208-010152.log`.
- **L5.** Bridge, Skills et Retrieval conservent leurs sous-périmètres déjà testés. La qualification des styles YAML et des chemins d'erreur historiques reste partielle.
- **L6.** Les profils developer, context, full et auto passent 52 cas sans Node sur le PATH. Le rendu optionnel du CLI passe cinq cas npm, ng, tsc et psql, donne le même résultat que le protocole renderer historique et exécute la commande une seule fois. Le renderer Maven optionnel et son raccordement MCP restent hybrides. Reçu `.tmp-dist/r6-graph-ast-and-mcp.log`.
- **L7.** `MANA_EXPERIMENTAL_GRAPH_IMPACT=1` ouvre la voie lexicale Oxc, séparément de l'indexeur expérimental. Les identités suivent les portées et les imports/réexportations relatifs explicites. Le retrait de cette option rétablit le service TypeScript. Sur six symboles d'Angular RealWorld et de Mana Gate, les 45 références concordent, positions, état écriture et tests compris. Le cas typé `ArticlesService.get` reçoit cinq références dans TypeScript et un refus explicite dans Rust. Reçus `.tmp-dist/graph-corpora-v2-20261208-010133.json` et `.tmp-dist/graph-angular-typed-member.log`.
- **L8.** Les clients réels Codex 0.174.0 et Claude Code 2.1.336 ont été vérifiés avec des profils isolés. Les deux configurations projet sont présentes. Codex rapporte un projet non approuvé et Claude Code une approbation MCP en attente. L'inventaire direct du serveur de recette annonce `mana_lookup`. L'annonce dans les clients et l'utilisation en session restent non vérifiées. Aucun hook facultatif installé, aucune session fournisseur. Reçu `.tmp-dist/doctor-installed-M9lQ74/report.json`. Le stockage V2 reste un prototype sur copie.

Les graphes complets Java et Angular concordent. Les 199 fichiers de Mana Gate sont indexés à froid sans Node, mais le graphe complet diffère. Les écarts restent concentrés sur les fixtures Java déjà recensées. `query`, `search`, `map` et `select` ont donné la même réponse sur les trois requêtes. `validate` rapporte des tailles différentes sur Mana Gate. `impact` ne traite que les sources TypeScript dans les deux implémentations. L'index AST de petite fixture garde son résultat vert.

Dépendances ajoutées pour ce lot : `oxc_semantic` et `oxc_ast_visit` 0.159.0 (MIT), `self_cell` 1.3.0 (Apache-2.0 ou GPL-2.0-only selon son manifeste). `oxc_syntax` 0.159.0 (MIT) était déjà verrouillée et devient directe. Cargo.lock contient les checksums du registre. Le cache partagé existant a servi aux compilations verrouillées suivantes.

**Recette.** Build debug prebuilt, `cargo check` par défaut avec le verrou et 68 tests Rust verts. `full --debug-only` à `4eaa835` échoue au test P3 `owner job drains the whole synthetic cell`. La reproduction isolée confirme que la politique d'exécution PowerShell refuse `OwnerCell.ps1` avant tout processus de cellule. Le reçu rouge `.mana-validation/2026-12-08T00-58-05.168Z-7040/report.json` et le diagnostic `.tmp-dist/p3-job-diagnostic-20261208-010104.json` sont conservés. Une tentative de `fast --debug-only` est rejetée par le parseur du banc, ce profil ayant uniquement une route avec build release. Aucun réglage de sécurité modifié.

Les avertissements observés dans les sorties locales comprennent l'import Rust réservé à Unix et la mutabilité inutile sur Windows, tous deux corrigés. Le message Cargo sur la canonicalisation du dossier parent et l'étiquette PowerShell `NativeCommandError` qui encapsule son stderr n'ont pas fait échouer Cargo. La validation P3 ci-dessus est un refus distinct.

**Ressources.** Travail dans le worktree R6 existant, cible Cargo GNU et dépendances partagées. Environ 28,84 Gio au début et 25,44 Gio au dernier relevé. Aucun build release sur ce jalon. L'archive autonome et les mesures A/B/C/D attendent un candidat sans dépendance d'exécution à Node.

La branche `codex/r6-rust-only-final` reprend `83fb4e1da247f826860d6c0f62a91182638eb540`. Ce jalon est une recette de développement. La livraison Rust-only et le comparatif final A/B/C/D restent ouverts.

## Résultats Windows x64

| Lot | Périmètre exercé | Résultat et limites |
|---|---|---|
| L1 | Verrous de fichiers et état de session historiques | Tests Rust du profil `fast` verts. La qualification des bases précédentes reste la référence pour la contention mixte. |
| L2 | `run-parity`, y compris les octets UTF-8 invalides | 24 scénarios, 130 étapes, 128 étapes natives, 0 écart. |
| L3 | Livraison et preuves du parcours Run | Comparées dans `run-parity`. L'ensemble des contrats L3 n'a pas été rejoué pour ce jalon. |
| L4 | Intégration de projet et reçus | `activation-native-contract`, 50 contrôles sur 12 profils, 0 écart. |
| L5 | Bridge, Skills et schéma YAML Core | Bridge 143/143 natifs, 0 écart. Skills 142 cas, 127 natifs, 0 écart. Les deux contrats exercent des secrets synthétiques. Alias refusés au niveau des événements syntaxiques. Le corpus ne couvre pas toutes les productions YAML ni toutes les chaînes multilignes possibles. |
| L6 | MCP, schémas et réponses de lookup | `mcp-context-parity`, 52 requêtes sur 4 profils sans Node sur le PATH, 0 écart. La sonde reprend la clé de session persistée par l'oracle. |
| L7 | Graph, cache et AST | Cœur Graph 819 cas, 0 écart. Extraction à froid, réindexage et conservation de l'index en cas d'erreur, 3 fichiers comparés, 0 écart, et extraction JavaScript testée sans Node sur le PATH. L'extracteur AST utilise le cache existant sous `MANA_EXPERIMENTAL_GRAPH_AST=1`. Il reste expérimental. |
| L8 | Diagnostic local et verrou OS | FTS5 SQLite 3.54.1 testé en mémoire. 5 commandes du contrat doctor avec clients factices, 0 écart. Le profilage JSONL de Run et MCP reste natif, avec 4 contrôles et deux reçus synthétiques. Verrou OS sur magasin synthétique, 960/960 incréments, contention et libération au décès vérifiées. |

Les contrats sont disponibles dans `benchmarks/native/`. Les reçus Windows restent dans `.mana-validation/`, notamment `2026-12-07T22-38-25.532Z-37432/report.json` et `2026-12-07T22-56-31.400Z-35632/report.json` pour `fast`. Ils identifient les SHA de départ et les arbres de travail au moment des essais. Le premier reçu rouge Graph est conservé dans `r6-graph-ast-parity.log` et le premier arrêt du banc MCP dans `r6-bootstrap-mcp-context-parity.log`.

## Compilation Windows et provenance

Les contrôles Cargo et les contrats sont exécutés hors ligne après chargement du cache. Les profils prebuilt et par défaut compilent. Le poste utilise Rust GNU portable, Node 22.21.1 pour la recette et un compilateur C Zig 0.15.2 pour SQLite embarqué et les grammaires Tree-sitter. Une toolchain MSVC avec compilateur C local convient à une qualification séparée. Zig reste un outil de compilation local. Son archive Windows x64 vérifiée porte l'empreinte `3a0ed1e8799a2f8ce2a6e6290a9ff22e6906f8227865911fb7ddedc3cc14cb0c`. [Manifeste officiel Zig](https://ziglang.org/download/index.json)

Sur GNU, exporter dans le shell local les chemins physiques du cache et de la toolchain selon [validation-locale.md](../validation-locale.md). En l'absence de GCC complet, utiliser un compilateur C portable validé. Pour la recette de ce jalon, `CC_x86_64_pc_windows_gnu="<zig.exe> cc -target x86_64-windows-gnu"`, `AR_x86_64_pc_windows_gnu="<zig.exe> ar"`, `CRATE_CC_NO_DEFAULTS=1`, `CFLAGS_x86_64_pc_windows_gnu=-O2`. Depuis R6 final, `scripts/local-validation-env.mjs` (`zigCEnvironment`) pose ces variables lui-même quand `zig.exe` est dans le `PATH` ou désigné par `MANA_ZIG` : triplet Zig `x86_64-windows-gnu`, `CRATE_CC_NO_DEFAULTS=1`, et `-O2 -fno-sanitize=all` (sans ce drapeau, Zig compile en Debug avec UBSan, dont le runtime manque à l'éditeur de liens Rust GNU : échec constaté par Codex sur 8aea58f). Les valeurs déjà posées par l'utilisateur sont conservées ; un chemin Zig contenant une espace est signalé et ignoré, car le crate `cc` découpe `CC` sur les espaces. Exécuter `node scripts/validate.mjs fast` pour régénérer la politique de masquage et tester.

Tree-sitter 0.26.9 et les grammaires TypeScript 0.23.2, JavaScript 0.25.0 et Java 0.23.5 proviennent de crates.io, sous licence MIT. Les versions et empreintes de ces quatre crates ainsi que celles de `tree-sitter-language` et `streaming-iterator` figurent dans `native/Cargo.lock`. Les notices doivent figurer dans le futur paquet autonome.

Le profil `tokenizers` est vert sur 13 entrées communes. Les p50 froid / chaud de l'échantillon local sont de 652,63 / 0,634 ms pour TypeScript, 349,43 / 31,445 ms pour tiktoken et 209,51 / 0,457 ms pour prebuilt. L'absence de GNU time laisse CPU et RSS indisponibles. Le profil de corpus ne traite pas la divergence BOM signalée dans l'ancien code. Reçu local `.mana-validation/2026-12-07T23-00-16.090Z-33352/tokenizer-comparison.json`.

Le binaire seul a reproduit la sortie d'aide et le code 2 sur les trois formes sans interface interactive, avec Node absent de son PATH. Ce contrôle couvre l'aide et l'indexation sur la fixture AST. Une preuve pour l'installation entière reste à produire.

## Compléments de qualification

### BOM et comptage

Le corpus standard `tokenizers` de 13 entrées ne contenait pas de BOM. Le contrat `bom-tokenizer-contract.mjs` ajoute 14 variantes de U+FEFF et U+0085, dont des fichiers commençant par les octets `ef bb bf`. Face à `gpt-tokenizer`, les encodeurs bruts prebuilt et tiktoken divergeaient chacun sur 11 cas. Le BOM isolé vaut 2 tokens côté TypeScript et 1 pour les deux encodeurs bruts. Le correctif borne le comptage compatible de `doctor --context` et ramène ses écarts à 0/14 sans Node sur le PATH. Les deux encodeurs bruts conservent leurs résultats. Les chemins BOM des autres commandes restent à examiner.

### Graph sur des projets

Le banc `graph-corpora-parity.mjs` compare le graphe assemblé complet et les sorties de `search`, `map`, `select` et `impact`. Il conserve les codes de retour et les empreintes des sorties. Les trois sources sont les fixtures Java Stock et Graph, Angular RealWorld à `a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c`, et l'export source de Mana Gate à `d0f22f8ee40767aeca27905367391ecfecaef6dd`. Angular est utilisé localement comme source MIT, sans installation ni exécution. Le SHA-256 du fichier de licence récupéré est `74d59f56fbea5a0789f418f13cd752accad646ebf206cb261dff98bb44820609`. [Dépôt Angular RealWorld à la révision mesurée](https://github.com/realworld-apps/angular-realworld-example-app/tree/a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c)

Tree-sitter a échoué sur une déclaration TypeScript à import de type. Oxc 0.159.0 prend en charge ce cas dans le même index expérimental, après validation syntaxique. Les quatre crates directes Oxc sont sous licence MIT, verrouillées avec leurs checksums dans `native/Cargo.lock`. Elles exigent Rust 1.98 pour la compilation. Le chemin froid est maintenant praticable sur Mana Gate. La voie expérimentale choisit le périmètre historique par défaut. `MANA_EXPERIMENTAL_GRAPH_JS=1` étend ce périmètre aux sources JavaScript lorsque l'indexation AST expérimentale est activée.

| Corpus commun | Fichiers natif/oracle | Nœuds natif/oracle | Arêtes natif/oracle | Commandes |
|---|---:|---:|---:|---|
| Fixtures Java | 6/6 | 86/86 identiques | 115/115 identiques | `search`, `map`, `select` identiques. `impact` échoue des deux côtés pour une entrée Java, avec des diagnostics différents. |
| Angular RealWorld | 45/45 | 1 670/1 670 identiques | 1 696/1 696 identiques | `search`, `map`, `select` identiques. `impact` réussit avec l'oracle TypeScript. |
| Mana Gate | 199/199 | 10 746/10 744, dont 9 objets natifs et 7 objets oracle sans équivalent exact | 11 170/11 168, dont 12 objets natifs et 10 objets oracle sans équivalent exact | `search`, `map`, `select` identiques. `impact` réussit avec l'oracle TypeScript. |

La comparaison complète reste rouge à cause des écarts structurels et de `impact`. Sur Mana Gate, les écarts résiduels du graphe concernent des fixtures Java, notamment le paramètre `to` et le marqueur `incomplete` de l'oracle Lezer. Les reçus locaux `r6-graph-common-scope.log` et `r6-latest-debug-and-corpora.log` préservent les exemples et les sorties. À part, le test JavaScript vérifie l'indexation des sources JS sans élargir le périmètre commun de la comparaison.

Windows `full --debug-only` est vert à `445af248b50c7861289d1d0ad99e4cb076c3d1ae`, arbre propre. Node compte 211 tests réussis, un ignoré et zéro échec. Les reçus figurent dans `.mana-validation/2026-12-07T23-41-15.968Z-41844/`. Ce profil couvre les sources, les tests unitaires et les fixtures. Il ne qualifie pas une archive ni l'ensemble des contrats processus.


### Stockage V2

Le protocole et le reçu sont décrits dans [Stockage V2 sur copie](STOCKAGE_V2_PROTOCOLE.md). L'activation par défaut et la migration du magasin réel restent exclues de ce jalon.


## Travail restant et retour arrière

- Graph. Étendre le corpus Java et TypeScript, les surcharges, scopes, routes et références. La résolution typée de `graph impact` appelle encore la référence TypeScript. Les résultats du petit corpus AST et les 819 cas du cœur couvrent deux niveaux distincts.
- Stockage. Le verrou PID historique reste le protocole unique du magasin réel. Le prototype OS est qualifié sur une fixture séparée. La bascule doit choisir un espace V2 séparé, refuser les écritures concurrentes de l'ancien binaire et garder le magasin V1 pour retour arrière. Aucune migration réelle de données n'a été effectuée.
- Runtime. Les replis CLI/Hook vers `dist/cli/index.js`, le profilage des hooks, les variantes de rendu, la parité BOM et les erreurs de routes non portées restent à traiter. Les sondes de reconnaissance testées sont locales et synthétiques. La reconnaissance de sessions réelles demeure non mesurée.
- Distribution. Garder l'alpha hybride de référence pendant la recette. Pour revenir au chemin Graph historique, retirer `MANA_EXPERIMENTAL_GRAPH_AST` et réindexer avec la référence. L'empreinte d'extracteur force le recalcul. L'archive Windows native extraite et le benchmark final sont réservés au candidat autonome.
