# R2b — Correctif de la recherche entre sessions (`context find --sessions [--here]`)

Sous-lot unique : pertinence de `find --sessions` et `find --sessions --here`, en Rust. Graph, la
compression, les skills et l'apprentissage ne sont pas touchés.

| Élément | Valeur |
|---|---|
| Branche | `claude/r2b-find-sessions-fix`, partie de `claude/r2b-retrieval-qualif-gpt-v1` (`1c57f1b`) |
| Correctif moteur | `2429f3b` (`native/src/search.rs` uniquement) |
| Binaire avant | `ec3a023`, sha256 `fa7a53b2…ecf04d733` |
| Binaire après | `2429f3b`, sha256 `7863fde3…49133305` (Linux, build de développement) |
| Références figées | `ec3a023`, dossier R0/R6/R2, candidat Graph `2b057e7`, première mesure GPT v1 (`1c57f1b`) : inchangés |
| Reçus | `docs/r2c/evidence/find-sessions-fix/` (`MANIFEST.sha256`) |

**Statut du corpus GPT v1.** Ce corpus a servi à diagnostiquer puis corriger le moteur. Il
devient une **référence de non-régression** pour ce candidat ; son rejeu ci-dessous n'est
**pas** une nouvelle qualification indépendante. La première mesure (`1c57f1b`) reste la preuve
indépendante de l'état initial. Une nouvelle évaluation indépendante sera nécessaire avant la
clôture du retrieval.

## 1. Diagnostic sur `ec3a023`

Outil : `benchmarks/retrieval-find-sessions-diagnostic.mjs`. C'est un diagnostic : il utilise
volontairement le corrigé pour situer la perte, et n'est pas une mesure.

**Preuves parcourues :**
- 4 sessions, une preuve chacune, toutes du même projet ;
- les 4 sont lues et indexées (`searched` 4, `outsideProject` 0) ;
- aucune expiration, aucune erreur d'intégrité.

**Mode réel :** ligne. La variable d'environnement qui pourrait le changer est
`MANA_RETRIEVAL_MODE` ; elle n'était pas définie (`hybrid` aurait donné le mode hybride par
preuve). `MANA_HOME` et `MANA_SESSION_ID` ne servent qu'à isoler le laboratoire.

**Ancienne chaîne, preuve par preuve :**
1. `query_words` garde les **12 premiers mots**.
2. Le filtre des mots vides du mode ligne s'applique ensuite, avec une liste surtout anglaise :
   seuls `les des une pour dans avec` y figurent en français.
3. Pour chaque preuve, la recherche FTS5 en OU renvoie 6 lignes, triées par `allTerms`
   (tous les termes sur la même ligne), puis bm25 local.
4. Entre preuves, le tri se fait sur `allTerms`, puis sur un score
   `1/(61+rang local) + 1/(61+âge) + 1/(61+rang de récence de la session)`.

**Cause démontrée :**
- **Classement inter-preuves.** Aucune ligne ne porte `allTerms` sur ces requêtes longues
  (0 sur 4 sources pour les 6 questions). Le score se réduit donc au rang local et à la récence ;
  la pertinence réelle n'est pas comparée d'une preuve à l'autre. Les premiers hits suivent
  l'ordre de récence des sessions (`package` la plus récente, puis `calibration`), quelle que soit
  la question.
- **Limite des 12 mots avant filtrage.** Elle coupe des termes décisifs : `managed files`
  (`gptq19`), `reference verifier fails` (`gptq21`), toute la seconde moitié de `gptq22`,
  `claimed gains` (`gptq23`), `suppression` (`gptq24`).
- **Mots vides français non filtrés :** `la`, `qui`, `et`, `que`, `est` occupent des places
  parmi les 12.
- **Recherche locale.** Sur la bonne source désignée, même requête, la bonne ligne n'apparaît
  qu'au 3e rang dans 2 cas et est absente dans 4. Le défaut n'est donc pas seulement
  inter-preuves.
