# Moteurs et preuves locales

Cette matrice couvre les 9 dépôts du manifeste historique, les 12 dépôts du manifeste de recherche, l’archive Claude Code et le client Gemini installé. La granularité est le mécanisme qu’un client Mana peut effectivement appeler. Les SHA complets et les noms de blobs sont dans `references/upstream/sources.lock.json`, les manifestes des snapshots et `references/upstream/research.lock.json`. Le profil `research` vérifie les empreintes des fichiers présents avant les comparaisons. Les sources de recherche restent hors distribution.

## Décisions et couverture

| Source et révision | Mécanisme de référence | Chemin Mana utilisable | État, preuve et écart |
|---|---|---|---|
| RTK v0.49.0 `b1c0dc00`, TOML `c089965b` | Registre, lexer, filtres, choix du parser, échecs | `native/src/registry.rs`, `filters.rs`, `src/core/execution/registry.ts`, discover | 151 corps, 307 routes et 302 flux protégés dans le banc natif. Combinaisons de shells ambiguës laissées au client. |
| RTK, mêmes révisions | Capture, garde, tee, recall et tracking | `capture.rs`, `stream.rs`, `lifecycle.rs`, `proof.rs`, `reservation.rs`, gain/session/recall | Contrats processus et preuve 64 Mio, reprise concurrente et corruption. Les coûts des appels natifs du client dépendent de ses traces. **Drainage d’un descendant qui a hérité des tubes** : attente = la grâce `MANA_NATIVE_DRAIN_MS` (2 000 ms par défaut), arrêt de l’arbre et vidage des tubes = 11 à 65 ms mesurés, soit 2 027 ms pour une borne de 2 500 ms. **Cette borne est conditionnelle** : elle ne tient que si l’arrêt atteint l’arbre. Sous Windows le Job Object posé par `spawn` refuse `CREATE_BREAKAWAY_FROM_JOB` (`ERROR_ACCESS_DENIED`), vérifié par la sonde `escape` du contrat, donc un descendant ne peut pas s’échapper par cette voie ; sous Unix `setsid` détache bien, et le plafond réel redevient l’échéance de capture. Reproduction : `node benchmarks/native/drain-phases.mjs <lab>`. |
| RTK, mêmes révisions | Git status, diff, log, ls-tree, lecture et recherche | `git_diff.rs`, `explore.rs`, reducers TS | Corpus Git avec modification critique et contexte propre dans le même hunk. Les options de format explicite gardent le rendu natif. Les écarts de latence et de tokens dépendent du parcours. |
| RTK, mêmes révisions | Lanes Maven/Surefire, Liquibase, npm, TypeScript, PostgreSQL | `native/src/maven/`, `liquibase.rs`, `developer.rs`, `postgres.rs` et preuves structurées TS | Banc de 14 Maven, 2 Liquibase et 7 développeur/PostgreSQL. Le rendu Rust utilise des projections XML collectées par le parcours partagé. La qualification d’un Maven entièrement autonome reste ouverte. |
| Headroom `fd5e1f5c` | `adaptive_sizer.compute_optimal_k`, choix d’un nombre de lignes | `context/novelty.ts` | Parité du nombre choisi sur 24 séquences avec le Python épinglé. |
| Headroom, même SHA | `cross_turn_dedup.dedup_blocks`, `_longest_match`, `_num_and_key`, `_pointer` | `context/span-dedup.ts`, mode de livraison `spans` de `context/delivery.ts` | Parité **octet par octet** avec le Python épinglé sur la séquence enregistrée `tests/fixtures/span-dedup/b1..b6` : 4 spans, 398 lignes, 3 362 tokens contre 7 409 bruts, soit −54,6 % au tokenizer local. Préfixe monotone vérifié sur chaque préfixe. Mana ne pointe que vers une observation livrée en mode `full` et exige 15 % de gain. Une plage contenant un diagnostic ne devient une référence que si elle a déjà été livrée **à l’identique** dans la même génération, ce que `longestMatch` garantit par construction — un diagnostic nouveau ou modifié casse l’appariement et reste en clair — et le marqueur indique alors combien de diagnostics il remplace ; une plage dont les numéros de ligne ont bougé est refusée, car `mana recall --lines` adresse un diagnostic par coordonnée. Avec cette règle, la séquence livre **3 374 tokens, soit −54,5 %**, les 12 tokens d’écart avec le mécanisme nu étant le coût des mentions « N diagnostics ». Le delta d’octets n’est plus livré ; il reste un format de rappel. **De bout en bout**, par la vraie CLI et le vrai serveur MCP sur une séquence équivalente autorisée par l’allow-list MCP (`benchmarks/span-dedup-e3-endtoend.mjs`, six observations Git, témoin chargé des deux flux) : texte livré **−46,0 %** en CLI et **−46,1 %** en MCP, les répétitions passant de 1 024 à 46 et de 1 942 à 50 tokens. Mais **enveloppes et rappels compris, au pire des cas où le modèle relit chaque référence, le gain net tombe à −9,1 % en CLI et −4,4 % en MCP** (389 tokens de liste d’outils lue une fois par connexion, 2 966 tokens de rappel pour 2 références). La séquence enregistrée elle-même ne passe pas par MCP : ses commandes (`cat`, `sed`, `git diff --no-index`) ne sont pas dans l’allow-list, qui n’a pas été élargie. Parité sur des historiques longs et bénéfice fournisseur ouverts. Reproduction : `node benchmarks/span-dedup-e3.mjs`. |
| Headroom, même SHA | `AnchorSelector.adjust_weights_for_query`, diversité, régions | `context/goal-anchors.ts`, `signals.ts`, Adaptive | Adaptation déterministe aux lignes stdout. Couverture des termes, préférence de récence explicite, doublons numériques, provenance des lignes. Deux faits tardifs retrouvés dans le corpus local. Densité d’objets et réglages par type à comparer avec l’amont. |
| SQZ `68cccfba` | Cascade par âge, signatures, déduplication et projection JSON | `native/src/cascade.rs`, `context/raw-delta.ts`, `state/store.ts`, Codec | La CLI distribuée expose la cascade Rust via `mana recall <id> --preview stdout <âge-en-tours>`. L’âge paramètre une nouvelle lecture. Le rappel contrôle d’abord la session et la preuve, conserve stderr et les diagnostics et impute le texte livré aux métriques. Les flux au-delà de 512 Kio renvoient une page et un curseur. Le delta v2 utilise des ancres de lignes uniques et une sous-suite croissante pour conserver les intervalles intérieurs identiques. Les anciens patches v1 restent lisibles. Le nouveau codec conserve les champs métier et les enveloppes. Les projections destructives de l’amont ne remplissent pas le contrat de restitution exacte. Parité sur historiques longs ouverte. |
| Distill `0f2dd0ad` | Troncature UTF-8 et sélection selon l’objectif | `retrieval/page.ts`, `context/excerpt.ts`, `signals.ts` | Pagination et sélection testées. Comparaison avec le sélecteur piloté par modèle en attente d’un budget fournisseur. |
| Graphify `9d5aaf12` | Validation de graphe, extraction SQL/JSON et réutilisation par empreinte | `graph/index.ts`, `validate.ts`, `sql.ts`, `routes.ts` | Index incrémental, imports relatifs, routes Angular/Spring avec confiance, tables, vues et vues matérialisées. Les jointures SQL dynamiques et les routes calculées restent ouvertes. |
| Serena `46f5dca7` | `NamePathMatcher`, suffixe, absolu et indice de surcharge | `graph/name-path.ts`, `graph search "symbol:/Classe/methode[1]"` | 12/12 motifs identiques aux classes Python épinglées sur un corpus de surcharges. Résolution sur les déclarations AST du fichier et leurs lignes. Les références sémantiques TypeScript utilisent `graph/impact.ts`. Un backend LSP Java et la résolution de l’héritage restent ouverts. |
| Aider `5dc9490b` | `RepoMap.get_ranked_tags`, personnalisation, PageRank pondéré et coupe au budget | `graph/map.ts`, CLI map, lookup et Bridge | Trois requêtes de développement sur le projet stock. Les liens inter-fichiers viennent des extracteurs Mana. La parité avec le Repo Map complet d’Aider et le bénéfice sur une mission fournisseur restent à mesurer. |
| ECC `4adeee67` | Identité de session, précompaction, profils Spring et PostgreSQL | `state/hook-session.ts`, ledger, checkpoints, `tools/skills.ts` | Reprise après changement Git et restitution des faits testées. Recherche de compétences par termes de mission pondérés. Le corps d’un skill est chargé sur demande. |
| ECC, même SHA, et Context Mode `fed86019` (idées seulement, ELv2) | Rappel poussé après une compaction, au lieu d’attendre une question | `context/resume-pack.ts`, `SessionStart(compact\|resume)` et `UserPromptSubmit` de `native-hook.ts` | Le pack de reprise reformule le ledger existant : objectif, branche et commit du checkpoint, fichiers nommés, dernier build, poignées de preuves encore sur disque, commande de rappel. Il ne lit aucun fichier du projet et ne lance aucun processus. Corps du hook à chaud, p95 sur 40 appels : **15 ms** pour `SessionStart(compact)` et **67 ms** pour `UserPromptSubmit` ; 187 ms quand le pack appelait encore `git rev-parse`, d’où la suppression de cet appel. Invocation complète `mana hook`, démarrage de Node compris, p95 sur 15 appels : **333 ms** pour `SessionStart`, soit le plancher de démarrage mesuré à 335 ms, et **567 ms** pour `UserPromptSubmit`, dont environ 210 ms de recherche lexicale. Le budget de 150 ms est donc tenu par le corps du hook, pas par un processus froid : c’est une propriété de `mana hook` lui-même, partagée avec `PreCompact` et `PostToolUse`. Budget de tokens tenu : 127 mesurés pour ≤ 600 en reprise, ≤ 300 pour le prompt. Un prompt n’obtient des extraits que si l’un de ses mots d’au moins cinq caractères apparaît vraiment dans une preuve de la session. Aucun code de Context Mode n’est repris. |
| Context Compress `59fae35a` | `truncateToBytes`, budget de blocs et compression pendant le flux | `retrieval/page.ts`, pack sous budget, `native/src/stream.rs` | 393 pages, 18 configurations sur les mêmes octets. Les 18 reconstructions sont exactes et 352 préfixes coïncident avec la coupe UTF-8 amont. Les autres pages préfèrent une fin de ligne. Budgets d’enveloppes successifs et premier bloc surdimensionné à comparer sur une même API. |
| Context Mode `fed86019` | FTS5, BM25, fusion du rang lexical et de la récence, recherche étagée | `retrieval/search.ts`, `find.ts` et ledger existant | Recherche des preuves par session. Les extraits répétés partagent les places disponibles, les copies encore disponibles servent de repli après expiration. Sur les 50 questions publiées par l’amont, 34 réponses attendues apparaissent dans les cinq premiers résultats par ligne, 45 en passages et 49 avec Context Mode. Les passages et la correction orthographique bornée utilisent le même index. La parité du classement reste ouverte. |
| OpenHands `b9b1aa1e` | `PipelineCondenser.condense`, arrêt sur événement, reprise du contexte | `state/store.ts`, `checkpoint.ts`, `context/pack.ts` et hooks | Le pack privilégie les observations de la mission, conserve le préfixe et rétablit le texte lorsque le rappel devient indisponible. Le chemin sous budget court-circuite les candidats. Checkpoints, générations et invalidation des présentations testés. La sémantique complète de rejeu d’événements d’OpenHands reste partielle. |
| TOON `604e4999` | `extractTabularFields`, `extractKeyedTabularFields`, cellules imbriquées | `context/codec.ts`, `nested-table.ts`, `json-layout.ts` | Tables simples/imbriquées, dictionnaires d’identifiants, tableaux enveloppés et indentation régulière. Décodage byte-identique vérifié pour chaque candidat proposé. Les formats Mana sont versionnés indépendamment du format TOON. |
| MCP Compressor `225a6121` | `startLocalToolBridge`, sélection du schéma selon le besoin | `src/mcp/server.ts`, `context/session-policy.ts`, lookup | Profils de schémas validés sur transport stdio. Le réglage automatique attribue les gains aux commandes MCP dont l’origine est connue. Il impute les lectures et schémas MCP déjà transmis, les rappels CLI identifiés sur ces mêmes preuves, et réserve le coût de la dernière liste exposant mana_run pour la prochaine connexion. Les réglages explicites restent disponibles. Le pont d’exécution générique ferait doublon avec les permissions du client. Bénéfice marginal fournisseur ouvert. |
| OpenAI Codex `40f961b0` | `PreCompact`, `SessionStart` (`source` ∈ startup \| resume \| clear \| compact \| fork), `UserPromptSubmit` avec `additionalContext`, instructions de projet, MCP et usage fournisseur | `integration/activate.ts` (`continuityHooks`), `native-hook.ts`, `metrics/transcript.ts` | Activation réversible et pilote Sol historique. `mana activate` installe désormais `SessionStart` et `UserPromptSubmit` pour Codex et Claude, rien de plus pour Gemini 0.67.0 qui ne définit aucun des deux. La capacité vient du contrat épinglé, non d’une interrogation du binaire installé, parce que le journal de restauration doit être identique à l’activation et à la désactivation ; `mana doctor` publie la table sous `continuity`. Restauration octet par octet des deux fichiers vérifiée par test pour les trois clients. La couverture du shell natif est partielle. |
| Archive Claude Code SHA-256 `aaa725da…60ac4e` | `generatePreview`, décisions de remplacement stables, récupération, `SessionStart` filtré sur `compact` | `scripts/verify-context-source.mjs`, `context/pack.ts`, `retrieval/page.ts`, `integration/activate.ts` | Provenance détaillée dans INTEGRATION_MATRIX.md. Contrats testés avec des observations enregistrées. Le matcher `compact\|resume` installé pour Claude suit les mêmes noms d’événements que Codex. Session fournisseur Claude indisponible sur ce poste : le gain du pack de reprise n’est donc pas mesuré en conversation réelle. |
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

