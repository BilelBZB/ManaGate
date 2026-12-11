# Audit fonctionnel et préparation R1–R5 (branche `claude/r1-r5-prep`)

Base : candidat R6 figé `98fd5c3`. Cette branche ne modifie pas le candidat. Les chiffres sont mesurés sous **Linux x64 de développement**, sur le binaire natif de `98fd5c3`. La qualification Windows reste celle de Codex.

Méthode : pour chaque jalon de `docs/ROADMAP.md`, on confronte le critère de sortie au code présent et aux contrats exécutables. Le code prime sur les anciennes cartes de conception.

## R1.1 — Instructions et qualification technique

| Critère de la roadmap | État dans le code | Preuve |
|---|---|---|
| Profil d'adoption optionnel construit sur `minimal-mcp` et `auto`, sans mécanisme concurrent | Présent : `activate --adoption`, profil `adoption` en TypeScript (`src/core/integration/activate.ts`) et en natif (`native/src/integration/activation.rs`) | `activation-native-contract` : 50 contrôles, 12 profils, 0 écart |
| Coût des schémas du profil `context` (≈ 109 tokens, à re-mesurer) | **109 tokens o200k** re-mesurés sur le binaire natif ; un seul outil, `mana_lookup` | `tools/list` du serveur MCP natif |
| Instruction de moins de 100 tokens | Indication d'adoption de 61 tokens ; guide minimal complet de 73 tokens | `countTokens` sur `adoptionHint` et `minimalGuide` |
| Cohérence entre instruction et outils pendant toute la connexion | Test qui échoue si le guide cite un outil absent de `tools/list` | `tests/adoption-profile.test.ts` (l. 37-40) ; parité natif/TypeScript du guide (`activation-native-contract`) |
| Claude au-delà de `standard` | `adoption` est accepté pour Claude (comme `standard` et `observe`) ; `minimal` reste refusé pour Claude | `activate.ts:259-260`, contrat d'activation |
| Activation et désactivation réversibles, restauration octet pour octet | Couvert par les contrats existants | `activation-native-contract`, `integration-parity` (0 écart) |
| Paquet autonome | MCP du profil `context` servi sans Node | `mcp-context-parity` : 4 profils, 52 cas, Node absent du PATH, 0 écart |

**Constat.** R1.1 est techniquement prêt, y compris dans le paquet Rust autonome. Ce qui manque relève des décisions réservées à Bilel, et non du code : les deux approbations normales Codex/Claude, puis le premier appel réussi réel dans chaque client. Aucune activation n'a été faite ici.

## Matrice des capacités (état au commit de cette section)

Légende des niveaux :
- **Développé** : le code existe.
- **Raccordé** : il est accessible par la CLI, le MCP ou le hook.
- **Testé** : un contrat ou un test exécutable le couvre (Linux ici).
- **Qualifié** : une recette Windows de Codex l'a validé.
- **Utilisé** : des reçus locaux de Bilel prouvent un usage réel.

« Natif » : servi par le binaire Rust sans Node, vérifié en sondant chaque famille de commandes sur un paquet natif seul (binaire + `references/`).

