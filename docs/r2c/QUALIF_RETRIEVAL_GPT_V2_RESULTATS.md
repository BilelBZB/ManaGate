# R2b retrieval — Évaluation indépendante GPT v2 : `abf10f3` face à `ec3a023`, deux modes

**Statut : mesures terminées.** Cela ne signifie pas « R2b qualifié » : la décision de clôture
reste celle de la roadmap, sans seuil ajouté après lecture.

**Résultat principal** (complément à adaptateur corrigé, section 2) : en recherche entre sessions
par défaut, le candidat complète 8 questions sur 18, contre 0 pour la référence, et retrouve
24 éléments sur 39, contre 8. Il n'y a aucune perte de réponse complète. Deux pertes partielles
d'éléments sont décrites en section 4. Les modes sur source désignée sont identiques entre les
deux binaires. Le mode hybride est inchangé (1/18 pour les deux binaires).

## 1. Références

| Élément | Valeur |
|---|---|
| Corpus | `benchmarks/retrieval/qualification-gpt-v2.json`, sha256 `27ad8efc8c7de7b150944a8280c72f879f17f84bdae8478447a1eeb7b5d087d2`. Annoté par GPT, sources figées à `ec3a023` ; 36 questions (18 FR, 18 EN ; 18 sur source désignée, 18 entre sessions) ; 79 éléments obligatoires |
| Import | patch `ManaGate_Retrieval_GPT_V2_Lot_Complet.patch`, sha256 `c2144be0…bb0467e`, `git apply --check` puis application sans changement ; 5 fichiers ; commit `2ecc47b8f686cc517db41a6dac34e33320862478`, **publié avant toute mesure** |
| Branche | `claude/r2b-retrieval-qualif-gpt-v2`, partie de `b6f81f6` |
| Candidat | `abf10f33bc407f184e3f8b6485a66c15ba14312f`, binaire Linux existant, sha256 `bdcf27c4b10afce0c817dd0c110184b20b9212833c4be8a3e6187274eb7e6544` |
| Référence | `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, binaire Linux existant, sha256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` |
| Lanceur GPT (officiel) | `benchmarks/run-retrieval-gpt-v2.mjs`, outils épinglés à `b6f81f6`, exécuté à `2ecc47b` |
| Complément | `benchmarks/run-retrieval-gpt-v2-complement.mjs`, exécuté à `cceb80b3a4ed0bea494c7e539c108f5a37f95e07` (adaptateur corrigé, section 2) |
| Plateforme | Linux, Node `v22.23.5`, binaires de développement : temps non significatifs |
| Engagements | aucun build, aucun clone, aucun changement moteur, aucun appel fournisseur ni Codex, aucune fusion, aucune suppression |

## 2. Déroulement, et un défaut du banc

**Prérequis communs, réussis dans les deux campagnes :**
- `node --check` du lanceur ;
- ses 14 tests synthétiques ;
- empreintes du corpus, des deux binaires et des outils ;
- préflight complet : 36 questions, 79 éléments présents dans les sources, 6 blobs Git
  conformes, aucun recouvrement avec `annotated-v1`, `tuning-v1` ou GPT v1 ;
- autotest du banc aveugle (15 cas).

**Campagne officielle (lanceur GPT épinglé, reçus `docs/r2c/evidence/retrieval-gpt-v2-run1/`) :**
quatre passages, statut `measurements-completed`, 0 échec de relecture. Mais 3 lignes de résultat
par mode de source désignée étaient des échecs techniques, dans les quatre passages.

**Défaut du banc, et non du moteur :**
- **Cause :** l'adaptateur aveugle (`retrieval-qualification-gpt.mjs`) récupérait l'identifiant
  de la preuve stockée dans le texte délivré par `observe`, via `result=XXXXXXXX`. `README.md`
  (6 468 octets) est délivré brut, et il contient lui-même deux exemples `result=AB7KQ92M`
  (lignes 153 et 167). Le laboratoire a donc utilisé l'identifiant `AB7KQ92M`, qui n'existe pas.
- **Conséquences sur la campagne officielle :**
  - `gptv2q05`, `q11` et `q17` (source `readme`) sont des échecs techniques sur les 4 modes de
    source désignée (`Unknown or expired result ID`) ;
  - les questions entre sessions attendues dans `readme` (`gptv2q23`, `q29`, `q35`) ont été
    notées contre ce mauvais identifiant, et la bonne provenance n'a pas été reconnue.
- **Corpus antérieurs :** aucune de leurs sources ne contient ce motif (vérifié), ils ne sont pas
  concernés.

