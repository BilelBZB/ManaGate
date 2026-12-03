# Parité des moteurs et stabilisation de l’alpha

Point de départ privé `61084e2`. La comparaison porte sur un mécanisme et sur un corpus donné. Les révisions ci-dessous sont les préfixes des SHA complets des manifestes `references/upstream/sources.lock.json` et `research.lock.json`. Les fichiers externes sélectionnés sont vérifiés par empreinte. Les binaires RTK et Python interviennent dans les comparaisons hors produit.

## Inventaire après la transition locale

La [matrice actuelle des moteurs et des preuves](MOTEURS_ET_PREUVES.md) couvre les 21 dépôts épinglés, l’archive Claude Code et Gemini CLI. Les tableaux datés ci-dessous conservent les chiffres et le périmètre des campagnes historiques. La nouvelle carte de mission, la recherche par chemin de symbole, les ancres et les codecs de documents enveloppés sont décrits dans la matrice actuelle.

## Qualification depuis 57003e0

Le [rapport du noyau natif et des sandboxes](NOYAU_NATIF.md) regroupe les mesures par architecture et plateforme, les décisions de migration, les révisions RTK, SQZ et Distill, et les vérifications de reconstruction. Le registre TypeScript distingue les parsers spécialisés, filtres déclaratifs, familles génériques et commandes à laisser au shell. Il alimente le routage, la couverture et `mana discover`. Les commandes composées ambiguës sont laissées au client. Les listes Git, les hunks du diff et les correspondances rg ont un traitement spécifique. Les correspondances omises portent des positions brutes récupérables par `mana recall <id> --lines stdout <début> <nombre>`. La parité Git exhaustive reste ouverte pour les sorties de fusion et les formats explicitement demandés.

## Parcours minimal

`mana reduce -- git status --untracked-files=all` exécute la commande locale via le parcours de classification existant. Il rend les deux flux expurgés lorsque leur coût est inférieur à celui du résultat encadré et que le shell porte déjà le code de sortie. Il conserve les faits Maven et les diagnostics. Il évite l’évaluation de Codec, Pack et Delta. `mana recall last --grep <texte>` interroge la preuve conservée. Ce parcours en ligne de commande expose zéro schéma MCP.