Rejoué le 4 décembre après les correctifs de redaction, de drainage, de rétention et de
déduplication, sur une fixture dont les sources sont **identiques octet par octet**
(`sha256:c1c8aadb…3694b`), avec Maven 3.9.16 et `prepare-stock.mjs --share-deps`. Les douze
cellules préservent toujours le diagnostic, la valeur attendue et le code 1.

| Contrôle | Natif | RTK | Reduce TS | Adaptive TS |
|---|---:|---:|---:|---:|
| Spring/Surefire | 1 885 | 723 | 815 | 230 |
| Angular | 230 | 214 | 255 | 230 |
| SQL/PostgreSQL embarqué | 603 | 603 | 618 | 603 |

La colonne **Natif** ne fait intervenir aucun composant Mana : son écart de +4,1 % (Spring,
Angular) et +1,5 % (SQL) mesure le bruit de l’environnement, version de Maven et longueur des
chemins du dossier d’essai comprises. Ces absolus ne sont donc pas comparables d’un jour à
l’autre. Reproduction : `node benchmarks/stock-output-reference.mjs <rtk v0.49.0>`.

#### Comparaison appariée, témoin et Mana en alternance

`benchmarks/stock-ratio.mjs` supprime ce bruit : chaque tour exécute le témoin (arme A, aucun
composant Mana) puis Mana (arme D) **sur le même arbre**, et le verdict porte sur la médiane du
rapport Mana/témoin, non sur les absolus. Cinq tours par contrôle, tolérance 3 %, chaque cellule
revérifiant le diagnostic, la valeur attendue et le code 1 — un rapport plus favorable ne peut pas
s’acheter en perdant une preuve.

