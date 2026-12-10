# Benchmark de qualité agent (R3) — préparation

Objectif : comparer la réussite réelle du travail de l'agent, pas seulement la compression locale. Les mesures portent sur les tâches réussies, les bugs corrigés, les régressions, les tests, les tokens fournisseur et la latence, pour Mana Gate face à RTK, Context Mode et l'agent seul.

**Aucune campagne fournisseur ne démarre sans un budget explicite autorisé par Bilel.** Ce document prépare la campagne ; il ne la lance pas.

## Ce qui existe déjà (réutilisé, pas redéveloppé)

| Élément | Où | État |
|---|---|---|
| Protocole A–F, missions stock 1 à 5, vérificateurs indépendants, carré latin | `docs/reprise/BENCHMARK_AF.md`, `benchmarks/prepare-stock.mjs`, `benchmarks/verify-stock-extension.mjs` | Développé, testé. Rédigé pour le lanceur TypeScript : à rejouer avec le binaire Rust |
| Extraction des compteurs fournisseur d'un transcript Codex | `mana benchmark transcript <rollout.jsonl>` | Développé, natif, parité testée |
| Synthèse appariée des essais : réussite, régressions, faits critiques perdus, tokens d'entrée, de cache, de sortie et de raisonnement, tours, outils, relectures, durée, CPU, mémoire, disque, coût par tâche acceptée | `mana benchmark <runs.jsonl>` (TypeScript et natif) | Développé, natif, parité testée (`metrics-parity.mjs`). Bras **G (Context Mode) ajouté**, parité 0 écart |
| Harnais P3 : isolation, correcteurs scellés, budget, essais à blanc sans fournisseur | `benchmarks/p3/` | Développé, testé, P3 clos (`docs/reprise/CLOTURE_P3_ADOPTION.md`) |
| Mesures locales sans fournisseur | `abcd.mjs`, `mcp-persistent.mjs`, `search-inventory-parity.mjs` | Développé, mesuré sous Linux, à qualifier sous Windows |

## Bras

| Bras | Surface |
|---|---|
| A | Agent seul, sortie native |
| B | RTK 0.49.0 sur les outils enregistrés |
| C | Réducteurs Mana Gate (binaire Rust) |
| D | C avec Context et Codec automatiques |
| E | D avec Graph, mémoire de mission, skills et catalogue d'outils (appels réellement observés) |
| F | E avec transmission entre deux agents (Bridge), pour la mission 4 |
| **G** | **Context Mode 2.2.11 en serveur MCP (`server.mjs --agent codex`), Node 24 portable, dossier isolé** |

## Mesures par essai

Une ligne JSON par essai, au format accepté par `mana benchmark` :
- **qualité :** `success` (vérificateur indépendant, distinct du code de sortie de l'agent), `regressions`, `criticalLost` ;
- **tokens fournisseur** (pas d'estimation) : `input`, `cached`, `output`, `reasoning` ;
- **travail :** `turns`, `tools`, `retrieval` (tokens de relecture) ;
- **ressources :** `wallMs`, `cpuMs`, `peakRssBytes`, `diskBytes`.

Les bugs corrigés correspondent aux missions 1 à 3 acceptées. Les tests sont les assertions des vérificateurs (MockMvc, Angular compilé, SQL embarqué), plus les tests ajoutés par l'agent, exécutés dans un témoin neuf.

Règles de lecture :
- une baisse de tokens accompagnée de plus de tours, d'une réussite plus faible ou d'une régression est un **échec d'optimisation** ;
- la référence est le coût par tâche acceptée, calculé par `mana benchmark` ;
- on compare des médianes de répétitions appariées, jamais des essais isolés.

## Plan de campagne proposé (à autoriser)

1. **Répétition à blanc, sans fournisseur.**
   - préparer les dépôts de tâche ;
   - contrôles positifs et négatifs de chaque vérificateur (`--reference`) ;
   - lanceurs A, B, C, G vérifiés avec le binaire Rust ;
   - `mana benchmark` sur des lignes synthétiques.

   Coût fournisseur : nul.
2. **Lot minimal.**
   - missions 1 à 5, bras A, B, C et G, 3 répétitions, un modèle et un effort fixes : 60 sessions ;
   - le budget est estimé à partir de la médiane de tokens d'une session réelle mesurée pendant la répétition à blanc, multipliée par 60 ;
   - le chiffre est soumis à Bilel avant tout lancement.
3. **Lot complet**, si le lot minimal est concluant : bras A à G, soit 105 sessions par modèle.

## Ce qu'il reste à faire avant la campagne

- Rejouer `BENCHMARK_AF.md` avec le binaire Rust (le lanceur visait `dist/cli/index.js`).
- Écrire le lanceur du bras G : profil client isolé avec Context Mode comme serveur MCP, sans autre outil optionnel.
- Faire passer à Codex, sous Windows, la répétition à blanc (JDK 21, Maven, Node, dépendances Angular de la recette stock).
- Obtenir l'autorisation de budget.
