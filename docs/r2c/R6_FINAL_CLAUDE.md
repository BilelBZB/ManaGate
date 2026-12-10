# R6 — finalisation Claude sur `claude/r6-final` (2026-12-09)

Base : `gpt/r6-dev` à `6c03b21d779a178e682ad2e8fb078760bb503051`, arbre `b400e7e431a52c4e83ac3cf6a0f049dfdcbaa20f`, tête distante vérifiée avant de créer la branche. `main` (`5d34160`), `claude/r6-finish` (`d73060b`) et `gpt/r6-dev` n'ont pas été modifiés. Aucune fusion.

Tous les chiffres ci-dessous sont **Linux x64 de développement** : Rust 1.97.0 avec `--ignore-rust-version`, Node 22.23.5, Cargo hors ligne et verrouillé, profil prebuilt, surcharges de développement `profile.release.package.mana-core.opt-level=0` et `codegen-units=16`. Ce n'est pas une qualification release, ni une qualification Windows.

## Commits

| Commit | Objet |
|---|---|
| `02ebe6d` | Graph : flux des receveurs non typés, familles de membres hérités et implémentés |
| `e408794` | Graph : alias d'espace de noms, paramètres `typeof ns`, enums calculées |
| `23cdf79` | Graph : initialisation nullish de table avec clés en trop et alias isolés |
| `514d3da` + `e6e6c12` | Graph : lecture de tuple par clé `number` sous noLib (et correction d'une obligation) |
| `529681a` | Graph : `catch`, gardes `&&`/`||`, gardes confinées, boucles ; **deux bugs de parité préexistants corrigés** |
| (ce commit) | Test Java du mot-clé restreint `to`, et ce document |

## A. Graph impact

### Règles ajoutées (causes générales, sans exception par nom ni position)

- **Analyse de flux des receveurs** (`FlowCx`), sur le code linéaire uniquement : `if`/`else`, `return`/`throw` précoces (y compris dans un bloc d'instructions simples), `&&`, `||`, `?:`, négation, affectations simples qui remettent un `any` explicite à `any`, déclaration de la référence, copie non annotée (`let a = x`), champs `this.f` et accesseurs typés `any`/`unknown`, variables `catch` (`any` sans options strictes), variables de tête `for…of`/`for…in`. Les gardes ne sont modélisées que pour un type déclaré `any`/`unknown`. Tout autre type déclaré n'est prouvé que s'il n'y a aucune référence capable de rétrécir sur le chemin.
- **Toujours `Unproved`, donc refus maintenu** : appel qui reçoit la référence, boucle englobante, `switch`, `try`, fermeture, alias de condition `const ok = x instanceof C`, `this` nu, garde imbriquée sur un état déjà rétréci, union de deux rétrécissements différents, `typeof`/égalité/`in`.
- **Familles de membres** : deux déclarations sont liées quand elles partagent un ancêtre déclarant (ou propre), via `extends` et `implements`, comme dans la recherche de références TypeScript. Une base non résolue ou un membre statique maintiennent le refus.
- **Cibles d'`instanceof`** : une classe simple, une classe qui étend un global non résolu (`Error`, absent sous noLib) ou une classe locale simple, ou un import nommé d'un module relatif.
- **Gardes confinées** : une garde non exportée, appelée seulement par identifiant dans son module, ne rétrécit plus les appels homonymes par membre ailleurs (`bridge.record(…)`).
- **Espaces de noms** : alias `const a = ns` (en chaîne), paramètre `x: typeof ns`, ou `type T = typeof ns` utilisé seulement comme annotation de paramètre. Il faut que chaque usage soit une lecture directe ; un alias mutable ou une valeur qui s'échappe bloque.
- **Enums calculées** (non `const`, non ambiantes) : `E.X` garde son identité. Un nom de type qualifié sur une telle enum reste refusé.
- **Table nullish** `(t[k] ??= {…}).m` : il suffit que le littéral contienne toutes les clés de l'interface. Les valeurs sont libres, les clés en trop sont permises, et aucune autre référence à la table n'est permise dans la même fonction.
- **Tuple lu par une clé déclarée exactement `number`** sous noLib : `any`, sans référence.

### Deux bugs de parité préexistants (pas des régressions)

Ils étaient masqués par des refus jusqu'ici, et les nouvelles fixtures négatives les ont révélés :
1. La déclaration d'une variable `catch` est un **accès en écriture** pour TypeScript 5.9 (le natif disait lecture).
2. Un usage du paramètre d'une **propriété de paramètre** dans le constructeur ne résout que le paramètre. La déclaration et les lectures du membre couvrent les deux.

### Évolution des refus (corpus élargi, positions d'origine)

| Famille | 6c03b21 | claude/r6-final |
|---|---:|---:|
| Gardes locales, héritées et champs mutables | 22 | 3 |
| Objets nullish et alias | 9 | 0 |
| Unions discriminées complexes | 8 | 8 |
| Espaces de noms opaques et requêtes de type | 7 | 0 |
| Tuples dynamiques, optionnels, variadiques et longueur | 6 | 4 |
| Enums calculées | 2 | 0 |
| **Total** | **54** | **15** |

Banc groupé (`--batch-diagnostic`), Linux :

| Corpus | Identiques | Refus natifs | Divergences | Obligations |
|---|---:|---:|---:|---:|
| Historique figé (617, arbre `14c5e87`) | 584/584 | 0 | 0 | 93/93 |
| Élargi à 6c03b21 (1 152 positions) | 1 057/1 111 | 54 | 0 | 201/201 |
| Élargi à claude/r6-final (1 479 positions, nouvelles fixtures incluses) | 1 387/1 425 | 38 | 0 | 277/277 |

Les 38 refus actuels comprennent les 15 d'origine et 23 positions de fixtures négatives, ajoutées volontairement pour rester refusées.

Corpus réel Mana Gate figé (`d0f22f8`, arbre `ec6df5a` vérifié), 150 tirages par graine, banc groupé :

| Graine | Identiques | Refus supplémentaires | Divergences |
|---|---:|---:|---:|
| 11 | 69 | 0 (était 1) | 0 |
| 42 | 54 | 4 | 0 |
| 99 | 62 | 3 | 0 |
| 5 | 61 | 3 | 0 |

Le corpus Angular (`a7a19c5`) est hors de ce poste : il reste à mesurer chez Codex.

### Refus restants et analyse

- **Unions discriminées (8)** `discriminated-inline-negative.ts` : la famille de l'oracle est asymétrique. Depuis la clé du littéral, seule la variante choisie est liée ; depuis une déclaration ou un accès, toutes les variantes le sont. Le modèle actuel (`inline_origin_family`) ne prouve ni l'alias ni l'affectation de variante. À traiter avec une reproduction dédiée, pas par approximation.
- **Tuples optionnels et variadiques (3) et `rr.ts:6:49` (1)** : l'identité de `length` dépend de la cible de tuple TypeScript (drapeaux d'éléments, lecture seule). Le modèle par arité seule ne suffit pas tant que des formes optionnelles ou variadiques coexistent.
- **Assertion-intersection (3)** `guard-related.ts` : `asserts x is {…}` après `instanceof` donne une intersection `Stable & {…}`, non modélisée.
- **Corpus réel (10)** : boucles avec réaffectation (`let head`… `head = await …` dans un `for`), garde `object(node)` vers un alias `Record<…>` suivie de `continue`, `let re` réaffecté conditionnellement, et deux « No unambiguous lexical binding » (`activate.ts:203`, `recall-origin.ts:85`) non analysés.

## B. Graph Java — paramètre `to`

L'oracle Lezer (`@lezer/java`) tokenise `to` comme le mot-clé de `exports … to` et produit un nœud d'erreur. Sur `class Ranges { long duration(long from, long to) { return to - from; } }`, il ne définit que `Ranges`, `duration` et `from`, avec 2 nœuds d'erreur. Or `to` est un **mot-clé restreint** (JLS 3.9), donc un identifiant valide hors des déclarations de module. Le natif (tree-sitter-java) produit 5 nœuds, dont `to` avec son arête `declares`.

- Test Rust `graph_ast::tests::java_restricted_keyword_parameter_is_declared` : il fixe le comportement correct.
- Il s'agit d'une **correction fonctionnelle de l'oracle**, pas d'une parité stricte. Les contrats Java qui comparent à Lezer doivent classer cet écart à part, sans supprimer de symbole natif.
- **Arbitrage du backend par défaut**, à décider par Bilel. Rien n'a basculé.
  - (a) Garder TypeScript/Lezer par défaut quand `dist/` est présent, le natif restant activable par variable d'environnement. C'est le statu quo, et il conserve le bug Lezer.
  - (b) Passer le natif par défaut pour l'index Java seulement, plus correct sur les mots-clés restreints, en documentant l'écart.
  - (c) Passer le natif par défaut partout, après la qualification Windows du Graph strict.

  Le paquet natif seul utilise déjà le natif.

## C. Derniers replis Node

Audit empirique du paquet natif seul (`npm run native:package`), sans `node` dans le `PATH` : `run`, `reduce` (y compris `--memory`), `observe`, `recall`, `result`, `debug raw`, `context search|find`, `codec`, `benchmark`, `discover`, `session`, `state goal|checkpoint|resume`, `skills search|select|discover|open-local`, `bridge import`, `graph index|map|search|impact`, `coverage`, `doctor`, `doctor --context`, `adoption report [--verify]`, `activate`. Les 35 sont tous natifs.

- **Observe Error « 183/200 »** : ce n'est pas un repli. Le contrat compte 200 captures, dont 17 sont **valides** (code 0, ignorées) ; les 183 erreurs sont toutes natives (Linux : `errors=183, native=183`).
- **Run « 128/130 »** (129/130 sur ce tirage Linux) : le contrat étiquette « non natives » les captures `observe` invalides, qui sont pourtant natives (étiquette périmée), et `run --memory -- <outil absent>`. Ce dernier est le **seul repli réel trouvé** : TypeScript y plante sur une exception non gérée (`Error: spawn … ENOENT` avec la pile Node), et le paquet natif seul le refuse explicitement (`not available in the native-only package`). Ce n'est pas une fonctionnalité valide perdue : l'oracle lui-même échoue.

## D. Windows — corrections en attente de qualification

Rien n'a pu être testé sous Windows depuis ce poste. Les correctifs ChatGPT de `f7f7fd2` (Maven MCP, shims, métadonnées MCP et Hook Replace, Zod) restent à confirmer. Seul le premier des **7 écarts win-shim** est identifié : Codex doit rapporter les 7 cas exacts. Les EPERM de liens symboliques (checkpoint, integration) restent « non exécutés », sans contournement.

## E. Stockage V2

Non modifié. V1 reste le défaut, V2 est un lot séparé sur copies uniquement, et le magasin réel n'est jamais migré.

## Contrôles exécutés (Linux)

- `graph-impact-rules-contract --batch-diagnostic` (élargi et `--reference=dd343a0`), après chaque lot.
- `graph-impact-parity --batch-diagnostic` sur Mana, graines 11, 42, 99 et 5.
- `graph-impact-scope-contract`, `graph-impact-composite-contract` (57 positions, 44 obligations, 0 divergence), `graph-impact-result-contract` (13/13), `graph-impact-batch-boundary-contract` (10/10).
- `observe-error-parity` (200 cas), `run-parity` (24 scénarios, 130 étapes, 0 écart).
- `cargo test --lib` : 82/82. `cargo fmt --all --check` : vert.
- Contrat de règles complet par sous-processus (sans mode groupé) : voir le reçu dans le message de clôture.

## Réserves

- Pas de build Rust 1.100.1 ni release, pas de Windows, pas d'Angular sur ce poste.
- Le réglage GitHub Actions n'est pas lisible depuis ce poste (proxy). Le rapport Codex du 9 décembre le donne désactivé, et l'arbre ne contient aucun `.github`.
- R6 n'est **pas** terminé : 15 refus synthétiques et 10 refus réels restent des lacunes de parité. La qualification Windows complète et le benchmark A/B/C/D sont à faire sur un candidat figé.

## Suite de la nuit du 9 au 10 décembre (après la recette Windows de 29c2900)

| Commit | Objet |
|---|---|
| `aef3505` | Graph : gardes fléchées, cibles d'alias vers un global absent (preuve invalidée si le projet le déclare), `break`/`continue`, expression itérée de `for…of`, arguments d'appels non prédicatifs, alias de condition limité aux tests qui l'utilisent ; **bug préexistant corrigé** : toute déclaration ambiante est une écriture |
| `c245fc1` | Release : remappage des chemins des dépendances C (`-ffile-prefix-map`) — un release Linux exposait 6 chemins `~/.cargo/registry/…/tree-sitter` ; lanceur A/B/C/D `benchmarks/native/abcd.mjs` |
| `413f52b` | Dumps par position et `benchmarks/native/graph-impact-diff.mjs` (non-régression différentielle) |

Non-régression position par position (Linux, mêmes positions, oracle `src/` identique à 6c03b21) : candidat contre 6c03b21 et contre 29c2900, **0 réponse exacte perdue, 0 nouveau refus, 0 divergence** ; 83 (resp. 8) positions gagnées, dont 9 (resp. 4) divergences préexistantes de la référence devenues exactes. Corpus historique : 584/584 pour les trois.

Corpus élargi : 1 432/1 470, 38 refus, 0 divergence, 287 obligations. Code réel Mana : 8 refus (contre 10), 0 divergence.

Benchmark de développement Linux (pas le benchmark release) : `git status` p50 9 ms (Rust) contre 189 ms (TypeScript), index Graph froid 40 ms contre 350 ms, mémoire maximale 18 Mio contre 120 Mio ; conservation des faits critiques 94/94 pour B et C, 3 807 tokens délivrés contre 44 579 bruts.
| `7437026` (+ `8bf3a07`) | Graph : lecture par clé `any` d'une table sans signature d'index → `any` (oracle sans `noImplicitAny`) |
| `98bf13d` | Graph : littéraux `as const` (pas de type contextuel) et clés entre guillemets des littéraux frais |

### État après 98bf13d (Linux, banc groupé)

| Corpus | Identiques | Refus | Divergences | Obligations |
|---|---:|---:|---:|---:|
| Historique figé | 584/584 | 0 | 0 | 93/93 |
| Élargi (1 580 positions) | 1 478/1 518 | 40 | 0 | 297/297 |
| Mana réel, graines 11/42/99/5 | 69/56/63/62 | 0/2/2/2 (**6**, contre 11 à 6c03b21) | 0 | — |

Refus du corpus élargi : 15 positions d'origine (unions discriminées 8, tuples optionnels/variadiques et `length` 4, assertion-intersection 3) et 25 positions de fixtures négatives volontairement refusées (alias de condition, boucle, fermeture, garde imbriquée, union de deux rétrécissements, membre statique, enum calculée en position de type, alias d'espace de noms mutable, table rétrécie dans la même fonction, index littéral `0 | 1`, littéral à clé calculée).