| Mécanisme de référence | Implémentation Mana | État | Comparaison et écart restant |
|---|---|---|---|
| RTK `c089965b`, `core/toml_filter.rs`, registre des 62 TOML | Compilation des règles, regex de commande et alias dans `filter-pipeline.ts`. Correspondance globale avec exception, ANSI, suppression/sélection, largeur Unicode, tête/queue, plafond et sortie vide | Parité démontrée sur les corps normalisés du corpus | 151/151 résultats attendus, après suppression des blancs de fin. Le RTK portable 0.49.0 valide aussi 151/151 sur ces filtres. En sortie protégée Mana restitue des lignes sur brew-install, helm et ssh, soit 148 sorties identiques et 59 tokens supplémentaires. Les erreurs, stderr et retours non nuls ont un traitement distinct. |
| RTK `c089965b`, `git_cmd::render_ls_tree` | `git-tree.ts` regroupe les chemins par répertoire consécutif, traite les espaces et les chemins C-quotés, garde l’ordre et refuse les formats ambigus | Testé | Corpus Git amont de 26 211 octets, reconstruction ligne pour ligne, réduction d’au moins 20 % en octets, drapeaux et contre-exemples du parseur Rust. Une comparaison directe de toutes les options et tous les encodages reste ouverte. |
| RTK `c089965b`, chemins de statut et formats bruts dans `git_cmd.rs` | `git-status.ts`, inventaire de l’index, section non suivie et plages numériques continues de largeur constante | Testé | Sur 120 chemins numériques et une modification, le vérificateur indépendant reconstruit les 120 pour chaque outil. Les noms irréguliers restent susceptibles de nécessiter un rappel. Couverture des états de fusion, des drapeaux et des sorties localisées encore partielle. |
| RTK `c089965b`, lexer, `discover/registry.rs`, `rules.rs`, hooks | `developerTool`, classification des arguments, occurrences shell/MCP dans Coverage | Partiel | Tests des commandes simples, catégories de composées et motifs de passthrough. La grammaire des shells, les wrappers et la couverture de tous les sous-commandes RTK restent à comparer. |
| RTK `c089965b`, `cloud/psql_cmd.rs`, table alignée et mode étendu | `psql.ts` convertit après succès, garde les identifiants, segmente les résultats multiples et conserve les diagnostics tardifs | Testé face au binaire RTK 0.49.0 | 5 corps identiques sur 8 après normalisation. Sur 40 lignes et 25 enregistrements, Mana restitue les 40 et 25 identifiants, RTK en restitue 20 dans chaque cas. Mana paie respectivement 242 et 224 tokens contre 128 et 185. Un NOTICE après le dernier résultat reste visible pour 6 tokens supplémentaires. Les formats machine, les résultats ambigus et les erreurs reviennent au parcours existant. |
| RTK `c089965b`, parseurs TypeScript, Angular, npm, Git, psql et Docker | `developer-tools.ts`, diagnostics avec position et identifiant, Git porcelain v1 NUL | Partiel | Fixtures amont TypeScript et fixtures Mana par famille. Les formats SQL supplémentaires et les sorties Docker avec structure hétérogène, Git diff/log et les parseurs spécialisés restants nécessitent des corpus communs. |
| RTK `c089965b`, mesures et navigation de session | CLI `gain`, `discover`, `session`, `recall`, registre des preuves et coûts de récupération | Partiel | Test de rappel ciblé et comparaison du statut Git. La couverture native du shell est mesurée séparément. Équivalence de l’ensemble des statistiques et formats historiques à établir. |
| Headroom `fd5e1f5c`, `adaptive_sizer.compute_optimal_k` | `novelty.ts`, SimHash 64 bits, distance de Hamming, bigrammes y compris CJK, coude, plancher de diversité et validation deflate | Parité démontrée sur 24 séquences, paramètres par défaut | Exécution du Python épinglé face au TS sur les mêmes entrées. Le résultat comparé est le nombre de lignes. Mana l’utilise sur la prévisualisation bornée d’une référence après protection des diagnostics. Les profils de biais et les grandes collections restent hors comparaison. |
| Headroom `fd5e1f5c`, stratégies d’ancrage, pondération de la requête et choix de compresseur | Candidats évalués par Adaptive, lignes pertinentes et accès par référence | Partiel | Tests locaux de coût, intégrité, rappel. La sélection des ancres par densité et la qualité du retrieval n’ont pas de comparaison de bout en bout. |
| SQZ `68cccfba`, cache de déduplication et `cascade_compressor.rs` | Ancres par consommateur et génération, delta de flux vérifié, référence avec empreinte | Partiel | Tests d’expiration, mission, concurrence et changement d’agent. SQZ distingue quatre niveaux selon le nombre de tours depuis l’accès et extrait signatures/API aux niveaux intermédiaires. Comparaison sur historiques identiques encore ouverte. |
| SQZ `68cccfba`, `json_projection.rs` et TOON `604e4999`, colonnes imbriquées | Tables réversibles et sélection par coût en tokens dans `codec.ts` | Partiel | Tests de reconstruction et de clés ambiguës. La projection SQZ peut omettre des clés de suivi, des valeurs vides et des sous-arbres. Les identifiants critiques restent un critère d’acceptation distinct. |
| Context Compress `59fae35a`, `byte-budget.ts`, `stream-compress.ts` | Pages UTF-8 récupérables, budget de pack et admission de blocs critiques | Partiel | Tests de pagination, de reconstruction et de dépassement explicite. À comparer sur premier bloc surdimensionné, marqueur tronqué et budgets successifs. |
| Context Mode `fed86019`, FTS, mots réduits à leur racine, trigrammes et fusion de classement par récence | `retrieval/search.ts`, FTS5 et BM25 par preuve, recherche inter-résultats | Partiel | La ligne changée est retrouvée et deux lectures sont facturées séparément. Le rang et le rappel sur les requêtes held-out du moteur amont restent à mesurer. |
| Claude Code, fichier source SHA-256 `fea1b0a41894`, partition des décisions antérieures et budget de remplacement | Allocateur et extraits Mana, préfixes stabilisés, checkpoint et changement de génération | Testé | Cas de gel des préfixes et de preuves critiques. L’archive, l’extrait privé et les fonctions vérifiées figurent dans `references/internal/claude-code/provenance.json`. Session Claude réelle en attente d’accès. |
| OpenHands `b9b1aa1e`, PipelineCondenser, arrêt sur Condensation et reprise ultérieure | Admission des représentations et checkpoint dans le ledger partagé | Partiel | Tests locaux de changement de génération et présence du RAW. Comparaison des événements de condensation différée et du rejeu encore ouverte. |
| Codex `40f961b0`, PreCompact et traces de consommation | Hook de checkpoint, identité de présentation et lecture des compteurs fournisseur | Testé | Un essai réel Sol par traitement dans le pilote historique. La mesure par requête demande des événements de rollout détaillés. Le shell natif conserve ses protections et ses sorties. |
| Graphify `9d5aaf12`, validation, déclarations SQL/config et index incrémental | `graph/validate.ts`, index TS/Lezer Java, liens démontrés et inférés | Partiel | Tests de validation, d’invalidation et de relations. La sélection par mission sur projets comparables reste à évaluer. |
| Serena `46f5dca7`, positions LSP, noms hiérarchiques et surcharges | `graph/impact.ts`, service de langage TS et positions de références | Partiel | Tests sémantiques TypeScript. Résolution LSP Java et parité des surcharges à mesurer. |
| Aider `5dc9490b`, tags Tree-sitter, PageRank pondéré et coupe au budget | Graphe local interrogé par symbole et relations | Étudié | Classement PageRank personnalisé et qualité des fichiers sélectionnés à comparer sur une même mission. |
| Distill `0f2dd0ad`, coupure Unicode, prévisualisation et sélection orientée par tâche | `excerpt.ts`, prévisualisation, sélection des signaux du but et rappel | Partiel | Tests de limites UTF-8 et récupération ciblée. Le classement orienté objectif et sa qualité sur corpus commun restent ouverts. |
| ECC `4adeee67`, identité de session, précompaction et profils | Ledger, checkpoints, Bridge et sélection de skills existants | Partiel | Tests de reprise et de décisions versionnées. Comparaison du coût de reprise multi-agent ouverte. |
| MCP Compressor `225a6121`, découverte et pont d’outils local | Profils existants et lookup différé | Partiel | Client MCP réel de test avec 1, 4 et 5 schémas. Équivalence de la découverte et du coût par mission à mesurer. |

