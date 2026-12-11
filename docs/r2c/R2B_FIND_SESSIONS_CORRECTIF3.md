# R2b — Recherche entre sessions, troisième correctif (lot de fiabilisation)

**Statut :** correctif développé et testé sous Linux. GPT v2 a servi au réglage : il devient,
comme GPT v1, un **corpus de non-régression**. Ce bilan n'est pas une qualification
indépendante, et R2b n'est pas clôturé.

| Élément | Valeur |
|---|---|
| Base | `f59a196` (rapport GPT v2), ascendance `b6f81f6` et `abf10f3` vérifiée, arbre propre |
| Branche | `claude/r2b-find-sessions-fix3` |
| Moteur candidat | `c98eaf3` (`native/src/search.rs`, `native/src/bilingual.rs`) |
| Tests et outillage | `10b622e` : contrat de classement, test du laboratoire du banc, outil de diagnostic |
| Binaire testé | Linux, build de développement incrémental, sha256 `ad16f5cc85d484408b99e21f4b0ce45c8e0a6dd39f1633f90e89297d520ea90b` |
| Références | `ec3a023` (`fa7a53b2…`), `abf10f3` (`bdcf27c4…`), inchangées |
| Banc | adaptateur aveugle corrigé (sha256 `dcafc50d…`, celui du complément GPT v2) ; mêmes bornes et mêmes relectures ; tous les appels et tokens comptés |
| Reçus | `docs/r2c/evidence/find-sessions-fix3/` (`MANIFEST.sha256`) |

## 1. Diagnostic des dix questions incomplètes sur `abf10f3`

**Outils :** l'outil de diagnostic (corrigé lui aussi pour l'identifiant stocké) et une
reconstitution locale du score. Ils séparent trois sources possibles d'échec :
- **le moteur :** quelles lignes il classe, et dans quel ordre ;
- **le plan de lecture du banc :** deux premiers hits, plage ±1 ligne ;
- **le correcteur :** éléments littéraux, provenance.

**Constats :**
- aucun défaut du correcteur ;
- aucune information tronquée à la restitution : les relectures lisent des lignes entières, et
  aucune plage n'a été coupée à 40 lignes ;
- le seul défaut du banc, l'identifiant `result=` lu dans le texte, était déjà corrigé.

| Question | Cause principale (moteur) | Résultat final |
|---|---|---|
| q19 | Bon passage mal classé : la ligne 56 venait derrière `daily:26` ; la réponse occupe 3 lignes proches (56, 57, 60) | complète |
| q21 | Plusieurs passages nécessaires (lignes 47 et 64) ; deux lignes de code sans vocabulaire de la question ; mots génériques (`Retrouver`, `code`) en tête | 1/2, inchangé |
| q23 | Plusieurs passages ; le second résultat (`readme:145`) répétait le premier au lieu de compléter | complète |
| q24 | Plusieurs passages ; le troisième élément est une ligne de code (`git("diff"…)`) sans aucun mot de la question | 2/3, inchangé |
| q27 | Bon passage mal classé : égalités entre lignes à un seul terme, départagées par la longueur ; faux ami de préfixe (`insér*` → `insert`) | **complète** (élément perdu rétabli) |
| q31 | Plusieurs passages (66, 69, 79) ; mots de cadrage et génériques (`Retrouver`, `commande`) dominants | 2/3 (+1) |
| q32 | Bonne preuve non sélectionnée : requête anglaise sur un texte français sans vocabulaire commun (`rerunning`/`relancer`, `consulted`/`relire`) | 0/1, localisée |
| q33 | Expansion et sens trompeurs : la ligne 12 (« *before the protected operation* ») gagne par le préfixe `proté*` alors que la question dit « après » ; les lignes de réponse sont du code sans le vocabulaire de la question | 0/3, localisée (élément de `ec3a023` toujours perdu) |
| q35 | Plusieurs passages trop éloignés (192, 198, 209) | 2/3, inchangé |
| q36 | Bonne preuve non sélectionnée : écart entre la prose et le code (`exception`/`throw Error`) | 0/1 |

Le détail est dans `diagnostic-abf10f3-v2.json` : termes retenus, rangs et preuves des premiers
hits.

## 2. Causes corrigées (`c98eaf3`, mode par défaut uniquement)

Aucune règle ne dépend d'un identifiant de question, d'un fichier attendu ou d'un texte du
corrigé.

