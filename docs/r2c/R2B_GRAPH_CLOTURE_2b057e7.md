# R2b Graph — sous-lot des sept refus historiques (candidat `2b057e7`)

Candidat Graph **séparé**. Il ne remplace pas `ec3a023` dans le dossier R0/R6/R2, qui reste figé
(`ec3a023`, `2c97d2f`, `1a2b14a`).

| Élément | Valeur |
|---|---|
| Branche | `claude/r2b-graph-closure`, partie de `ec3a023` |
| Lot assertions | `366ce32` |
| Lot tuples (moteur candidat) | `2b057e7` |
| Outillage de preuve (aucun changement moteur) | commit suivant `2b057e7`, voir `git log` ; `git diff 2b057e7 HEAD -- native/` est vide |
| Binaire Linux de référence `ec3a023` | sha256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` |
| Binaire Linux candidat `2b057e7` | sha256 `c84b2a4adef94d1498fab14156989041e42c760c50d43c98f6d161d95bea336f` |
| Plateforme | Linux uniquement. Statut : **prêt pour qualification Windows**, non clôturé |

## 1. Les sept corrections

| Famille | Positions historiques | Règle (Rust uniquement) |
|---|---|---|
| Assertions et intersections | `guard-related.ts` 14:23, 15:46, 17:56 | Dans `if (x instanceof C)`, une assertion unique `asserts p is { … }` sur un paramètre `any`/`unknown` crée l'intersection : un membre commun de type primitif différent renvoie aux deux déclarations. Variantes non démontrées laissées en refus. |
| Tuple optionnel | `fixed-tuple-negative.ts` 4:36, 5:84 | Tuple ouvert : lecture par position exacte, élément optionnel lu comme son type. |
| Tuple variadique | `fixed-tuple-negative.ts` 6:36 | Au-delà des éléments fixes : type du reste ; reste déstructuré = tableau, donc `any` sans bibliothèque. |
| Longueur de tuple décomposé | `rr.ts` 6:49 | `length` d'un tuple ouvert, readonly ou nommé appartient à une autre cible ; le drapeau global qui bloquait les longueurs de tuples fixes est supprimé. |

## 2. Non-régression contre `ec3a023`, position par position

Même corpus, mêmes graines, même oracle ; dumps `MANA_IMPACT_DUMP` comparés par
`graph-impact-diff.mjs`. Mode diagnostic groupé (`--batch-diagnostic`, 16 recoupements CLI
ordinaires par passage), sauf le contrat composite (CLI ordinaire).

| Corpus | Positions | Perdues | Nouveaux refus | Divergences | Oracle changé | Gagnées | Absolu candidat |
|---|---:|---:|---:|---:|---:|---:|---|
| Règles élargi (arbre `afd3994…`) | 2 040 | 0 | 0 | 0 | 0 | 24 | 1 894/1 956, 370/370 obligations |
| Règles historique (`dd343a0`) | 617 | 0 | 0 | 0 | 0 | 0 | 584/584, 93/93 |
| Mana Gate réel, graines 11/42/99/5 | 598 | 0 | 0 | 0 | 0 | 0 | 256/256 (69+58+65+64) |
| Angular réel, graines 11/7/99 | 444 | 0 | 0 | 0 | 0 | 0 | 197/197 (59+60+78) |
| Composite (synthétique) | 57 | 0 | 0 | 0 | 0 | 1 | 47 identiques, 10 refus |

- Les 24 positions gagnées du corpus élargi : 3 `guard-related`, 3 `fixed-tuple-negative`,
  1 `rr`, 4 `assertion-intersection`, 13 `tuple-open-shapes`. Aucune autre réponse native ne change.
- Le gain composite est `opaque-tuple-shapes:src/a.ts:3:12` (`length` du tuple fixe à côté de
  tuples optionnel, readonly et variadique) ; les trois autres restent refusés.
- Corpus réels : dumps identiques octet pour octet entre les deux binaires.
- `scope`, `result`, `batch-boundary` : PASS sur le candidat.
- `cargo fmt --check`, `cargo test --lib` 131/131, `verify-ts-freeze` 0 changement.

Reçus : `docs/r2c/evidence/r2b-graph-2b057e7/` (rapports, différentiels, refus nominatifs,
dumps compressés, `MANIFEST.sha256`). Copie de travail complète avec dossiers temporaires
conservés (`MANA_KEEP_BENCH_EVIDENCE=1`) : `/home/claude/dev/r2b-evidence` (environnement Linux
de développement).

## 3. Refus restants : limites de couverture connues

Les 62 refus du corpus élargi sont des **limites de couverture connues** : l'oracle répond à
chacune de ces positions, le moteur natif refuse parce que la règle exacte n'est pas démontrée.
Ce ne sont **pas** des réponses réussies ; la couverture des réponses de l'oracle est
1 894/1 956 (96,83 %).

Le contrat `graph-impact-rules-contract.mjs` en porte la liste nominative exhaustive
(`prudentHistorical` 34, `prudentAssertion` 21, `prudentTupleOpen` 7) et échoue si :
- une position listée reçoit une réponse (`prudentAnswered`) ;
- l'oracle refuse une position listée, liste périmée (`prudentOracleRefused`) ;
- **un refus natif sur une position où l'oracle répond est hors de la liste**
  (`unexpectedRefusals`), même hors obligations. Vérifié : le binaire `ec3a023` échoue avec 24
  refus hors liste sur ce corpus.

| Fichier | Nb | Positions |
|---|---:|---|
| `any-key-table.ts` | 2 | 8:39, 9:61 |
| `assertion-intersection.ts` | 21 | 11:21, 12:53, 14:56, 17:32, 18:51, 23:22, 24:50, 27:38, 30:24, 31:51, 33:62, 36:24, 37:52, 39:74, 42:22, 43:51, 44:51, 46:72, 49:24, 50:55, 52:66 |
| `confined-literal.ts` | 3 | 2:22, 6:29, 6:56 |
| `enum-computed.ts` | 4 | 2:26, 2:68, 3:54, 5:37 |
| `guard-family.ts` | 2 | 11:36, 12:51 |
| `guard-flow-catch.ts` | 3 | 2:24, 2:41, 11:107 |
| `guard-flow.ts` | 7 | 1:37, 2:37, 11:87, 12:90, 13:80, 14:83, 15:99 |
| `inline-union-family.ts` | 4 | 1:38, 1:75, 9:55, 11:52 |
| `namespace-flow-bad.ts` | 1 | 1:14 |
| `namespace-flow-negative.ts` | 1 | 4:38 |
| `nullish-record-flow.ts` | 3 | 8:31, 10:105, 10:126 |
| `spread-context.ts` | 2 | 10:26, 11:53 |
| `tuple-number-index.ts` | 2 | 2:28, 4:81 |
| `tuple-open-shapes.ts` | 7 | 5:27, 6:26, 7:27, 11:66, 12:69, 13:71, 17:88 |

Hors corpus élargi : 10 refus composite (inchangés sauf le gain ci-dessus). Les deux refus
d'union par alias ou réaffectation (`discriminated-inline-negative.ts`) sont hors de ce
sous-lot.

## 4. Conservation

- Aucun stash, cache, worktree ou fichier local supprimé. Le stash `r2b-tuples-wip` est conservé.
- Les passages de ce sous-lot ont tourné avec `MANA_KEEP_BENCH_EVIDENCE=1` et
  `MANA_VALIDATION_DIR` dans le dossier de preuves.
- Qualification Windows : `PROMPT_CODEX_QUALIF_GRAPH_R2B.md`, pas avant le GO de Bilel.