| Contrôle | Témoin (médiane) | Mana (médiane) | Rapport | Rapport enregistré | Écart |
|---|---:|---:|---:|---:|---:|
| Spring/Surefire | 1 837 | 231 | **0,1257** | 0,1309 | **−4,0 %** |
| Angular | 230 | 230 | **1,0000** | 1,0000 | 0,0 % |
| SQL/PostgreSQL embarqué | 603 | 603 | **1,0000** | 1,0000 | 0,0 % |

Les cinq rapports de Spring valent 0,123 à 0,126 : la dispersion est inférieure au point de
pourcentage, alors que les absolus bougeaient de 4 %. Mana retire donc la même part de la sortie
qu’à la mesure de référence, et un peu plus sur Spring. Reproduction :
`node benchmarks/stock-ratio.mjs <rtk v0.49.0> --rounds 5`.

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

### Contrat de référence par segments

Le champ facultatif `delivery.span` de `reduced.json` porte la version `mana.span.v1`. Chaque segment indique l’identifiant cible, la ligne source et la position du marqueur (indices à partir de zéro), la longueur et le décalage. Le reçu contient les empreintes des dépendances, du corps livré et du texte reconstitué, le consommateur, la session, la génération et l’expiration du bail. La livraison vérifie la reconstruction avant de prendre les baux. Le texte complet reste lisible par `mana result show` et les flux expurgés par `mana recall`, y compris pour les anciens résultats. Le contrat reste sur disque.