1. **Passages complémentaires.** Les lignes candidates proches d'une même preuve (écart ≤ 3,
   étendue ≤ 6) forment des passages disjoints. Le choix est glouton, selon le poids des termes
   que chaque passage **ajoute** ; un terme déjà couvert ne garde que 0,5. Le résultat suivant
   couvre donc une autre partie de la question au lieu de répéter la première.
   - Le hit porte `from`/`to` quand le passage couvre plusieurs lignes.
   - Rien n'est fusionné ni réécrit : texte exact, même provenance, coordonnées de rappel
     inchangées, 8 hits au plus.
2. **Mots de cadrage faibles.** `retrouver`, `find`, `preuve`, `evidence`… pèsent 0,25, ne sont
   pas traduits et sont les premiers retirés sous le plafond de 12 termes.
3. **Composés.** `A/B`, `input/output`, `wall-clock` forment une seule expression : `A` n'est pas
   l'auxiliaire français « a ». Ainsi, `identiques` ne remonte plus `identifier-like` par
   addition de lettres isolées.
4. **Contraintes opposées.** Pour `after`/`before`, `après`/`avant`, `never`/`always`,
   `jamais`/`toujours` : une ligne qui énonce l'inverse de la contrainte demandée garde 0,5 de
   son poids, et une requête qui demande les deux côtés n'en pénalise aucun. `avant` et `après`
   sortent de la liste des mots vides et sont traduits. Les négations (`sans`, `pas`, `not`)
   restent des termes.

**Essais écartés** (reçus de travail conservés dans `/home/claude/dev/fix3`) :
- **Poids réduit des correspondances par préfixe :** aucun effet utile, retiré.
- **Préfixe à 70 % :** il rétablissait q33 mais perdait q26 (`criterion`/`critères`) ; refusé à
  cause de cette perte individuelle.
- **Fenêtres glissantes au lieu de groupes disjoints :** elles perdaient q30 ; remplacées.
- **64 candidats par preuve :** aucun gain, retiré.

**Inchangés :** le mode hybride (ancien classement, sans expansion), `context search` et
`context find` (session courante). Le mode par défaut n'a pas changé.

## 3. Contrôles

| Contrôle | Résultat |
|---|---|
| `cargo test --lib` | 145/145 (5 nouveaux tests : cadrage, composés, contraintes opposées, groupes de passages, sélection complémentaire avec contre-exemples) |
| `cargo fmt --check`, `verify-ts-freeze` | OK, 0 changement sous `src/` |
| `find-sessions-ranking-contract.mjs` | **PASS, 17 contrôles**. Les 12 antérieurs, plus : passages complémentaires ; relecture exacte d'une plage `from`/`to` ; `A/B` face à l'auxiliaire « a » ; `after` face à `before` ; mots de cadrage. Les contrôles conservés couvrent la provenance de chaque hit, la preuve altérée jamais servie, `--here` face à un autre projet et la session courante vide. |
| Même contrat sur `abf10f3` | échoue au premier nouveau contrôle (passages complémentaires) |
| `context-find-sessions-contract.mjs`, `memory-contract.mjs` | PASS |
| `test-retrieval-adapter-labsetup.mjs` (nouveau) | PASS : un document contenant `result=AB7KQ92M` ne donne plus l'identifiant stocké. L'adaptateur de `b6f81f6` échoue à ce test. |
| Autotest du banc aveugle | 15/15 |

## 4. Mesures avant/après (corpus de non-régression)

### Questions entre sessions, `find --sessions`, mode par défaut