| Capacité (objectif « dépasser RTK et Context Mode ») | Développé | Raccordé | Testé | Qualifié | Utilisé |
|---|---|---|---|---|---|
| Réduction des sorties (`run`, `reduce`, réducteurs git/Maven/Liquibase/psql/tsc/rg, hook) | Oui, natif | CLI, hook, MCP | `run-parity` 130 étapes 0 écart ; fixtures 94/94 faits critiques, 3 807 tokens délivrés contre 44 579 bruts | Oui : recette 8aea58f (win-shim 9 177/0, Maven réel CLI/MCP, paquet release) | Inconnu ici : reçus de Bilel requis (R1.2) |
| Livraison adaptative (modes, déduplication, nouveauté, coût par moteur) | Oui, natif | CLI, MCP | Contrats internes de parité (delivery, engine-cost, novelty, span-contract) | Oui (lots L3 de la recette R6) | Inconnu |
| Récupération de contexte (`context find/search`, `recall`, `result show/grep/around`, FTS5) | Oui, natif | CLI, MCP | `retrieval-parity` 0 écart | Oui (recette R6) | Inconnu |
| Compréhension du code — Graph (`index`, `search`, `map`, `select`, `impact`) | Oui ; index natif par défaut depuis `3d165a2` | CLI, MCP (`mana_lookup` kind graph) | Historique 584/584 ; élargi 1 584/1 627 ; 320 obligations ; Graph Corpora v3 PASS | Partiel : 8aea58f qualifié ; `98fd5c3` en cours chez Codex ; 4 refus réels non acceptés | Inconnu |
| Mémoire persistante (`state goal/checkpoint/resume`, missions Bridge, `handoff`) | Oui, natif | CLI, MCP | `checkpoint-parity`, `bridge-parity` 188/0, `session-state-parity` | **Partiel** : checkpoint et intégration NON EXÉCUTÉS sous Windows (EPERM sur les symlinks) | Inconnu |
| Skills contextuels (`skills search/show/sections/select/discover/open-local`, catalogue d'outils) | Oui, natif | CLI, MCP (kind skill) | Corpus figé `oj4-control-v3` : rappel 10/10, faits critiques 13/13, **coût 33,0 % (cible ≤ 30 %)** | Partiel : parité qualifiée ; critère R2 non atteint | Inconnu |
| Détection des travaux répétitifs (`mana repeats`, consultatif) | Oui, natif, **nouveau** (`8525cb5`) | CLI seulement | Tests unitaires ; `repeats-contract` (paquets natif et hybride, sans Node) PASS | Non | Non |
| Apprentissage local | Coût par moteur avec exploration 1/8 : oui. Évaluation hors ligne face à l'arbitre, bandit : **non** | Livraison adaptative | Parité `engine-cost` | Coût par moteur : oui ; reste : non | Inconnu |
| Mesure réelle (`stats`, `gain` par famille de réducteurs, `session policy`, `adoption report`, `benchmark transcript`, `coverage`, banc A/B/C/D/E) | Oui, natif (banc : Node) | CLI | `metrics-parity` ; banc vérifié avec un serveur de substitution pour Context Mode | Partiel : banc final en attente chez Codex | Inconnu |
| Adoption (R1.1) : profil, instruction, cohérence | Oui, natif | `activate --adoption`, MCP `context` | Voir R1.1 ci-dessus | Partiel : décisions de Bilel en attente | Non : aucune activation faite |

## Expérience utilisateur : installation, activation, diagnostic, mise à jour, désactivation

| Étape | État | Écart |
|---|---|---|
| Installation | Archive à extraire (paquet release qualifié), sans installateur ni ajout au `PATH` | Pas de parcours guidé ; R4b demande au plus 5 étapes manuelles |
| Activation | `mana activate <client> [--adoption]`, réversible, restauration octet pour octet | — |
| Diagnostic | `mana doctor` : moteur, version, SQLite, clients, états installé / reconnu / appel MCP réussi ; `doctor --context` | — |
| Mise à jour | Aucune commande : remplacement manuel de l'archive | À concevoir : vérification de l'archive, conservation des données |
| Désactivation et désinstallation | `mana deactivate <client>` retire les seules configurations gérées par Mana ; preuves et historiques conservés | Pas de désinstallation du binaire guidée |

## Anomalies démontrées et corrigées sur cette branche

- `90a9410` : une erreur d'usage validée par schéma (par exemple `mana bridge report m1`, l'identifiant de mission étant un UUID) affichait le vidage JSON multiligne de zod, plus une pile JavaScript côté hybride. Elle affiche maintenant une ligne lisible, `Error: Invalid input: …`, identique en TypeScript et en natif. Les issues elles-mêmes ne changent pas.

## Développements sur cette branche

- `8525cb5` : `mana repeats`, rapport consultatif des répétitions (R5), entièrement en Rust, en lecture seule sur les reçus existants.

## Reste à traiter sur cette branche

- R1.2 dans le détail.
- R2 : nouveau corpus de réglage distinct du corpus figé, pour viser ≤ 30 % sans omettre de contrainte.
- R3 : rapport multi-sessions par famille.
- R5 : évaluation hors ligne face à l'arbitre.
- Parcours d'installation et de mise à jour.
- Raccorder `repeats` au MCP.
- Refus Graph.

## Refus Graph : diagnostic suivant (branche distincte)

`src/reducers/developer-tools.ts:73:86` (propriété `source` de `CommandExecution`) : l'oracle rend 20 références et **exclut** les deux usages qui bloquent le natif :
- `run.source` dans `tests/passthrough-contract.test.ts:36:75`, où `run = {...e, ...execution}` avec `execution: Partial<CommandExecution>` ;
- la clé déstructurée de `onFold` dans `src/core/context/span-contract.ts:114:21`, qui appartient à un autre type.