Refus réels restants (6) : `activate.ts:203` et `recall-origin.ts:85` (« No unambiguous lexical binding », position dans un littéral décomposé / une fonction fléchée), `stats.ts:126` (intersection `ManaResult & {…}` issue de `JSON.parse(…) as`), `line-anchors.ts:16` (rétrécissements dans `codec.ts`, index dans `mission.ts`), `developer-tools.ts:73` (nom non résolu dans `span-contract.ts`), `closure-recall.test.ts:62` (garde dans `run.ts`, réaffectations).

### Java — classement des différences structurelles

D'après la recette Windows de 29c2900 (`graph-corpora`) : fixtures Java dédiées 86/86 nœuds et 115/115 arêtes, **0 écart** ; Angular 0 écart ; Mana Gate 9/7 nœuds et 12/10 arêtes d'écart, tous dans les fixtures Java « downtime », avec des empreintes identiques à 19ff59d (préexistant). Le cas reproduit (`StockController.java`, paramètre `long to`) est une **correction fonctionnelle** de l'oracle Lezer (mot-clé restreint), testée en Rust. Aucune régression Rust identifiée ; les autres écarts du même fichier (arêtes de type dont le statut change) découlent de ce nœud supplémentaire et restent à confirmer un par un par Codex à partir des graphes conservés. Stratégie de bascule proposée (décision de Bilel, réversible) : backend natif par défaut pour l'index Java, oracle TypeScript conservé derrière une variable d'environnement pour la comparaison, et contrat `graph-corpora` qui classe séparément les écarts « correction de l'oracle » listés nominativement (jamais par seuil).