| Question | Langue | Catégories | Localisée ec3a023 → abf10f3 → c98eaf3 | Complète | Éléments | Provenance des éléments (c98eaf3) | Appels | Tokens cumulés |
|---|---|---|---|---|---|---|---|---|
| gptv2q19 | fr | bilingual | non → oui → oui | non → non → oui | 0 → 2 → 3 / 3 | attendue, attendue, attendue | 3 / 3 / 3 | 907 → 915 → 1182 |
| gptv2q20 | en | ambiguous-expression, constraint-negation, bilingual | non → oui → oui | non → oui → oui | 0 → 1 → 1 / 1 | attendue | 3 / 3 / 3 | 419 → 696 → 681 |
| gptv2q21 | fr | constraint-negation, multi-passage, bilingual | oui → non → oui | non → non → non | 1 → 1 → 1 / 2 | absent, attendue | 3 / 3 / 3 | 778 → 808 → 773 |
| gptv2q22 | en | constraint-negation, long-noisy-line, bilingual | oui → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 699 → 948 → 1199 |
| gptv2q23 | fr | ambiguous-expression, multi-passage, bilingual | oui → oui → oui | non → non → oui | 1 → 1 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 768 → 789 → 966 |
| gptv2q24 | en | constraint-negation, multi-passage | non → oui → oui | non → non → non | 0 → 2 → 2 / 3 | absent, attendue, attendue | 3 / 3 / 3 | 708 → 680 → 960 |
| gptv2q25 | fr | constraint-negation, bilingual | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 810 → 897 → 998 |
| gptv2q26 | en | bilingual | non → non → oui | non → oui → oui | 0 → 1 → 1 / 1 | attendue | 3 / 3 / 3 | 793 → 703 → 917 |
| gptv2q27 | fr | bilingual | non → oui → oui | non → non → oui | 2 → 0 → 3 / 3 | attendue, attendue, attendue | 3 / 3 / 3 | 850 → 793 → 905 |
| gptv2q28 | en | constraint-negation, long-noisy-line, bilingual | oui → oui → oui | non → oui → oui | 1 → 2 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 772 → 928 → 1069 |
| gptv2q29 | fr | constraint-negation, bilingual | non → oui → oui | non → oui → oui | 0 → 3 → 3 / 3 | attendue, attendue, attendue | 3 / 3 / 3 | 808 → 765 → 1016 |
| gptv2q30 | en | constraint-negation, ambiguous-expression | non → oui → oui | non → oui → oui | 0 → 2 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 829 → 810 → 1154 |
| gptv2q31 | fr | multi-passage, bilingual | non → oui → oui | non → non → non | 0 → 1 → 2 / 3 | attendue, absent, attendue | 3 / 3 / 3 | 815 → 840 → 1031 |
| gptv2q32 | en | constraint-negation, bilingual | non → non → oui | non → non → non | 0 → 0 → 0 / 1 | absent | 3 / 3 / 3 | 785 → 721 → 882 |
| gptv2q33 | fr | constraint-negation, ambiguous-expression, bilingual | non → non → oui | non → non → non | 1 → 0 → 0 / 3 | absent, absent, absent | 3 / 3 / 3 | 761 → 944 → 975 |
| gptv2q34 | en | ambiguous-expression, long-noisy-line, bilingual | oui → oui → oui | non → oui → oui | 1 → 2 → 2 / 2 | attendue, attendue | 3 / 3 / 3 | 822 → 863 → 882 |
| gptv2q35 | fr | constraint-negation, multi-passage, bilingual | oui → oui → oui | non → non → non | 1 → 2 → 2 / 3 | attendue, absent, attendue | 3 / 3 / 3 | 791 → 775 → 769 |
| gptv2q36 | en | constraint-negation | non → non → non | non → non → non | 0 → 0 → 0 / 1 | absent | 3 / 3 / 3 | 797 → 796 → 970 |

### Agrégats (localisées · complètes · éléments · appels · tokens cumulés)

