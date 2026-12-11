# R2/R2b — évaluation de pertinence annotée (moteur Rust)

**Date :** 11 décembre 2026. **Plateforme :** Linux. **Appels fournisseur :** 0.

## Protocole

- **Questions** : `benchmarks/retrieval/annotated-v1.json`, 24 questions sur 6 sources réelles :
  - AGENTS.md, `docs/validation-locale.md`, `docs/reprise/WORKTREES_TMP.md` et `native/src/learn.rs` ;
  - deux journaux Maven de 68 Ko et 85 Ko.
- **Annotation** : réponses de référence (gold) écrites à partir du corpus **avant** tout passage d'un moteur. Le fichier est figé : SHA-256 `ae2e9aaf…4c50`, empreinte complète dans le rapport.
  - L'annotateur est Claude, et l'indépendance est donc partielle. Un second jeu, annoté par GPT ou par Bilel, servira de qualification.
  - Ce jeu-ci devient un corpus de régression dès qu'un réglage s'appuie sur lui.
- **Script** : `node benchmarks/retrieval-annotated.mjs <mana> --out=<rapport>`.
  - Chaque source est enregistrée par `mana observe -`.
  - Chaque question passe par quatre modes du binaire Rust.
- **Critère de réussite** : la réponse est retournée, soit un gold présent mot pour mot, soit (modes de recherche) un résultat qui couvre la ligne source du gold.
  - Le second critère existe parce que les extraits ligne marquent les termes trouvés `[terme]`, ce qui casse la comparaison exacte sans cacher la réponse.
  - Les deux critères sont publiés séparément.
- **Taille** : octets exacts retournés, sans estimation de tokens.

## Résultats (`benchmarks/reports/retrieval-annotated-linux.json`)

| Mode | Réponses trouvées | Mot pour mot | Octets totaux | Médiane octets | Médiane ms |
|---|---:|---:|---:|---:|---:|
| ligne (`context search`) | **22/24** | 11/24 | 35 003 | 1 680 | 11 |
| passage (`--passages`) | 21/24 | 21/24 | 55 800 | 2 824 | 14 |
| hybride (`--hybrid`) | 21/24 | 21/24 | 56 318 | 2 870 | 16 |
| grep (`result grep`, termes littéraux) | 20/24 | 20/24 | **10 375** | **256** | 10 |

## Lecture

- **Ligne** : il trouve le plus souvent la bonne ligne, mais l'extrait est tronqué. Une fois sur deux, la réponse complète demande un `recall --lines`.
  - Son succès sur q14 est un **hasard** : la question anglaise contient l'article « a », que le pliage des accents fait correspondre au « à » du document français.
- **Passage** : il donne la réponse complète en un appel, pour environ 60 % d'octets en plus que ligne.
- **Hybride** : il n'apporte rien de plus que passage sur ce jeu.
- **Grep** : c'est le moins cher, de loin, quand l'agent connaît le littéral. Il échoue :
  - quand la réponse est sur la ligne voisine (q21 : la méthode introuvable est sur la ligne suivant `cannot find symbol`) ;
  - quand le littéral tapé ne figure pas dans le texte.
- **Échecs communs aux quatre modes** :
  - q08, une question « pourquoi » : la cause est dans un bloc de code qui suit l'explication ;
  - q20, un ordre exprimé en code et non en prose.

  Ce sont des limites du lexical, qui n'ont pas été corrigées par un réglage sur ce jeu.
- **Graph** : la recherche Graph indexe des espaces de code et non des sorties enregistrées. Elle est hors périmètre ici et couverte par les contrats Graph.
- **Recherche par preuves de session** (`find_evidence`) : non évaluée par ce jeu. Elle porte sur le choix entre plusieurs résultats et non sur le contenu d'un seul.

## Préservation

- Skills : jeu figé `oj4-control-v3`, net 2 138 sur 7 341 = **29,12 %**, faits critiques **13/13**, aucune réponse complète forcée (`skill-selection-v3.mjs`).
- `skills-parity` natif : 0 écart.

## Suite proposée

