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
  `resolveSessionId`) ; `MANA_PROFILE_FILE` écrit des lignes `hook-native` ; ID invalide → délégué.
  `hook-parity` : 47 cas, 41 natifs, 0 écart ; `session-hook-parity` : 120 natifs, 0 écart.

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
    contexte, premier événement d'une session, sessions explicites) ; ce qui reste délégué est ce
    que TypeScript rejette (JSON invalide, `MANA_SESSION_ID`/`MANA_MISSION_ID` invalide, ledger
    refusé) : stdout vide, une ligne `Error: …`, code 1, comme l'oracle ;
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

Restent délégués (TypeScript présent) ou « not available » (paquet autonome, code 1) : les
erreurs zod (`ZodError: [...]`, captures `observe`, documents `result restore`, essais de
benchmark ; l'ID de mission invalide est natif), les erreurs système Node (`ENOENT: …, stat '<chemin>'`), les entrées
non UTF-8 de `session hook`, et quelques gardes internes de ledger corrompu.

`retrieval-parity` compare maintenant les `.sqlite` octet par octet et isole les octets 92..99
de l'en-tête (version SQLite du dernier écrivain) : les 6 écarts Windows viennent très
probablement de Node 22.21.1, qui embarque un SQLite plus ancien que le 3.54.1 de rusqlite.
Le contrat les rapporte dans `sqliteWriterStampsOracleNative` ; tout autre octet reste un échec.

`graph impact` est natif par défaut dans le paquet autonome (`MANA_EXPERIMENTAL_GRAPH_IMPACT=0`
le refuse). Un raccourci `{ nom }` n'est plus refusé quand aucun site de propriété de ce nom
n'existe ; `o["nom"]` est compté comme accès non résolu.

## Ce qui délègue encore quand `dist/` est présent

Principalement des chemins d'erreur dont le message exact TypeScript n'est pas reproduit
(JSON invalide, fichier absent, arguments invalides), `adoption label`, `result report` hors
Maven, `observe` invalide, l'évidence de prompt `UserPromptSubmit` avec correspondances. Dans le
paquet autonome ils sortent en erreur explicite (code 1), sans fonction perdue sur les entrées
valides testées.

## Réserves à qualifier (Codex, Windows)

1. Build : Oxc 0.159 exige Rust 1.98 ; compilé ici en 1.97 avec `--ignore-rust-version`, ce qui
   vaut diagnostic seulement. Le candidat final doit être construit avec une toolchain qui
   satisfait le `rust-version` des crates verrouillées (ou des versions de dépendances
   compatibles, requalifiées) ; jamais en modifiant leur `rust-version`.
2. Graph Java : l'écart de corpus Mana Gate vient d'un défaut de l'oracle Lezer (mot-clé
   contextuel `to`) ; le natif est plus juste. Décision propriétaire attendue pour en faire
   l'index par défaut hors paquet autonome.
3. Maven natif : comparer `MANA_RENDERER=native` natif contre le worker TypeScript sur projet réel.
4. Paquet autonome sur Windows : `mana.exe`, chemins `\\?\`, `cmd /d /c`, MCP Codex/Claude
   configurés via `mana activate` sur le chemin absolu du paquet.
5. OwnerCell.ps1 (P3) bloqué par la politique d'exécution PowerShell : à traiter par le
   propriétaire (`-ExecutionPolicy Bypass` par processus seulement s'il l'autorise).
6. Stockage V2 : bascule du store réel de Bilel toujours en attente de son accord.
