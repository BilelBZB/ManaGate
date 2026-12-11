# Fiche finale — correctif de la recherche entre sessions (`find --sessions` / `--here`)

Ce périmètre couvre ce correctif seul : ni toute la recherche, ni toute la roadmap. Les corpus
GPT v1 et v2 sont des **références de non-régression**, pas une qualification indépendante.

## Verdict

**Non-régression complète** face à `ec3a023` et `c98eaf3`, vérifiée élément par élément, sur
les corpus mesurés et sous Linux.

**Candidat recommandé :** `472a200`, pour une évaluation indépendante après stabilisation.

## Critères du sous-lot

| Critère | État | Preuve |
|---|---|---|
| Rétablir les pertes de q21 et q33 par une correction générale | **Satisfait** : q21 et q33 rétablies avec les **mêmes** éléments que `ec3a023` (« if pid <= 0… », « drop(file); »), sans règle propre aux questions ou aux fichiers | `loss-check.json` ; section « Éléments » ci-dessous |
| Préserver les acquis de `c98eaf3`, élément par élément | **Satisfait** : 0 réponse, 0 élément et 0 localisation perdus, sur tous les corpus et dans les deux modes | `loss-check.json` |
| Protocole, bornes, provenance, intégrité, isolation | **Satisfait** : même banc aveugle, mêmes deux relectures ±1 ligne, plafond de 40 lignes, au plus 8 hits ; le contrat de 17 contrôles passe (provenance relue sur la plage, preuve altérée refusée, `--here` face à un autre projet, session vide) | `find-sessions-ranking-contract.out` |
| Aucun gain par augmentation des relectures | **Satisfait** : 54 appels par mode entre sessions, comme avant | rapports `v2-*`, `v1-*` |
| Mode par défaut et mode hybride distincts | **Satisfait** : mode hybride inchangé (0 écart contre `ec3a023` et `c98eaf3`) | `loss-check.json` |
| Coût borné et publié | **Satisfait, avec un coût en hausse** : +22 % de tokens cumulés contre `c98eaf3` | section « Coût » |

## Cause et correction (`472a200`)

**Cause :** dans `c98eaf3`, les lignes manquantes figuraient déjà dans un passage retourné, mais
le hit n'affichait que la ligne d'ancrage :
- q21 : la ligne 47 était dans le passage 45–50, hit n° 8 ;
- q33 : la ligne 210 était dans le passage 207–212, hit n° 6.

Ces hits sont au-delà des deux relectures, et leur contenu n'était donc pas restitué.
`ec3a023` les obtenait autrement : par une ligne isolée affichée (q21), ou par l'ordre de
récence qui plaçait la ligne 209 en tête (q33).

**Correction générale :**
- **Passage :** un hit qui couvre plusieurs lignes affiche le **texte exact de ses lignes**
  `from..=to`, 7 lignes au plus, chaque ligne coupée à 160 caractères avec `...`. La lecture se
  fait sous le même contrôle d'intégrité RAW et le même verrou d'index que la recherche.
- **Ligne isolée :** un hit d'une seule ligne garde son extrait de recherche.
- **Repli :** si la preuve n'est plus lisible, le hit garde l'extrait de la ligne d'ancrage.
- **Inchangés :** hits, plages, provenance et coordonnées de rappel.

**Contrat :**
- l'extrait d'un passage est égal à la relecture de sa plage ;
- chaque hit est relu sur sa plage ;
- le contrat échoue sur `c98eaf3`.

## Réponses et éléments (`find --sessions`, mode par défaut)

**GPT v2, `ec3a023` → `c98eaf3` → `472a200`.** Format : localisées · complètes au 1er appel →
après relecture · éléments · appels · tokens 1er appel → cumulés.

| Périmètre | ec3a023 | c98eaf3 | 472a200 |
|---|---|---|---|
| 18 questions | 6 · 0→0/18 · 8/39 · 54 · 12 221→13 912 | 17 · 0→11/18 · 30/39 · 54 · 12 883→17 329 | 17 · 8→**13**/18 · **34**/39 · 54 · 16 738→21 184 |
| Français (9) | 3 · 0→0/9 · 6/24 · 27 · 6 390→7 288 | 9 · 0→5/9 · 18/24 · 27 · 6 610→8 615 | 9 · 6→**7**/9 · **22**/24 · 27 · 8 915→10 920 |
| Anglais (9) | 3 · 0→0/9 · 2/15 · 27 · 5 831→6 624 | 8 · 0→6/9 · 12/15 · 27 · 6 273→8 714 | 8 · 2→6/9 · 12/15 · 27 · 7 823→10 264 |
| Multi-passages (5) | 3 · 0→0/5 · 3/13 · 15 · 3 422→3 860 | 5 · 0→1/5 · 9/13 · 15 · 3 530→4 499 | 5 · 2→**2**/5 · **10**/13 · 15 · 4 645→5 614 |

`--here` donne les mêmes résultats, avec quelques tokens de plus.

**Éléments retrouvés, question par question :**