**Décision technique, réversible :**
- **Correction de l'adaptateur** (`cceb80b`) : l'identifiant est maintenant le répertoire de
  résultat créé par l'observation. Aucun changement de notation, de bornes, de corpus ni de moteur.
- **Le lanceur épinglé n'a pas été contourné :** il refuse un outil différent de `b6f81f6`, et
  je ne l'ai pas modifié.
- **Complément :** `run-retrieval-gpt-v2-complement.mjs` est dérivé mécaniquement du lanceur. Il
  garde le même plan, le même environnement minimal, la même validation des rapports, et importe
  l'agrégation et la comparaison du lanceur GPT. Une seule différence, contrôlée : l'adaptateur
  est la version corrigée, commitée dans HEAD. Les deux autres outils restent ceux de `b6f81f6`.
- **Exécution :** le complément a été exécuté une seule fois (reçus
  `docs/r2c/evidence/retrieval-gpt-v2-complement1/`). Statut `measurements-completed`, 0 échec
  technique, 0 échec de relecture, 0 plage coupée, coût complet pour toutes les lignes.
- **Écarts avec la campagne officielle :** ils se limitent aux questions touchées par le défaut
  (`q05`, `q11`, `q17`, `q23`, `q35` ; plus `q29` pour le candidat par défaut). Toutes les autres
  lignes donnent les mêmes verdicts, localisations et éléments ; seuls les tokens varient
  (identifiants aléatoires).

**Les chiffres ci-dessous sont ceux du complément.** La campagne officielle reste conservée telle
quelle, et sa synthèse brute est dans ses reçus.

## 3. Résultats par mode

Format de chaque cellule : localisées · complètes au 1er appel → après relecture · éléments ·
appels · tokens 1er appel → cumulés.

| Mode | ec3a023 défaut | abf10f3 défaut | abf10f3 hybride | ec3a023 hybride |
|---|---|---|---|---|
| `line` | 10 · 3→6/18 · 17/40 · 48 · 4 908→6 386 | 10 · 3→6/18 · 17/40 · 48 · 4 890→6 368 | 10 · 3→6/18 · 17/40 · 48 · 4 905→6 383 | 10 · 3→6/18 · 17/40 · 48 · 4 905→6 383 |
| `passage` | 13 · 10→10/18 · 28/40 · 52 · 10 895→13 883 | 13 · 10→10/18 · 28/40 · 52 · 10 877→13 865 | 13 · 10→10/18 · 28/40 · 52 · 10 892→13 880 | 13 · 10→10/18 · 28/40 · 52 · 10 892→13 880 |
| `hybrid` | 12 · 9→9/18 · 25/40 · 52 · 10 881→14 139 | 12 · 9→9/18 · 25/40 · 52 · 10 863→14 121 | 12 · 9→9/18 · 25/40 · 52 · 10 878→14 136 | 12 · 9→9/18 · 25/40 · 52 · 10 878→14 136 |
| `grep` | 17 · 15→15/18 · 36/40 · 36 · 1 305→2 680 | 17 · 15→15/18 · 36/40 · 36 · 1 305→2 680 | 17 · 15→15/18 · 36/40 · 36 · 1 305→2 680 | 17 · 15→15/18 · 36/40 · 36 · 1 305→2 680 |
| `find (session)` | 0 · 0→0/18 · 0/39 · 18 · 324→324 | 0 · 0→0/18 · 0/39 · 18 · 324→324 | 0 · 0→0/18 · 0/39 · 18 · 324→324 | 0 · 0→0/18 · 0/39 · 18 · 324→324 |
| `find --sessions` | 6 · 0→0/18 · 8/39 · 54 · 12 221→13 912 | 13 · 0→8/18 · 24/39 · 54 · 12 276→14 671 | 2 · 1→1/18 · 6/39 · 54 · 17 541→19 286 | 2 · 1→1/18 · 6/39 · 54 · 17 803→19 548 |
| `find --sessions --here` | 6 · 0→0/18 · 8/39 · 54 · 12 257→13 948 | 13 · 0→8/18 · 24/39 · 54 · 12 312→14 707 | 2 · 1→1/18 · 6/39 · 54 · 17 577→19 322 | 2 · 1→1/18 · 6/39 · 54 · 17 839→19 584 |

- **Source désignée** (ligne, passages, hybride, grep) : localisation, complétude et éléments
  identiques question par question entre les deux binaires, dans les deux modes. Le correctif
  ne touche que la recherche entre sessions. Les tokens diffèrent de 0 à 18 par mode
  (identifiants aléatoires).
- **`find` (session courante)** est un témoin négatif : la session est vide, aucune réponse
  n'est attendue.