## Mesures comparables

Le banc Git lance les trois exécutables dans un ordre alterné et vérifie indépendamment la modification et l’ensemble des chemins. Sur ce statut synthétique, les médianes de trois observations sont de 812 tokens et 176 ms pour Git, 740 tokens et 287 ms pour RTK, 118 tokens et 650 ms pour Mana minimal. Le rappel séparé du chemin intérieur numéro 60 coûte 6 tokens de réponse locale. Les mesures Windows du processus principal donnent, en médiane, 6,7 / 12,0 / 94,2 Mio de pic mémoire échantillonné et 46,9 / 109,4 / 546,9 ms de CPU, dans le même ordre. Les enfants sont exclus de ce relevé. La latence froide et la mémoire Mana restent deux écarts importants.

Le benchmark des filtres additionne 7 244 tokens en entrée, 3 775 pour les corps de référence et 3 834 pour les corps Mana protégés. Ces chiffres omettent les enveloppes et toute requête modèle. Le temps `nativeVerifyWallMs` inclut un lancement du binaire par filtre. `manaBodyMs` couvre les deux fonctions JS en processus chaud. Les comparer comme des latences de commande donnerait un résultat erroné.

Les trois profils MCP mesurés sur le fil sont M-min (`context`, 1 outil, 113 tokens), M-dev (`developer`, 4 outils, 389 tokens) et M-full (`full`, 5 outils, 500 tokens). `MANA_MCP_PROFILE=auto` choisit au démarrage entre les deux premiers selon le gain local observé après récupération et schémas. Le choix reste stable pour la connexion. Le profil auto est expérimental et le choix explicite reste disponible.