| Mode | Périmètre | ec3a023 | abf10f3 | c98eaf3 |
|---|---|---|---|---|
| `find --sessions` défaut | toutes (18) | 6 · 0/18 · 8/39 · 54 · 13 912 | 13 · 8/18 · 24/39 · 54 · 14 671 | 17 · 11/18 · 30/39 · 54 · 17 329 |
| `find --sessions` défaut | français (9) | 3 · 0/9 · 6/24 · 27 · 7 288 | 7 · 2/9 · 12/24 · 27 · 7 526 | 9 · 5/9 · 18/24 · 27 · 8 615 |
| `find --sessions` défaut | anglais (9) | 3 · 0/9 · 2/15 · 27 · 6 624 | 6 · 6/9 · 12/15 · 27 · 7 145 | 8 · 6/9 · 12/15 · 27 · 8 714 |
| `find --sessions` défaut | multi-passage (5) | 3 · 0/5 · 3/13 · 15 · 3 860 | 4 · 0/5 · 7/13 · 15 · 3 892 | 5 · 1/5 · 9/13 · 15 · 4 499 |
| `find --sessions --here` défaut | toutes (18) | 6 · 0/18 · 8/39 · 54 · 13 948 | 13 · 8/18 · 24/39 · 54 · 14 707 | 17 · 11/18 · 30/39 · 54 · 17 365 |
| `find --sessions --here` défaut | français (9) | 3 · 0/9 · 6/24 · 27 · 7 306 | 7 · 2/9 · 12/24 · 27 · 7 544 | 9 · 5/9 · 18/24 · 27 · 8 633 |
| `find --sessions --here` défaut | anglais (9) | 3 · 0/9 · 2/15 · 27 · 6 642 | 6 · 6/9 · 12/15 · 27 · 7 163 | 8 · 6/9 · 12/15 · 27 · 8 732 |
| `find --sessions --here` défaut | multi-passage (5) | 3 · 0/5 · 3/13 · 15 · 3 870 | 4 · 0/5 · 7/13 · 15 · 3 902 | 5 · 1/5 · 9/13 · 15 · 4 509 |
| `find --sessions` hybride | toutes (18) | 2 · 1/18 · 6/39 · 54 · 19 548 | 2 · 1/18 · 6/39 · 54 · 19 286 | 2 · 1/18 · 6/39 · 54 · 19 219 |
| `find --sessions` hybride | français (9) | 1 · 0/9 · 3/24 · 27 · 9 702 | 1 · 0/9 · 3/24 · 27 · 9 574 | 1 · 0/9 · 3/24 · 27 · 9 548 |
| `find --sessions` hybride | anglais (9) | 1 · 1/9 · 3/15 · 27 · 9 846 | 1 · 1/9 · 3/15 · 27 · 9 712 | 1 · 1/9 · 3/15 · 27 · 9 671 |
| `find --sessions` hybride | multi-passage (5) | 1 · 0/5 · 2/13 · 15 · 5 451 | 1 · 0/5 · 2/13 · 15 · 5 381 | 1 · 0/5 · 2/13 · 15 · 5 366 |
| `find --sessions --here` hybride | toutes (18) | 2 · 1/18 · 6/39 · 54 · 19 584 | 2 · 1/18 · 6/39 · 54 · 19 322 | 2 · 1/18 · 6/39 · 54 · 19 255 |
| `find --sessions --here` hybride | français (9) | 1 · 0/9 · 3/24 · 27 · 9 720 | 1 · 0/9 · 3/24 · 27 · 9 592 | 1 · 0/9 · 3/24 · 27 · 9 566 |
| `find --sessions --here` hybride | anglais (9) | 1 · 1/9 · 3/15 · 27 · 9 864 | 1 · 1/9 · 3/15 · 27 · 9 730 | 1 · 1/9 · 3/15 · 27 · 9 689 |
| `find --sessions --here` hybride | multi-passage (5) | 1 · 0/5 · 2/13 · 15 · 5 461 | 1 · 0/5 · 2/13 · 15 · 5 391 | 1 · 0/5 · 2/13 · 15 · 5 376 |

### Par catégorie, `find --sessions`, mode par défaut (non exclusives)

| Catégorie | ec3a023 | abf10f3 | c98eaf3 |
|---|---|---|---|
| bilingual | 6 · 0/15 · 8/33 · 45 · 11 578 | 11 · 7/15 · 20/33 · 45 · 12 385 | 15 · 10/15 · 26/33 · 45 · 14 245 |
| ambiguous-expression | 2 · 0/5 · 3/10 · 15 · 3 599 | 4 · 3/5 · 6/10 · 15 · 4 102 | 5 · 4/5 · 7/10 · 15 · 4 658 |
| constraint-negation | 4 · 0/12 · 4/25 · 36 · 8 957 | 8 · 6/12 · 17/25 · 36 · 9 768 | 11 · 6/12 · 17/25 · 36 · 11 446 |
| multi-passage | 3 · 0/5 · 3/13 · 15 · 3 860 | 4 · 0/5 · 7/13 · 15 · 3 892 | 5 · 1/5 · 9/13 · 15 · 4 499 |
| long-noisy-line | 3 · 0/3 · 2/6 · 9 · 2 293 | 3 · 3/3 · 6/6 · 9 · 2 739 | 3 · 3/3 · 6/6 · 9 · 3 150 |

### Source désignée (non-régression), mode par défaut

| Mode | ec3a023 | abf10f3 | c98eaf3 |
|---|---|---|---|
| `line` | 10 · 6/18 · 17/40 · 48 · 6 386 | 10 · 6/18 · 17/40 · 48 · 6 368 | 10 · 6/18 · 17/40 · 48 · 6 374 |
| `passage` | 13 · 10/18 · 28/40 · 52 · 13 883 | 13 · 10/18 · 28/40 · 52 · 13 865 | 13 · 10/18 · 28/40 · 52 · 13 871 |
| `hybrid` | 12 · 9/18 · 25/40 · 52 · 14 139 | 12 · 9/18 · 25/40 · 52 · 14 121 | 12 · 9/18 · 25/40 · 52 · 14 127 |
| `grep` | 17 · 15/18 · 36/40 · 36 · 2 680 | 17 · 15/18 · 36/40 · 36 · 2 680 | 17 · 15/18 · 36/40 · 36 · 2 680 |
| `find (session)` | 0 · 0/18 · 0/39 · 18 · 324 | 0 · 0/18 · 0/39 · 18 · 324 | 0 · 0/18 · 0/39 · 18 · 324 |

### Gains et pertes à périmètre identique

Contrôle question par question et élément par élément (`loss-check.json`), tous modes confondus :