- **Grep** est assisté par les termes de l'annotateur ; il n'est pas comparable aux modes de
  recherche.

### Par langue de la question

Format : localisées · complètes/questions · éléments · tokens cumulés.

| Mode | Langue | ec3a023 défaut | abf10f3 défaut | abf10f3 hybride | ec3a023 hybride |
|---|---|---|---|---|---|
| `line` | fr | 3 · 1/9 · 5/23 · 3 456 | 3 · 1/9 · 5/23 · 3 452 | 3 · 1/9 · 5/23 · 3 455 | 3 · 1/9 · 5/23 · 3 455 |
| `line` | en | 7 · 5/9 · 12/17 · 2 930 | 7 · 5/9 · 12/17 · 2 916 | 7 · 5/9 · 12/17 · 2 928 | 7 · 5/9 · 12/17 · 2 928 |
| `passage` | fr | 6 · 3/9 · 14/23 · 8 971 | 6 · 3/9 · 14/23 · 8 967 | 6 · 3/9 · 14/23 · 8 970 | 6 · 3/9 · 14/23 · 8 970 |
| `passage` | en | 7 · 7/9 · 14/17 · 4 912 | 7 · 7/9 · 14/17 · 4 898 | 7 · 7/9 · 14/17 · 4 910 | 7 · 7/9 · 14/17 · 4 910 |
| `hybrid` | fr | 5 · 2/9 · 11/23 · 9 052 | 5 · 2/9 · 11/23 · 9 048 | 5 · 2/9 · 11/23 · 9 051 | 5 · 2/9 · 11/23 · 9 051 |
| `hybrid` | en | 7 · 7/9 · 14/17 · 5 087 | 7 · 7/9 · 14/17 · 5 073 | 7 · 7/9 · 14/17 · 5 085 | 7 · 7/9 · 14/17 · 5 085 |
| `grep` | fr | 9 · 7/9 · 20/23 · 1 403 | 9 · 7/9 · 20/23 · 1 403 | 9 · 7/9 · 20/23 · 1 403 | 9 · 7/9 · 20/23 · 1 403 |
| `grep` | en | 8 · 8/9 · 16/17 · 1 277 | 8 · 8/9 · 16/17 · 1 277 | 8 · 8/9 · 16/17 · 1 277 | 8 · 8/9 · 16/17 · 1 277 |
| `find --sessions` | fr | 3 · 0/9 · 6/24 · 7 288 | 7 · 2/9 · 12/24 · 7 526 | 1 · 0/9 · 3/24 · 9 574 | 1 · 0/9 · 3/24 · 9 702 |
| `find --sessions` | en | 3 · 0/9 · 2/15 · 6 624 | 6 · 6/9 · 12/15 · 7 145 | 1 · 1/9 · 3/15 · 9 712 | 1 · 1/9 · 3/15 · 9 846 |
| `find --sessions --here` | fr | 3 · 0/9 · 6/24 · 7 306 | 7 · 2/9 · 12/24 · 7 544 | 1 · 0/9 · 3/24 · 9 592 | 1 · 0/9 · 3/24 · 9 720 |
| `find --sessions --here` | en | 3 · 0/9 · 2/15 · 6 642 | 6 · 6/9 · 12/15 · 7 163 | 1 · 1/9 · 3/15 · 9 730 | 1 · 1/9 · 3/15 · 9 864 |

### Par catégorie (non exclusives, ne pas additionner)

Format : localisées · complètes/questions · éléments.

