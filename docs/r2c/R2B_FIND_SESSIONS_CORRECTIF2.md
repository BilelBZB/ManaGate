# R2b — Recherche entre sessions, second correctif, et candidat figé

Suite du sous-lot `find --sessions` / `--here`, toujours en Rust uniquement. Point d'appui :
`2429f3b` et ses preuves (`docs/r2c/R2B_FIND_SESSIONS_CORRECTIF.md`), inchangés.

| Élément | Valeur |
|---|---|
| Branche | `claude/r2b-find-sessions-fix2`, partie de `claude/r2b-find-sessions-fix` (`b5b02b6`) |
| Correctif | `abf10f3` : `native/src/search.rs`, nouveau `native/src/bilingual.rs`, déclaration dans `lib.rs` |
| Binaires (Linux, build de développement) | `ec3a023` `fa7a53b2…ecf04d733` ; `2429f3b` `7863fde3…49133305` ; `abf10f3` `bdcf27c4b10afce0c817dd0c110184b20b9212833c4be8a3e6187274eb7e6544` |
| Reçus | `docs/r2c/evidence/find-sessions-fix2/` (`MANIFEST.sha256`) |
| Références figées | `ec3a023`, dossier R0/R6/R2, `2b057e7`, première mesure GPT v1 `1c57f1b`, premier correctif `2429f3b` : inchangés |

Le corpus GPT v1 est une **référence de non-régression**. Les résultats ci-dessous ne
constituent pas une qualification indépendante.

## 1. `gptq19` : pourquoi la bonne ligne était troisième

Sur `2429f3b`, dans la preuve `adoption`, les deux premiers hits étaient :
- **ligne 45**, 35 caractères (« Attendu pour chaque client activé : ») : 2 termes, `active` et `client` ;
- **ligne 26**, 108 caractères : 2 termes, `changing` et `active` (via `activate`).

La bonne **ligne 28**, 254 caractères, contient 3 termes, dont le plus rare de la question
(`profile` : 3 lignes sur 76). Elle obtenait pourtant 5,60 contre 9,32 pour la ligne 45.

**Cause :** la normalisation de longueur de BM25 (b = 0,75). Les correspondances sont binaires
(un terme compte une fois par ligne) ; il n'y a donc pas de fréquence à corriger. La
normalisation ne faisait que multiplier le poids de chaque terme : × 1,17 pour une ligne de
35 caractères, × 0,40 pour une ligne de 254. Une ligne courte avec deux termes communs battait
ainsi une ligne qui couvre davantage la question.

**Faiblesse générale :** la couverture de la question était sous-évaluée face aux lignes courtes.

