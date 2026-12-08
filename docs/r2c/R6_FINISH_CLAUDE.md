# R6 — reprise Claude sur `codex/r6-rust-only-final` (branche `claude/r6-finish`)

Base : `584860e4` (retour Codex). Ce document liste ce qui a été corrigé ou porté, comment le
vérifier, et les réserves qui restent à qualifier. Aucun chiffre ci-dessous ne vaut qualification
Windows : les contrats ont été exécutés sur Linux x64 (Node 22.23.5, Rust 1.97 avec
`--ignore-rust-version`).

## Commits

| Commit | Objet |
|---|---|
| `fb23247` | Tokeniseur : parité gpt-tokenizer pour U+FEFF et U+0085 dans tous les comptages natifs |
| `10cf1db` | Graph impact : références de membres typées, sémantique d'écriture TypeScript |
| `b7ab0f8` | Rendu Maven natif (`MANA_RENDERER=native`) dans le runtime et MCP ; hook : sessions explicites natives |
| (suivant) | `discover`/`session <client> <transcript>` natifs ; paquet natif autonome ; extracteur Graph natif par défaut dans ce paquet |

## Détail

### Tokeniseur (fb23247)
- Pré-découpage ECMAScript `\s` (U+FEFF est un blanc, U+0085 non) et clés de fusion sans BOM.
- `crate::tokens` est l'unique point d'entrée ; les gardes BOM des modules (checkpoint, bridge,
  metrics, skills, lookup, graph) sont supprimées.
- Contrat : `benchmarks/native/bom-tokenizer-contract.mjs` ; fuzz local 0/300 écart.

### Graph impact (10cf1db)
- `graph impact` (opt-in `MANA_EXPERIMENTAL_GRAPH_IMPACT=1`) résout les membres via les types
  déclarés (classes, interfaces, propriétés de paramètres, littéraux annotés).
- Refus conservateur au lieu d'une réponse partielle : membre dont un usage n'est pas typable,
  liaison également utilisée en propriété abrégée.
- Contrat : `benchmarks/native/graph-impact-parity.mjs <mana> <git-corpus> [samples]`.
  550 positions : 0 réponse fausse, mais le natif refuse ~9–13 % des positions auxquelles le
  language service répond. Ces refus sont une **lacune de couverture**, pas une réserve
  acceptée : le contrat (format v2) rapporte séparément identiques, refus des deux moteurs, refus
  natifs alors que l'oracle répond, divergences, réponses natives alors que l'oracle refuse,
  positions distinctes et couverture ; il échoue sur toute divergence **et** sur tout refus natif
  (`--accuracy-only` ne garde que l'exactitude, pour le diagnostic).

### Graph impact — couverture (après qualification Windows partielle)
- Typage repris de la sémantique TypeScript sans `node_modules` : un import d'un paquet absent
  (aucun `node_modules/<pkg>` ni `@types` au-dessus, `baseUrl` et `extends` locaux suivis,
  `paths`/ambient `declare module` → règle désactivée) est le type erreur, donc `any` ; les accès
  à travers lui, ses appels, `new`, `await`, variables et champs initialisés depuis lui, et les
  paramètres des callbacks passés à un appel `any`, ne sont ni références ni inconnus.
- Annotations structurelles (littéral de type, tableau, tuple, littéral, fonction, primitives,
  `any`) : accès hors membres de classe. Garde : si un module contient `instanceof` ou un prédicat
  de type et que le nom a été ignoré quelque part, refus.
- Injection Angular (`inject(C)`, `TestBed.inject(C)`) typée seulement si `@angular/core` est
  installé ; propriétaires opaques (constante `InjectionToken` locale, alias) → refus.
- Propriétés d'un littéral objet passé à un appel `any` : symbole propre, référence = la clé.
- Angular (200 tirages, 195 positions) : 73 identiques, 120 refus communs, 7 refus natifs,
  0 divergence, couverture 91,25 % (avant : 62/79, 78,48 %). Mana Gate `544005b` (300) :
  92 identiques, 169 refus communs, 39 refus natifs, 0 divergence, couverture 70,23 %.
- Restent refusés : propriétés de littéraux de type (`filters: { offset?… }`), clés typées
  contextuellement par un type local (`subscribe({ next })`), champs inférés d'un autre module,
  liaisons aussi utilisées en propriété abrégée.

### Maven et hook (b7ab0f8)
- `MANA_RENDERER` / `MANA_MAVEN_RENDERER=native` ne délègue plus : `reduce_execution` rend via
  `crate::maven` sur l'évidence figée, applique la rédaction, recompte si la rédaction change le
  texte et retombe sur le rendu équivalent TypeScript si l'observation est invalide (même règle que
  `renderNative(...).catch(() => null)`). MCP n'exclut plus ce profil.