| Catégorie | Mode | ec3a023 défaut | abf10f3 défaut | abf10f3 hybride | ec3a023 hybride |
|---|---|---|---|---|---|
| bilingual | `line` | 5 · 3/13 · 9/30 | 5 · 3/13 · 9/30 | 5 · 3/13 · 9/30 | 5 · 3/13 · 9/30 |
| bilingual | `passage` | 8 · 5/13 · 18/30 | 8 · 5/13 · 18/30 | 8 · 5/13 · 18/30 | 8 · 5/13 · 18/30 |
| bilingual | `hybrid` | 7 · 4/13 · 15/30 | 7 · 4/13 · 15/30 | 7 · 4/13 · 15/30 | 7 · 4/13 · 15/30 |
| bilingual | `grep` | 12 · 10/13 · 26/30 | 12 · 10/13 · 26/30 | 12 · 10/13 · 26/30 | 12 · 10/13 · 26/30 |
| bilingual | `find --sessions` | 6 · 0/15 · 8/33 | 11 · 7/15 · 20/33 | 1 · 0/15 · 3/33 | 1 · 0/15 · 3/33 |
| bilingual | `find --sessions --here` | 6 · 0/15 · 8/33 | 11 · 7/15 · 20/33 | 1 · 0/15 · 3/33 | 1 · 0/15 · 3/33 |
| ambiguous-expression | `line` | 2 · 1/3 · 3/6 | 2 · 1/3 · 3/6 | 2 · 1/3 · 3/6 | 2 · 1/3 · 3/6 |
| ambiguous-expression | `passage` | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 |
| ambiguous-expression | `hybrid` | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 | 2 · 2/3 · 4/6 |
| ambiguous-expression | `grep` | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 |
| ambiguous-expression | `find --sessions` | 2 · 0/5 · 3/10 | 4 · 3/5 · 6/10 | 2 · 1/5 · 5/10 | 2 · 1/5 · 5/10 |
| ambiguous-expression | `find --sessions --here` | 2 · 0/5 · 3/10 | 4 · 3/5 · 6/10 | 2 · 1/5 · 5/10 | 2 · 1/5 · 5/10 |
| constraint-negation | `line` | 5 · 4/11 · 9/24 | 5 · 4/11 · 9/24 | 5 · 4/11 · 9/24 | 5 · 4/11 · 9/24 |
| constraint-negation | `passage` | 8 · 6/11 · 17/24 | 8 · 6/11 · 17/24 | 8 · 6/11 · 17/24 | 8 · 6/11 · 17/24 |
| constraint-negation | `hybrid` | 7 · 5/11 · 14/24 | 7 · 5/11 · 14/24 | 7 · 5/11 · 14/24 | 7 · 5/11 · 14/24 |
| constraint-negation | `grep` | 11 · 10/11 · 23/24 | 11 · 10/11 · 23/24 | 11 · 10/11 · 23/24 | 11 · 10/11 · 23/24 |
| constraint-negation | `find --sessions` | 4 · 0/12 · 4/25 | 8 · 6/12 · 17/25 | 1 · 1/12 · 5/25 | 1 · 1/12 · 5/25 |
| constraint-negation | `find --sessions --here` | 4 · 0/12 · 4/25 | 8 · 6/12 · 17/25 | 1 · 1/12 · 5/25 | 1 · 1/12 · 5/25 |
| multi-passage | `line` | 2 · 1/5 · 3/12 | 2 · 1/5 · 3/12 | 2 · 1/5 · 3/12 | 2 · 1/5 · 3/12 |
| multi-passage | `passage` | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 |
| multi-passage | `hybrid` | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 | 4 · 2/5 · 8/12 |
| multi-passage | `grep` | 4 · 3/5 · 10/12 | 4 · 3/5 · 10/12 | 4 · 3/5 · 10/12 | 4 · 3/5 · 10/12 |
| multi-passage | `find --sessions` | 3 · 0/5 · 3/13 | 4 · 0/5 · 7/13 | 1 · 0/5 · 2/13 | 1 · 0/5 · 2/13 |
| multi-passage | `find --sessions --here` | 3 · 0/5 · 3/13 | 4 · 0/5 · 7/13 | 1 · 0/5 · 2/13 | 1 · 0/5 · 2/13 |
| long-noisy-line | `line` | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 |
| long-noisy-line | `passage` | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 |
| long-noisy-line | `hybrid` | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 |
| long-noisy-line | `grep` | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 | 3 · 3/3 · 6/6 |
| long-noisy-line | `find --sessions` | 3 · 0/3 · 2/6 | 3 · 3/3 · 6/6 | 0 · 0/3 · 0/6 | 0 · 0/3 · 0/6 |
| long-noisy-line | `find --sessions --here` | 3 · 0/3 · 2/6 | 3 · 3/3 · 6/6 | 0 · 0/3 · 0/6 | 0 · 0/3 · 0/6 |

## 4. Gains et pertes à périmètre identique

Comparaison question par question et mode par mode (`quality-differential.json`, fonction
`compareRows` du lanceur GPT). Une erreur technique n'y compte jamais comme un gain.

**Mode par défaut, `abf10f3` contre `ec3a023` :**
- **16 gains de réponse complète**, 8 questions × (`--sessions`, `--here`) : `gptv2q20`, `q22`,
  `q25`, `q26`, `q28`, `q29`, `q30`, `q34`.
- **0 perte de réponse complète.**
- **2 pertes partielles d'éléments**, sur des questions incomplètes avant comme après :
  - `gptv2q27` passe de 2 à 0 éléments. La référence plaçait en tête la documentation de
    `lock-increment` (ligne 216) ; le candidat place en tête « Pause between attempts », par la
    traduction de `pause` et `mise à jour`.
  - `gptv2q33` passe de 1 à 0. La traduction `pas`→`not` (« ne remplace pas ») et `verrou`→`lock`
    font remonter d'autres lignes de `file_lock.rs` et du guide quotidien.