- **Langues croisées.** 5 questions sur 6 croisent les langues (requête anglaise sur document
  français, ou l'inverse). Une recherche lexicale exacte ne rapproche pas `telemetry` de
  `télémétrie`.

| Question | Langue → preuve attendue | Mots | Coupés par la limite de 12 | Termes retenus (ec3a023) | Rang local de la bonne ligne, source désignée | `allTerms` local | 2 premiers hits `find --sessions` (provenance) |
|---|---|---:|---|---|---|---|---|
| gptq19 | en → adoption | 17 | user edits to managed files | Find saved guidance changing active client profile without overwriting | absente des 10 hits | 0 ligne(s) sur 4 sources | package:4, package:101 |
| gptq20 | fr → security | 16 | deux fragments de sortie | Retrouver la preuve qui explique la protection clés privées coupées entre | absente des 1 hits | 0 ligne(s) sur 4 sources | calibration:4, security:7 |
| gptq21 | en → calibration | 18 | unavailable or the reference verifier fails | Find stop conditions calibration run provider telemetry | absente des 1 hits | 0 ligne(s) sur 4 sources | package:106, package:111 |
| gptq22 | fr → package | 24 | l ancien point d entrée de la CLI n est pas copié | Quelle preuve décrit archive sans JavaScript exécution et confirme que | absente des 0 hits | 0 ligne(s) sur 4 sources | calibration:35, security:5 |
| gptq23 | en → calibration | 15 | and claimed gains | Find rule separating calibration sessions measured A G campaign results | 3 | 0 ligne(s) sur 4 sources | package:9, package:29 |
| gptq24 | fr → adoption | 18 | et qui décide de leur suppression | Après désactivation et retour ancienne version que deviennent preuves | 3 | 0 ligne(s) sur 4 sources | package:34, package:35 |

Ordre de récence des sessions dans le laboratoire : `package`, `calibration`, `security`, `adoption`.

## 2. Correctif (`2429f3b`)

Mécanismes existants seulement : FTS5 (requêtes de préfixe, comptages), bm25, aucune dépendance,
aucun modèle, aucune nouvelle collecte.

**1. Termes de la requête :**
- toute la requête est lue ; les mots vides (anglais et français, formes accentuées comprises)
  sont retirés **avant** le plafond de 12 termes ;
- sont toujours gardés : les identifiants techniques (chiffre, `_`, majuscule interne, sigle),
  les majuscules isolées et les mots de contrainte (`not`, `without`, `sans`, `pas`…, absents de
  la liste) ;
- une requête faite uniquement de mots vides garde ses mots.

**2. Préfixes :**
- un mot ordinaire de 5 caractères ou plus cherche aussi son préfixe (60 % du mot, au moins
  5 caractères). Les flexions et les cognats proches se rejoignent ainsi :
  `telemetry`/`télémétrie`, `verifier`/`vérificateur`, `copié`/`copied` ;
- un token exact pèse davantage que son préfixe : la rareté de chaque forme est calculée
  séparément et la meilleure est retenue.

**3. Classement entre preuves :**
- les lignes candidates de toutes les preuves (32 par preuve, en interne) sont notées par un
  poids BM25 (k1 = 1,2, b = 0,75), avec rareté des termes et longueur moyenne des lignes
  **mutualisées sur toutes les preuves parcourues** ;
- la récence de la session puis l'âge de la preuve **ne départagent que les égalités**.

**4. Inchangé :**
- 8 hits au plus, dédoublonnage des extraits, champs de sortie, filtre `--here` ;
- vérification d'intégrité RAW et lecture seule des autres sessions ;
- `MANA_RETRIEVAL_MODE=hybrid` conserve l'ancien classement ;
- `context find` (session courante) et `context search` ne sont pas modifiés.

Aucune exception liée aux questions, aux fichiers du corpus ou aux réponses attendues.

**Réglage.** Le premier essai, avec un préfixe minimal de 4 caractères, a fait perdre `t15` du
corpus `tuning-v1` : `veri` rapprochait `verify` de `version`. Deux changements ont rétabli
`t15` sans toucher aux questions :
- préfixe d'au moins 5 caractères ;
- un token exact pèse plus que son préfixe.

La normalisation de longueur reste à la valeur standard de bm25 (b = 0,75). Une valeur plus
faible améliorait légèrement le corpus GPT, mais elle n'a pas été retenue pour ne pas régler le
moteur sur ce corpus.

## 3. Contrôles

| Contrôle | Résultat |
|---|---|
| `cargo test --lib` | 134/134 (3 tests ajoutés : termes filtrés avant la limite, expressions, score) |
| `cargo fmt --check`, `verify-ts-freeze` | OK, 0 changement sous `src/` |
| `find-sessions-ranking-contract.mjs` (nouveau, synthétique) | PASS, 8 contrôles : preuve ancienne pertinente devant une récente peu pertinente ; terme décisif après 12 mots (français) ; requête par identifiant ; réponse absente sans hit ; session courante vide ; `--here` face à un autre projet mieux classé ; provenance de chaque hit relue par sa session et son résultat ; preuve altérée jamais servie |
| Même contrat sur `ec3a023` | échoue dès le contrôle 1 (preuve récente peu pertinente classée première) |
| `context-find-sessions-contract.mjs` (existant) | PASS |
| `memory-contract.mjs` (utilise `find --sessions --here`) | PASS |

Le protocole de lecture sans corrigé, les bornes de relecture (2 hits, ±1 ligne, 40 lignes) et
le comptage de tous les appels et tokens sont inchangés. Le nombre de hits renvoyés n'a pas
augmenté.

## 4. Mesure avant/après

### Six reproductions (rejeu de non-régression du corpus GPT v1, même adaptateur aveugle `cc1bbae`)

| Question | Langue → preuve | Mode | Localisée av → ap | Complète av → ap | Éléments av → ap | Appels av → ap | Tokens cumulés av → ap | Manque après |
|---|---|---|---|---|---|---|---|---|
| gptq19 | en → adoption | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |
| gptq19 | en → adoption | find --sessions | non → oui | non → non | 0 → 0 / 2 | 3 → 3 | 830 → 826 | « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |
| gptq19 | en → adoption | find --sessions --here | non → oui | non → non | 0 → 0 / 2 | 3 → 3 | 832 → 828 | « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |
| gptq20 | fr → security | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « retains overlap across chunks » ; « uses a private-key state machine » |
| gptq20 | fr → security | find --sessions | non → non | non → non | 0 → 0 / 2 | 3 → 3 | 879 → 865 | « retains overlap across chunks » ; « uses a private-key state machine » |
| gptq20 | fr → security | find --sessions --here | non → non | non → non | 0 → 0 / 2 | 3 → 3 | 881 → 867 | « retains overlap across chunks » ; « uses a private-key state machine » |
| gptq21 | en → calibration | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « arrêt immédiat si la télémétrie fournisseur manque » ; « un vérificateur de référence échoue » |
| gptq21 | en → calibration | find --sessions | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 977 → 774 |  |
| gptq21 | en → calibration | find --sessions --here | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 979 → 776 |  |
| gptq22 | fr → package | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied » |
| gptq22 | fr → package | find --sessions | non → non | non → non | 0 → 0 / 2 | 3 → 3 | 819 → 755 | « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied » |
| gptq22 | fr → package | find --sessions --here | non → non | non → non | 0 → 0 / 2 | 3 → 3 | 821 → 757 | « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied » |
| gptq23 | en → calibration | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « aucun gain n'en sera tiré » ; « ses sessions ne comptent pas dans les résultats A–G » |
| gptq23 | en → calibration | find --sessions | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 865 → 872 |  |
| gptq23 | en → calibration | find --sessions --here | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 867 → 874 |  |
| gptq24 | fr → adoption | find (session) | non → non | non → non | 0 → 0 / 2 | 1 → 1 | 18 → 18 | « Les preuves et l'historique local sont conservés » ; « Leur suppression est une opération séparée, faite seulement à votre demande » |
| gptq24 | fr → adoption | find --sessions | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 938 → 789 |  |
| gptq24 | fr → adoption | find --sessions --here | non → oui | non → oui | 0 → 2 / 2 | 3 → 3 | 940 → 791 |  |

| Mode | Complètes avant → après | Éléments avant → après | Appels | Tokens cumulés avant → après |
|---|---|---|---|---|
| `find --sessions` | 0/6 → 3/6 | 0/12 → 6/12 | 18 → 18 | 5 308 → 4 881 |
| `find --sessions --here` | 0/6 → 3/6 | 0/12 → 6/12 | 18 → 18 | 5 320 → 4 893 |
| `find` (session courante, témoin négatif) | 0/6 → 0/6, vide | 0/12 → 0/12 | 6 → 6 | 108 → 108 |

Rang de la bonne ligne dans `find --sessions`, d'après le diagnostic :
- avant : absente des hits pour les 6 questions ;
- après : rang 1 pour `gptq21` et `gptq24`, rang 2 pour `gptq23`, rang 3 pour `gptq19` ;
- `gptq20` et `gptq22` restent absentes.

### Autres modes et corpus existants

| Corpus et mode | Avant (`ec3a023`) | Après (`2429f3b`) |
|---|---|---|
| GPT v1, ligne / passages / hybride / grep | 9, 15, 15, 17 sur 18 ; éléments 31, 38, 38, 41 sur 42 | identique, question par question (aucun changement de localisation, de complétude ni d'éléments) |
| `annotated-v1` (`--revision=b2677d9`), 4 modes | ligne 21, passages 21, hybride 21, grep 20→21 | identique, tokens identiques |
| `tuning-v1`, ligne / passages / hybride / grep | 7→9, 9→11, 9→11, 12→14 | identique |
| `tuning-v1`, `find --sessions` et `--here` | 4/4 complètes, 1 983 et 1 991 tokens | 4/4 complètes, 2 147 et 2 155 tokens |

- **Pertes :** aucune réponse complète, localisation ni élément perdu, sur aucun corpus ni mode.
- **Coût :** sur `tuning-v1`, le premier appel de `find --sessions` coûte 164 tokens de plus
  (+8 %), parce que les extraits retenus sont plus longs. Sur le corpus GPT, le coût cumulé
  baisse de 8 %.
- Les tokens des modes ligne, passages et hybride varient d'environ ±10 d'un passage à l'autre
  avec le même binaire : ils contiennent des identifiants de résultat et des horodatages.

## 5. Limites restantes

- **`gptq20` et `gptq22` :** l'écart de langue n'a pas de cognat lexical. `clés privées`
  ne rejoint pas `private-key`, `fragments` ne rejoint pas `chunks`, `JavaScript d'exécution`
  ne rejoint pas `Node.js`. Les combler demanderait une traduction ou un glossaire, hors de ce
  correctif.
- **`gptq19` :** la bonne ligne est au rang 3. Le plan borné ne relit que les deux premiers
  hits, et l'extrait FTS de 24 tokens ne montre pas les deux éléments. La réponse n'est donc pas
  complète, et les relectures n'ont pas été augmentées pour l'obtenir.
- **Relecture d'un hit d'un autre projet :** un nom de session inclut l'empreinte de son projet,
  et `recall` doit être lancé depuis ce projet. C'est un comportement préexistant, constaté par
  le nouveau contrat ; le cas ne se pose pas avec `--here`.
- **Plateforme :** Linux seulement ; temps non significatifs (binaire de développement).
- Les trois questions encore incomplètes sur une source désignée (`gptq01`, `gptq05`, `gptq17`)
  relèvent du sous-lot suivant.