### Coût des représentations par projet

Le sélecteur conserve jusqu’à 128 séries dans `workspaces/<clé>/engine-cost.json`. Une série distingue la famille, la tranche logarithmique des tokens bruts, la surface d’origine et la représentation. La version `engine1.policy3.span1` invalide les statistiques incompatibles. Les quatre dernières livraisons fournissent le coût moyen des rappels et de leur enveloppe. Quatre observations coûteuses remplacent donc au plus tard tout l’échantillon initial. Toutes les huit livraisons comparables, la priorité revient au coût du corps pour réessayer les candidats admissibles. Les petites commandes sans choix utile sautent la lecture et l’écriture. Les lignes expirent après 14 jours.

Le reçu de livraison lie une observation à sa série. Lors du rappel d’une preuve complète A, la CLI et MCP débitent l’observation B si un seul contrat de segments vivant, présenté au même consommateur dans la génération courante, référence la plage demandée de A. Plusieurs propriétaires possibles laissent le coût au total de session. Les recherches consignent les identifiants trouvés et restent hors apprentissage. La sérialisation JSON du résultat MCP est comptée localement. Les schémas de connexion restent comptabilisés au niveau session. `mana gain --history` expose le choix, le bénéfice estimé lors du choix, les observations antérieures et les tours d’exploration. Les baux et la génération des connaissances du modèle sont indépendants du partage de ces statistiques entre conversations.