**Mode hybride, `abf10f3` contre `ec3a023` :** 0 gain, 0 perte, éléments identiques. C'est
attendu : ce mode garde l'ancien classement, sans expansion.

**Mode par défaut contre mode hybride, sur le candidat :** 8/18 contre 1/18, 24/39 contre
6/39 éléments.

**Expansion bilingue :**
- sur les 28 questions marquées `bilingual`, 9 ne contiennent aucune entrée de la table
  bilingue, d'après le rapport du préflight, qui n'est pas un verdict ;
- parmi les 8 questions gagnées, 2 n'ont aucune entrée de la table (`gptv2q25`, `q26`).
  Ces gains viennent du classement par couverture et des mots exacts ou des préfixes, pas de
  la traduction ;
- les 10 questions entre sessions encore incomplètes en mode par défaut sont `gptv2q19`, `q21`,
  `q23`, `q24`, `q27`, `q31`, `q32`, `q33`, `q35`, `q36`.

## 5. Provenance

Statut de chaque élément obligatoire, sur toutes les lignes de résultat, pour chaque passage :

| Passage | Bonne preuve | Trouvé seulement dans une autre preuve | Absent |
|---|---:|---:|---:|
| ec3a023 défaut | 122 | 0 | 155 |
| abf10f3 défaut | 154 | 0 | 123 |
| abf10f3 hybride | 118 | 0 | 159 |
| ec3a023 hybride | 118 | 0 | 159 |

Aucun élément n'a été compté depuis une mauvaise preuve. Le détail élément par élément est dans
`report.json` de chaque passage (champ `elements`, avec sa provenance).

## 6. Appels et coûts

- **Appels :** 314 par passage, tous comptés, y compris les relectures qui n'apportent rien :
  188 relectures, 20 relectures non faites faute de hit (18 `find` en session courante,
  `gptv2q01` et `q07` en mode ligne).
- **Tokens :** ce sont les tokens o200k des sorties délivrées, champ `expanded` compris. Ce ne
  sont pas des tokens facturés.
- **Coût en mode par défaut :** `find --sessions` coûte 14 671 tokens cumulés pour le candidat,
  contre 13 912 pour la référence (+5,5 %), pour 24 éléments retrouvés contre 8.
- **Mode hybride :** environ 19 300 tokens pour les deux binaires.
- **Variance :** les identifiants aléatoires font varier les comptes d'un passage à l'autre ;
  aucun petit écart de coût n'est revendiqué comme causal.

## 7. Résultats par question

Légende : `L` localisée, `C1` complète au premier appel, `C` complète après relecture ; ✓ oui, · non ; éléments retrouvés avec la bonne provenance ; tokens cumulés. Ordre des quatre valeurs : ec3a023 défaut / abf10f3 défaut / abf10f3 hybride / ec3a023 hybride.


#### gptv2q01 — fr — locking — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 12 / 12 / 11 / 13 | 3 absent | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1077 / 1077 / 1076 / 1078 | 3 attendue | — |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 1031 / 1031 / 1030 / 1032 | 3 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 339 / 339 / 339 / 339 | 3 attendue | — |

#### gptv2q02 — en — mission — multi-passage, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 81 / 80 / 81 / 81 | 2 absent | — |
| passage | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 105 / 104 / 105 / 105 | 2 absent | — |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 105 / 104 / 105 / 105 | 2 absent | — |
| grep | · · · · | · · · · | · · · · | 1 / 1 / 1 / 1 | 2 / 2 / 2 / 2 | 27 / 27 / 27 / 27 | 1 attendue, 1 absent | — |

#### gptv2q03 — fr — benchmark — constraint-negation, multi-passage, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 224 / 223 / 223 / 222 | 3 absent | — |
| passage | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 434 / 433 / 433 / 432 | 2 attendue, 1 absent | — |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 438 / 437 / 437 / 436 | 2 attendue, 1 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 58 / 58 / 58 / 58 | 3 attendue | — |

#### gptv2q04 — en — daily — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 434 / 432 / 435 / 434 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 805 / 803 / 806 / 805 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 805 / 803 / 806 / 805 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 230 / 230 / 230 / 230 | 2 attendue | — |

#### gptv2q05 — fr — readme — bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 640 / 640 / 641 / 640 | 3 absent | — |
| passage | · · · · | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 896 / 896 / 897 / 896 | 1 attendue, 2 absent | — |
| hybrid | · · · · | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 896 / 896 / 897 / 896 | 1 attendue, 2 absent | — |
| grep | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 2 / 2 / 2 / 2 | 69 / 69 / 69 / 69 | 2 absent, 1 attendue | — |

