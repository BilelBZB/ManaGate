# Intégrations vérifiables

Pour le jalon suivant le commit `61084e2`, consulter la [matrice de parité par mécanisme et par corpus](PARITE_ALPHA.md). Les lignes ci-dessous retracent les intégrations initiales.

Les SHA complets et les tailles des blobs sont dans `references/upstream/snapshots/<source>/.mana-import-manifest.json`. Les neuf révisions figurent dans `references/upstream/sources.lock.json`. La commande `npm run upstream:verify` vérifie les empreintes des copies locales.

| Source | Fichiers sélectionnés | Usage dans Mana | Vérification et limite |
|---|---|---|---|
| RTK | Filtres Liquibase et Spring Boot, parseurs TypeScript, Angular, Git, npm, conteneurs et psql, trois fixtures tsc | Le filtre Liquibase traite les deux flux. Les trois formes de diagnostics tsc sont adaptées dans `src/reducers/developer-tools.ts`. Git porcelain v1 NUL conserve les chemins source et destination. | Tests CLI Liquibase, fixture tsc amont et fixtures par outil. npm, Docker et PostgreSQL replient les répétitions exactes. Leurs parseurs Rust restent des références. |
| Graphify | Validateur, extracteurs SQL et JSON config | Validation et interrogation du format Graphify. L’index extrait Java avec Lezer, TS avec le compilateur TypeScript et les déclarations de tables PostgreSQL avec une adaptation de la règle SQL Graphify. Les imports TS relatifs pointent vers des fichiers candidats avec une confiance explicite. | Tests d’invalidation, déclarations SQL dans des commentaires et corps de routines. La résolution interlangage et l’analyse SQL au-delà des déclarations de tables restent ouvertes. |
| ECC | Identité de hook, pre-compact, profils Spring Boot TDD et PostgreSQL | Identité de session locale, lecture sélective des profils, checkpoint déterministe dans le registre existant | Tests de reprise, branche, modification et mises à jour concurrentes. Le hook amont impliquant un LLM reste une référence. |
| Distill | `distill-tools/src/util/truncate.rs` | Référence sur la préservation des caractères Unicode | Test de pagination UTF-8. Aucun moteur Distill n’est lancé. |
| Codex | Schéma PreCompact et notices | Référence pour les champs des hooks. Le client et ses mesures font l’objet d’un essai séparé | Aucun hook installé. |
| Plugins Claude officiels | Commande code-review, manifeste, notice | Profil accessible via `mana skills show code-review` | Chargement local sur demande. Les commandes du profil restent du texte. |
| Anthropic Skills | Profil webapp-testing, exemple de collecte de logs, notice | Profil accessible via `mana skills show webapp-testing` | L’exemple Python reste une référence. |
| Public APIs | README complet, format, validateur de liens et test amont | Catalogue consulté sans réseau par `mana tools search` | Les lignes non conformes sont comptées dans la réponse. |
| SDK MCP | Tests amont de tramage stdio et notice | SDK npm verrouillé au runtime, serveur stdio commun | Les snapshots de tests amont ne sont pas exécutés automatiquement. |
| Archive Claude Code fournie | `src/utils/toolResultStorage.ts`, fonctions `generatePreview`, `createContentReplacementState`, `partitionByPriorDecision` et `selectFreshToReplace` | Réutilisation des quatre déclarations et de trois types vérifiés par empreinte. Choix stables lors de la recomposition du contexte. Préférence pour une coupure sur fin de ligne après la moitié du budget, adaptée dans `src/core/retrieval/page.ts` avec offsets en octets, continuité UTF-8 et récupération exacte par flux | SHA-256 du ZIP `aaa725da716847cad921237000626aa6e565457ec793f59aab2f11ec1160ac4e`. Test de reconstruction complète. |

Le cache Git amont sert uniquement au développement. Les copies sources et les profils ne sont jamais exécutés lors de l’installation.
