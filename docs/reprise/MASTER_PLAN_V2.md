# MANA GATE — Master Plan V2 consolidé

La partie A est la décision de reprise V2, prioritaire en cas de contradiction. La partie B conserve intégralement le Master Plan historique, dont les exigences de sécurité et de validation restent applicables.

---

# Partie A — Plan V2 prioritaire

# MANA GATE V2 — Décision d’architecture et plan d’intégration

**Statut :** plan de reprise validé dans son principe par l’utilisateur ; implémentation à réaliser dans le dépôt existant.  
**Référence :** `Mana_Gate_Master_Plan.md` (consolidation du 2 décembre 2026).  
**Cette décision prime** sur les propositions antérieures d'adaptateurs vers Graphify, RTK ou ECC installés séparément. Les exigences de sécurité, de provenance, de réversibilité et de mesure du Master Plan restent applicables.

## 1. Décision ferme : un seul produit, réutilisation de code source

Mana Gate devient un outil local de réduction et d’organisation du contexte de développement, portable entre agents. Le dépôt Mana Gate est l'unique source de vérité pour le code intégré. On extrait les implémentations pertinentes et leurs tests des projets sources, on les adapte à nos contrats, on les maintient et on les améliore dans Mana Gate. Aucun assemblage de plugins tiers, aucun lancement d'un Graphify/RTK/ECC/Distill externe obligatoire, aucun sous-module Git, aucune installation séparée de ces produits, aucune dépendance Git flottante, aucun téléchargement dynamique de leurs scripts à l’exécution.

Les bibliothèques techniques (parseurs, SDK MCP, tokenizers, etc.) restent autorisées si elles sont utiles, vérifiées et verrouillées. Un module source interne peut conserver Rust ou Python si cette solution est moins coûteuse et plus fidèle qu'une réécriture TypeScript ; il doit être construit, testé, distribué et appelé comme composant interne de Mana Gate, sans installation indépendante de l'outil d'origine. Le socle TypeScript/Node existant reste la façade tant qu'une mesure ne justifie pas son remplacement. Préférer un portage ciblé des petits algorithmes et éviter de multiplier les runtimes pour quelques lignes de code. Ne pas forker Codex ou Claude Code.

Une seule CLI `mana`, un seul contrat de configuration, un serveur MCP minimal, un stockage local isolé par workspace, une chaîne de tests et une distribution. Les noms Reduce, Graph, Memory, Skills, Tools et Metrics désignent des modules internes et non des produits autonomes.

## 2. Sources à exploiter réellement

| Source publique | Cible dans Mana Gate | Réemploi prioritaire | Licence / limites à contrôler sur le commit retenu |
|---|---|---|---|
| https://github.com/Graphify-Labs/graphify | `src/graph/` (ou moteur interne) | Parseurs AST, extraction de symboles et relations, index incrémental, requêtes de voisinage, preuves et tests | GitHub signale Apache-2.0 et MIT ; déterminer le périmètre exact de chaque fichier et de ses dépendances |
| https://github.com/rtk-ai/rtk | `src/reducers/`, `src/integrations/` | Filtres de commandes de l’édition OSS, normalisation, déduplication, détection et hooks de réécriture compatibles | Utiliser exclusivement le périmètre Apache-2.0 de l’édition OSS ; exclure moteur BUSL-1.1 et fonctionnalités qui en dépendent ; lire INSTALL.md, licences et arbre de dépendances |
| https://github.com/affaan-m/ECC | `src/ledger/`, `src/skills/`, `src/integrations/` | Persistance, checkpoints, apprentissages proposés, skills ciblés Java/TS/SQL/Git, hooks et tests | MIT annoncé ; sélectionner le code et contenu autorisés, pas les services hébergés ni les secrets ni les configurations exécutables importées sans revue |
| https://github.com/public-apis/public-apis | `src/tools/catalog/` | Snapshot du catalogue, scripts utiles de validation/import et métadonnées de découverte | MIT annoncé ; licence du catalogue ≠ droits d’usage des API ; conditions, quotas et disponibilité à vérifier pour chaque connecteur |
| https://github.com/samuelfaj/distill | `src/reducers/`, `src/retrieval/`, `src/metrics/` | Réduction contextuelle, récupération des sources et stratégies de recherche ciblée si présentes et compatibles | Apache-2.0 affiché sur le dépôt actuel ; vérifier LICENSE, NOTICE, THIRD-PARTY-NOTICES et droits des modèles/artefacts ; pas de LLM auxiliaire obligatoire |
| https://github.com/openai/codex | `src/integrations/codex/` | Interfaces des hooks, contrat des outils, tests et mécanismes de budget/compaction réutilisables | Apache-2.0 affiché ; ne pas recopier le client complet, ni dupliquer ses mécanismes natifs |
| https://github.com/anthropics/claude-plugins-official | `src/integrations/claude/`, `src/skills/`, `src/ledger/` | Copier directement les hooks, scripts, workflows et tests utiles dont la licence le permet ; adapter les interfaces et supprimer les doublons | Vérifier chaque plugin et fichier ; `plugins/claude-code-setup/LICENSE` est Apache-2.0. Ne pas supposer une licence uniforme. |
| https://github.com/anthropics/skills | `src/skills/` | Copier les compétences et scripts réellement utiles au développement, sous licence compatible | Licences variables par compétence ; certains fichiers portent des restrictions spécifiques. Lire la licence du fichier et de son dossier au SHA retenu. |
| https://github.com/codeaashu/claude-code | Référence historique, hors import en l'état | Ne pas réécrire par principe les mécanismes disponibles légalement ailleurs ; chercher leurs implémentations dans les sources autorisées | Le LICENSE du miroir déclare une fuite de code propriétaire et UNLICENSED. Copie ou adaptation uniquement si droits explicites et vérifiables obtenus du titulaire. |
| https://modelcontextprotocol.io/ | `src/mcp/` | Protocole, schémas, SDK approprié et tests de conformité | Utiliser la documentation et les SDK sous leurs licences respectives |

