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