## Mandat du 10 décembre (après la recette Windows de 8aea58f)

Référence de non-régression : la recette Windows de `8aea58f` (historique 584/584, élargi 1 478/1 518, 297/297, Mana 250/256, Angular 197/197, paquet release sans fuite). Toutes les comparaisons ci-dessous se font position par position contre le dump de cette époque, avec le banc groupé.

| Commit | Objet |
|---|---|
| `9bdab43` | Java : unité incomplète au lieu d'un index en échec ; contrat Graph Corpora structuré |
| `f872c7e` | `run --memory` : échec de lancement natif (ENOENT, EACCES) |
| `3d165a2` | Graph : extracteur natif par défaut, réversible |
| `ba847a9` | Windows : chaîne C Zig reproductible |
| `46e278b` | Graph impact : familles complètes d'unions inline (accès et clés) |
| `8f726c5` | Graph impact : type contextuel des arguments de décomposition d'objet |
| `f892e48` | Graph impact : littéraux de type confinés à un rappel anonyme |
| `ec6ef80` | Banc A/B/C/D : bras Context Mode (E), chemins absolus |

### 1. Graph Corpora : classement nominatif, sans seuil

- **Anomalie réelle corrigée** (`9bdab43`). Un seul fichier Java syntaxiquement invalide faisait échouer tout `graph index` natif (« Native graph parser could not read … »). L'oracle Lezer garde ce qui est lisible et marque l'unité `java.incomplete`, ce qui fait retomber ses références de type à `inferred`. Le natif fait désormais pareil : les sous-arbres d'erreur sont ignorés. Graphes identiques sur un fichier cassé. Test `graph_ast::tests::java_syntax_error_marks_the_unit_incomplete`.
- **Contrat** `graph-corpora-parity` v3 : comparaison structurée contre la liste exhaustive `benchmarks/native/graph-corpora-legitimate.json` (21 différences, toutes dans 4 fixtures Java de Mana). Le contrat ré-analyse chaque fichier listé avec Lezer : chaque erreur doit couvrir le mot-clé restreint `to` (JLS 3.9) ou un fermant générique imbriqué `>>`, et l'unité native doit être complète. Il y a trois classes : `lezer-restricted-keyword-to` (7), `oracle-incomplete-unit` (4 nœuds fichier) et `oracle-incomplete-downgrade` (10 arêtes `type_ref`, même cible, résolue contre inférée).
  - Commandes : réponses d'impact égales une fois `backend`/`scope` mis de côté ; deux refus communs listés ; `validate` diffère exactement du nombre de différences du graphe.
  - Une différence non listée, ou une différence listée qui disparaît, fait échouer le contrat. Vérifié en retirant une entrée : FAIL. Linux : PASS.