#### gptv2q06 — en — freeze — ambiguous-expression

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 453 / 451 / 452 / 453 | 1 attendue, 1 absent | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 728 / 726 / 727 / 728 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 771 / 769 / 770 / 771 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 181 / 181 / 181 / 181 | 2 attendue | — |

#### gptv2q07 — fr — locking — constraint-negation, multi-passage, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 12 / 12 / 11 / 13 | 3 absent | — |
| passage | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1038 / 1038 / 1037 / 1039 | 1 absent, 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1104 / 1104 / 1103 / 1105 | 1 absent, 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 171 / 171 / 171 / 171 | 2 attendue, 1 absent | — |

#### gptv2q08 — en — mission — bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 157 / 156 / 157 / 157 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 343 / 342 / 343 / 343 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 343 / 342 / 343 / 343 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 28 / 28 / 28 / 28 | 2 attendue | — |

#### gptv2q09 — fr — benchmark — bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 315 / 314 / 314 / 313 | 2 attendue, 1 absent | — |
| passage | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 799 / 798 / 798 / 797 | 2 attendue, 1 absent | — |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 799 / 798 / 798 / 797 | 2 attendue, 1 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 206 / 206 / 206 / 206 | 3 attendue | — |

#### gptv2q10 — en — daily — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 376 / 374 / 377 / 376 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 704 / 702 / 705 / 704 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 704 / 702 / 705 / 704 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 278 / 278 / 278 / 278 | 2 attendue | — |

#### gptv2q11 — fr — readme — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 565 / 565 / 566 / 565 | 2 absent | — |
| passage | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 1040 / 1040 / 1041 / 1040 | 2 absent | — |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 1040 / 1040 / 1041 / 1040 | 2 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 109 / 109 / 109 / 109 | 2 attendue | — |

#### gptv2q12 — en — freeze — multi-passage

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 506 / 504 / 505 / 506 | 1 absent, 1 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 660 / 658 / 659 / 660 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 660 / 658 / 659 / 660 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 234 / 234 / 234 / 234 | 2 attendue | — |

#### gptv2q13 — fr — locking — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 460 / 460 / 459 / 461 | 1 attendue, 1 absent | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1076 / 1076 / 1075 / 1077 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1147 / 1147 / 1146 / 1148 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 142 / 142 / 142 / 142 | 2 attendue | — |

#### gptv2q14 — en — benchmark — constraint-negation, multi-passage

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 484 / 483 / 483 / 482 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 756 / 755 / 755 / 754 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 824 / 823 / 823 / 822 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 116 / 116 / 116 / 116 | 2 attendue | — |

#### gptv2q15 — fr — daily — constraint-negation, long-noisy-line

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 909 / 907 / 910 / 909 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1632 / 1630 / 1633 / 1632 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1618 / 1616 / 1619 / 1618 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 251 / 251 / 251 / 251 | 2 attendue | — |

#### gptv2q16 — en — mission — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /1 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 81 / 80 / 81 / 81 | 1 absent | — |
| passage | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 105 / 104 / 105 / 105 | 1 absent | — |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 2 / 2 / 2 / 2 | 105 / 104 / 105 / 105 | 1 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 1 / 1 / 1 / 1 | 2 / 2 / 2 / 2 | 43 / 43 / 43 / 43 | 1 attendue | — |

#### gptv2q17 — fr — readme — ambiguous-expression, constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 319 / 319 / 320 / 319 | 2 absent | — |
| passage | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 979 / 979 / 980 / 979 | 2 absent | — |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 979 / 979 / 980 / 979 | 2 absent | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 58 / 58 / 58 / 58 | 2 attendue | — |

#### gptv2q18 — en — freeze — ambiguous-expression

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 358 / 356 / 357 / 358 | 2 attendue | — |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 706 / 704 / 705 / 706 | 2 attendue | — |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 770 / 768 / 769 / 770 | 2 attendue | — |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 140 / 140 / 140 / 140 | 2 attendue | — |

#### gptv2q19 — fr — * → benchmark — bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · ✓ · · | · · · · | · · · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 907 / 915 / 1102 / 1116 | 2 attendue, 1 absent | preuve→evidence; jetons→token; entrée→input; sortie→output; fournisseur→provider |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 909 / 917 / 1104 / 1118 | 2 attendue, 1 absent | preuve→evidence; jetons→token; entrée→input; sortie→output; fournisseur→provider |

