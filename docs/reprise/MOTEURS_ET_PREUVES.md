# Moteurs et preuves locales

Cette matrice couvre les 9 dépôts du manifeste historique, les 12 dépôts du manifeste de recherche, l’archive Claude Code et le client Gemini installé. La granularité est le mécanisme qu’un client Mana peut effectivement appeler. Les SHA complets et les noms de blobs sont dans `references/upstream/sources.lock.json`, les manifestes des snapshots et `references/upstream/research.lock.json`. Le profil `research` vérifie les empreintes des fichiers présents avant les comparaisons. Les sources de recherche restent hors distribution.

## Décisions et couverture

| Source et révision | Mécanisme de référence | Chemin Mana utilisable | État, preuve et écart |
|---|---|---|---|
| RTK v0.49.0 `b1c0dc00`, TOML `c089965b` | Registre, lexer, filtres, choix du parser, échecs | `native/src/registry.rs`, `filters.rs`, `src/core/execution/registry.ts`, discover | 151 corps, 307 routes et 302 flux protégés dans le banc natif. Combinaisons de shells ambiguës laissées au client. |
| RTK, mêmes révisions | Capture, garde, tee, recall et tracking | `capture.rs`, `stream.rs`, `lifecycle.rs`, `proof.rs`, `reservation.rs`, gain/session/recall | Contrats processus et preuve 64 Mio, reprise concurrente et corruption. Les coûts des appels natifs du client dépendent de ses traces. |
| RTK, mêmes révisions | Git status, diff, log, ls-tree, lecture et recherche | `git_diff.rs`, `explore.rs`, reducers TS | Corpus Git avec modification critique et contexte propre dans le même hunk. Les options de format explicite gardent le rendu natif. Les écarts de latence et de tokens dépendent du parcours. |
| RTK, mêmes révisions | Lanes Maven/Surefire, Liquibase, npm, TypeScript, PostgreSQL | `native/src/maven/`, `liquibase.rs`, `developer.rs`, `postgres.rs` et preuves structurées TS | Banc de 14 Maven, 2 Liquibase et 7 développeur/PostgreSQL. Le rendu Rust utilise des projections XML collectées par le parcours partagé. La qualification d’un Maven entièrement autonome reste ouverte. |
| Headroom `fd5e1f5c` | `adaptive_sizer.compute_optimal_k`, choix d’un nombre de lignes | `context/novelty.ts` | Parité du nombre choisi sur 24 séquences avec le Python épinglé. |
| Headroom, même SHA | `AnchorSelector.adjust_weights_for_query`, diversité, régions | `context/goal-anchors.ts`, `signals.ts`, Adaptive | Adaptation déterministe aux lignes stdout. Couverture des termes, préférence de récence explicite, doublons numériques, provenance des lignes. Deux faits tardifs retrouvés dans le corpus local. Densité d’objets et réglages par type à comparer avec l’amont. |
| SQZ `68cccfba` | Cascade par âge, signatures, déduplication et projection JSON | `native/src/cascade.rs`, `context/raw-delta.ts`, `state/store.ts`, Codec | La CLI distribuée expose la cascade Rust via `mana recall <id> --preview stdout <âge-en-tours>`. L’âge paramètre une nouvelle lecture. Le rappel contrôle d’abord la session et la preuve, conserve stderr et les diagnostics et impute le texte livré aux métriques. Les flux au-delà de 512 Kio renvoient une page et un curseur. Le delta v2 utilise des ancres de lignes uniques et une sous-suite croissante pour conserver les intervalles intérieurs identiques. Les anciens patches v1 restent lisibles. Le nouveau codec conserve les champs métier et les enveloppes. Les projections destructives de l’amont ne remplissent pas le contrat de restitution exacte. Parité sur historiques longs ouverte. |
| Distill `0f2dd0ad` | Troncature UTF-8 et sélection selon l’objectif | `retrieval/page.ts`, `context/excerpt.ts`, `signals.ts` | Pagination et sélection testées. Comparaison avec le sélecteur piloté par modèle en attente d’un budget fournisseur. |
| Graphify `9d5aaf12` | Validation de graphe, extraction SQL/JSON et réutilisation par empreinte | `graph/index.ts`, `validate.ts`, `sql.ts`, `routes.ts` | Index incrémental, imports relatifs, routes Angular/Spring avec confiance, tables, vues et vues matérialisées. Les jointures SQL dynamiques et les routes calculées restent ouvertes. |
| Serena `46f5dca7` | `NamePathMatcher`, suffixe, absolu et indice de surcharge | `graph/name-path.ts`, `graph search "symbol:/Classe/methode[1]"` | 12/12 motifs identiques aux classes Python épinglées sur un corpus de surcharges. Résolution sur les déclarations AST du fichier et leurs lignes. Les références sémantiques TypeScript utilisent `graph/impact.ts`. Un backend LSP Java et la résolution de l’héritage restent ouverts. |
| Aider `5dc9490b` | `RepoMap.get_ranked_tags`, personnalisation, PageRank pondéré et coupe au budget | `graph/map.ts`, CLI map, lookup et Bridge | Trois requêtes de développement sur le projet stock. Les liens inter-fichiers viennent des extracteurs Mana. La parité avec le Repo Map complet d’Aider et le bénéfice sur une mission fournisseur restent à mesurer. |
| ECC `4adeee67` | Identité de session, précompaction, profils Spring et PostgreSQL | `state/hook-session.ts`, ledger, checkpoints, `tools/skills.ts` | Reprise après changement Git et restitution des faits testées. Recherche de compétences par termes de mission pondérés. Le corps d’un skill est chargé sur demande. |
| Context Compress `59fae35a` | `truncateToBytes`, budget de blocs et compression pendant le flux | `retrieval/page.ts`, pack sous budget, `native/src/stream.rs` | 393 pages, 18 configurations sur les mêmes octets. Les 18 reconstructions sont exactes et 352 préfixes coïncident avec la coupe UTF-8 amont. Les autres pages préfèrent une fin de ligne. Budgets d’enveloppes successifs et premier bloc surdimensionné à comparer sur une même API. |
| Context Mode `fed86019` | FTS5, BM25, fusion du rang lexical et de la récence, recherche étagée | `retrieval/search.ts`, `find.ts` et ledger existant | Recherche des preuves par session. Les extraits répétés partagent les places disponibles, les copies encore disponibles servent de repli après expiration. Sur les 50 questions publiées par l’amont, 34 réponses attendues apparaissent dans les cinq premiers résultats par ligne, 45 en passages et 49 avec Context Mode. Les passages et la correction orthographique bornée utilisent le même index. La parité du classement reste ouverte. |
| OpenHands `b9b1aa1e` | `PipelineCondenser.condense`, arrêt sur événement, reprise du contexte | `state/store.ts`, `checkpoint.ts`, `context/pack.ts` et hooks | Le pack privilégie les observations de la mission, conserve le préfixe et rétablit le texte lorsque le rappel devient indisponible. Le chemin sous budget court-circuite les candidats. Checkpoints, générations et invalidation des présentations testés. La sémantique complète de rejeu d’événements d’OpenHands reste partielle. |
| TOON `604e4999` | `extractTabularFields`, `extractKeyedTabularFields`, cellules imbriquées | `context/codec.ts`, `nested-table.ts`, `json-layout.ts` | Tables simples/imbriquées, dictionnaires d’identifiants, tableaux enveloppés et indentation régulière. Décodage byte-identique vérifié pour chaque candidat proposé. Les formats Mana sont versionnés indépendamment du format TOON. |
| MCP Compressor `225a6121` | `startLocalToolBridge`, sélection du schéma selon le besoin | `src/mcp/server.ts`, `context/session-policy.ts`, lookup | Profils de schémas validés sur transport stdio. Le réglage automatique attribue les gains aux commandes MCP dont l’origine est connue. Il impute les lectures et schémas MCP déjà transmis, les rappels CLI identifiés sur ces mêmes preuves, et réserve le coût de la dernière liste exposant mana_run pour la prochaine connexion. Les réglages explicites restent disponibles. Le pont d’exécution générique ferait doublon avec les permissions du client. Bénéfice marginal fournisseur ouvert. |
| OpenAI Codex `40f961b0` | PreCompact, instructions de projet, MCP et usage fournisseur | `integration/activate.ts`, `native-hook.ts`, `metrics/transcript.ts` | Activation réversible et pilote Sol historique. La couverture du shell natif est partielle. |
| Archive Claude Code SHA-256 `aaa725da…60ac4e` | `generatePreview`, décisions de remplacement stables, récupération | `scripts/verify-context-source.mjs`, `context/pack.ts`, `retrieval/page.ts` | Provenance détaillée dans INTEGRATION_MATRIX.md. Contrats testés avec des observations enregistrées. Session fournisseur Claude indisponible sur ce poste. |
| Plugins Claude `e599fbce`, Anthropic Skills `6e83444f` | Commande code-review et profil webapp-testing | `tools/skills.ts`, CLI et lookup | Métadonnées recherchables, chargement explicite. L’import complet du catalogue augmenterait le contexte permanent. |
| Public APIs `8651fc26` | Format des entrées, catégories et vérification de structure | `tools/catalog.ts` | Catalogue local consultable sans appel réseau. Les quotas externes ne sont pas engagés par la recherche. |
| SDK MCP `5ee54ee3` | Tramage et découverte stdio | SDK npm verrouillé, `mcp/server.ts`, `tests/mcp-stdio.test.ts` | Client et serveur testés localement. Le snapshot amont et la version npm du produit ont des rôles et versions distincts. |
| Gemini CLI 0.67.0 | Instructions de projet, serveur stdio, événement PreCompress | `activate gemini`, `--minimal`, `--minimal --mcp`, `deactivate gemini`, doctor | Le client installé détecte le serveur et le désactive dans le projet de recette non approuvé. La configuration et sa restauration sont testées. Le taux d’adoption du modèle et une connexion dans un vrai projet approuvé restent à mesurer. |
| LLMLingua `2c6af3f8` | `PromptCompressor.load_model`, perplexité, budgets locaux | Évalué, moteur prédictif hors parcours par défaut | Le code charge un modèle et un tokenizer supplémentaires. Aucun poids téléchargé. Qualité, RAM, latence et gains impératifs avant toute activation. |
| ACCO `28548757` | `context_audit_report`, empreinte stable aux blancs, identification des instructions permanentes | `mana doctor --context`, `integration/instruction-cost.ts` | Coût o200k par document racine et doublons. Tests CRLF, confidentialité et sortie sans corps. Le chargement effectif dépend du client et de ses réglages. |
| Slimtoken `90c1fa43` | `_try_json`, compress_text, trim des anciennes observations | `context/codec.ts`, stockage partagé et sélection Adaptive | Comparaison directe du corps `_try_json` sur quatre entrées. Le runtime complet avec enveloppes, stockage et récupération reste à comparer. Un second magasin de preuves dupliquerait le stockage Mana. |