Sources de conception vérifiées dans SQZ à `68cccfba8d7728905e35476a5a6b6e2c75e01f5c` (MIT/Apache-2.0) : `sqz_engine/src/mdl_selector.rs` pour le calcul de bénéfice net, `regret_tracker.rs` pour le coût d’une relecture, `confidence_router.rs` pour la priorité aux contraintes de sûreté et `cache_manager.rs` pour la distinction entre identification du contenu et validité de la référence. L’implémentation Mana utilise ses reçus et son verrou de projet.

Les marqueurs de production gardent les diagnostics identiques lisibles. Un déplacement, plus de trois lignes critiques ou une ligne critique de plus de 240 caractères conservent le bloc complet. Le marqueur donne les vrais identifiants. Pour un segment unique, `mana result show ID PREMIÈRE-DERNIÈRE` lit les lignes canoniques, bornes incluses à partir de 1. Les coordonnées RAW peuvent différer. La commande de rappel RAW est `mana recall <id> --lines stdout <début> <nombre>` (lignes RAW, base 1). Le client MCP dispose de `mana_result_grep` et de `mana_result_around`.

Banc de recette `node benchmarks/e3-oracle-p1.mjs 5`. Les trente parcours alternent les surfaces et les scénarios. Au commit `32d9241`, le rappel ciblé restituait tous les faits avec 42,9 % d’économie CLI et 37,2 % MCP, requêtes incluses. Le [rejeu de clôture](CLOTURE_P1.md) publie le résultat après correction et la régression en rappel complet. Le rappel complet MCP du banc historique passe par `mana result show` en CLI. Les mesures sont locales en o200k_base.

