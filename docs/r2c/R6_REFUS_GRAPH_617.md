# R6 — suivi des refus Graph à périmètre constant

## Référence figée

Candidat Windows debug `dd343a0944d608fae33161b84253d85f312477c6`, arbre de fixtures `14c5e8744c492a2ab49d732025d35cefb8a7c5d3` : 617 positions, 584 réponses oracle, 517 identiques, 67 refus natifs, 0 divergence (88,53 %). La toolchain Windows de référence est Rust 1.100.1 ; Linux 1.97 avec `--ignore-rust-version` reste une compilation de développement.

Candidat `834c85b32bf467eb30385f866bc10d21d542b3a1` : 521/584 identiques (89,21 %), 63 refus, 0 divergence sur le même corpus. Les 63 positions du reçu ont été rejouées avec `MANA_IMPACT_DEBUG=1` sur le binaire Linux SHA-256 `16b25cf0b1a729811db4d22bcc3584d9bc0368aec8e285a0c241d8d02fe0ee54` : 63 refus reproduits, 29 refus d'identité de membre incomplète, 24 refus de liaison non ambiguë et 10 refus de liaison exportée vers un namespace.

La classification est une partition des positions refusées, pas un nombre de bugs indépendants. Les appréciations de faisabilité ne constituent pas une mesure de durée ni une promesse de fermeture.

| Famille | Positions | Exemple (fichier:ligne:colonne) | Faisabilité |
|---|---:|---|---|
| Namespace local | 14 | `src/n.ts:4:9` | Fermable pour les sites statiques ; prouver la complétude de la famille d'exports. |
| Unions discriminées / littéraux contextuels | 13 | `src/u.ts:7:34` | Fermable avec risque : les identités dépendent de la sélection du constituant et de l'origine de la requête. |
| Tableaux, tuples, rest/spread | 7 | `src/rr2.ts:6:49` | Fermable avec risque : comportement particulier du service TypeScript sous `noLib`. |
| Affectations `??=` et index | 6 | `src/q.ts:9:62` | Fermable sur les cibles et formes explicitement prouvées. |
| Narrowing par garde ou `instanceof` | 6 | `src/nar.ts:12:79` | Fermable avec risque : mutations, alias et propriétés du receveur. |
| Signatures d'index / intersections et homonymes | 6 | `src/i.ts:8:35` | Fermable avec risque : plusieurs déclarations possibles et faux rapprochements. |
| Tables hétérogènes `keyof typeof` | 5 | `src/keyof.ts:17:68` | Fermable avec risque : identité différente selon les constituants. |
| Noms de types externes absents de l'oracle | 4 | `src/i.ts:7:46` | Fermable avec risque : la référence lexicale d'un symbole d'erreur n'est pas son type. |
| Paramètres de signatures d'index | 2 | `src/q.ts:3:17` | Fermable par l'identité lexicale locale. |
| Total | 63 | | Aucune famille démontrée irréductible. |

Priorité : fermer d'abord les familles les plus nombreuses dont l'identité peut être démontrée. Les unions distinctes en cours à la reprise ont été sauvegardées séparément, sans publication non validée.

## Mesures reproductibles

`node benchmarks/native/graph-impact-rules-contract.mjs <bin> --reference=dd343a0944d608fae33161b84253d85f312477c6` utilise l'arbre exact de fixtures historiques. Le SHA local reconstruit `98aa4e2` a le même arbre. Le banc refuse un arbre différent et exige 617 positions / 584 réponses oracle. Les obligations historiques et les nouvelles obligations sur ce corpus restent obligatoires ; `MANA_IMPACT_REPORT_REFUSALS=1` donne la liste exhaustive des positions refusées. Sans `--reference`, le contrat utilise le corpus courant, sans supprimer ses cas ni ses obligations. Le dénominateur de couverture est le nombre de réponses de l'oracle, pas le nombre de positions tirées.

## Contraintes et décisions

- La recette PowerShell OwnerCell reste un contrôle non exécuté tant que la politique effective ne l'autorise pas ; aucun contournement. Ce nom est distinct des lots P1–P8 du mandat.
- Les 10,94 Gio libérés sur C: entre les deux relevés de la recette Windows ont été libérés par Bilel lui-même (confirmation du propriétaire). Point clos, ne pas demander de nouveau diagnostic ni de nettoyage.
- Aucun changement du store réel V1, V2 hors périmètre, pas de fusion `main`, pas de modification de `claude/r6-finish`.
- Publication sur `gpt/r6-dev` seulement : le propriétaire a confirmé Actions désactivées le 9 décembre 2026 ; vérifier l'absence de fichiers sous `.github/workflows` dans chaque arbre et l'égalité de l'arbre testé et publié.