| Question | ec3a023 | c98eaf3 | 472a200 |
|---|---|---|---|
| q21 | `if pid <= 0…` (1/2) | `Err(Errno::EPERM)…` (1/2) | **les deux (2/2)** |
| q33 | `drop(file);` (1/3) | aucun (0/3) | **les trois (3/3)** |
| q19, q23, q27 | 0, 1, 2 | 3, 2, 3 (complètes) | 3, 2, 3 (complètes) |
| q24, q31, q35 | 0, 0, 1 | 2, 2, 2 | 2, 2, 2 |
| q32, q36 | 0, 0 | 0, 0 | 0, 0 |

**Gains et pertes à périmètre identique** (`loss-check.json`, tous modes, élément par élément) :

| Comparaison | Réponses complètes | Éléments | Localisations |
|---|---|---|---|
| GPT v2 défaut contre `ec3a023` | +26, **−0** | +52, **−0** | +22, **−0** |
| GPT v2 défaut contre `c98eaf3` | +4, **−0** | +8, **−0** | 0, **−0** |
| GPT v2 défaut contre `abf10f3` | +10, −0 | +20, −0 | +8, −0 |
| GPT v2 hybride contre `ec3a023` et `c98eaf3` | 0, 0 | 0, 0 | 0, 0 |
| GPT v1 défaut contre `ec3a023` | +10, −0 | +22, −0 | +12, −0 |
| GPT v1 défaut contre `c98eaf3` | 0, 0 | 0, 0 | 0, 0 (5/6, 11/12) |
| GPT v1 hybride contre `ec3a023` et `c98eaf3` | 0, 0 | 0, 0 | 0, 0 |
| `tuning-v1` défaut et hybride, `annotated-v1` | aucune perte de complétude ni de localisation | — | — |

**Source désignée** (ligne, passages, hybride, grep) : sans changement.

## Coût cumulé

| Mesure | ec3a023 | c98eaf3 | 472a200 |
|---|---:|---:|---:|
| GPT v2 `find --sessions`, tokens cumulés | 13 912 | 17 329 | 21 184 (+22 % contre `c98eaf3`, +52 % contre `ec3a023`) |
| GPT v1 `find --sessions`, tokens cumulés | — | 6 275 | 8 136 |
| `tuning-v1` `find --sessions` | 1 969 | 2 050 | 2 810 |
| Appels | 54 | 54 | 54 |

**Origine de la hausse :** les passages affichent désormais leurs lignes, alors que les relectures
bornées du banc restent faites même quand le premier appel suffit. 8 réponses sur 18 sont
complètes dès le premier appel, contre 0 auparavant : un agent réel peut s'y arrêter. Le banc,
lui, relit toujours. **Variance :** les identifiants aléatoires font varier les comptes d'environ
±3 % d'un passage à l'autre.

## Limites restantes

- **Coût :** +22 % de tokens cumulés contre `c98eaf3`, sur ce protocole.
- **Questions encore incomplètes (5/18) :** q24, q31, q35 (2/3), q32 et q36 (0/1).
  - Lignes de code sans le vocabulaire de la question (q24, q36).
  - Parties trop éloignées pour un passage de 7 lignes (q31, q35).
  - Requête anglaise sur un texte français sans vocabulaire commun (q32).
- **Multi-passages :** 2/5 complètes, 10/13 éléments.
- **Mode hybride :** inchangé (1/18 sur GPT v2).
- **Plateforme :** Linux seulement ; Windows non exécuté ; temps non significatifs (build de
  développement).
- **Qualification :** GPT v1 et v2 ont servi au réglage. Une évaluation indépendante est requise
  après stabilisation.

## Contrôles

- `cargo test --lib` 145/145, `cargo fmt --check`, `verify-ts-freeze` (0 changement sous `src/`).
- `find-sessions-ranking-contract` PASS (17 contrôles), et échec attendu sur `c98eaf3`.
- `context-find-sessions-contract` PASS, `memory-contract` PASS.
- `test-retrieval-adapter-labsetup` PASS (document contenant un faux `result=…`).
- Autotest du banc aveugle 15/15.

## Candidat et preuves

| Élément | Valeur |
|---|---|
| Candidat recommandé | `472a200` (branche `claude/r2b-find-sessions-fix4`, partie de `049a6cd`) |
| Binaire testé | Linux, build de développement incrémental, sha256 `904aba657607496be77f6294820df4d7266ed2938beb76c82e3630149724a1c1` |
| Références | `ec3a023` `fa7a53b2…`, `abf10f3` `bdcf27c4…`, `c98eaf3` `ad16f5cc…` |
| Banc | adaptateur aveugle sha256 `dcafc50d…` (inchangé depuis le complément GPT v2) |
| Reçus | `docs/r2c/evidence/find-sessions-fix4/` (`MANIFEST.sha256`) : rapports et transcriptions GPT v2 et v1 dans les deux modes, `tuning-v1`, `annotated-v1`, `loss-check.json`, sorties des contrats, tests |
| Préservés | `ec3a023`, dossier R0/R6/R2, candidat Graph `2b057e7`, `abf10f3`, `c98eaf3` et tous les reçus antérieurs |
