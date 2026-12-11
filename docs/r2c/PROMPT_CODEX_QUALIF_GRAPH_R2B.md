# Codex — complément Windows ciblé : candidat Graph R2b `2b057e7`

**Ne pas lancer avant le GO explicite de Bilel.** Ce complément est séparé de la campagne
R0/R6/R2 (`ec3a023`, `2c97d2f`, `1a2b14a`) : il ne la modifie pas, ne l'élargit pas et ne
remplace pas `ec3a023` dans ce dossier.

Rapport Linux de référence : `docs/r2c/R2B_GRAPH_CLOTURE_2b057e7.md`. Reçus Linux :
`docs/r2c/evidence/r2b-graph-2b057e7/`.

## Règles

- Aucune fusion dans main, aucun push forcé, aucun GitHub Actions, aucune activation réelle,
  aucun appel fournisseur.
- Aucune suppression ni nettoyage : worktrees, `C:\tmp`, caches, stash, dossiers de preuves.
  Worktree ou checkout détaché dans un nouveau dossier.
- N'affaiblis aucune assertion, ne retire aucun cas, ne modifie ni la liste des obligations ni
  celle des 62 limites de couverture. Un écart reste un écart, listé en `fichier:ligne:colonne`.
- Tous les passages avec `MANA_KEEP_BENCH_EVIDENCE=1` et `MANA_VALIDATION_DIR=<dossier de
  preuves dédié>` ; conserve dumps, rapports et dossiers temporaires.
- Un contrôle bloqué par l'environnement (EPERM, espace) reste NON EXÉCUTÉ, avec la raison exacte.

## 0. Préparation (constat seulement)

- `git fetch`, puis checkout détaché de la tête de `claude/r2b-graph-closure`.
- Vérifie `git diff 2b057e7 HEAD -- native/` : doit être vide (seul l'outillage de preuve a changé).
- Espace libre sur C:, processus actifs, rustc/cargo, node. Si C: < 25 Gio : aucun build,
  arrête-toi avec le chiffre exact.

## 1. Binaires

- Candidat : build debug du HEAD (`npm run native:build -- --debug`, prebuilt, offline, locked).
- Référence `ec3a023` : **réutilise le binaire de la campagne R0/R6/R2** s'il existe, avec son
  sha256 ; sinon build debug de `ec3a023` dans un worktree séparé. Ne relance aucun contrôle
  de cette campagne.
- `cargo fmt --check` et `cargo test --lib` sur le candidat (Linux : 131 tests ; Windows :
  moins les tests Unix exclus, nombre exact à rapporter).
- Note le sha256 des deux binaires.

## 2. Les sept corrections

Sur le candidat, CLI ordinaire (`mana graph impact <fichier> <ligne> <colonne>`, avec
`MANA_EXPERIMENTAL_GRAPH_IMPACT=1`, `MANA_EXPERIMENTAL_GRAPH_AST=0`), dans une copie Git de
`benchmarks/native/fixtures/impact-rules`, comparé à l'oracle `dist/cli/index.js graph impact` :

| Position | Réponse attendue (identique à l'oracle) |
|---|---|
| `src/guard-related.ts 14 23` | 14:23, 17:56 |
| `src/guard-related.ts 15 46` | 15:46, 17:56 |
| `src/guard-related.ts 17 56` | 14:23, 15:46, 17:56 |
| `src/fixed-tuple-negative.ts 4 36` | 4:36, 5:84 |
| `src/fixed-tuple-negative.ts 5 84` | 4:36, 5:84 |
| `src/fixed-tuple-negative.ts 6 36` | 6:36 |
| `src/rr.ts 6 49` | 6:49 |

Raccourci accepté : `node benchmarks/native/graph-impact-subset.mjs <mana> guard-related
fixed-tuple-negative rr.ts` (attendu : 0 refus, 0 divergence sur ces fichiers).

## 3. Contrats Graph touchés (moteur `graph_impact.rs`)

1. **Règles, corpus élargi, CLI ordinaire**, sur les deux binaires, mêmes fixtures (celles du HEAD) :
   `MANA_IMPACT_REPORT_REFUSALS=1 MANA_IMPACT_DUMP=<dump-X> node benchmarks/native/graph-impact-rules-contract.mjs <mana-X> --json`
   - candidat, attendu (Linux) : 2 040 positions, 1 956 réponses de l'oracle, 1 894 identiques,
     62 refus, 0 divergence, 370/370 obligations, `knownCoverageLimits` 62,
     `prudentAnswered` 0, `prudentOracleRefused` 0, `unexpectedRefusals` 0, sortie 0 ;
   - référence `ec3a023` : échec attendu (obligations nouvelles manquantes, 24 refus hors
     liste) ; seul son dump sert au différentiel.
   - Si la CLI ordinaire est trop longue, le diagnostic groupé (`--batch-diagnostic`) est
     accepté **en plus** d'un passage CLI ordinaire du candidat, jamais à sa place.
2. **Règles, corpus historique** : `--reference=dd343a0944d608fae33161b84253d85f312477c6`,
   avec dump, sur les deux binaires. Attendu : 584/584, 93/93, 0 divergence.
3. **Composite** : `MANA_IMPACT_DUMP=<dump-X> node benchmarks/native/graph-impact-composite-contract.mjs <mana-X> --json`,
   deux binaires. Attendu candidat : 57 positions, 47 identiques, 10 refus, 0 divergence ;
   référence : 46 et 11.
4. `graph-impact-scope-contract.mjs`, `graph-impact-result-contract.mjs`,
   `graph-impact-batch-boundary-contract.mjs` sur le candidat : PASS (Linux : 10/20/0,
   13 cas, 10 contrôles).

## 4. Différentiel et corpus de non-régression

Pour chaque paire de dumps : `node benchmarks/native/graph-impact-diff.mjs <dump-ec3a023> <dump-candidat>`.

| Corpus | Commande | Attendu (Linux) |
|---|---|---|
| Élargi | dumps de 3.1 | 0 perdue, 0 nouveau refus, 0 divergence, 0 oracle changé, 0 manquante, 24 gagnées |
| Historique | dumps de 3.2 | 0 / 0 / 0 / 0 / 0, 0 gagnée |
| Composite | dumps de 3.3 | 0 / 0 / 0 / 0 / 0, 1 gagnée (`opaque-tuple-shapes:src/a.ts:3:12`) |
| Mana Gate réel | `MANA_IMPACT_SEED=<s> MANA_IMPACT_DUMP=<dump> node benchmarks/native/graph-impact-parity.mjs <mana-X> <corpus mana 285bba9> --batch-diagnostic`, graines 11, 42, 99, 5 | 69+58+65+64 = 256 identiques, 0 refus, 0 divergence ; différentiel tout à 0 |
| Angular réel | idem, corpus angular `a7a19c5`, graines 11, 7, 99 | 59+60+78 = 197 identiques ; différentiel tout à 0 |

Si les corpus réels ne sont pas aux SHA indiqués sur le poste, utilise ceux de la dernière
qualification Graph Windows, rapporte leurs SHA, et compare les deux binaires sur ces mêmes SHA.

## 5. Rapport attendu

- Tableau par contrôle : commande, SHA testé, sha256 du binaire, plateforme, attendu, obtenu,
  verdict (PASS / FAIL / NON EXÉCUTÉ).
- Tout écart avec les chiffres Linux, listé par position.
- Verdict séparé pour ce candidat Graph ; aucun effet sur les verdicts R0, R6, R2.
- Chemin du dossier de preuves conservé.
