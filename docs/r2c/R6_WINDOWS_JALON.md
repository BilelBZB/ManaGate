# R6 — Jalon de recette Windows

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

Sur GNU, exporter dans le shell local les chemins physiques du cache et de la toolchain selon [validation-locale.md](../validation-locale.md). En l'absence de GCC complet, utiliser un compilateur C portable validé. Pour la recette de ce jalon, `CC_x86_64_pc_windows_gnu="<zig.exe> cc -target x86_64-windows-gnu"`, `AR_x86_64_pc_windows_gnu="<zig.exe> ar"`, `CRATE_CC_NO_DEFAULTS=1`, `CFLAGS_x86_64_pc_windows_gnu=-O2`. Exécuter `node scripts/validate.mjs fast` pour régénérer la politique de masquage et tester.

Tree-sitter 0.26.9 et les grammaires TypeScript 0.23.2, JavaScript 0.25.0 et Java 0.23.5 proviennent de crates.io, sous licence MIT. Les versions et empreintes de ces quatre crates ainsi que celles de `tree-sitter-language` et `streaming-iterator` figurent dans `native/Cargo.lock`. Les notices doivent figurer dans le futur paquet autonome.

Le profil `tokenizers` est vert sur 13 entrées communes. Les p50 froid / chaud de l'échantillon local sont de 652,63 / 0,634 ms pour TypeScript, 349,43 / 31,445 ms pour tiktoken et 209,51 / 0,457 ms pour prebuilt. L'absence de GNU time laisse CPU et RSS indisponibles. Le profil de corpus ne traite pas la divergence BOM signalée dans l'ancien code. Reçu local `.mana-validation/2026-12-07T23-00-16.090Z-33352/tokenizer-comparison.json`.

Le binaire seul a reproduit la sortie d'aide et le code 2 sur les trois formes sans interface interactive, avec Node absent de son PATH. Ce contrôle couvre l'aide et l'indexation sur la fixture AST. Une preuve pour l'installation entière reste à produire.

## Travail restant et retour arrière

- Graph. Étendre le corpus Java et TypeScript, les surcharges, scopes, routes et références. La résolution typée de `graph impact` appelle encore la référence TypeScript. Les résultats du petit corpus AST et les 819 cas du cœur couvrent deux niveaux distincts.
- Stockage. Le verrou PID historique reste le protocole unique du magasin réel. Le prototype OS est qualifié sur une fixture séparée. La bascule doit choisir un espace V2 séparé, refuser les écritures concurrentes de l'ancien binaire et garder le magasin V1 pour retour arrière. Aucune migration réelle de données n'a été effectuée.
- Runtime. Les replis CLI/Hook vers `dist/cli/index.js`, le profilage des hooks, les variantes de rendu, la parité BOM et les erreurs de routes non portées restent à traiter. Les sondes de reconnaissance testées sont locales et synthétiques. La reconnaissance de sessions réelles demeure non mesurée.
- Distribution. Garder l'alpha hybride de référence pendant la recette. Pour revenir au chemin Graph historique, retirer `MANA_EXPERIMENTAL_GRAPH_AST` et réindexer avec la référence. L'empreinte d'extracteur force le recalcul. L'archive Windows native extraite et le benchmark final sont réservés au candidat autonome.