1. Faire écrire un jeu de qualification par un autre annotateur.
2. Ensuite seulement, deux réglages candidats seront évalués sur ce jeu de régression et confirmés sur le jeu de qualification :
   - en mode passage, reprendre la ligne qui suit une ligne de diagnostic ;
   - en mode ligne, ignorer les mots vides d'une seule lettre.

## Banc v2 et premiers réglages (11 décembre 2026, matin)

**Banc renforcé :** `node benchmarks/retrieval-eval.mjs <mana> <corpus> [--revision=<sha>] --out=<rapport>`. Il mesure, par question et par mode :
- le **code de sortie** : un code non nul n'est jamais compté comme réussi ;
- la **localisation** : un résultat couvre la ligne qui porte la réponse ;
- la **restitution complète** : **tous** les éléments obligatoires sont lus, après le premier appel (`first`) puis après **une** relecture bornée déductible de la première réponse (`after`) :
  - `recall --lines` sur les deux premiers résultats ;
  - `result around` pour grep ;
- les **tokens cumulés** exacts (o200k, `mana internal token-count`) de tout ce qui a été lu.

Les sources sont lues à une révision Git figée : la référence v1 se lit à `b2677d9`. Une modification ultérieure d'un fichier, comme `learn.rs` ce matin, ne change donc plus le corpus. Le marquage `[terme]` des extraits est retiré seulement autour des mots de la requête, comme un agent le lit.

**Corpus :**
- `annotated-v1` : **référence de non-régression figée** (24 questions) ;
- `tuning-v1` : **corpus de réglage**, annoté avant tout passage :
  - 18 questions sur 6 sources réparties dans 3 sessions ;
  - éléments obligatoires multiples ;
  - 4 questions sans source, résolues entre preuves et entre sessions.

Le corpus de qualification sera annoté par GPT, sur des sources distinctes, avant la qualification.

**Développements Rust :**
1. **Recherche entre sessions et entre agents** : `mana context find --sessions [--here] <requête>`.
   - Elle porte sur les 16 sessions les plus récentes ; chaque résultat nomme sa session.
   - `--here` ne garde que les résultats produits dans le projet courant.
   - Les autres sessions sont lues sans être modifiées ; une ligne de récupération est enregistrée dans la session courante.
2. **Mots vides en mode ligne** : la liste existante du mode passage est désormais appliquée, ainsi que les lettres seules en minuscule, quand un terme significatif reste. Une lettre majuscule (« C: ») est gardée.

**Résultats** (rapports `benchmarks/reports/retrieval-eval-*-linux[-before].json`) :

| Corpus, mode | Complètes après relecture, avant → après | Tokens lus au 1er appel, avant → après |
|---|---|---|
| v1, ligne | 22 → 21 | 10 455 → 7 570 (−28 %) |
| v1, passages, hybride, grep | inchangés (21, 21, 21) | inchangés |
| réglage, ligne | 10 → 9 | 4 334 → 2 845 (−34 %) |
| réglage, passages, hybride, grep | inchangés (11, 11, 14) | inchangés |
| réglage, `find` de la session seule | 0/4 | — |
| réglage, `find --sessions` | 3/4 → **4/4** | 2 010 → 1 935 |

**Les deux pertes du mode ligne sont des succès accidentels**, vérifiés résultat par résultat :
- q14 (v1) et t06 (réglage) n'étaient trouvées que parce que l'article anglais « a » correspondait au « à » du texte français ;
- avant le correctif, la ligne utile de t06 n'apparaissait qu'en 4e position, parmi neuf lignes ne contenant que « à ».

Les autres échecs restants (q08, q20, t03, t04, t05, t09) sont des écarts de langue entre la question anglaise et le texte français, ou des réponses exprimées en code. Une recherche lexicale ne les comble pas, et je n'ai fait aucun réglage spécifique à ces questions.

Contrats : `context-find-sessions-contract` (nouveau ; il échoue sur l'ancien binaire et passe sur le nouveau). `retrieval-parity`, `mcp-parity`, `mcp-context-parity`, `checkpoint-parity` et `bridge-parity` : 0 écart.