## Pilote fournisseur Sol

Les empreintes des trois traces concordent avec le manifeste du pilote. Le prompt de mission et l’effort sont identiques. Les trois propositions passent le vérificateur indépendant.

| Variante historique | Entrée hors cache | Entrée en cache | Sortie, raisonnement inclus | Total fournisseur | Appels shell / MCP | Appels shell en échec |
|---|---:|---:|---:|---:|---:|---:|
| A, Codex | 24 621 | 217 472 | 1 000, dont 77 | 243 093 | 12 / 0 | 5 |
| B, Codex + RTK | 12 882 | 167 552 | 1 002, dont 88 | 181 436 | 11 / 0 | 5 |
| E, Codex + Mana | 26 612 | 241 664 | 1 239, dont 68 | 269 515 | 12 / 1 | 4 |

Sur les 26 422 tokens supplémentaires de E face à A, 24 192 concernent le cache, 1 991 l’entrée hors cache et 239 la sortie. Les traitements ont relancé respectivement 2, 3 et 3 chaînes de commande identiques. Dans E, six contrôles applicatifs sont passés par Mana. Les cinq commandes composées et la lecture directe sont restées dans le shell natif. L’appel MCP a échoué. Les six observations cumulent 2 194 tokens bruts et 1 169 présentés, dont zéro token d’en-tête d’état supplémentaire. Avec 500 tokens de schémas mesurés et zéro token de récupération retournée, le gain local vaut 525. Le coût des enveloppes internes fait partie du texte présenté.

La trace éphémère contient un total par tour. La part par requête, la répétition effective des schémas chez le fournisseur, les instructions serveur injectées et les événements de compaction restent inconnus. Le JSON d’analyse conserve ces absences. Le montant des quotas consommés et un effet causal par module ne peuvent être déduits de ce pilote.

## Reproduction

Après `npm run build`, depuis la racine du dépôt, réutiliser les binaires et le cache de recherche locaux.

```powershell
node benchmarks/filter-parity.mjs <chemin-rtk>
node benchmarks/git-status-reference.mjs <chemin-rtk> --minimal
node benchmarks/headroom-parity.mjs
node benchmarks/mcp-profiles.mjs
node benchmarks/analyze-sol-pilot.mjs <trace-A> <trace-B> <trace-E> <mana-home-E>
node benchmarks/stock-preflight.mjs <projet-stock-initial>
```

Le banc Headroom accepte `PYTHON` pour désigner un interpréteur installé. Le test de préparation exige trois échecs métier sur les entrées initiales et consigne leurs empreintes. Lancer Maven hors ligne avec le cache préparé et sa distribution sur le PATH. Dans le protocole révisé, les trois contrôles natifs préchauffent chaque projet avant la fenêtre mesurée. Tout échec de préparation arrête la cellule avant l’appel fournisseur. Le script de campagne applique le seuil de 10 Gio à chaque cellule. Séparer cette nouvelle cohorte du pilote historique, dont le script de vérification et les conditions de préparation diffèrent.

Les résultats numériques par cas sont dans `benchmarks/reports/alpha-*.json`. La recette interactive A/B/E reste dans `BENCHMARK_AF.md` et `ADAPTIVE_WINDOWS.md`.

## Coût du comptage exact dans le parcours minimal

Après le jalon `5c6257e`, le build dérive un index en lecture seule de 2 997 698 octets depuis les rangs o200k_base déjà installés. Le parcours minimal réutilise la segmentation Unicode de la dépendance et recherche les fusions BPE dans cet index. Un budget de travail borné déclenche le compteur complet. Les marqueurs spéciaux présents dans des logs sont comptés comme texte ordinaire. Les autres profils conservent leur chemin habituel.