- Réserve : l'évidence vient de `maven_run::collect_reports` (chemin TypeScript sans worker), pas
  de l'inventaire `maven-stream`. À comparer par Codex sur un vrai projet Maven (Surefire +
  Failsafe, mvnd, sortie quiet).
- Hook : `MANA_MISSION_ID` puis `MANA_SESSION_ID` résolus nativement (précédence
  `resolveSessionId`) ; `MANA_PROFILE_FILE` écrit des lignes `hook-native`. (État à `b7ab0f8`,
  remplacé : les ID invalides sont désormais rejetés nativement, voir « Chemins d'erreur natifs ».)

### Couverture de transcripts
- `mana discover|session codex|claude <transcript>` : port complet d'`analyzeCoverage`
  (routes, opportunités triées, `execCoverage` avec catégories et jetons de sortie locaux).
- `coverage-parity` étendu aux trois commandes : 400 cas, 262 natifs, 0 écart (les 138 autres
  sont des chemins d'erreur délégués).

### Paquet natif autonome
- `npm run native:package -- <mana> [sortie] [--smoke]` (`scripts/package-native.mjs`) : copie le
  lanceur et les assets lus à l'exécution (snapshots skills, catalogue public-apis, notices,
  licences), écrit `MANIFEST.json` (taille + SHA-256). Ne compile rien, n'écrase rien.
- Sans `dist/cli/index.js` à côté du lanceur :
  - les événements de hook valides sont traités nativement (y compris `UserPromptSubmit` avec
    contexte, premier événement d'une session, sessions explicites) ; les entrées que TypeScript
    rejette (JSON invalide, `MANA_SESSION_ID`/`MANA_MISSION_ID` invalide, ledger refusé) donnent
    stdout vide, une ligne `Error: …`, code 1, comme l'oracle ;
  - une variante CLI non portée ou un chemin d'erreur non reproduit affiche
    `Error: not available in the native-only package: mana <sous-commande>` et sort en 1. Seuls des
    mots de commande connus sont repris, jamais une valeur d'argument (les arguments peuvent
    contenir des secrets) ;
  - `graph index|map|impact` utilisent l'extracteur tree-sitter natif
    (`MANA_EXPERIMENTAL_GRAPH_AST=0` le refuse, `=1` le force partout). Avec l'oracle TypeScript
    présent, l'index reste celui de Lezer.
- Smoke Linux (sans Node accessible) : doctor, run, result show, stats, skills, tools, hook,
  MCP initialize + tools/list → 8/8. C'est un contrôle de démarrage, pas la recette fonctionnelle.
- Contrat `benchmarks/native/native-only-refusal-contract.mjs` (profil processes) : refus CLI et
  hook avec secrets synthétiques dans les arguments, l'environnement et l'entrée ; aucun secret
  sur stdout, stderr, traces ou fichiers écrits ; événements valides toujours natifs (11 cas).

## Graph impact : évaluateur de types inter-modules (après qualification Windows)

`native/src/graph_impact.rs` enregistre pour chaque accès `o.nom`, clé de littéral objet et clé de
destructuring un type différé (variable, paramètre, membre, appel, callback, élément, `await`,
cast) évalué à la requête à travers les modules : types de membres déclarés,
signatures de méthodes et de fonctions, retours inférés, alias, littéraux de type, littéraux
objets sans type contextuel (types anonymes), `extends`.

L'oracle TypeScript tourne avec `noLib` : sans bibliothèque standard, les globales, tableaux,
fonctions `async`/générateurs et types globaux sont le type erreur (`any`). Le natif suit
exactement cette règle (vérifié sur un corpus sonde). Paquets absents (`node_modules`/`@types`,
y compris `@types/node` pour les built-ins) : `any`. Tout type non prouvé refuse la requête.

| Corpus | Couverture | Divergences |
|---|---:|---:|
| Angular `a7a19c5`, graine 11 / 7 (200) | 98,75 % / 97,5 % | 0 / 0 |
| Mana Gate snapshot, graine 11 / 42 (300) | 93,13 % / 83,76 % | 0 / 0 |

Mesure finale Linux, binaire `0dfaf7f` stable pendant les quatre passes, `--accuracy-only` PASS.
Règles vérifiées sur sonde : un raccourci `{ key }` ne joint le membre que si la requête vise le
raccourci lui-même ; `import()` est `any` (pas de `Promise` sous `noLib`) ; `a && b` a le type de `b`.

Qualification Windows (Codex, `03f1630`, binaire release de `cb89dfc`, Rust 1.100.1) : Angular
graine 11 98,75 % (79 identiques, 1 refus natif), Mana Gate graine 11 92,37 % (121 identiques,
10 refus natifs), 0 divergence ; `observe-error-parity` (200) et `native-developer-renderer-contract`
PASS. L'échec précédent venait des contrats (`URL.pathname` donnait `C:\C:\…`), corrigé par
`fileURLToPath`. Recette PowerShell P3 toujours non exécutée (blocage de politique, décision owner).

`graph-impact-parity.mjs` accepte `MANA_IMPACT_SEED` pour varier les positions.

## Chemins d'erreur natifs (après qualification Windows)

Les messages que TypeScript lève (`Error: …`, code 1) et `usage()` (code 2) sont reproduits
nativement au lieu d'être délégués. Contrats Linux, 0 écart :

| Contrat | Natifs avant | Natifs après |
|---|---:|---:|
| retrieval-parity (400) | 233 | 350 |
| integration-parity (282 étapes) | 166 | 280 |
| catalog-parity (99) | 50 | 99 |
| skills-parity (142) | 127 | 141 |
| metrics-parity (300) | ~247 | 277 |
| session-hook-parity (192) | 120 | 176 |

Les messages d'erreur natifs passent par la rédaction : un secret passé en argument (ID, motif)
n'est jamais réaffiché (contrat `native-only-refusal-contract`).

Les erreurs zod (captures `observe`, documents `result restore`, essais de benchmark, ID de
mission) sont désormais natives. Restent délégués (TypeScript présent) ou « not available »
(paquet autonome, code 1) : les erreurs système Node (`ENOENT: …, stat '<chemin>'`), les entrées
non UTF-8 de `session hook` et quelques gardes internes de ledger corrompu. Leur caractère
bénin (entrées invalides uniquement) n'est pas démontré cas par cas : à classer depuis les reçus.

`retrieval-parity` compare maintenant les `.sqlite` octet par octet et isole les octets 92..99
de l'en-tête (version SQLite du dernier écrivain) : les 6 écarts Windows viennent très
probablement de Node 22.21.1, qui embarque un SQLite plus ancien que le 3.54.1 de rusqlite.
Le contrat les rapporte dans `sqliteWriterStampsOracleNative` ; tout autre octet reste un échec.

`graph impact` est natif par défaut dans le paquet autonome (`MANA_EXPERIMENTAL_GRAPH_IMPACT=0`
le refuse). Un raccourci `{ nom }` n'est plus refusé quand aucun site de propriété de ce nom
n'existe ; `o["nom"]` est compté comme accès non résolu.

## Ce qui délègue encore quand `dist/` est présent (état `c0e884a`)

Cas non natifs restants dans les contrats : retrieval 50/400, integration 2/282, skills 1/142,
metrics 1/300, session hook 16/192 ; catalog et observe 0. Dans le paquet autonome ils sortent en
erreur explicite (code 1). Graph impact natif : aucune réponse fausse, mais des refus (Windows :
Angular 1/80, Mana Gate 10/131). R6 « sans perte fonctionnelle » n'est donc **pas** atteint pour
le paquet autonome ; avec `dist/`, les défauts historiques restent en place.

## Réserves à qualifier (Codex, Windows)

1. Build : levée. Candidat construit par Codex en Rust 1.100.1 sans `--ignore-rust-version`
   (les builds locaux en 1.97 restent des diagnostics).
2. Graph Java : l'écart de corpus Mana Gate vient d'un défaut de l'oracle Lezer (mot-clé
   contextuel `to`) ; le natif est plus juste. Décision propriétaire attendue pour en faire
   l'index par défaut hors paquet autonome.