### 2. Moteur Java natif par défaut (`3d165a2`), réversible

- **Supériorité démontrée** (`graph-default-backend-contract`, paquet hybride) :
  - graphes TypeScript et SQL identiques à l'oracle ;
  - en Java, le natif garde tous les symboles de l'oracle et ajoute ceux que Lezer perd ;
  - index natif sans Node.
- **Invalidation** : chaque extracteur étiquette l'index (`rust-ast-2` / `java-select-6`) et ne réutilise que ses propres entrées. Un changement de moteur, dans un sens comme dans l'autre, ré-extrait tout. Corpus Mana : 199 fichiers réanalysés à chaque bascule. L'index revenu à Lezer est égal à celui de l'oracle, et l'index natif restauré est égal au premier.
- **Retour en arrière** : `MANA_EXPERIMENTAL_GRAPH_AST=0`. Le paquet natif seul le refuse explicitement, faute de Lezer.
- `graph impact` reste servi par l'oracle quand il est présent. Le lanceur rafraîchit d'abord l'index natif et le signale par `MANA_GRAPH_INDEX_FRESH`, ce qui évite un aller-retour de ré-extraction complète entre `impact` et `index`/`map`/`search`. Les coordonnées invalides sont refusées avant toute indexation.
- `graph-workspace-parity` fixe désormais `=0` : il qualifie le chemin réversible de l'index TypeScript en cache (14/14).