La règle vient de la sémantique de décomposition de TypeScript (`getSpreadType`, `getSpreadSymbol`) : une propriété du résultat reste le symbole d'origine seulement si un seul opérande la fournit sans changer son caractère optionnel ou en lecture seule. Optionnelle dans l'opérande de droite, elle devient un symbole transitoire, non relié, qui n'est pas une référence. Pour la modéliser exactement, il faut le caractère optionnel des membres et des types `Partial<…>`. Le même site bloque `recall-origin.ts:85:63`. C'est le prochain chantier Graph : aucune réponse approchée d'ici là.

## Lots du 10 décembre après-midi (branche `claude/r1-r5-prep`)

| Commit | Lot | Preuve (Linux) |
|---|---|---|
| `49dd005` | Graph : décomposition d'un opérande `any` ; paramètres des fonctions-propriétés d'un littéral typé par contexte ; indexation de `any` | Refus réels `developer-tools.ts:73:86` et `recall-origin.ts:85:63` résolus |
| `47ae5ee` | Graph : littéraux locaux confinés à leur bloc ; littéraux d'éléments de tableau sous noLib | Refus réels `stats.ts:126:82` et `line-anchors.ts:16:34` résolus |
| `11c76b0` | `mana reuse` et MCP `evidence` avec les préfixes `repeats:` et `reuse:` | `repeats-reuse-mcp-contract` PASS ; schéma inchangé (109 tokens) |
| `0ac6c02` | `mana value` : rapport consolidé sur plusieurs sessions (R3) | `value-report-contract` PASS ; totaux égaux à `mana gain` |
| `4d17a75` | `mana self` : installation, mise à jour, retour arrière, désinstallation (partie portable) | `self-install-contract` PASS sur un vrai paquet de 44 fichiers |
| `854cf7e` | `mana learn` : évaluation hors ligne des stratégies de livraison (R5) | `learn-contract` PASS ; aucun texte de sortie dans le rapport |

### Graph après ces lots

| Corpus | Identiques | Refus | Divergences | Obligations |
|---|---:|---:|---:|---:|
| Historique figé | 584/584 | 0 | 0 | 93/93 |
| Élargi (1 806 positions) | 1 685/1 728 | 43 | 0 | 345/345 |
| Mana réel, graines 11/42/99/5 | **256/256** | 0 | 0 | — |
| Angular réel, graines 11/7/99 | 197/197 | 0 | 0 | — |

Le différentiel position par position contre le dump précédent, à chaque lot, donne 0 réponse perdue, 0 nouveau refus et 0 divergence.

Les 9 refus synthétiques d'origine restent volontairement refusés. Chacun demande un modèle dédié, et aucun n'est approché :
- **Fonctions d'assertion** (`guard-related.ts`, 3). L'oracle rétrécit après `asserts x is T`, même dans une expression virgule, vers l'intersection du type courant et du type affirmé. Il faut ajouter les assertions à l'analyse de flux.
- **Tuples optionnels et variadiques** (`fixed-tuple-negative.ts`, 3) et `length` sur un tuple décomposé (`rr.ts`, 1). Il faut la sémantique de longueur et d'éléments optionnels des tuples.
- **Union par alias et par réaffectation** (`discriminated-inline-negative.ts`, 2). Il faut le rétrécissement par affectation d'un paramètre de type union.

Les 34 autres refus du corpus élargi proviennent de fixtures négatives voulues.

### Capacités : état mis à jour

| Capacité | Changement |
|---|---|
| Détection des répétitions | Raccordée au MCP, sans changer le schéma ; recommandation de réutilisation, avec ses vérifications (arguments, contexte, fichiers, dépendances, fraîcheur, volatilité) |
| Mesure R3 | Rapport multi-sessions qui sépare le mesuré de l'estimé, avec ventilations par outil, moteur, projet, type de tâche et source |
| Installation et mise à jour | Couche native portable testée ; parties Windows décrites pour Codex (`docs/r2c/INSTALLATION_NATIVE.md`) |
| Apprentissage local R5 | Évaluation hors ligne des moteurs de livraison, avec corpus de réglage et de vérification disjoints et garde de rappel. La récupération (modes ligne, passages, hybride) reste à évaluer de la même façon : il faut des requêtes annotées distinctes du corpus `retrieval-heldout` |