| Comparaison | Réponses complètes | Éléments | Localisations |
|---|---|---|---|
| GPT v2, défaut, contre `abf10f3` | +6, **−0** | +12, **−0** | +8, −0 |
| GPT v2, défaut, contre `ec3a023` | +22, **−0** | +48, **−4** | +22, −0 |
| GPT v2, hybride, contre `abf10f3` et `ec3a023` | 0, 0 | 0, 0 | 0, 0 |
| GPT v1, défaut, contre `abf10f3` | 0, 0 | 0, 0 | 0, 0 (5/6 complètes, 11/12 éléments) |
| GPT v1, défaut, contre `ec3a023` | +10, −0 | +22, −0 | +12, −0 |
| GPT v1, hybride, contre `abf10f3` et `ec3a023` | 0, 0 | 0, 0 | 0, 0 |
| `tuning-v1` (défaut et hybride), `annotated-v1` | aucune perte de complétude ni de localisation | — | — |

**Pertes individuelles restantes face à `ec3a023`**, déjà présentes dans `abf10f3` et non
masquées par la moyenne :
- **`gptv2q21` :** l'élément « if pid <= 0 || pid > i64::from(u32::MAX) » est perdu (×2 modes).
  Le candidat retrouve à la place « Err(Errno::EPERM) => true », donc 1/2 dans les deux cas.
- **`gptv2q33` :** l'élément « drop(file); » est perdu (×2 modes). La référence l'obtenait par
  l'ordre de récence des sessions, avec la ligne 209 en tête.

La perte de q27 est rétablie : 3/3 contre 2/3 pour `ec3a023` et 0/3 pour `abf10f3`.

### Cinq cas multi-passages (`find --sessions`, défaut)

| Question | ec3a023 | abf10f3 | c98eaf3 |
|---|---|---|---|
| q21 | 1/2 | 1/2 | 1/2 |
| q23 | 1/2 | 1/2 | **2/2, complète** |
| q24 | 0/3 | 2/3 | 2/3 |
| q31 | 0/3 | 1/3 | 2/3 |
| q35 | 1/3 | 2/3 | 2/3 |

Bilan : 1/5 complète (contre 0/5) et 9/13 éléments (contre 3 et 7). La faiblesse multi-passages
reste ouverte. Les parties manquantes sont des lignes de code sans le vocabulaire de la question,
ou trop éloignées pour un passage de 6 lignes.

### Coûts

- **Appels :** 54 par mode entre sessions, identiques pour les trois binaires (même plan borné).
- **Tokens cumulés, `find --sessions` par défaut :** 17 329, contre 14 671 pour `abf10f3`
  (+18 %) et 13 912 pour `ec3a023` (+25 %). Les plages de passages font relire plus de lignes ;
  `from`/`to` ajoutent aussi quelques tokens par hit.
- **GPT v1 :** 6 275 tokens par défaut.
- **`tuning-v1` :** 2 050 tokens, contre 2 241 pour `abf10f3`.
- **Variance :** les identifiants aléatoires font varier les comptes d'environ ±3 % d'un passage
  à l'autre.

## 5. Compatibilité

- **Forme des hits :** les hits entre sessions peuvent porter `from` et `to`, des numéros de
  ligne du même flux, quand un passage couvre plusieurs lignes. `line` reste la ligne d'ancrage,
  celle de l'extrait.
- **Consommateurs :** un consommateur qui ignore ces champs relit la ligne d'ancrage comme avant.
  `mana memory` n'utilise que `line`.
- **Aucun champ retiré.** La notation du banc est inchangée ; elle utilise déjà `from`/`to` quand
  ils existent, dans les mêmes bornes.

## 6. Limites réellement ouvertes

- **Réponses dans du code sans le vocabulaire de la question** (q21, q24, q33, q36) : aucune
  règle lexicale générale ne les atteint.
- **Multi-passages éloignés :** au-delà de 6 lignes, ou dans deux fonctions distinctes.
- **Anglais vers français sans vocabulaire partagé (q32)** : le complément de table serait
  propre aux questions ; il n'a pas été ajouté.
- **Pertes individuelles face à `ec3a023` :** q21 et q33, un élément chacune.
- **Coût :** +18 % de tokens cumulés face à `abf10f3`.
- **Mode hybride :** inchangé, avec ses limites (1/18 sur GPT v2).
- **Plateforme :** Linux seulement ; Windows non exécuté ; temps non significatifs.
- **Pas de qualification indépendante :** GPT v1 et v2 ont servi au réglage. Une nouvelle
  évaluation indépendante est nécessaire avant toute clôture de R2b.
