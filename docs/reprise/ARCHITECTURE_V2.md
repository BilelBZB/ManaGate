# Mana Gate V2 — architecture cible et incrément actuel

Statut : conception validée, socle v0.1 préservé, premiers incréments intégrés. Les modules logiques ci-dessous ne sont pas tous réalisés. Le dépôt unique demeure la source de vérité.

## Carte logicielle

```mermaid
flowchart TD
  C[Codex / Claude Code / Gemini] --> A[CLI mana / MCP / adaptateurs hooks]
  A --> P[Politique / validation / orchestration de contexte]
  P --> R[Runner historique / Reduce]
  P --> G[Graph : extraction et interrogation]
  P --> M[Memory : sessions / ledger / décisions]
  P --> S[Skills : sélection progressive]
  P --> T[Tools : catalogue local / découverte]
  R --> X[Redaction avant persistance et exposition]
  X --> D[(RAW, index, graphes, état et audit locaux)]
  G --> D
  M --> D
  T --> D
  D --> B[Budget / retrieval / sélection des preuves]
  B --> C
  P --> K[Metrics / benchmark A/B / couverture]
  K --> D
```

La politique est une frontière transversale avant exécution et avant exposition, pas une couche facultative située après les modules. Le client conserve la décision, les permissions et son contexte interne. Le graphe ne remplace jamais la lecture de code nécessaire à une modification. Les outils externes sont désactivés tant que leur usage n'est pas explicitement autorisé.

| Composant | Base existante | Incrément V2 livré | Reste |
|---|---|---|---|
| Runner / Reduce | Maven, générique, capture, stockage | Filtre Liquibase adapté de RTK ; fallback si coût token non favorable | Registre complet des reducers, streaming et budget |
| Graph | Aucun extracteur intégré | Validation et interrogation d'un JSON Graphify, port du validateur | Import de l'extracteur AST, index incrémental, analyse Java/TS et SQL |
| Memory | État persistant, session par workspace | Adaptation ECC : identités de hook hachées par workspace | Journal par tâche, checkpoints, reprise inter-agents et décision validée |
| Context | Réduction et retrieval historiques | Réutilisation des capacités existantes | Planification de budget, compaction d'observations contrôlées par Mana, cache stable |
| Skills | Non confirmé | Manifeste des sources | Import ciblé ECC/Anthropic, profils et sélection |
| Tools | MCP minimal | Parseur et recherche de métadonnées Public APIs, CLI locale | Catalogue complet, découverte MCP, intégrations autorisées |
| Security | Redaction / classifieur / limites | Validation de l'identifiant local et des entrées nouvelles | Revue des vrais chemins, sandbox MCP, tests attaques et concurrence |
| Metrics | Compteurs estimés, couverture et harness | Fixtures RTK et tests hors ligne | Benchmarks Maven réels et session Codex A/B/C |

## Carte fonctionnelle

```mermaid
flowchart TD
  A[Demande de développement] --> B[Agent : définir objectif et périmètre]
  B --> C[Lire état et décisions pertinentes]
  C --> D[Graph : trouver symboles et dépendances]
  D --> E[Sélectionner skills et outils strictement utiles]
  E --> F[Exécuter via client / Mana autorisé]
  F --> G[Capturer et rediger la preuve RAW]
  G --> H[Reducer adapté + budget + références]
  H --> I[Agent : analyser et corriger]
  I --> J{Preuve suffisante ?}
  J -- Non --> K[Retrieval ciblé / source réelle]
  K --> I
  J -- Oui --> L[Tests et vérifications objectives]
  L --> M{Réussite ?}
  M -- Non --> F
  M -- Oui --> N[Checkpoint validé, métriques, rapport]
```

## Règles d'intégration

- Un dépôt, une CLI, un MCP minimal, un stockage local et un contrat de données. Le cache bare de récupération est un outil de chantier, jamais une dépendance runtime.
- Fichiers source amont copiés sans modification dans `references/upstream/snapshots/`, provenance et empreintes exactes ; adaptations dans `src/` ou modules natifs empaquetés avec Mana. Un seul cycle de release.
- TypeScript/Node 22 reste le socle. Rust/Python peuvent être intégrés si cela évite une réécriture coûteuse et si l'installation/portabilité sont démontrées ; ne pas convertir par principe.
- Aucune compaction du contexte interne de GPT n'est présumée accessible. Les hooks doivent être vérifiés client par client ; ne pas transformer une API MCP en contournement de la sandbox.
- La preuve de performance est la consommation totale par tâche résolue, jamais la seule réduction du texte des logs.

## Mana Bridge et continuité inter-agents

Mana Bridge est un adaptateur local entre la préparation métier dans ChatGPT Web et les agents de développement. Une spécification versionnée vit dans le Mini-Ledger. La clé de session dérive du chemin canonique du projet et de l’UUID de mission avec la fonction déjà adaptée d’ECC. Les observations, checkpoints et preuves de test restent dans les magasins Mana existants.

Le chemin livré est Mission Markdown/JSON → import explicite → révision contrôlée par empreinte → delta → agent destinataire. Les lectures ciblées interrogent la mission, le checkpoint et Mana Graph. Le rapport associe les critères métier aux références d’exécution explicitement désignées. Les preuves techniques et l’acceptation métier ont des états distincts.

| Étape | État et preuve |
|---|---|
| Échanges de fichiers, versionnement, delta, isolation et conflits | CLI et tests Bridge dans le dépôt |
| Récupération Graph/Memory et rapport par mission | Commandes context et report |
| Coût de transmission | Comparaison signée du JSON intégral et du delta en tokens o200k_base |
| ChatGPT Web direct | Faisabilité documentée. Prochaine étape sur un workspace de test avec autorisation par projet, endpoint ou tunnel dédié et opérations de lecture sélectionnées |
| Évaluation de la continuité | Comparer les relectures, les critères effectivement validés, les conflits et le coût complet sur des missions multi-agents réelles |

Voir [guide Mana Bridge](../mana-bridge.md), [matrice des sources](INTEGRATION_MATRIX.md) et [mesures de reprise](VALIDATION_WINDOWS.md).

## Moteur de contexte et architecture étendue

Le [jalon Context, Reduce, Codec et Metrics](CONTEXT_2026-12-03.md) décrit le pipeline publié, ses limites et le rôle des douze sources de recherche supplémentaires. La [recette A–F](BENCHMARK_AF.md) remplace la matrice du pilote pour les comparaisons futures. Le ledger, les chemins RAW, les réducteurs et les coûts sont partagés entre les modules. Le Codec est une étape interne de ce pipeline.