#### gptv2q20 — en — * → mission — ambiguous-expression, constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /1 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 1 absent | — |
| find --sessions | · ✓ · · | · · · · | · ✓ · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 419 / 696 / 1031 / 1045 | 1 attendue | key→clé |
| find --sessions --here | · ✓ · · | · · · · | · ✓ · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 421 / 698 / 1033 / 1047 | 1 attendue | key→clé |

#### gptv2q21 — fr — * → locking — constraint-negation, multi-passage, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | ✓ · · · | · · · · | · · · · | 1 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 778 / 808 / 1088 / 1102 | 1 absent, 1 attendue | — |
| find --sessions --here | ✓ · · · | · · · · | · · · · | 1 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 780 / 810 / 1090 / 1104 | 1 absent, 1 attendue | — |

#### gptv2q22 — en — * → daily — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 699 / 948 / 990 / 1010 | 2 attendue | guide→guidance |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 701 / 950 / 992 / 1012 | 2 attendue | guide→guidance |

#### gptv2q23 — fr — * → readme — ambiguous-expression, multi-passage, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 768 / 789 / 1001 / 1015 | 1 absent, 1 attendue | seulement→only |
| find --sessions --here | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 770 / 791 / 1003 / 1017 | 1 absent, 1 attendue | seulement→only |

#### gptv2q24 — en — * → freeze — constraint-negation, multi-passage

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · ✓ · · | · · · · | · · · · | 0 / 2 / 1 / 1 | 3 / 3 / 3 / 3 | 708 / 680 / 1063 / 1077 | 1 absent, 2 attendue | — |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 0 / 2 / 1 / 1 | 3 / 3 / 3 / 3 | 710 / 682 / 1065 / 1079 | 1 absent, 2 attendue | — |

#### gptv2q25 — fr — * → benchmark — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 810 / 897 / 1101 / 1115 | 2 attendue | — |
| find --sessions --here | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 812 / 899 / 1103 / 1117 | 2 attendue | — |

#### gptv2q26 — en — * → mission — bilingual

| Mode | L | C1 | C | Éléments /1 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 1 absent | — |
| find --sessions | · · · · | · · · · | · ✓ · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 793 / 703 / 1106 / 1118 | 1 attendue | — |
| find --sessions --here | · · · · | · · · · | · ✓ · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 795 / 705 / 1108 / 1120 | 1 attendue | — |

#### gptv2q27 — fr — * → locking — bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · ✓ · · | · · · · | · · · · | 2 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 850 / 793 / 976 / 990 | 3 absent | mise à jour→update |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 2 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 852 / 795 / 978 / 992 | 3 absent | mise à jour→update |

#### gptv2q28 — en — * → daily — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 772 / 928 / 1027 / 1045 | 2 attendue | Guide→guidance |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 774 / 930 / 1029 / 1047 | 2 attendue | Guide→guidance |

#### gptv2q29 — fr — * → readme — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · ✓ · · | · · · · | · ✓ · · | 0 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 808 / 765 / 974 / 990 | 3 attendue | historiques→history; rappel→recall |
| find --sessions --here | · ✓ · · | · · · · | · ✓ · · | 0 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 810 / 767 / 976 / 992 | 3 attendue | historiques→history; rappel→recall |

#### gptv2q30 — en — * → freeze — constraint-negation, ambiguous-expression

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | · ✓ ✓ ✓ | · · ✓ ✓ | · ✓ ✓ ✓ | 0 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 829 / 810 / 1249 / 1263 | 2 attendue | files→fichier; not→pas |
| find --sessions --here | · ✓ ✓ ✓ | · · ✓ ✓ | · ✓ ✓ ✓ | 0 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 831 / 812 / 1251 / 1265 | 2 attendue | files→fichier; not→pas |

#### gptv2q31 — fr — * → benchmark — multi-passage, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · ✓ · · | · · · · | · · · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 815 / 840 / 1181 / 1195 | 1 attendue, 2 absent | — |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 817 / 842 / 1183 / 1197 | 1 attendue, 2 absent | — |

#### gptv2q32 — en — * → mission — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /1 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 1 absent | — |
| find --sessions | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 785 / 721 / 1040 / 1048 | 1 absent | — |
| find --sessions --here | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 787 / 723 / 1042 / 1050 | 1 absent | — |

#### gptv2q33 — fr — * → locking — constraint-negation, ambiguous-expression, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | · · · · | · · · · | · · · · | 1 / 0 / 2 / 2 | 3 / 3 / 3 / 3 | 761 / 944 / 1103 / 1117 | 3 absent | verrou→lock; suppression→deletion; pas→not; résultat→result |
| find --sessions --here | · · · · | · · · · | · · · · | 1 / 0 / 2 / 2 | 3 / 3 / 3 / 3 | 763 / 946 / 1105 / 1119 | 3 absent | verrou→lock; suppression→deletion; pas→not; résultat→result |

