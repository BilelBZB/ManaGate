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

## Répétition à blanc du 11 décembre 2026 (Linux, zéro appel fournisseur)

Script reproductible : `node benchmarks/agent-dry-run.mjs <lanceur mana> --out=<rapport.json>`. Résultat : **PASS**, 0 appel fournisseur.

**Vérificateurs indépendants sur les vrais dépôts de tâche** (`prepare-stock.mjs`) :

| Tâche | Témoin non corrigé (doit échouer) | Référence (doit réussir) | Mauvaise correction plausible (doit échouer) |
|---|---|---|---|
| SQL | FAIL ✔ | PASS ✔ | FAIL ✔ (`GREATEST(0, COALESCE(...))` : les NULL deviennent 0) |
| Angular | FAIL ✔ | PASS ✔ | FAIL ✔ (`!== undefined` au lieu de `!== null` : affiche « null ») |
| Spring | **NON EXÉCUTÉ** | **NON EXÉCUTÉ** | non défini |

Spring n'a pas tourné : Maven Central est inaccessible depuis ce bac à sable (« Non-resolvable parent POM »). Ce n'est ni un succès ni un échec. Le contrôle Spring est à faire sous Windows (Codex), avec JDK 21 et Maven.

**Comptabilité native (`mana benchmark`, Rust) sur des essais simulés A–G**, 2 tâches × 3 répétitions × 7 bras, avec des défaillances injectées :
- tâche non terminée (bras D, répétition 2) : comptée en échec, 2 réussites sur 3, coût par tâche acceptée en hausse (26 775 contre 22 200 pour A) ;
- régression (bras E, répétition 3) : comptée, et l'essai **n'est pas accepté** (le coût est divisé par 2 essais acceptés et non 3) ;
- fait critique perdu (bras F, répétition 1) : compté, et l'essai n'est pas accepté ;
- ligne avec plus de tokens en cache que d'entrée : refusée ;
- essai dupliqué : refusé ;
- bras G : résumé comme les autres.

Les chiffres de tokens de cette simulation sont synthétiques. Ils servent seulement à vérifier la comptabilité, jamais à mesurer un gain.

**Lanceurs adaptés au moteur Rust :**
- `benchmarks/tasks/stock/check.mjs` : les bras C à F passent par `mana observe -` du lanceur natif (le chemin historique `dist/cli/index.js` reste accepté pour rejouer les preuves anciennes). Le bras G est accepté et lance les vérifications sans enveloppe, comme A : Context Mode est le serveur MCP de l'agent, pas un enrobage des commandes. Contrôle : SQL de référence en bras C → `status=PASS` via le binaire Rust.
- `benchmarks/arm-profile.mjs` (nouveau) : écrit, uniquement dans un dossier isolé, le profil client d'un bras :
  - `codex-home/config.toml` et `.mcp.json`, avec exactement les serveurs MCP du bras : aucun pour A, B, M et H ; `mana mcp` pour C à F ; Context Mode seul pour G (`<node> server.mjs --agent codex`, données, HOME et USERPROFILE dans le dossier) ;
  - `env.json` : CODEX_HOME, MANA_HOME, MANA_BENCH_ARM, MANA_BENCH_CLI.

  Le script refuse un dossier non vide et ne touche à aucune configuration réelle de Claude ou Codex.

## Plan de campagne réelle et budget (non lancée)

1. **Étalonnage (à autoriser).**
   - 1 session réelle par bras A, B, C et G sur la mission SQL, soit 4 sessions avec un modèle et un effort fixés ;
   - objectif : mesurer la médiane réelle de tokens fournisseur par session (entrée, cache, sortie, raisonnement), lue dans la télémétrie du client.

   Aucun chiffre de budget n'est avancé avant cette mesure : une estimation à partir de tokens locaux ne vaut pas un coût fournisseur.
2. **Lot minimal :**
   - missions 1 à 5, bras A, B, C et G, 3 répétitions, soit 60 sessions ;
   - budget = médiane étalonnée × 60 × prix public du modèle, avec une marge de 30 % pour les reprises ;
   - le chiffre est soumis à Bilel avant le lancement.
3. **Lot complet**, si le lot minimal est concluant : bras A à G, 105 sessions par modèle, même formule.
4. **Règles d'arrêt :**
   - arrêt immédiat si un vérificateur de référence échoue, si un témoin non corrigé passe, ou si la télémétrie fournisseur manque (pas de tokens estimés) ;
   - arrêt si la dépense dépasse le budget autorisé.

## Ce qu'il reste à faire avant la campagne

- Sous Windows (Codex, après le GO de Bilel) : rejouer `agent-dry-run.mjs`, contrôles Spring compris (JDK 21, Maven, Node, dépendances Angular de la recette stock).
- Fournir le paquet Context Mode 2.2.11 et un Node ≥ 24 portable pour le bras G, puis vérifier `arm-profile.mjs G` sur le vrai paquet.
- Autoriser l'étalonnage, puis le budget du lot minimal.