### Collecte Maven native

La cartographie avant/après, les responsabilités de Node et Rust et le retour au rendu TypeScript figurent dans [le parcours Maven et Liquibase](CARTOGRAPHIE_MAVEN_P1.md). Le collecteur de rapports ouvre uniquement les fichiers Surefire/Failsafe ordinaires du projet, vérifie le chemin du descripteur et les marques de modification et calcule le SHA-256 avant la projection. Le processus qui a lancé Maven reste propriétaire du code de sortie.

[Arbitrage P1 des rappels et profil SessionStart, avec les mesures par observation](ARBITRAGE_P1.md)

### Commandes composées

Le lanceur natif prend en charge les pipelines explicites PowerShell et Bash. Le hook Claude classe la sortie finale et conserve les deux flux des formes non qualifiées. Le protocole, la provenance et les limites sont décrits dans [la qualification P2.1](PIPELINES_P2_1.md).

### Orientation Java et Spring

La sélection sur demande fournit les coordonnées et empreintes des passages par la CLI et par l’outil MCP existant. Les mesures de contrôle et les limites de résolution figurent dans [la qualification Graph Java P2.2](GRAPH_JAVA_P2_2.md).

## P2 · Options livrées et qualification

La recherche hybride FTS5, le classement ECC des skills locaux, les fenêtres RAW groupées et le relais explicite d’événements de mission partagent les moteurs et reçus existants. Les résultats, conditions de reproduction, coûts et exclusions sont consignés dans [Finalisation P2](FINALISATION_P2.md). Les mesures privées restent dans le journal local de qualification. Le worker natif et les schémas MCP conservent leurs contrats.

### Clôture de P3 et adoption

La [matrice de consolidation](CLOTURE_P3_ADOPTION.md) rassemble la renotation, les coûts du profil de projet, les limites d’attribution et la sélection expérimentale de sections ECC.

### R2c et contrôle OJ4 indépendant

Le [rapport Windows et multi-sections](R2C_WINDOWS_OJ4.md) détaille les mesures du lanceur debug, le cas de parité qui bloque le hook natif, les faits critiques restitués par les deux sélecteurs ECC et le coût des rappels.

Le [contrôle Windows du nouveau lot de Claude](R2C_WINDOWS_ALPHA.md) reproduit la correction du cas `0.0`, les deux divergences décimales restantes et les mesures de capture interne. Il compare aussi les deux formats de livraison OJ4 sur les corpus ouverts.

### Qualification P3 des traitements

Le banc sépare activation, usage observé, réussite métier et validité méthodologique. Le jeu Spring comporte deux missions et un correctif partiel qui passe les tests publics mais échoue aux contrôles indépendants. Les preuves synthétiques, le coût des schémas et la limite du sandbox Windows sont détaillés dans [P3_READINESS.md](P3_READINESS.md).