Sur 302 textes mixtes du corpus RTK, les comptes coïncident pour chaque texte. Sur trois processus froids par traitement, la médiane de la série est passée de 364 à 247 ms. Sur les entrées forçant le repli, les médianes sont de 388 et 413 ms. Le coût du repli reste visible dans `benchmarks/reports/alpha-tokenizer-parity.json`. La commande de reproduction est `node benchmarks/tokenizer-parity.mjs`.

Sur le même scénario Git à 120 chemins reconstructibles, la nouvelle série donne Git 171 ms / 812 tokens, RTK 265 ms / 740 tokens et Mana 501 ms / 119 tokens. Le pic mémoire médian de Mana baisse de 94,2 à 58,3 Mio et le CPU échantillonné de 546,9 à 296,9 ms. Les identifiants de résultat changent entre les essais et peuvent déplacer le compte de quelques tokens. Les comparaisons portent sur trois répétitions locales et deux séries avant/après, sous charge système variable. Aucun appel fournisseur ne figure dans ces mesures. Les rapports détaillés sont `alpha-git-index.json` et `alpha-git-index-resources.json`.

Le comparatif PostgreSQL se reproduit avec `node benchmarks/psql-parity.mjs <chemin-rtk>`. Il fournit les mêmes octets de stdout à RTK via un psql synthétique et au parseur Mana. Aucune connexion à une base n’est requise. Les huit cas et les comptes de tokens des corps figurent dans `benchmarks/reports/alpha-psql-parity.json`. Les deux fixtures de la suite principale exercent aussi le routage avec le nom réel du binaire `psql`.

## Qualification du socle Rust après 903df4e

Les chemins RTK du tableau désignent la révision `b1c0dc00649c50fbe8930f849c800d4d6ca12091` (v0.49.0). La licence de cette révision est conservée dans `references/upstream/notices/rtk-v0.49.0/LICENSE`. Les 151 corps de filtres viennent du corpus TOML historique épinglé par Mana. Le contrôle chronométré utilise le binaire officiel v0.49.0 vérifié par SHA-256.

| Mécanisme de référence | Adaptation Mana | Validation et écart |
|---|---|---|
| `src/core/runner.rs`, `stream.rs` | `native/src/capture.rs`, `stream.rs`, `lifecycle.rs`. Capture concurrente, canaux distincts, code de sortie, arbre possédé et délais. | Processus témoin avec descendant restant après la sortie du père. Annulation par signal testée sur Unix. Sous Windows, Job Object et délais testés. Les classes de commandes interactives restent sur le chemin habituel. |
| `src/core/guard.rs` | Garde sur la représentation complète, incluant la référence effective. Le BPE exact utilise l’index partagé pour les morceaux ASCII admissibles et l’encodeur complet en repli. | Oracle indépendant sur 1 648 entrées, dont les 302 textes historiques. Le coût d’une récupération future et les tokens fournisseur relèvent d’autres mesures. |
| `src/core/tee.rs`, `retriever.rs` | Réservation paresseuse des deux canaux, stockage expurgé, marqueur de publication atomique, empreinte commune et bail de rétention. | Comparaison octet par octet après dépassement du budget, preuve corrompue refusée, isolation des sessions, diagnostic expurgé, refus de stockage avec une seule exécution. Le bail est borné au délai de l’appel plus deux heures. |
| `src/core/tracking.rs` | Comparaison à travers le banc de mesure et les métriques existantes. | Étudié. Comptabilité complète du chemin natif persistant dans `mana gain` encore à raccorder. |
| `src/core/toml_filter.rs` | `native/src/filters.rs` compile les étapes et le motif de routage à la première utilisation du profil, puis les réutilise. | 151 corps, 307 décisions de routage et 302 comparaisons des flux protégés. Les enveloppes Mana portent leurs propres garanties. |
| `src/discover/registry.rs`, `rules.rs` | Registre Rust typé sur argv, commun au choix du parseur et à la sélection du chemin Git installé. | Tests d’invocations réelles et refus des formats non qualifiés avant exécution. La réécriture de pipelines PowerShell ou Bash n’entre pas dans le registre Rust livré. |
| `src/cmds/git/git.rs` | Bornes d’un hunk ordinaire, contexte replié avec positions, lignes changées et conflits conservés. Le journal conserve les SHA complets et l’arbre conserve modes, objets et chemins. | Corpus sur dépôts Git créés pour le test, noms irréguliers, références récupérées. Les hunks combinés sont transmis intégralement. RTK envoie moins de tokens sur le diff mesuré. |
| Recherche, lecture, npm, TypeScript, Angular et PostgreSQL | Groupement de positions ou de chemins, répétitions contiguës, projection des tables et des enregistrements psql. | Parcours expérimentaux. 17 cas supplémentaires sur observations. La comparaison PostgreSQL inclut tableaux, enregistrements étendus et sorties ambiguës. Les erreurs compilateur gardent leurs flux d’origine. |
| `src/cmds/jvm/mvn_cmd.rs` | Phases, voies Surefire, regroupement des modules et plafonds d’échecs étudiés. Le chemin par défaut conserve le moteur TypeScript. Le chemin natif et ses preuves XML sont décrits ci-dessous. | Le premier corpus contenait 13 fixtures métier. |