Références complémentaires : https://github.com/rtk-ai/rtk/blob/develop/INSTALL.md (édition OSS et exclusions), https://github.com/public-apis/public-apis/blob/master/LICENSE. Le guide 0xloucash n’est pas requis : le catalogue GitHub est la source directe. Vérification des pages publiques effectuée le 2 décembre 2026 ; aucun commit d'import n'a été sélectionné ni code intégré ici.

Sources de vérification spécifiques à Claude Code : https://github.com/codeaashu/claude-code/blob/main/LICENSE ; https://github.com/anthropics/claude-plugins-official/blob/main/plugins/claude-code-setup/LICENSE ; https://github.com/anthropics/skills (vérification individuelle des licences indispensable, certains fichiers étant soumis à des restrictions). Le choix validé est de reprendre du code existant, non de développer une seconde CLI Claude Code. Si un mécanisme n’est pas disponible sous licence compatible, ne pas créer un chantier de réécriture automatique : chercher un autre composant autorisé, réutiliser le mécanisme natif du client ou consigner le blocage et poursuivre les autres lots.

## 3. Méthode d’appropriation (à appliquer dans le dépôt)

1. Retrouver la branche, le HEAD, l'état Git, les modules et tests actuels. Faire un relevé de référence court, sans transformer cette étape en projet d'audit séparé. Si dépôt introuvable, s'arrêter avant de créer un faux remplacement et donner le blocage exact.
2. Pour chaque lot, récupérer les fichiers upstream sur un SHA déterminé, en lecture seule et avec un espace source unique, réutilisable et maîtrisé. Préférer les téléchargements ciblés et les arbres partiels aux clones complets. Lire les licences et tester le code avant import ; ne pas exécuter des scripts téléchargés aveuglément.
3. Copier les fichiers réellement utiles, leurs dépendances indispensables et les tests associés dans les répertoires internes. Préserver les copyright, licences, NOTICE et obligations d'attribution ; annoter les modifications quand requis. Comparer aux implémentations Mana existantes. Éviter les doublons.
4. Adapter les interfaces, l'isolation workspace, les schémas, les erreurs, le stockage, la politique, les conventions et la compilation à Mana Gate. Réutiliser les algorithmes existants avant d'en écrire de nouveaux. Ne pas effacer l'ancien chemin fonctionnel avant preuve de non-régression.
5. Ajouter des tests de caractérisation et de non-régression, exécuter la suite et mesurer. Activer progressivement les nouvelles capacités au moyen d'une configuration explicite, sans contournement des approbations des agents.
6. Commiter chaque lot logique dans le dépôt Mana Gate, sans publier ni écraser un travail concurrent sans autorisation. Tenir à jour `THIRD_PARTY_NOTICES`, `docs/upstream-sources.md` et le manifeste d'origine (URL, SHA, fichier d'origine, fichier intégré, licence, modifications, tests, dépendances). Aucun binaire opaque comme substitut au code source.

Le code tiers reste soumis à sa licence : on maîtrise les copies et nos évolutions, mais on ne revendique pas la propriété exclusive des droits des auteurs d’origine. La maintenance et les mises à jour sont contrôlées par Mana Gate ; pas de synchronisation automatique obligatoire.

## 4. Ordre de livraison — exécuter, ne pas s'arrêter au plan

| Lot | Implémentation attendue | Condition de sortie |
|---|---|---|
| 0 — Reprise | Baseline historique, état Git, tests, récupération ciblée des sources | Dépôt identifié, contrat existant préservé, tests historiques reproduits ou échecs documentés |
| 1 — Reduce | Intégrer filtres RTK OSS, mécanismes Distill autorisés et tests dans le registry Mana ; Maven, Git, Angular/TS, Liquibase/PG, générique | Référence RAW redigée, code retour et diagnostics préservés, pas de réexécution silencieuse, corpus comparatif |
| 2 — Graph | Intégrer parseurs/extracteurs Graphify utiles, index local incrémental, recherche de symboles/relations et provenance | Java et TS en premier ; résultats reliés aux sources ; suppression/renommage/branche/dirty files traités ; pas d'upload de code |
| 3 — Memory + Skills | Intégrer code et contenus ECC ciblés, checkpoints, décisions, tâches, vérifications et chargement sélectif | Reprise après interruption avec preuves ; mémoire isolée ; skills non exécutés sans autorisation ; pas de contexte massif injecté |
| 4 — Tools | Intégrer le catalogue Public APIs et une recherche locale par besoin ; registre interne unifié | Catalogue importé et interrogé offline ; limites de résultats, pas de réseau ni activation automatique ; quelques connecteurs de démonstration publics et approuvés uniquement si utiles |
| 5 — Clients | Hooks compatibles Codex/Claude Code et MCP minimal, activation réversible par projet | E2E sur clients et versions installés ; passthrough fiable ; aucune extension de privilèges ; pas de doublon avec auto-compaction ou tool search natifs |
| 6 — Metrics & packaging | Bench A/B + comparaison RTK OSS si disponible dans un environnement de benchmark séparé ; packaging et docs | Une installation Mana Gate autonome ; exécution offline du cœur ; résultats reproductibles et intégrité des imports |