#### gptv2q34 — en — * → daily — ambiguous-expression, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent | — |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 822 / 863 / 1055 / 1075 | 2 attendue | Token→jeton; key→clé |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 824 / 865 / 1057 / 1077 | 2 attendue | Token→jeton; key→clé |

#### gptv2q35 — fr — * → readme — constraint-negation, multi-passage, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent | — |
| find --sessions | ✓ ✓ · · | · · · · | · · · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 791 / 775 / 1048 / 1062 | 2 attendue, 1 absent | sorties→output; expurgées→redacted |
| find --sessions --here | ✓ ✓ · · | · · · · | · · · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 793 / 777 / 1050 / 1064 | 2 attendue, 1 absent | sorties→output; expurgées→redacted |

#### gptv2q36 — en — * → freeze — constraint-negation

| Mode | L | C1 | C | Éléments /1 | Appels | Tokens cumulés | Provenance (abf10f3 défaut) | expanded (abf10f3 défaut) |
|---|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 1 absent | — |
| find --sessions | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 797 / 796 / 1151 / 1165 | 1 absent | fails→échouer/échoue; verifier→vérificateur/verify |
| find --sessions --here | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 799 / 798 / 1153 / 1167 | 1 absent | fails→échouer/échoue; verifier→vérificateur/verify |

## 8. Limites et contrôles non exécutés

- **Windows :** non exécuté. Le lanceur épingle les binaires Linux ; la qualification Windows est
  séparée, et il n'y a pas eu d'appel Codex.
- **Défaut du banc sur la campagne officielle :** il est corrigé par le complément, mais la
  campagne officielle elle-même porte 12 échecs techniques par passage et 3 questions mal
  notées. Elle est conservée telle quelle.
- **Réponses absentes, questions à deux preuves, isolation entre projets :** non couvertes par ce
  corpus. Le contrat `find-sessions-ranking` (12 contrôles) et le contrat mémoire les couvrent sur
  `abf10f3`, sans nouveau passage dans ce lot.
- **Indépendance statistique :** les 36 questions portent sur 6 documents. Aucun intervalle de
  confiance, aucune revendication globale.
- **Indépendance de l'annotateur :** GPT a lu les rapports d'échec antérieurs. C'est un holdout
  frais, pas une étude humaine en double aveugle.
- **`gptq22` (corpus GPT v1) :** reste la limite connue du candidat, sans retrait.
- **Non-régression GPT v1 :** non rejouée. Les reçus de `b6f81f6`
  (`docs/r2c/evidence/retrieval-v2-prep/`) donnent `find --sessions` 5/6 et 11/12 par défaut,
  et 2/6 en hybride, avec le même binaire.
- **Faiblesses observées sur le nouveau corpus :**
  - réponses réparties sur plusieurs passages : 0/5 complètes dans tous les modes entre
    sessions, avec les relectures bornées à deux hits ;
  - traductions de mots courants hors contexte : `pas`→`not`, `pause`, `mise à jour` ;
  - questions françaises : 2/9 complètes entre sessions, contre 6/9 pour les anglaises.
  Le moteur n'a pas été modifié pendant cette campagne.
- **Durées :** binaires de développement, aucune conclusion de performance.

## 9. Manifeste des preuves

- **Campagne officielle :** `docs/r2c/evidence/retrieval-gpt-v2-run1/` (`MANIFEST.sha256`) :
  reçu du lot, synthèse, différentiel, journaux, et pour chaque passage `report.json` et
  `transcripts.json`. Empreintes des rapports : `ff4ca316…`, `d843d764…`, `2e84277f…`,
  `26ac01ce…`.
- **Complément :** `docs/r2c/evidence/retrieval-gpt-v2-complement1/` (`MANIFEST.sha256`), même
  contenu. Empreintes des rapports : référence par défaut `dcc23cd7…`, candidat par défaut
  `df6cc775…`, candidat hybride `d75a791b…`, référence hybride `c0748ae5…`.
- **Copies de travail complètes, dossiers temporaires compris :**
  `/home/claude/dev/receipts-gpt-v2-run1` et `/home/claude/dev/receipts-gpt-v2-complement1`
  (environnement Linux, conservées).
- **Références préservées :** `ec3a023`, dossier R0/R6/R2, `2b057e7`, `2429f3b`, `abf10f3`, et
  tous les reçus antérieurs.