3. Maven natif : comparer `MANA_RENDERER=native` natif contre le worker TypeScript sur projet réel.
4. Paquet autonome sur Windows : `mana.exe`, chemins `\\?\`, `cmd /d /c`, MCP Codex/Claude
   configurés via `mana activate` sur le chemin absolu du paquet.
5. OwnerCell.ps1 (P3) bloqué par la politique d'exécution PowerShell : exécution par le
   propriétaire dans un cadre conforme à la politique effective (une politique administrée par
   GPO ne se lève pas par simple accord). Bloquant pour la fusion. Succès = reçu P3 avec
   assertions existantes réussies, SHA et environnement identifiés.
6. Stockage V2 : V1 reste le défaut ; V2 en opt-in sur magasins isolés ; le store réel n'est
   pas migré par la fusion.
7. Graph avec `dist/` : défaut historique conservé (service de langage TypeScript pour l'impact,
   Lezer pour l'index Java) ; tree-sitter et l'impact natif restent sélectionnables
   (`MANA_EXPERIMENTAL_GRAPH_AST=1`, `MANA_EXPERIMENTAL_GRAPH_IMPACT=1`).

## Jalon `531be2b` : délégations fermées, Graph strict, candidat Windows

Plateforme : Linux x86_64, Node v22.23.5, Rust 1.97 local avec `--ignore-rust-version`
(diagnostic seulement ; le candidat de référence doit être compilé en Rust 1.100.1 par Codex).

### Parcours sans repli Node (contrats exécutés sur `531be2b`, 0 écart)

| Contrat | Natifs | Ce qui a été fermé |
|---|---:|---|
| retrieval-parity (400) | 400/400 | usage, `ENOENT … stat`, intégrité `coverage result`, `SyntaxError` des documents `restore` |
| coverage-parity (200) | 200/200 | `Invalid transcript JSON … at line N`, `lstat`, `TypeError: command.replace is not a function` |
| session-hook-parity (224) | 224/224 | entrées non UTF-8 (décodage avec remplacement, cas d'ID invalide ajoutés) |
| metrics-parity (200) | 200/200 | `SyntaxError` V8 des lignes d'essais |
| checkpoint-parity (307 étapes) | 307/307 | `Command failed: git …` (le contrat compare maintenant stderr) |
| integration-parity (280 étapes) | 280/280 | reçus d'adoption endommagés : `Invalid adoption receipt`, `SyntaxError`, `TypeError` sur `null` |
| skills-parity (145) | 145/145 | `Skill missing, ambiguous or stale`, `Skill changed`, limite de corps |
| bridge-parity (180) | 180/180 | usage, lecture, JSON, dumps zod (document, delta, événement), refus du service |
| hook-parity (53) | 50/53 | sessions invalides et JSON malformé ; 3 ledgers corrompus (voir C) |
| observe-error-parity (300) | 277/277 erreurs | `SyntaxError` V8 des captures |

Nouveaux contrats différentiels : `v8-json-parity` (messages `JSON.parse` de Node 22,
100 000 documents mutés, 0 écart ; message citant la source retenu si l'entrée contient un
secret) et `zod-mission-parity` (schémas Bridge réels, 29 820 cas, 0 écart).

### Lacunes restantes, par famille

- **A. Entrée valide non traitée nativement** : Graph impact refuse encore 8 à 16 % des
  positions Mana Gate (23/24 refus « Member has uses whose type… »). Causes regroupées :
  propriétés d'union lues sans narrowing ni discrimination (`x.kind` sur `A | B`, littéraux
  sous contexte union), littéraux contextuels combinés par `??=`, variables issues de callbacks
  non typés. Angular : 100 % sur les deux graines. Stockage V2 : non raccordé au produit.
- **B. Entrée invalide** : refus natif équivalent sur tous les contrats ci-dessus.
- **C. États corrompus / système** : ledgers de session que TypeScript accepte mais que le
  natif ne peut pas réécrire à l'octet (surrogate isolé, `hookCounts` non objet) : délégués
  dans le paquet hybride, refus natif sans écriture dans le paquet autonome (contrat
  `hook-parity`, surveillance du répertoire). Erreurs `fs` autres que `ENOENT`/`ENOTDIR`,
  erreurs YAML du gabarit Bridge, JSON que V8 accepte mais que `js_json` refuse (surrogates
  isolés, imbrication > 512) : délégués / refusés. Les frames de pile Node ne sont pas reproduites.
- **D. Environnement / décision** : P3 PowerShell (politique), recette Maven réelle, build
  Rust 1.100.1, qualification Windows, activation V2, bascule des défauts hybrides.

### Graph impact en mode strict (binaire `531be2b`, sans `--accuracy-only`)

| Corpus, graine (positions) | Identiques | Refus natifs | Divergences | Couverture |
|---|---:|---:|---:|---:|
| Angular `a7a19c5`, 11 (200) | 80 | 0 | 0 | 100 % PASS |
| Angular `a7a19c5`, 7 (200) | 80 | 0 | 0 | 100 % PASS |
| Mana Gate, 11 (300) | 123 | 8 | 0 | 93,89 % GAP |
| Mana Gate, 42 (300) | 101 | 16 | 0 | 86,32 % GAP |
| Mana Gate, 5 — vérification (150) | 60 | 4 | 0 | 93,75 % GAP |

Corrections de règles générales : l'oracle ne voit que les sources indexées (aucun
`node_modules`, `@types`, `tsconfig`) — tout spécificateur nu et tout import relatif sans source
indexée est `any` (régression `graph-impact-scope-contract`, avec et sans paquets sur disque) ;
`enum` littéraux ; clés en trop ; unions et intersections ; noms de type qualifiés et imports
`* as` (export atteint par un namespace : refus lexical) ; littéraux receveurs de membre ;
`a ??= b` ; signature d'index unique ; retours inférés typés après le marquage des littéraux du
module (une table périmée du module précédent les rendait inconnus).

### Indexation

L'entrée est réutilisée seulement si l'extracteur enregistré est identique ; un index en échec
n'est jamais publié (écriture temporaire puis renommage). Dans le paquet autonome, `map`,
`search`, `select` et le contexte Bridge refusent un index produit par un autre extracteur
(`Graph index was built by another extractor; run mana graph index`, ou `index_missing`).

### Évaluation `tsrs` (oxc-project)

Port Rust du compilateur TypeScript avec recherche de références (`tsrs_ls`), mais : cible
TypeScript 7.1 (oracle 5.9.3), toolchain Rust 1.100.1 non installable dans cette session,
intégration de tout le compilateur dans le binaire. Non intégré ; à réévaluer si les refus
restants le justifient.

### Stockage V2

Inchangé : prototype qualifié sur copie (`l8-storage-v2-copy-contract`, verrous OS), V1 par
défaut, aucun lecteur/écrivain du produit raccordé. Raccordement complet = lot séparé.

## Clôture de la session Claude (2026-12-09)

- `314acfc` : les clés shorthand de littéraux frais rejoignent la propriété à l'origine ; un membre d'enum nommé nu est refusé ; le contrat exhaustif `graph-impact-rules-contract` est ajouté (499 positions, 466 répondues par l'oracle, 404 identiques, 62 refus natifs, **0 divergence**) et inscrit dans `scripts/validate.mjs`.
- Commit suivant : les unions d'intersections (`(A<T> & {k:1}) | (A<U> & {k:2})`) sont évaluées. Un accès sur une union dont chaque constituant déclare le membre via une même déclaration répond par cette déclaration. Le type d'un membre d'union est suivi seulement dans ce même cas. Les deux contrats Graph restent à 0 divergence.
- Graph strict, binaire 6b1f197 : Angular, seeds 11, 7 et 99 à 100 %, 0 divergence. Les seeds Mana tournaient encore à la clôture ; le dernier état mesuré allait de 92 à 98 %, 0 divergence.
- Familles de refus Mana restantes (repérées avec `MANA_IMPACT_DEBUG=1`) :
  - narrowing par `instanceof` ou garde (validate.ts, tests p2-handoff, codec.ts) ;
  - littéraux avec spread d'un retour de fonction (`{a,...f()}` puis `x.text`, dans page.ts) ;
  - `profiles[name]` avec une clé `keyof typeof` ;
  - union avec plusieurs déclarations distinctes (Among) ;
  - paramètres de callbacks non annotés et `??` entre types différents (developer-tools.ts, run.ts) ;
  - paramètres de type générique (`T` reste Unknown, donc refus).
- Non fait dans cette session : les chemins YAML et erreurs système restants, la régression complète après le dernier commit, et la remesure Mana avec le dernier binaire.