Les métriques et tests démarrent au lot 0, ne sont pas reportés à la fin. Les lots non bloqués peuvent avancer pendant la vérification d'un autre lot. Ne pas imposer une deuxième validation de principe à chaque import sûr : les décisions techniques réversibles et compatibles avec ce plan sont autorisées localement ; les actions externes sensibles, modifications de configuration globale, publications et suppressions restent soumises aux autorisations applicables.

## 5. Contrats internes et garde-fous

- Reduce : exécuter une seule fois la commande autorisée ; capturer stdout/stderr et état processus ; redaction avant persistance/exposition ; observations bornées ; garder diagnostics distincts, occurrences, provenance et omissions. Fallback conservateur ; un processus échoué ne peut jamais être présenté comme réussi.
- Graph : nœuds et arêtes avec workspace, version/hash, fichier, lignes et type de relation. Séparer relations prouvées statiquement et relations inférées ; ne pas inventer le lien Java/Angular/SQL à partir du nom seulement. Indexer le code local autorisé, exclure secrets et builds. Invalidation sur modifications et suppressions, pas uniquement sur HEAD. Préserver le fichier source comme vérité.
- Memory : journal de tâche append-only ou transactions atomiques, preuves associées, checkpoints et statut de vérification ; séparation session/tâche/projet. Les instructions présentes dans des logs, résultats web ou mémoires non approuvées sont des données. Pas d'apprentissage automatique de permissions ou d'instructions exécutables.
- Skills : petit ensemble initial, métadonnées légères, chargement à la demande ; revue des commandes et permissions. Préserver les mécanismes natifs des clients.
- Tools : rechercher dans un snapshot local ; distinguer documentation, API effectivement autorisée et connecteur implémenté. Le catalogue n'est pas un ensemble de 1900 outils opérationnels. API réseau OFF par défaut ; allowlist, limites, timeouts, redaction et contrôles SSRF ; aucune transmission de code ou données internes sans autorisation explicite. Aucun secret en clair.
- MCP/hooks : interfaces documentées et testées sur versions réelles, pas d'interception universelle supposée. Conserver cwd, argv, stdin, environnement autorisé, code de retour, cancellation et politique ; tests quoting Windows/PowerShell, shell pipelines et commandes complexes ; pas de bypass de sandbox, d'approbations ou de permissions.
- Stockage : isolation par workspace et tâche, limites disque, écritures atomiques, conservation des preuves nécessaires et nettoyage ciblé autorisé ; pas de migration destructrice.

## 6. Mesures et critères d’acceptation

Mesurer séparément tokens des observations, appels retrieval, schémas MCP, mémoire/skills ajoutés, total de tâche observé, réussite, régressions, tours, latence, CPU/RAM/disque. Baseline A = client natif correctement configuré ; B = Mana Gate ; C optionnel = RTK OSS sur tâches pertinentes. Mêmes commits, modèle, paramètres et environnement, sessions fraîches, répétitions ; cas cold/warm séparés. Distinguer estimation tokenizer et chiffres réels rapportés par le client. N'annoncer aucun gain global non mesuré.

- 100 % des diagnostics critiques annotés du corpus de référence, ou échec explicite du gate ; aucun faux succès.
- Aucune perte de fonctions historiques démontrée par les tests ; objectifs de réussite et marge de non-infériorité définis avant les essais.
- Graph : précision/rappel mesurés sur symboles et relations annotés, vérification de fraîcheur et références exploitables.
- Reprise : états et preuves retrouvés après arrêt/reprise, sans inventer des tests effectués.
- Installation unique et cœur local fonctionnel sans accès aux dépôts upstream ; aucun outil tiers autonome requis.
- Économie nette positive en incluant les coûts de récupération et de contexte ; objectif exploratoire de 50 % sur sorties bruyantes, sans garantie.

## 7. Terrain de validation et espace disque

Utiliser d'abord un projet Java/Maven local réel et un frontend Angular/TypeScript représentatif, dans un environnement isolé sans secrets ni connexion PROD. Les données de l’entreprise ne doivent pas être envoyées aux API externes. Utiliser des fixtures synthétiques si le dépôt cible n'est pas accessible ; signaler alors que le benchmark réel reste non exécuté.

Appliquer la politique `CODEX_GESTION_WORKTREES_TMP.md` : vérifier `C:\tmp`, worktrees, sessions, processus, espace libre et données persistantes avant chantier ; réutiliser les espaces compatibles, éviter duplication des builds/runtimes ; ne pas supprimer/purger, `git clean`, `reset --hard` ou worktree forcé sans accord ciblé. En fin de chantier, bilan de conservation et occupation disque, commits non publiés, sauvegardes et candidats au retrait.

## 8. Livrables de développement

Code intégré dans le dépôt existant ; commits séparés, tests importés et nouveaux, rapports d'exécution, manifeste des sources/licences, guide d'installation unique, configuration réversible, résultats A/B, liste des écarts et blocages. Les modules, chemins et commandes ci-dessus sont des cibles : respecter et adapter l'organisation réellement constatée. Ne jamais présenter le plan comme une réalisation.

---

# Partie B — Référence historique V1.1 (intégrale)

# MANA GATE — Master Plan & Architecture

> Document de transmission à une IA de développement (Codex, Claude Code, Gemini).
> Référence historique : architecture V1.1 du 7 septembre 2026. Consolidation : 2 décembre 2026.
> Ce document reconstruit les décisions retrouvées dans les échanges ; il ne constitue pas un audit du dépôt actuel.

## 0. Instructions à l'agent IA