### 3. Refus Graph : état actualisé

| Corpus (Linux, banc groupé) | Identiques | Refus | Divergences | Obligations |
|---|---:|---:|---:|---:|
| Historique figé | 584/584 | 0 | 0 | 93/93 |
| Élargi (1 694 positions) | 1 584/1 627 | 43 | 0 | 320/320 |
| Mana réel, graines 11/42/99/5 | 69/57/64/62 | 0/1/1/2 (**4**, contre 6 à 8aea58f) | 0 | — |
| Angular réel, graines 11/7/99 | 59/60/78 | 0 | 0 | — |

Différentiel contre le dump de l'époque 8aea58f : **0 réponse perdue, 0 nouveau refus, 0 divergence** ; 6 positions gagnées sur l'ancien corpus.

**Règles ajoutées (causes générales, mesurées contre l'oracle) :**
- **Unions inline complètes** (`46e278b`). Quand chaque variante d'un alias d'union inline déclare la propriété, la propriété d'union de TypeScript existe et ses symboles racines sont toutes les déclarations des variantes. Depuis un accès (rétréci ou non, en fermeture ou non) ou une déclaration, la famille couvre donc tout l'alias. Depuis une clé littérale, elle se limite à la variante de la clé. Une propriété absente d'une variante n'a pas de symbole d'union et reste refusée : il faudrait modéliser exactement la variante rétrécie. 6 des 8 refus « unions discriminées » sont résolus.
- **Décomposition d'objet** (`8f726c5`) : `{...expr}` prend le type contextuel du littéral (`getContextualType`, SpreadAssignment). La décomposition de tableau reste refusée. Résout le refus réel `activate.ts:203:138`.
- **Littéraux confinés** (`f892e48`). Prenons un littéral de type écrit dans l'annotation d'un paramètre identifiant, sans défaut, d'une fonction anonyme passée en argument d'appel, ce paramètre n'étant jamais qu'objet d'accès. Seuls les usages internes à ce rappel peuvent alors avoir ce type. Résout `closure-recall.test.ts:62:51`.

**Refus réels restants (4)**, aucun approximé :
- `src/core/metrics/stats.ts:126:82` : intersection `ManaResult & {…}` issue de `JSON.parse(…) as`.
- `src/core/context/recall-origin.ts:85:63` : la famille `kind` est maintenant prouvée, mais deux autres usages de `kind` ont un type non résolu (`Parameters<typeof import(…)>[2]` dans `src/mcp/server.ts:55`, objet décomposé dans `tests/passthrough-contract.test.ts:36`).
- `src/core/context/line-anchors.ts:16:34` : `length`. L'oracle ne rend que la déclaration (les méthodes de tableau sont `any` sous noLib) ; le natif bloque sur 15 usages de `length` ailleurs (rétrécissements de `codec.ts`, retour de fonction non résolu).
- `src/reducers/developer-tools.ts:73:86` : nom non résolu dans `span-contract.ts`.

**Refus synthétiques (43)** :
- d'origine (9) : unions discriminées 2 (alias et mutation de variante, `discriminated-inline-negative.ts`), tuples optionnels/variadiques et `length` 4, assertion-intersection 3 ;
- fixtures négatives volontaires (34) : les 25 précédentes, plus 9 nouvelles (propriété partielle d'union, décomposition de tableau, intersection d'interface d'un littéral confiné).

Ces refus ne sont **pas** acceptés à la place de Bilel.

### 4. `run --memory` avec exécutable absent (`f872c7e`)

Le natif répond lui-même pour ENOENT et EACCES : même ligne que Node (`Error: spawn <outil> ENOENT`) et code 1, sans pile JavaScript ni repli. `run-parity` exerce toujours ce cas sous la garde sans Node. L'ancien binaire échoue au contrat, le nouveau passe.

### 5. Compilation Windows reproductible (`ba847a9`)

`scripts/local-validation-env.mjs` pose, si `zig.exe` est dans le `PATH` ou désigné par `MANA_ZIG` :
- `CC/CXX/AR_x86_64_pc_windows_gnu` avec le triplet Zig `x86_64-windows-gnu` ;
- `CRATE_CC_NO_DEFAULTS=1` ;
- `C(XX)FLAGS_x86_64_pc_windows_gnu=-O2 -fno-sanitize=all`.

Les valeurs déjà posées par l'utilisateur sont gardées. Le crate `cc` 1.13 ajoute `CFLAGS`/`CXXFLAGS` aux drapeaux de la cible : le remappage `-ffile-prefix-map` du release est conservé. Un chemin Zig contenant une espace est signalé et ignoré, car `cc` découpe `CC` sur les espaces. Ce n'est vérifiable que sous Windows.

### 6. Banc A/B/C/D (`ec6ef80`)

Un bras **E Context Mode** a été ajouté : `context-mode` 2.2.11, licence Elastic-2.0, Node ≥ 24.15 requis. Le banc lance un serveur MCP stdio par exécution et appelle `ctx_execute` en langage `shell`. Il mesure :
- la latence par appel ;
- les tokens délivrés ;
- la conservation des faits critiques sur les fixtures (même texte brut, mêmes contrôles `critical.yaml`) ;
- le CPU et la mémoire maximale du serveur.

Isolation :
- données, `HOME` et `USERPROFILE` dans le dossier de travail ;
- jamais le langage `powershell`, qui passe `-ExecutionPolicy Bypass`.

Le bras D (RTK) mesure les commandes vivantes. Aucun des deux n'a de Graph. Ce bras n'a été vérifié ici qu'avec un serveur de substitution (Node local 22) : la comparaison réelle revient au benchmark Windows.

### 7. Maven « Accès refusé. »

Ce point n'est pas vérifiable depuis Linux, et aucun code n'a été changé. Le shim lance `%SystemRoot%\System32\cmd.exe /d /e:on /v:off /s /c "<mvn.cmd> …"`, où `/d` désactive AutoRun. Le message apparaît aussi sur `-o --version` et sur les succès. Il vient donc probablement de `mvn.cmd` lui-même : recherche de `.mvn` en remontant les dossiers parents, ou fichiers `mavenrc` dans le profil sous le jeton restreint du bac à sable.

La procédure de comparaison est dans le prompt Codex :
1. `mvn.cmd` direct ;
2. la même ligne `cmd.exe` que le shim ;
3. l'exécution via Mana ;
4. `MAVEN_SKIP_RC=1`.

### Contrôles exécutés (Linux, dev)

- `cargo test --lib` : 83/83.
- `cargo fmt --check` : propre.
- `npm test` : 211 réussis, 0 échec.
- `graph-ast-parity` et `graph-workspace-parity` : PASS.
- `graph-corpora-parity` v3 : PASS.
- `graph-default-backend-contract` : PASS.
- `run-parity` : 130 étapes natives, 0 écart.
- `native-only-refusal`, `observe-error`, `cli-usage` : PASS.
- `mcp-context-parity` (hybride) : 52/0.

**Réserve.** GitHub Actions n'est pas lisible ici (HTTP 403 via `gh`). L'état « désactivé » repose sur le dernier constat de Codex, et il n'existe aucun `.github/workflows`.