SQZ `68cccfba8d7728905e35476a5a6b6e2c75e01f5c` et Distill `0f2dd0ad7f6a1e24971c6017fb6c68f9c4f9a460` restent les références du vieillissement des aperçus et de la troncature Unicode déjà intégrés. Les instructions d’installation et les critères de promotion figurent dans [le guide de l’alpha](ALPHA_NATIVE.md).

## Rendu natif des builds

| Source et périmètre | Intégration dans Mana | Comparaison |
|---|---|---|
| RTK v0.49.0, b1c0dc00649c50fbe8930f849c800d4d6ca12091, mvn_cmd.rs | Phase Maven, blocs Surefire, files mvnd, plafonds de classes et de résumés, compilation, paquetage et mode quiet dans native/src/maven/lanes.rs | Quatre couples de sorties mvnd amont reproduits octet pour octet après normalisation des fins de ligne |
| Mana Maven, rapports Surefire/Failsafe frais | Le parseur XML Rust projette les rapports frais dans le contrat commun. Le rendu distingue processus, build et tests et conserve causes et omissions | 14 fixtures Maven réussies dans les deux moteurs. Les statuts, compteurs et empreintes des index et rapports sont comparés. Le témoin flux brut satisfait 0/14 |
| RTK Liquibase et politique Mana | Rendu natif des flux, lignes originales, diagnostics, SQL, stderr et arbitrage BPE. La politique de filtrage est exportée depuis les règles communes | Deux fixtures, texte et comptes BPE identiques |

Le lancement Maven, la sélection des fichiers frais, la détection des liens et des écritures concurrentes et l’archivage restent partagés avec TypeScript. Rust projette compteurs, cas et diagnostics. Les propriétés système et les flux embarqués sont écartés. Pour sélectionner le rendu natif dans la distribution, définir `MANA_MAVEN_RENDERER=native`. Supprimer la variable pour retrouver le rendu TypeScript. Une erreur de rendu réutilise la même capture. Le processus Maven ou Liquibase garde une seule exécution. Le cas Failsafe couvre CDATA, accents, entités, test ignoré et expurgation. Le test Spring hors ligne du paquet installé a retrouvé quatre tests, un échec métier et son assertion, avec vérification indépendante des trois empreintes. [Preuve Spring](../../benchmarks/reports/spring-native-proof.json).

Le rendu opt-in couvre aussi les observations npm, Angular, TypeScript et PostgreSQL. Il réutilise le pliage des répétitions et le parseur PostgreSQL natif. Les diagnostics TS et NG conservent le code, le fichier, les coordonnées et le flux. Sept fixtures comparées donnent le texte et le coût BPE du moteur de contrôle. Les formats machine PostgreSQL sont exclus de la transformation tabulaire. Le tableau de routage continue de déléguer les commandes et formats hors qualification.

La comparaison de recherche Context Mode exécute désormais les fonctions de référence et le transport stdio Mana sur les 50 questions amont. Voir les [résultats par mode](MOTEURS_ET_PREUVES.md#recherche-dans-une-preuve-connue).