### Limites documentées

- `mana reuse` : l'index Git n'est compté que s'il est réécrit plus d'une seconde après l'exécution. Un `git add` fait dans cette seconde n'est pas vu.
- Comme pour `mana value`, aucune économie locale ne renseigne sur la consommation du fournisseur.

## Lots du 10 décembre au soir

| Lot | Commit | Statut |
|---|---|---|
| `mana reuse` : empreinte de l'index Git (mode, OID, flags, chemin), sidecar `git-index.json` natif et TS identiques ; un `git add` dans la même seconde n'est plus ignoré ; `.git` exclu du parcours | `d3eb604` | Développé, raccordé, testé (contrat MCP 18/18). Non qualifié sous Windows |
| Console Windows : décodage des sorties non UTF-8 avec la page de code active (`GetConsoleOutputCP`, `GetOEMCP`, tables 437/850 en secours) ; UTF-8 valide inchangé | `cf55d36` | Développé, testé sous Linux avec `MANA_OUTPUT_CODEPAGE=850`. Non qualifié sous Windows |
| Performance : marqueurs de phase `MANA_NATIVE_TRACE`, préfiltre par mots-clés de la classification (2,1 → 0,01 ms), banc `launch-phases` | `ed0bc12` | Développé, testé. `mana run git status` passe de 12,0 à 9,6 ms sous Linux. L'écart Windows est attribué au lancement, à mesurer par phase sous Windows |
| Bras Context Mode réel dans `abcd` (`server.mjs --agent`, erreurs refusées) | `7102cf1` | Mesuré sous Linux (`BENCH_CONTEXT_MODE_LINUX.md`) : Mana délivre 3 807 tokens avec 94/94 faits, Context Mode 4 137 tokens avec 52/94 faits (les mêmes que la sortie brute) |

Graph, rejoué sur ce HEAD : 1 685/1 728 sur le corpus étendu, 43 refus, 0 divergent, 345/345 obligations ; corpus historique 584/584 ; graines Mana Gate 11 et 42 à 69 et 58, graine Angular 7 à 60, 0 divergent.

La qualification Windows de ces lots est regroupée dans `PROMPT_CODEX_QUALIF_CONSOLIDEE.md`.

## Lots du 10 décembre, fin de soirée

| Lot | Commit | Statut |
|---|---|---|
| Tokenizer : comptage exact des textes non ASCII sans l'encodeur complet (60 ms et 60 Mio de moins par exécution accentuée) | `8ebe341` | Développé, testé (61 994 textes, 0 écart avec gpt-tokenizer). Non qualifié sous Windows |
| Banc MCP persistant renforcé (références vérifiées, coût des appels complémentaires, ressources enfants, environnement isolé) | `75343ea` | Développé, mesuré sous Linux |
| En-têtes PASS sans champs redondants | `98fde14` | Développé, testé, parité |
| Inventaire des grosses recherches (tous les fichiers et numéros de ligne, texte récupérable) | `0e9ffcb` | Développé, testé (`search-inventory-parity`, `run-parity` 64 scénarios), mesuré (rg : 10 066 → 1 566 tokens, rappel 100 %) |
| Bras G (Context Mode) dans `mana benchmark` ; préparation du benchmark de qualité agent R3 | `c8d496a` | Développé, parité testée. Campagne non lancée (budget à autoriser) |

La qualification Windows de l'ensemble est décrite dans `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` (candidat `c8d496a`).
| Condensat affiché sur 16 caractères (complet dans les preuves) ; inventaire robuste au texte `x.rs:3:` ; contrats d'inventaire (lignes, compteurs, récupération exacte), de condensat (collision forcée), de parité Unicode du tokenizer (62 162 textes) ; banc MCP avec récupération du texte des lignes | `429bb02` | Développé, testé, parité Rust/TypeScript. Candidat de la qualification consolidée |

## Lots du 10 décembre (nuit) et du 11 décembre (branche `claude/r1-r5-next`)

Base : candidat stable `429bb02`. Statuts mesurés sous Linux x64. Aucun de ces lots n'est encore qualifié sous Windows : la campagne unique est `PROMPT_CODEX_QUALIF_NUIT_11DEC.md`, à lancer après le GO de Bilel.