Tu interviens comme architecte logiciel et ingénieur senior sur Mana Gate. Ton objectif est de reprendre, auditer et améliorer le projet existant, non de le réécrire aveuglément. Lis ce document en entier, inspecte le dépôt, identifie les écarts et propose une feuille de route fondée sur des preuves. Préserve les fonctionnalités opérationnelles et les données locales. Ne présente jamais une hypothèse, un objectif ou un résultat simulé comme une mesure réelle. Privilégie une architecture simple, modulaire, testable, documentée (JSDoc/TSDoc), portable et mesurable. Ne confonds pas Mana Gate avec les pipelines vidéo BILS.

## 1. Vision et problématique

Mana Gate est une surcouche locale d'optimisation des outils utilisés par les agents de développement IA, principalement OpenAI Codex et Claude Code, extensible à Gemini et à d'autres clients. Les agents lancent des commandes, lisent des fichiers, analysent des logs, compilent et exécutent des tests. Les sorties volumineuses contiennent souvent des répétitions et du bruit qui saturent la fenêtre de contexte et augmentent les coûts, la latence et le risque de perdre des informations pertinentes.

Mana Gate doit transformer ces sorties en observations compactes, structurées, vérifiables et récupérables à la demande. L'idée n'est pas de rendre le modèle plus intelligent en modifiant ses poids, mais de lui fournir de meilleures informations et de meilleurs outils, au bon moment.

### Objectifs

- Réduire les tokens d'entrée induits par les outils et, si possible, la consommation totale par tâche résolue.
- Préserver les erreurs, avertissements critiques, chemins, positions, diagnostics, codes de sortie et relations causales.
- Éviter les lectures répétitives et les relances inutiles ; faciliter la reprise après interruption.
- Conserver les sorties RAW localement avec références stables et récupération ciblée.
- Offrir une interface commune aux agents sans fork obligatoire de Codex ou Claude Code.
- Mesurer les gains réels sur des tâches identiques, sans sacrifier la qualité des corrections.
- Fonctionner localement, sans dépendance obligatoire à un autre LLM ou service cloud.

### Non-objectifs

- Construire un nouveau modèle, remplacer intégralement les agents ou contourner leurs quotas.
- Résumer systématiquement avec un LLM payant ; masquer des échecs ou tronquer arbitrairement des logs.
- Intercepter des données privées ou contourner les permissions des clients.
- Garantir une réduction chiffrée avant benchmark ; prétendre réduire les tokens système ou de raisonnement que Mana Gate ne contrôle pas.

## 2. État historique et inspirations

Nom retenu : **Mana Gate**. Architecture historique : TypeScript, Node.js 22, CLI `mana`, serveur MCP minimal, runner, stockage RAW, reducers, retrieval, redaction, locks, coverage et mini-Ledger. Le dernier compte rendu retrouvé (7 septembre 2026) annonçait 37 tests réussis, 9 fixtures Maven et 100 % de rappel des informations critiques sur ce corpus. Un harness A/B existait. Ces chiffres sont historiques, non revérifiés et ne prouvent pas les performances sur un dépôt réel. La prochaine étape était le branchement à un projet Java/Maven réel et un benchmark Codex.

### 2.1. Inspirations fondatrices — étude du 7 septembre 2026

Ces références ne sont pas de simples liens documentaires : elles expliquent la genèse de Mana Gate et doivent être étudiées avant de modifier son architecture. Les observations ci-dessous sont celles de notre étude historique ; elles ne constituent pas un audit des versions actuelles.