## Utilisation

```powershell
node scripts/validate.mjs full
node scripts/validate.mjs research
mana graph index
mana graph map "corriger la disponibilité du stock" 128
mana graph search "symbol:/StockController/availability"
mana doctor --context
mana recall <id> --preview stdout 20
mana context search <id> --passages "cause de la réservation"
mana activate gemini --minimal
mana deactivate gemini
```

Le profil research utilise le cache local vérifié et Python existant. Définir `PYTHON` vers l’exécutable si le lanceur du système ignore l’installation. La carte et la recherche restent limitées au vocabulaire des symboles et chemins disponibles. `mana activate gemini --minimal --mcp` ajoute au projet le profil MCP de recherche ainsi que le hook consultatif de précompaction. Le client conserve la décision de confiance. Voir les [paramètres de Gemini](https://geminicli.com/docs/reference/configuration/) et le [contrat des hooks](https://geminicli.com/docs/hooks/reference/).

## Lecture des mesures

`benchmarks/mission-engines.mjs` compte le corps transmis avec o200k_base, vérifie le décodage et publie les empreintes des entrées synthétiques. Le projet stock et ses trois requêtes sont un corpus de développement. Une suite de tâches indépendante, des essais de résolution appariés et des traces fournisseur seront nécessaires pour établir un gain global. Les coûts d’enveloppes et de rappel doivent être mesurés dans les parcours complets.

### Résultats Windows du 4 décembre

Les trois échecs métier du projet stock ont été reproduits hors ligne avec le cache Maven et les dépendances Angular existants. Chaque cellule ci-dessous a exécuté le contrôle réel et préservé les diagnostics attendus et le code 1. Les nombres sont les tokens du texte des commandes, pour une exécution par cellule.

| Contrôle | Natif | RTK | Reduce TS | Adaptive TS |
|---|---:|---:|---:|---:|
| Spring/Surefire | 1 810 | 723 | 811 | 237 |
| Angular | 221 | 205 | 244 | 221 |
| SQL/PostgreSQL embarqué | 594 | 594 | 609 | 594 |

La carte classe le bon fichier en tête sur trois requêtes du corpus stock avec 59 à 63 tokens. Les deux ancres pertinentes tardives coûtent 24 tokens, contre 23 pour les trois premières lignes du contrôle. Le delta vérifié de deux modifications éloignées coûte 113 tokens contre 1 399 pour le flux complet. Sur le document indenté, la représentation réversible coûte 1 233 tokens, le réducteur de corps Slimtoken 2 550 et le brut 3 753. Chaque entrée, résultat et périmètre de comptage figure dans le [rapport local](../../benchmarks/reports/local-engine-contracts.json).

## Recherche dans une preuve connue

Les 50 questions et les 10 sources proviennent du corpus figé de Context Mode. Chaque moteur reçoit les mêmes documents expurgés et l’identifiant de la source. La réponse doit apparaître dans un extrait affiché. La comparaison directe exécute le découpage, l’indexation et la recherche du code amont épinglé. Les mesures de ce corpus ont servi à ajuster les passages. Une confirmation sur des missions inédites reste nécessaire.

| Mode | Réponses dans les cinq premiers résultats | Rang réciproque moyen à dix | Tokens des objets de résultat, limite de dix | Tokens des échanges MCP Mana, limite de six |
|---|---:|---:|---:|---:|
| Context Mode | 49/50 | 0,845 | 68 374 | Hors mesure |
| Mana par ligne, réglage par défaut | 34/50 | 0,573 | 19 496 | 17 792 |
| Mana par passages | 45/50 | 0,764 | 34 986 | 29 836 |
| Mana automatique, expérimental | 36/50 | 0,622 | 17 794 | 17 797 |

Le mode automatique fournit jusqu’à trois passages pour les questions reconnues. Les mots techniques contenant des chiffres ou un souligné gardent leur orthographe. La mesure MCP inclut une découverte de schéma à 146 tokens et 50 appels sur le transport stdio, après négociation. Les résultats par requête et les périmètres figurent dans le [rapport reproductible](../../benchmarks/reports/local-retrieval-heldout.json).