| Lot | Commit | Statut |
|---|---|---|
| Grep groupé : plusieurs littéraux ou fichiers en un appel | `2af2c0a` | Développé, raccordé (CLI, MCP), testé |
| `validate.mjs` : poursuite après échec, 25 Gio avant un build release, paquet natif, réutilisation de reçus vérifiée | `a251c6e`, `062f0c6` | Développé, testé |
| Skills `mana.skill.v2` : condensat de 16 caractères, choix de section qui tient compte des titres, `fullCommand` implicite omis | `19803f1`, `22f7d41` | Testé : figé `oj4-control-v3` **29,12 %**, 13/13 critiques (re-mesuré le 11) ; `skills-parity` 201/0 |
| Livraison : condensat critique, condensats de forme et de diff, valeurs numériques réelles (signe, décimales, exposant, unité), diagnostics récurrents, limites explicites, repli des diffs seulement à nombres inchangés | `6863bdd` à `1294a3f` | Testé : `hard-delivery-quality` sur `regression`, `regression2` et `qualification`, tous les faits critiques conservés. Le corpus `qualification` a servi au réglage du diff moyen ; il faut un nouveau corpus de qualification |
| **Rust seul moteur maintenu** : TypeScript figé à `1294a3f` (`ts-freeze`) ; délégation seulement dans un paquet `.mana-hybrid` ; activation native depuis le tableau de bord | `a173629` | Testé : `cargo test` 115/115 ; 14 contrats hybrides verts sans marqueur |
| **Apprentissage local R5** : contextes outil, langage et projet ; politique promue seulement si confirmée, appliquée par la livraison avec audit `applied.jsonl` ; `status`, `enable`, `disable`, `reset` vers `retired/` | `96c5d0a` | Testé : `learn-contract` v2 PASS, `cargo test` 118/118. Aucune promotion réelle (pas assez d'observations) |
| **Benchmark agent R3, répétition à blanc** : vérificateurs SQL et Angular (contrôles positifs, négatifs, mauvaise correction plausible), comptabilité native des défaillances injectées, lanceur `check.mjs` sur le binaire Rust, bras G, profils isolés `arm-profile.mjs` | `b3c8e33` | PASS, 0 appel fournisseur. Spring NON EXÉCUTÉ (Maven Central inaccessible) ; plan de campagne et formule de budget, non lancée |
| **Récupération R2/R2b, évaluation annotée** : 24 questions, gold figé avant passage | `b2677d9` | Ligne 22/24, passages 21/24, hybride 21/24, grep 20/24 (`RETRIEVAL_R2_EVALUATION.md`) |
| **Erreurs natives explicites** : `graph validate`/`query` (fichier, JSON, graphe), `tools search` (catalogue), index Graph absent ; marqueur `.mana-hybrid` dans les 6 contrats qui construisent un paquet hybride | `a54d089` | Testé : `native-only-refusal-contract` PASS ; les 6 contrats verts (14/0, PASS, 188/0, 99/0, 52/0, 201/0) |
| Guide d'adoption Claude/Codex (paquet natif) | `0f4f3f2` | Documentation (`docs/adoption-claude-codex.md`) |
| Refus natif générique qui indique la cause possible et l'action (`mana doctor`) | `a84b90a` | Testé : `native-only-refusal-contract` et `graph-default-backend-contract` PASS |
| Banc MCP persistant : référence avant les lots de la nuit | `4626d9a` | Démarrage 11–13 ms, 20,6 Mio, appels p50 4,5–14 ms. Mesure release après les lots NON EXÉCUTÉE (14 Gio libres < 25 Gio) |

### Régressions : profil complet des contrats natifs (11 décembre, binaire de `a54d089`)

- `validate.mjs full --debug-only` : sources, `ts-freeze`, typecheck, TypeScript, tests unitaires et fixtures PASS. L'étape `rust-tests` est **NON EXÉCUTÉE** dans ce bac à sable : le rustc 1.97 local est plus ancien que le minimum 1.98 des crates `oxc` verrouillées, et `validate.mjs` ne passe pas `--ignore-rust-version`. Windows dispose de 1.100.1.
- Les 63 contrats natifs listés par `validate.mjs` ont été lancés un par un contre le même binaire :
  - **54 PASS, 0 échec** ;
  - `hook-windows` est réservé à Windows (validate ne le lance que sous `win32`) ;
  - 8 demandent les binaires lab, exemple ou release, non construits ici (`native-policy`, `maven-liquibase`, `l8-storage-v2-copy-contract`, `fixture-home-normalization-contract`, `graph-impact-result-contract`, `tokenizer-comparison`, `bom-tokenizer-contract`, `package`).
- `graph-impact-rules-contract` PASS (20 min), rejoué sur `a54d089` : 1 806 positions, 1 685 identiques sur 1 728 répondues par l'oracle, 43 refus, **0 divergent**, 345/345 obligations. Identique à l'état d'avant la nuit. `graph-impact-scope`, `composite` et `batch-boundary` PASS.
- Candidat final `a84b90a` : `cargo test` 118/118, `npm test` 211 réussis sur 212 (1 ignoré, 0 échec), `cargo fmt --check` OK, `verify-ts-freeze` 0 violation.

### Anomalies constatées cette nuit

- **Corrigées** :
  - les 6 contrats qui construisent un paquet hybride échouaient depuis `a173629`, faute de marqueur ;
  - `graph map` et `graph search` hors d'un espace indexé affichaient `No such file or directory (os error 2)` ;
  - trois commandes renvoyaient « not available in the native-only package » sur une entrée invalide.
- **Atténuée (`a84b90a`)** : un état stocké que le binaire natif ne sait pas reproduire exactement (des reçus d'adoption incohérents, par exemple) est encore refusé dans le paquet natif. Le refus indique désormais la cause possible et l'action : `mana doctor`, puis signaler. Reste à le remplacer par une erreur native précise, famille par famille.
- **Ouverte** : `src/cli/usage.ts` est figé. L'aide native ne mentionne donc pas les sous-commandes `mana learn promote|status|enable|disable|reset`. Décision de Bilel : exception de gel (`TS_FREEZE_EXCEPTIONS.txt`) ou aide native propre au binaire.

### Graph : les 9 refus synthétiques (priorité 3 de la nuit)

**Résultat : avant = après.** 1 685 identiques, 43 refus (9 refus synthétiques d'origine et 34 fixtures négatives voulues), 0 divergence, 345/345 obligations. Aucune réponse perdue, aucun nouveau refus, aucune obligation retirée.

Ils résistent, pour les raisons ci-dessous. Cette nuit, j'ai interrogé directement les accès et les déclarations cités. La liste exacte des 9 positions s'obtient avec `MANA_IMPACT_REPORT_REFUSALS=1` sur `graph-impact-rules-contract`, que je n'ai pas relancé avec cette option.
- **Union par alias et par réaffectation** (`discriminated-inline-negative.ts`). Les accès `alias.r6UnsafeText` et `value.r6UnsafeText` et les déclarations de la ligne 1 sont déjà répondus à l'identique (le contrat le garantit). Les 2 refus restants de ce fichier relèvent, d'après l'audit précédent, du rétrécissement par affectation : après `value = { r6UnsafeTag: "b", … }`, TypeScript ne garde que la variante « b ». Le modèle `InlineUnion` prouve les littéraux contextuels et les gardes de discriminant, pas encore l'affectation d'un paramètre.
- **Fonction d'assertion** (`guard-related.ts:17`) : après `asserts x is T`, l'oracle prend l'intersection du type rétréci par `instanceof` et du type affirmé. Il faut introduire les assertions dans l'analyse de flux (`TypeGuard` exclut aujourd'hui `predicate.asserts`) et représenter une intersection de membres.
- **Tuples** (`fixed-tuple-negative.ts`, 3 ; `rr.ts`, 1). L'indice dynamique donne l'union des éléments ; l'élément optionnel `[T?]` vaut `T | undefined` ; le reste variadique `[number, ...T[]]` est déstructuré ; `length` porte sur un tuple de reste vide. Il faut un modèle d'arité et d'optionalité des tuples. Le regroupement actuel des `length` par arité ne couvre que les tuples fixes.

Chacun demande un modèle sémantique dédié. Une approximation est exclue : « aucune réponse Graph approximative ». Rien n'a été modifié dans `graph_impact.rs` cette nuit. Ordre proposé : (1) affectation d'un paramètre d'union inline, le plus localisé ; (2) assertions ; (3) tuples optionnels et variadiques.

## Lots du 11 décembre (journée), après le retour de Bilel

Décisions de Bilel appliquées :
- l'aide est développée en Rust, sans aucune exception au gel TypeScript ;
- l'apprentissage local est sécurisé selon la revue de GPT ;
- les chantiers retrieval, Graph, mémoire, bridge, workflows et benchmark progressent ;
- le prompt Windows est complété.

Aucun appel à Codex, aucun appel fournisseur, aucune fusion.

| Lot | Commit | Statut (Linux) |
|---|---|---|
| **Apprentissage sécurisé** : politique promue désactivée jusqu'à `mana learn enable <id>` (identifiant de contenu, toute modification après revue la rend invalide) ; seuils de promotion (20 échantillons par moteur, 5 % d'économie) distincts du `--min` expérimental ; un candidat moins complet que l'arbitre par construction n'est jamais promouvable (l'absence de rappel ne prouve pas l'absence de perte) ; comparabilité des mélanges outil/projet ; génération du moteur (une politique d'une autre génération est périmée et jamais appliquée) ; version d'observation ; promotion vide sans effet sur la politique en place ; écritures atomiques sous verrou ; `rollback` ; audit séparant ajustement, stratégie choisie et résultat observé (`learn audit`) | `c9fb6db` | 12 tests unitaires ; `learn-contract` v3 PASS (concurrence, falsification, génération, rollback) ; parité de livraison 0 écart |
| **Aide native Rust** : `mana help [commande]`, `<commande> --help` ; toute sous-commande dispatchée est documentée (test unitaire) ; les contrats de parité ne remplacent que le texte d'usage figé par l'aide native | `0a00019` | `cli-usage-parity` fonctionnel ; integration, skills, bridge et retrieval : 0 écart |
| **Retrieval** : recherche entre sessions et entre agents (`context find --sessions [--here]`) ; mots vides en mode ligne ; banc v2 ; corpus de réglage ; référence v1 figée par révision | `1f51e6d` | Détail dans `RETRIEVAL_R2_EVALUATION.md` ; `context-find-sessions-contract` (échoue sur l'ancien binaire) |
| **Mémoire, reprise, relais, workflows** : `mana memory resume|handoff|workflows` | `4c72720` | `memory-contract` PASS |
| **Composition de skills** : `mana skills compose <but> [--budget]` | `75f576b` | `skills-compose-contract` PASS ; `skills-parity` 201/0 |
| **Graph** : clés d'un littéral réaffecté à un paramètre d'union inline | `76a840d` | Contrat complet : 1 687/1 728 identiques (+2), 41 refus (−2), 0 divergence ; 2 obligations ajoutées |
| **R3** : mauvaise correction Spring ; protocole d'étalonnage distinct | `b83ce0b` | Répétition à blanc PASS (Spring NON EXÉCUTÉ : réseau) |
| **Validation** : 10 contrats fonctionnels Rust-only ajoutés à `validate` ; portabilité (`find` retiré de `learn-contract` et `value-report-contract`) ; comparaison ciblée du tokenizer | `1f51e6d`, `4c72720`, `75f576b`, `f9503ff`, `729e216` | Tokenizer : 140 textes, 229 602 tokens, 0 différence avec le binaire release d'hier |

**Graph, les 7 refus historiques restants :**
- **Assertions** (`guard-related.ts` 14:23, 15:46, 17:56). Après `asserts x is { … }`, l'accès référence l'intersection de la déclaration de la classe et du membre littéral. `guarded_owner` ne renvoie qu'un propriétaire : il faut le généraliser à plusieurs, et la recherche inverse doit suivre. C'est un chantier dédié.
- **Tuples** (`fixed-tuple-negative.ts` 4:36, 5:84, 6:36 ; `rr.ts` 6:49). Il faut un modèle d'arité et d'optionalité : élément optionnel, reste variadique, `length` d'un reste vide.

**Régressions du candidat `ec3a023`** (binaire Linux de développement) :
- `cargo test` 131/131, `cargo fmt --check` OK, `verify-ts-freeze` 0 violation ;
- `npm test` : 211 réussis sur 212 (1 ignoré, 0 échec) ;
- suite native de `validate` lancée contrat par contrat : 64 PASS. `repeats-contract` a été corrigé : il attendait l'ancien titre d'usage. `hook-windows` est réservé à Windows, et 6 contrats demandent les binaires lab ou exemple, non construits ici ;
- `graph-impact-rules-contract` : 1 687/1 728, 0 divergence ;
- l'étape `rust-tests` de `validate` reste NON EXÉCUTÉE ici (rustc 1.97 au lieu de 1.98).

**Candidat recommandé : `ec3a0230f2634d92ba9d3c133667c74aefcc6975`.** Il remplace `a84b90a`, conservé tel quel comme `429bb02` et `98fd5c3`.