**Correction :** le poids d'une ligne est maintenant la somme des raretés mutualisées des termes
distincts qu'elle contient. La longueur ne sert plus qu'à départager les égalités (la plus
courte d'abord). Le nombre de résultats et les deux relectures ne changent pas. Sur `abf10f3`,
la ligne 28 passe au rang 1 (15,54 contre 11,31).

## 2. Français/anglais : `gptq20` et `gptq22`

**Glossaire existant de `search.rs` :**
- 12 paires, du français vers l'anglais seulement ;
- consultées mot à mot, sans flexion (`fichiers` ne trouve pas `fichier`) ;
- utilisées seulement par l'ancrage hybride d'une source désignée.

Aucun mot de `gptq20` ni de `gptq22` n'y figure. Il n'était donc pas réutilisable tel quel. Je
l'ai laissé intact, puisque la recherche sur source désignée relève d'un autre sous-lot, et ses
12 paires sont reprises en tête de la nouvelle table.

**Expansion locale bornée (`native/src/bilingual.rs`) :**
- **Table fixe :** 114 paires de vocabulaire technique, lues dans les deux sens, sans modèle,
  sans service et sans dépendance.
- **Expressions d'abord :** les expressions techniques sont reconnues avant les mots et forment
  un seul terme : `clé privée`, `point d'entrée`, `code de sortie`, `temps d'exécution`,
  `pas à pas`, `machine à états`…
  - leurs mots ne sont pas traduits un par un : `entrée` seul devient `input`, jamais
    `entry point` ; `sortie` dans `code de sortie` devient `exit code`, pas `output` ;
  - une expression n'occupe qu'une place sous le plafond de 12 termes.
- **Sens multiples :** un mot à deux sens techniques liste les deux (`requête` : query, request).
  Deux mots distincts ne sont jamais fusionnés, et il n'y a aucune devinette par préfixe
  (`couple` n'est pas `couper`).
- **Négations et contraintes :** elles ont leurs propres paires (`sans`/`without`, `pas`/`not`,
  `jamais`/`never`, `sauf`/`except`, `seulement`/`only`).
- **Conservation de la requête :** les mots tapés et les identifiants sont conservés ; les
  identifiants ne sont jamais traduits.
- **Correspondance exacte d'abord :** une correspondance obtenue seulement par traduction pèse
  0,8 d'une correspondance des mots tapés. Le contrat vérifie qu'une preuve française exacte
  passe devant sa traduction anglaise.
- **Bornes :** au plus 4 traductions par terme ; les recherches tiennent compte de la casse, des
  accents et d'une terminaison de pluriel ou de féminin.
- **Traçabilité :** la réponse contient `expanded` (terme → traductions ajoutées), uniquement
  quand une traduction a été ajoutée.

Traductions effectivement ajoutées pour les six questions (champ `expanded`) :

| Question | Expansions |
|---|---|
| gptq19 | saved→enregistré, guidance→guide, without→sans, overwriting→écrasement, user→utilisateur, edits→modification, managed→géré |
| gptq20 | preuve→evidence, **clés privées→private key**, coupées→split, fragments→chunk, sortie→output |
| gptq21 | stop→arrêt/arrêter, calibration→étalonnage, provider→fournisseur, telemetry→télémétrie, verifier→vérificateur/verify, fails→échouer/échoue |
| gptq22 | preuve→evidence, sans→without, ancien→previous/legacy, **point d'entrée→entry point/entrypoint**, pas→not, copié→copy/copied |
| gptq23 | rule→règle, calibration→étalonnage, measured→mesuré, campaign→campagne, results→résultat |
| gptq24 | preuves→evidence, suppression→deletion |

## 3. Contrôles

| Contrôle | Résultat |
|---|---|
| `cargo test --lib` | 140/140 : 5 tests bilingues (flexions, expressions, contre-exemples, négations, bornes), 1 test de traduction pondérée, tests de termes et de score mis à jour |
| `cargo fmt --check`, `verify-ts-freeze` | OK, 0 changement sous `src/` |
| `find-sessions-ranking-contract.mjs` | PASS, **12 contrôles** : les 8 du premier correctif, plus couverture contre ligne courte ; expression française qui trouve une preuve anglaise, avec traduction tracée et exact d'abord ; requête anglaise qui trouve une preuve française, avec une négation ; contre-exemple « entrée du formulaire » qui reste `input` |
| Même contrat sur `2429f3b` | échoue au contrôle de couverture |
| `context-find-sessions-contract.mjs` | PASS |
| `memory-contract.mjs` (utilise `find --sessions --here`) | PASS |

- **Inchangés :** provenance (chaque hit relu par sa session et son résultat), intégrité (preuve
  altérée jamais servie) et filtre `--here`.
- **Isolation des projets :** un hit d'un autre projet ne se relit que depuis ce projet, parce que
  le nom de session contient l'empreinte du projet. Ce comportement est documenté et n'a pas été
  contourné.

## 4. Avant/après des six questions (adaptateur aveugle `cc1bbae`, plan borné inchangé)

Parcours par défaut (mode ligne). Chaque colonne donne les valeurs de `ec3a023` → `2429f3b` → `abf10f3`.

| Question | Mode | Localisée ec3a023 → 2429f3b → abf10f3 | Complète | Éléments | Provenance (après) | Appels | Tokens cumulés |
|---|---|---|---|---|---|---|---|
| gptq19 (en → adoption) | find --sessions | non → oui → oui | non → non → oui | 0 → 0 → 2 / 2 | désactivez d'abord le profil… : expected; le conflit est signalé au li… : expected | 3 → 3 → 3 | 848 → 820 → 999 |
| gptq19 (en → adoption) | find --sessions --here | non → oui → oui | non → non → oui | 0 → 0 → 2 / 2 | désactivez d'abord le profil… : expected; le conflit est signalé au li… : expected | 3 → 3 → 3 | 850 → 822 → 1001 |
| gptq20 (fr → security) | find --sessions | non → non → oui | non → non → oui | 0 → 0 → 2 / 2 | retains overlap across chunk… : expected; uses a private-key state mac… : expected | 3 → 3 → 3 | 871 → 861 → 942 |
| gptq20 (fr → security) | find --sessions --here | non → non → oui | non → non → oui | 0 → 0 → 2 / 2 | retains overlap across chunk… : expected; uses a private-key state mac… : expected | 3 → 3 → 3 | 873 → 863 → 944 |
| gptq21 (en → calibration) | find --sessions | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | arrêt immédiat si la télémét… : expected; un vérificateur de référence… : expected | 3 → 3 → 3 | 984 → 780 → 1023 |
| gptq21 (en → calibration) | find --sessions --here | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | arrêt immédiat si la télémét… : expected; un vérificateur de référence… : expected | 3 → 3 → 3 | 986 → 782 → 1025 |
| gptq22 (fr → package) | find --sessions | non → non → oui | non → non → non | 0 → 0 → 1 / 2 | without `dist/`, Node.js or … : absent; No `dist/cli/index.js` is co… : expected | 3 → 3 → 3 | 815 → 745 → 928 |
| gptq22 (fr → package) | find --sessions --here | non → non → oui | non → non → non | 0 → 0 → 1 / 2 | without `dist/`, Node.js or … : absent; No `dist/cli/index.js` is co… : expected | 3 → 3 → 3 | 817 → 747 → 930 |
| gptq23 (en → calibration) | find --sessions | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | aucun gain n'en sera tiré… : expected; ses sessions ne comptent pas… : expected | 3 → 3 → 3 | 867 → 885 → 1006 |
| gptq23 (en → calibration) | find --sessions --here | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | aucun gain n'en sera tiré… : expected; ses sessions ne comptent pas… : expected | 3 → 3 → 3 | 869 → 887 → 1008 |
| gptq24 (fr → adoption) | find --sessions | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | Les preuves et l'historique … : expected; Leur suppression est une opé… : expected | 3 → 3 → 3 | 936 → 782 → 854 |
| gptq24 (fr → adoption) | find --sessions --here | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | Les preuves et l'historique … : expected; Leur suppression est une opé… : expected | 3 → 3 → 3 | 938 → 784 → 856 |

| Mode (par défaut) | Localisées | Complètes au 1er appel → après relecture | Éléments | Tokens cumulés |
|---|---|---|---|---|
| `find --sessions` | 0 → 4 → **6**/6 | 0→0 ; 1→3 ; 1→**5**/6 | 0 → 6 → **11**/12 | 5 321 → 4 873 → 5 752 |
| `find --sessions --here` | 0 → 4 → **6**/6 | 0→0 ; 1→3 ; 1→**5**/6 | 0 → 6 → **11**/12 | 5 333 → 4 885 → 5 764 |
| `find` (session courante, témoin négatif) | 0 | vide, comme attendu | 0 | 108 |

- **Réponses gagnées par le premier correctif :** `gptq21`, `gptq23` et `gptq24` restent complètes.
- **Gagnées par ce correctif :** `gptq19` (couverture) et `gptq20` (expression bilingue).
- **`gptq22` :** la réponse est localisée au rang 1 (ligne 13, `No dist/cli/index.js is copied`).
  La seconde moitié de la réponse est à la ligne 4 de la même preuve : elle n'est ni dans les
  deux premiers hits ni à ±1 ligne d'eux. Elle reste incomplète, et je n'ai pas augmenté les
  relectures pour l'obtenir.
- **Coût :** +18 % de tokens cumulés par rapport au premier correctif (+8 % par rapport à
  `ec3a023`). Les extraits retenus sont plus longs, puisque les lignes couvrantes passent devant
  les lignes courtes, et le champ `expanded` s'ajoute.

### Mode intersessions hybride (`MANA_RETRIEVAL_MODE=hybrid`), présenté séparément

Ce mode conserve volontairement l'ancien classement par preuve, sans expansion. Le mode par
défaut n'a pas été changé.

| Mode hybride | `ec3a023` | `abf10f3` |
|---|---|---|
| `find --sessions` | localisées 2/6, complètes 2/6, éléments 5/12, 8 823 tokens | identique (mêmes hits ; seule l'empreinte de projet des noms de session diffère d'un laboratoire à l'autre), 8 901 tokens |
| `find --sessions --here` | 2/6, 2/6, 5/12, 8 835 tokens | identique, 8 913 tokens |

### Autres modes et corpus

| Corpus | `ec3a023` | `abf10f3` |
|---|---|---|
| GPT v1, ligne / passages / hybride / grep (source désignée) | 9, 15, 15, 17 sur 18 | identique question par question (localisation, complétude, éléments) |
| `tuning-v1`, ligne / passages / hybride / grep | 7→9, 9→11, 9→11, 12→14 | identique |
| `tuning-v1`, `find --sessions` et `--here`, par défaut | 4/4, 1 969 et 1 977 tokens | 4/4, 2 241 et 2 249 tokens (+14 %) |
| `tuning-v1`, `find --sessions`, mode hybride | 4/4, 2 419 tokens | 4/4, 2 407 tokens |
| `annotated-v1` (`b2677d9`), 4 modes | 21, 21, 21, 20→21 | identique |

**Pertes :** aucune, sur aucun corpus ni mode. Les variations de quelques tokens sur les modes de
source désignée viennent des identifiants et horodatages, d'un passage à l'autre.

## 5. Limites constatées

- **`gptq22` :** la réponse est répartie sur deux lignes éloignées de la même preuve ; le plan
  borné n'en relit qu'une.
- **Collisions de normalisation :** sans accents, l'anglais `verifier` et le français `vérifier`
  se confondent, d'où l'ajout de `verify` ; `entre` (mot vide) et `entrée` donnent la même forme,
  mais `entre` est filtré avant la traduction. Ces collisions sont visibles dans `expanded`.
- **Couverture de la table :** elle est limitée à son vocabulaire technique. Un écart de langue
  hors de la table reste un écart.
- **Hit d'un autre projet :** il ne se relit que depuis ce projet ; l'isolation est conservée.
- **Plateforme :** Linux seulement ; temps non significatifs.

## 6. Candidat figé pour une évaluation indépendante

- **Candidat :** `abf10f3` (moteur), binaire Linux `bdcf27c4…7e6544`. La branche
  `claude/r2b-find-sessions-fix2` ne recevra plus de changement moteur avant cette évaluation.
- **Mesure de référence :** sur le corpus GPT v1, devenu référence de non-régression,
  `find --sessions` fait 5/6 et 11/12. Ce n'est pas une qualification.
- **Avant clôture :** il faut une nouvelle évaluation indépendante, avec un corpus et un
  annotateur jamais utilisés pour régler le moteur, le même protocole aveugle et les mêmes
  bornes. Les deux modes doivent y être mesurés séparément.
- **Hors périmètre :** les trois questions incomplètes sur source désignée (`gptq01`, `gptq05`,
  `gptq17`) restent pour le sous-lot suivant.