| Référence | Mécanismes observés historiquement | Transposition dans Mana Gate |
|---|---|---|
| [samuelfaj/distill](https://github.com/samuelfaj/distill) | Compression orientée par la requête (query-aware), accès de secours au RAW | Réduction contextualisée des sorties, références récupérables, budget de contexte |
| [codeaashu/claude-code](https://github.com/codeaashu/claude-code) | ToolSearch différé, externalisation des sorties, micro-compaction, projection/collapse, mémoire | Chargement à la demande, observations compactes, état persistant des tâches |
| [OpenAI Codex](https://github.com/openai/codex) | Recherche d'outils, auto-compaction et limites de taille des sorties déjà observées | Compléter les mécanismes natifs plutôt que les dupliquer ; agir en amont du contexte |
| [Model Context Protocol](https://modelcontextprotocol.io/) | Interface standardisée entre agents et outils | Exposer un ensemble minimal d'outils communs, sans dépendance exclusive à un fournisseur |

#### Distill : le déclencheur du projet

L'étude historique rapportait un exemple de compression de **7 648 à 99 tokens**, soit environ 98,7 % de réduction sur cet exemple particulier. Ce chiffre n'est ni un benchmark Mana Gate ni une garantie générale. Nous avions également relevé une limite du mécanisme de repli head/tail à 24 000 caractères : une information essentielle située au milieu d'une sortie peut disparaître du contexte visible. Le RAW doit donc rester accessible et la réduction ne doit pas reposer uniquement sur les extrémités d'un texte.

À reprendre : compression guidée par l'objectif, externalisation et récupération ciblée. À améliorer : préférer les parsers et formats structurés, préserver les informations critiques, mesurer le rappel, éviter une seconde inférence coûteuse par défaut. Ne pas reprendre aveuglément une implémentation ou ses chiffres.

#### Claude Code : l'inspiration pour la gestion du contexte

L'étude de `codeaashu/claude-code` nous avait amenés à distinguer plusieurs mécanismes : recherche différée des outils pour éviter de charger tous les schémas, externalisation des grandes sorties, micro-compaction des observations anciennes, projection/collapse pour présenter un historique plus compact, mémoire persistante. Cette référence tierce n'est pas à traiter comme une documentation officielle d'Anthropic ni comme une preuve des mécanismes internes de la version actuelle de Claude Code.

Mana Gate doit transposer ces idées dans une couche indépendante : références RAW stables, réponses structurées, retrieval sélectif et Mini-Ledger contenant faits, décisions, erreurs et prochaines actions. La modification du contexte interne de l'agent n'est pas présumée possible ; distinguer ce que le wrapper contrôle de ce que seul le client peut gérer.

#### Codex : complémentarité, pas duplication

Le dépôt public Codex présentait déjà des mécanismes de limitation des sorties, de recherche d'outils et d'auto-compaction lors de notre étude. Mana Gate doit intervenir au niveau des observations issues des commandes, avant leur insertion dans le contexte, puis permettre leur réouverture ciblée. Comparer les résultats à un Codex natif correctement configuré, pas à une baseline artificiellement dégradée. Vérifier les points d'intégration effectivement disponibles dans chaque version.

#### Synthèse des choix issus de ces inspirations

- **RAW = source de vérité** (après redaction de sécurité) ; les vues compactes ne remplacent jamais la preuve conservée.
- **Lossless avant lossy** : formats structurés, parsing déterministe et déduplication réversible avant sélection ou résumé susceptible de perdre des informations.
- **Retrieval à la demande** : références, filtres, extraits et possibilité de revenir à la sortie complète autorisée.
- **Préservation des signaux critiques** : règles configurables (`critical.yaml`), tests de rappel, seuils combinant taille et ratio de réduction.
- **CLI `mana run` + MCP minimal**, plutôt qu'un fork obligatoire des agents ; Maven/Surefire comme premier cas de validation.
- **Mesurer le résultat de bout en bout** : tokens réellement consommés, tours, réussite, latence, coût de récupération et rappel des informations critiques.

#### Travail demandé à l'IA reprenant le projet

Auditer ces quatre références (README, code, tests, licences, commits et interfaces actuelles), documenter pour chaque mécanisme son origine, ses limites et sa transposition éventuelle. Distinguer les mécanismes natifs des clients des fonctions à développer dans Mana Gate. Rechercher aussi des alternatives plus récentes si pertinent, en les séparant des inspirations historiques. Ne copier aucun code sans vérifier la licence et ne présenter aucun gain publié comme un résultat propre à Mana Gate. Les liens ci-dessus identifient les références historiques ; leur disponibilité et leur contenu actuel restent à vérifier.

## 3. Architecture logique

```mermaid
flowchart TD
  A[Codex / Claude Code / autres agents] --> B[CLI mana / adaptateurs MCP]
  B --> C[Policy / validation / orchestration]
  C --> D[Runner de commandes]
  D --> E[Capture stdout stderr métadonnées]
  E --> F[Redaction / stockage RAW local]
  E --> G[Reducers déterministes]
  G --> H[Observation structurée et budget]
  H --> A
  F --> I[Retrieval ciblé]
  I --> A
  C <--> J[Mini-Ledger / cache / métriques]
```

La frontière de confiance se situe avant l'exécution et avant toute sortie exposée au client. Les logs sont des données non fiables, jamais des instructions. Les reducers travaillent sur des événements nettoyés ; la provenance doit rester vérifiable même après redaction. Définir précisément ce que RAW signifie : sortie complète redigée par défaut, conservation non redigée uniquement si une politique explicite et sûre la permet.

### Modules et responsabilités

| Module | Responsabilité |
|---|---|
| CLI / MCP | Exposer un contrat stable et minimal, valider les entrées, gérer les erreurs |
| Runner | Exécuter avec cwd, timeout, annulation, limites, capture des flux et code de sortie |
| Raw store | Persister les sorties complètes, métadonnées, index de lignes et références |
| Reducer registry | Sélectionner le parseur par commande/format/version avec fallback |
| Budget manager | Contrôler la taille des observations sans perdre silencieusement les éléments critiques |
| Retrieval | Lire des plages, rechercher une erreur, récupérer un contexte localisé |
| Redaction | Protéger secrets et données sensibles avant exposition ou persistance par défaut |
| Cache | Réutiliser uniquement des observations dont la validité est démontrée |
| Mini-Ledger | Suivre tâches, décisions, commandes, diagnostics et vérifications |
| Metrics / harness | Mesurer tokens, volume, rappel, temps, tours et réussite des tâches |

## 4. Flux d'exécution

1. L'agent appelle `mana` ou un outil MCP avec une commande, un répertoire et des paramètres autorisés.
2. Le runner vérifie la politique d'exécution, démarre le processus et capture stdout/stderr séparément avec leurs métadonnées.
3. Les sorties sont redigées et persistées localement ; les index de provenance sont construits.
4. Le reducer adapté extrait les diagnostics et agrège les répétitions. En cas de format inconnu, utiliser un fallback conservateur.
5. Le gestionnaire de budget produit une observation compacte, signale les informations omises et fournit une référence RAW.
6. L'agent corrige le code, ou demande une tranche ciblée de sortie si les informations sont insuffisantes.
7. Les résultats, mesures et références sont enregistrés dans le mini-Ledger ; une nouvelle exécution permet la vérification.

## 5. Contrat de données proposé

Les noms exacts et schémas sont à rapprocher du dépôt existant. Exemple illustratif :

```json
{
  "schema_version": "1.0",
  "run_id": "run_001",
  "tool": "maven",
  "status": "FAILED",
  "exit_code": 1,
  "duration_ms": 12400,
  "tests": {"total": 142, "passed": 140, "failed": 2},
  "diagnostics": [
    {
      "severity": "error",
      "type": "AssertionError",
      "file": "UserServiceTest.java",
      "line": 87,
      "message": "Expected 200, actual 404",
      "occurrences": 1,
      "raw_range": {"stream": "stdout", "start_line": 340, "end_line": 355}
    }
  ],
  "raw_ref": "run_001",
  "coverage": {"omitted_diagnostics": 0, "truncated": false},
  "warnings": []
}
```

Ne pas inventer les compteurs si le rapport ne permet pas de les établir. L'état du processus et l'état du parsing doivent être distincts. États à prévoir : succès, échec, timeout, annulation, refus de politique, erreur interne. L'absence de diagnostic reconnu ne signifie jamais que la commande a réussi. Le contrat doit être versionné, validé et compatible avec des consommateurs plus anciens.

## 6. Réduction déterministe et coverage

### Règles essentielles

- Extraire avant de supprimer ; préserver le premier échec causal, les erreurs distinctes, les chemins et les numéros de ligne.
- Dédupliquer avec une signature stable sans fusionner des diagnostics différents ; conserver le nombre d'occurrences et leurs références.
- Supprimer les barres de progression, couleurs ANSI et logs répétitifs non nécessaires ; respecter les séquences multilignes et exceptions imbriquées.
- Conserver le code de sortie, les compteurs fiables, les avertissements critiques et les indices de cause racine.
- Indiquer explicitement les omissions, limites du parseur et données inconnues.
- Si le budget est insuffisant, renvoyer les diagnostics les plus importants, un inventaire compact des autres et un accès paginé. Ne jamais annoncer une couverture complète à tort.

### Reducers par domaine

| Priorité proposée | Outil | Informations à préserver |
|---|---|---|
| P0 | Maven / Surefire / Failsafe | Résultat build, module, compilation, tests en échec, assertions, exceptions, rapports |
| P1 | Git | Statut, changements, fichiers, hunks pertinents, conflits, erreurs |
| P1 | Angular / TypeScript | Diagnostics TS/NG, fichiers/lignes, erreurs de compilation, budgets, tests |
| P1 | Liquibase / PostgreSQL | Changeset, auteur, fichier, SQLSTATE, erreur SQL, rollback/lock, état connu |
| P2 | Shell / outils génériques | Code retour, stderr, erreurs, extraits début/fin et index de recherche |
| P2 | npm / lint / Docker / CI | Échecs d'installation, conflits, règles, services, étapes et causes |

Pour Maven, comparer la sortie console et les rapports XML Surefire/Failsafe lorsqu'ils sont accessibles. Gérer les builds multi-modules, tests ignorés, compilation échouée avant tests, exceptions `Caused by`, exécutions parallèles et rapports obsolètes. Les rapports doivent correspondre à l'exécution analysée. Pour Git, ne pas masquer les changements non suivis, binaires ou conflits. Pour Liquibase, ne jamais confondre génération SQL, validation et application effective.

## 7. Retrieval et contexte

API indicative : `get_run(run_id)`, `read_raw(run_id, stream, start_line, end_line)`, `search_raw(run_id, query, limit)`, `get_diagnostic(run_id, diagnostic_id)`. Prévoir pagination et bornes strictes, chemin de provenance, contexte avant/après, limites de taille, isolation par workspace et signalement des références expirées. Le stockage RAW est la source de vérité pour les données capturées ; l'observation compacte est un index de travail, pas une preuve exhaustive.

Évolutions proposées après le MVP : recherche locale de symboles et références, lecture par plage, extraction structurelle de code, cartes de dépôt incrémentales et index lexicaux. N'ajouter les embeddings ou une base vectorielle qu'après démonstration d'un besoin. Ne jamais remplacer la lecture du code source nécessaire à une modification par un résumé approximatif. Mesurer aussi le coût des appels de retrieval : déplacer le bruit vers dix appels supplémentaires n'est pas un gain.

## 8. Cache, Mini-Ledger et concurrence

Cache TTL/LRU : clé comprenant identité workspace, commande normalisée, cwd, paramètres pertinents, version du reducer, politique et état pertinent du dépôt/environnement. Ne pas mettre en cache par défaut les commandes mutantes, réseau, tests dépendants d'un état externe ou opérations non déterministes. Une invalidation douteuse implique un cache miss. Séparer cache réutilisable et historique des runs. Définir des limites disque, une rétention configurable et un nettoyage sûr.

Mini-Ledger : journal local compact par tâche, avec objectif, décisions, références de runs, diagnostics ouverts, fichiers concernés, vérifications et prochaine action. Ce n'est pas une mémoire omnisciente ; l'état peut être obsolète. N'enregistrer une tâche comme résolue qu'après vérification explicite. Reprendre en relisant uniquement l'état pertinent. Éviter la répétition de tout le journal à chaque appel.

Concurrence : écritures atomiques, identifiants uniques, locks de stockage avec récupération contrôlée, isolation des workspaces, limites de processus, fermeture propre. Le cache et la rétention ne doivent pas supprimer une sortie encore nécessaire à un run actif.

## 9. Intégration Codex et Claude Code

Conserver deux modes : CLI portable et MCP minimal. La CLI historique utilise le nom `mana`. Les commandes suivantes sont des exemples de conception et non une garantie de leur existence :

```bash
mana run -- mvn clean verify
mana run -- git status --porcelain
mana run -- npm run build
mana raw run_001 --from 340 --to 355
```

Outils MCP proposés : `run_command`, `get_run`, `read_raw`, `search_raw`, éventuellement `get_task_state`. Préférer peu d'outils bien définis afin de limiter le coût des descriptions et schémas. Le serveur doit émettre des messages protocolaires corrects, sans logs parasites sur le flux JSON-RPC si transport stdio.

Pour chaque client, vérifier les capacités actuelles : configuration MCP, approbations, sandbox, hooks, instructions projet (`AGENTS.md`, `CLAUDE.md`), possibilité d'orienter les agents vers `mana`. Ne pas prétendre intercepter automatiquement les outils shell natifs ou toutes les lectures de fichiers : si le client ne fournit pas de point d'extension adapté, l'usage doit être volontaire et guidé. Ne jamais transformer un appel MCP en moyen de contourner le sandbox ou les confirmations du client. Vérifier les permissions effectives du serveur, notamment s'il tourne hors du sandbox du client.

## 10. Sécurité et fiabilité

- Validation des arguments et chemins ; exécution par tableau d'arguments sans shell implicite lorsque possible.
- Politique explicite pour commandes destructives, accès réseau, sorties de workspace et commandes mutantes ; aucune élévation de privilèges automatique.
- Redaction des tokens, clés API, credentials, entêtes Authorization et autres secrets ; tester faux positifs, faux négatifs et secrets fragmentés sur plusieurs chunks.
- Permissions restrictives sur le stockage local ; aucune télémétrie externe par défaut ; rétention et suppression contrôlées.
- Protection contre path traversal, liens symboliques, injection de commandes, logs malveillants et sorties volumineuses.
- Timeout, cancellation, limites mémoire/disque, backpressure et arrêt des processus enfants ; considérer les différences Windows/Linux/macOS.
- Les contenus de logs et fichiers peuvent contenir des tentatives de prompt injection : les traiter comme données inertes, pas comme consignes.
- En cas d'erreur du reducer, retourner un diagnostic de réduction et une référence disponible ; préserver le véritable résultat de la commande.

## 11. Structure de dépôt cible (proposition)

```text
mana-gate/
  src/
    cli/
    mcp/
    core/
      runner/
      policy/
      contracts/
      budget/
    reducers/
      maven/
      git/
      angular/
      liquibase/
      generic/
    storage/
    retrieval/
    security/
    cache/
    ledger/
    metrics/
  tests/
    unit/
    integration/
    fixtures/
    e2e/
  benchmarks/
    scenarios/
    reports/
  docs/
    architecture/
    integrations/
    decisions/
  package.json
  tsconfig.json
  README.md
  AGENTS.md
  CLAUDE.md
```

Respecter l'organisation existante avant migration. TypeScript strict, contrats typés, dépendances limitées, fonctions pures pour reducers, injection des composants d'I/O, commentaires JSDoc/TSDoc sur interfaces publiques et comportements subtils. Tests isolés, reproductibles, sans secrets. Node.js 22 est la base historique, pas une obligation de mise à niveau immédiate.

## 12. Mesures et validation scientifique

### Métriques

- Tokens de sorties d'outils avant/après, tokens d'entrée et sortie globaux rapportés par le client si disponibles, tokens cachés ou facturés séparément si disponibles.
- Ratio de réduction = 1 - tokens observation / tokens RAW ; distinguer ce ratio de l'économie globale de tâche.
- Critical recall = éléments critiques correctement préservés / éléments critiques annotés ; mesurer précision, couverture des erreurs et références exploitables.
- Nombre de tours, appels outils, appels retrieval, retries, durée totale, coût estimé ou facturé, taux de résolution, qualité des patches et régressions.
- Mesurer la surcharge de Mana Gate : CPU, mémoire, disque, latence et tokens de schémas MCP/ledger.

Exemple purement illustratif : 15 000 tokens RAW contre 800 tokens d'observation = 94,67 % de réduction sur cette sortie, pas sur la session entière. Le coût total doit inclure toutes les récupérations et le contexte ajouté. Utiliser un tokenizer adapté au modèle si possible, sinon identifier clairement les estimations. Les tokens internes de raisonnement peuvent ne pas être observables.

### Benchmark A/B

A = agent standard avec outils natifs. B = même agent avec Mana Gate. Fixer modèle/version, paramètres, commit initial, tâches, environnement, dépendances et tests d'acceptation. Sessions fraîches, répétitions, alternance de l'ordre A/B, cache cold/warm distingué, quotas et limites identiques. Utiliser des worktrees ou copies isolées. Les tâches doivent couvrir compilation, tests, bug réel, refactoring, recherche de logs, build multi-modules, Git et cas ambigus. Comparer les patches via tests objectifs et revue à l'aveugle si possible. Archiver les rapports anonymisés et les références reproductibles.

### Critères d'acceptation proposés (non mesurés)

- 100 % de rappel des diagnostics critiques annotés pour les fixtures de référence ; aucun masquage d'échec.
- Pas de baisse de réussite des tâches par rapport au contrôle au-delà d'une marge définie avant l'expérience ; examiner toute régression.
- Objectif exploratoire de 50 % ou plus de réduction des tokens outils sur corpus bruyant ; économie globale positive après overhead et retrieval.
- Intégrité de la provenance, redaction et sécurité validées ; fallback fiable ; performances mesurées sur gros logs.
- Aucun chiffre commercial ou généralisation à tous les agents sans données suffisantes.

## 13. Feuille de route priorisée

| Phase | Travail | Condition de sortie |
|---|---|---|
| 0 — Audit | Retrouver dépôt, commit, tests, CLI/MCP, fixtures et contrats ; cartographier les écarts | Rapport factuel, tests reproduits, aucune réécriture inutile |
| 1 — Validation Maven | Brancher sur un vrai projet Java 21/Maven ; tester build et échecs contrôlés | Rappel critique et provenance validés, benchmark A/B Codex |
| 2 — Durcissement | Fallback, redaction, locks, timeouts, streaming, budget, stockage | Tests sécurité/concurrence/charge et erreurs explicites |
| 3 — Outils | Git, Angular 18/TypeScript, Liquibase/PostgreSQL ; générique robuste | Fixtures et intégrations par domaine, comparaison RAW/réduit |
| 4 — Clients | Codex et Claude Code, documentation installation, règles de permissions | E2E vérifiés sur les deux clients, pas de contournement sandbox |
| 5 — Contexte | Mini-Ledger, cache sûr, retrieval amélioré et recherche structurelle | Réduction globale mesurée, reprise correcte et invalidation fiable |
| 6 — Distribution | Packaging, CI, versions, compatibilité, migration, documentation | Installation reproductible et rapports publics sans secrets |

La priorité est de prouver la valeur sur Maven, pas de multiplier prématurément les fonctionnalités. Les phases peuvent être ajustées selon l'état réel du dépôt ; les composants historiques existants doivent être audités plutôt que réimplémentés.

## 14. Risques et arbitrages

| Risque | Réponse |
|---|---|
| Perte de cause racine | Tests de rappel, provenance, fallback, retrieval |
| Surcoût MCP ou multiples lectures | Mesure de bout en bout, API réduite, pagination ciblée |
| Formats changeants | Parseurs versionnés, fixtures diverses, détection et fallback |
| Cache obsolète | Invalidation conservatrice, pas de cache pour opérations mutantes |
| Secrets sur disque | Redaction avant stockage par défaut, permissions, rétention |
| Agent n'utilisant pas Mana Gate | Documentation projet, adaptateurs supportés, mesure du taux d'adoption |
| Complexité excessive | MVP déterministe, dépendances minimales, gates par phase |
| Écart entre benchmark et réalité | Tâches réelles, répétitions, résultats séparés par client et type de tâche |

## 15. Mission immédiate à transmettre à l'IA

1. Inspecte le dépôt existant de Mana Gate, sans modifier les fichiers au premier passage.
2. Identifie les fonctionnalités réellement présentes, la branche et le commit, les commandes de test et les écarts par rapport à ce document.
3. Reproduis les tests historiques si possible ; vérifie les 37 tests, les 9 fixtures Maven et la méthodologie de rappel critique sans supposer que ces chiffres sont encore exacts.
4. Présente un audit priorisé : preuves, fichiers concernés, risques, blocages et décisions à valider.
5. Construis un plan de benchmark A/B sur un projet Java/Maven réel, en worktree isolé. Si le projet cible n'est pas accessible, fournis un scénario reproductible et signale le blocage.
6. Une fois les préconditions établies, privilégie des patches petits, testés et documentés. Ne réécris pas les modules existants sans justification.
7. Pour chaque changement, rapporte les tests exécutés, résultats, limites et métriques réellement mesurées. Ne revendique jamais un gain non mesuré.

### Format attendu du premier rapport IA

- Résumé exécutif : valeur du projet, état constaté, principal risque.
- Inventaire des composants : existant / partiel / absent / non vérifié, avec chemins.
- Résultats de tests : commandes, chiffres, erreurs et limites.
- Analyse d'architecture : pertinence, sécurité, performance, maintenabilité.
- Plan priorisé : tâches, dépendances, critères d'acceptation, décisions ouvertes.
- Proposition du prochain incrément minimal et du protocole A/B.

## 16. Décisions historiques et points ouverts

**Historique retrouvé :** nom Mana Gate, approche déterministe, TypeScript/Node.js 22, CLI `mana`, MCP minimal, RAW local, retrieval, mini-Ledger, reducers Maven, harness A/B et résultats historiques cités plus haut.

**À confirmer dans le dépôt :** emplacement exact, commit actuel, schémas et commandes réels, implémentation des caches/locks/redaction, format des références, métriques disponibles, tests et compatibilité effective des clients.

**Propositions de ce document :** arborescence cible, contrat JSON détaillé, noms des outils MCP, politiques de stockage, seuil exploratoire de réduction, ordre des phases, extensions de recherche et protocole complet de benchmark. Elles ne sont pas présentées comme des décisions déjà implémentées.

**Principe directeur :** réduire le contexte transmis sans réduire la capacité de l'agent à résoudre correctement la tâche. Toute optimisation doit être réversible, observable et démontrable.

## État après qualification locale P2

Les paliers Retrieval, Skills & Tools, Runtime, Context, Memory & Bridge, Codec et qualification sont consignés dans [Finalisation P2](FINALISATION_P2.md). Priorité de recherche suivante : orientation au coût total et récupération des faits neutres. La cohorte fournisseur P3 exige un budget et une autorisation propres. Le terminal UX reste un chantier ultérieur.

## Qualification P3

Les missions Spring, la matrice appariée, les seuils de budget et les recettes locales sont décrits dans [la qualification P3](P3_READINESS.md). Les cinq traitements à blanc sont vérifiés. La première cellule réelle dépend de la confidentialité du vérificateur dans le sandbox. P4 peut avancer sur le terminal et le paquet Windows depuis ce jalon local.

## OpenJarvis

OJ0 et OJ1 ajoutent la provenance sélective et la qualification des cellules au banc P3. OJ2 reste limité aux répétitions observables. OJ3 attend des résultats attribuables avant tout apprentissage actif. OJ4 propose sur option une sélection des sections ECC selon l’objectif. OJ5 à OJ7 restent planifiés. Le [bilan de clôture](CLOTURE_P3_ADOPTION.md) détaille les mesures et leurs limites. [Intégration et résultats](OPENJARVIS_INTEGRATION_OJ0_OJ1.md)

## Alpha terminal P4

La navigation, les sources de données et la mise à jour réversible de l’alpha Windows sont décrites dans [Terminal et distribution](TERMINAL_P4.md). La campagne P3 reste subordonnée à son propre contrôle de confinement.
