# Graphe Java et orientation du code — P2.2

Le classement historique de `mana graph map` reste le parcours par défaut. Sur quatre missions Spring Petclinic, il retrouve les huit faits de contrôle au plafond de 8 000 tokens par mission. L'option de sélection de passages en retrouve sept avec 20 306 tokens cumulés. La recherche classique en retrouve cinq avec 19 536 tokens. L'objectif de diviser le coût par deux reste ouvert.

## Utilisation

Depuis un projet Git, avec la CLI de cette branche installée ou compilée localement :

```powershell
mana graph index
mana graph search "bench.holds.HoldPolicy"
mana graph select "Trace the holds preview endpoint to the reservation policy" 1500
mana graph map "reservation policy" 256
```

Le profil MCP `context` ou `full` accepte `mana_lookup` avec `{"kind":"graph","query":"select: HoldPolicy reserve"}`. Il faut d'abord indexer le projet configuré pour le serveur. Le plafond de la sélection MCP est de 1 500 tokens. La CLI accepte de 1 à 8 192 tokens pour la réponse. Les requêtes s'ajoutent à ce coût. Le client peut ensuite ouvrir les chemins indiqués dans son périmètre habituel. Le test de transport stdio et CLI sur stock renvoie le même texte de 498 tokens. La définition sérialisée de l'outil existant compte 111 tokens, la liste entière en profil context 113. Le changement de schéma et d'instructions permanentes coûte zéro token.

## Preuves et limites

- Lezer extrait packages, imports, types nommés, signatures, plages, sites de référence et d'appel. Une seconde passe relie les déclarations accessibles dans les fichiers indexés. Les surcharges utilisent le propriétaire, l'arité et les types d'arguments reconnus. Une hypothèse de conversion reste inférée. Un site non résolu reste identifiable dans le graphe.
- Les annotations Spring reconnues proviennent d'un import ou d'un nom qualifié. Les injections par champ et constructeur et les produits et paramètres des méthodes `@Bean` relient des types statiques. Les usages de types des classes de tests annotées JUnit donnent des tests candidats. Les profils Spring, les qualificateurs, la sélection d'un proxy et l'implémentation exécutée restent à confirmer par le développeur.
- `extracted` désigne la présence syntaxique, `resolved` une déclaration du périmètre statique, `inferred` un candidat, `ambiguous` plusieurs cibles et `unresolved` un site sans cible établie. La résolution ignore le classpath externe, les sources générées, la plupart des conversions génériques et les méthodes héritées sans déclaration locale. Les imports statiques, les chaînes d'appels et les scopes complexes peuvent rester ouverts. Le support repose sur la grammaire Lezer disponible. Aucune certification de la grammaire Java 21 entière.
- La sélection associe le PageRank existant aux références entrantes, aux termes de la mission et à des plages intégrales. Les en-têtes de type et les imports ont leurs propres coordonnées. Chaque fichier porte le SHA-256 de son contenu. Les lectures relisent la visibilité Git et vérifient l'empreinte avant livraison. Les fichiers sensibles reconnus par la politique commune sont exclus. Un changement, une exclusion Git, une jonction ou un lien rendent la preuve indisponible. Relancer `mana graph index` après un changement de branche ou de sources. Les fichiers inchangés conservent leur extraction et les relations inter-fichiers sont recalculées.
- jdtls est absent du PATH et des emplacements locaux examinés (VS Code, Scoop, Mason, Maven). Évaluation limitée à la détection et à la lecture du backend SolidLSP. Aucun LSP installé ou démarré.
- Le palier Angular/SQL est reporté. Le jeu de réglage couvre déjà les faits Angular et SQL par lecture de source. Le contrôle ne comporte pas de mission comparant des liens inter-langages. Le banc ne justifie donc pas un nouveau mécanisme de résolution transversale. Les routes et objets SQL existants restent accessibles.

## Banc figé avant le développement

Oracle `e8e8cd9`, huit missions de réglage stock et quatre missions de contrôle Petclinic au SHA `1a87d2987d2cb7bd4247859db286b068cad1c40c`. Une exigence de fichier, de symbole ou de fait correspond à la présence d'une ligne de source au bon endroit, et non à une simple mention dans la carte. Le contrôle est resté hors du réglage. Après son ouverture, la seule décision de classement a été de conserver B par défaut. Le rejeu de B reproduit les 24 lignes historiques, les 48 lignes C/D reproduisent le premier contrôle, hors chronométrage.

A fait une recherche rg, B utilise la carte historique, C utilise la carte enrichie seule, D ajoute la sélection par intention. A, B et C peuvent ensuite lire des fichiers complets. D peut aussi lire les fichiers que sa réponse nomme. L'ordre des candidats est indépendant de l'oracle. Le simulateur arrête les lectures au premier résultat complet selon l'oracle. Ce privilège rend le coût optimiste. La colonne complément estime le coût d'une lecture complète de chaque fichier encore nécessaire en plus du plafond. Les schémas CLI et les rappels de résultats Mana valent zéro dans ces quatre parcours. Les lectures de fichiers sont comptées séparément.

| Jeu | Budget | Parcours | Fichiers | Symboles | Faits | Requêtes | Carte et passages | Lectures | Tokens totaux | Complément | p50/p95 ms |
|---|---:|:---:|:---:|:---:|:---:|---:|---:|---:|---:|---:|---:|
| Stock | 2000 | A | 15/15 | 15/15 | 17/17 | 404 | 502 | 2156 | 3062 | 0 | 145/470 |
| Stock | 2000 | B | 15/15 | 15/15 | 17/17 | 360 | 1029 | 2049 | 3438 | 0 | 1/5 |
| Stock | 2000 | C | 15/15 | 15/15 | 17/17 | 318 | 1230 | 1629 | 3177 | 0 | 0/1 |
| Stock | 2000 | D | 15/15 | 15/15 | 17/17 | 160 | 4545 | 306 | 5011 | 0 | 563/624 |
| Stock | 8000 | A | 15/15 | 15/15 | 17/17 | 404 | 502 | 2156 | 3062 | 0 | 145/174 |
| Stock | 8000 | B | 15/15 | 15/15 | 17/17 | 360 | 1029 | 2049 | 3438 | 0 | 1/1 |
| Stock | 8000 | C | 15/15 | 15/15 | 17/17 | 318 | 1230 | 1629 | 3177 | 0 | 0/1 |
| Stock | 8000 | D | 15/15 | 15/15 | 17/17 | 160 | 4545 | 306 | 5011 | 0 | 543/623 |
| Contrôle | 2000 | A | 4/9 | 4/9 | 3/8 | 264 | 980 | 5406 | 6650 | 6600 | 197/224 |
| Contrôle | 2000 | B | 5/9 | 5/9 | 6/8 | 183 | 1015 | 5257 | 6455 | 5384 | 19/22 |
| Contrôle | 2000 | C | 0/9 | 0/9 | 0/8 | 352 | 987 | 5555 | 6894 | 9661 | 11/12 |
| Contrôle | 2000 | D | 7/9 | 6/9 | 4/8 | 82 | 7515 | 302 | 7899 | 1561 | 613/650 |
| Contrôle | 8000 | A | 6/9 | 6/9 | 5/8 | 380 | 980 | 18176 | 19536 | 2638 | 190/215 |
| Contrôle | 8000 | B | 8/9 | 8/9 | 8/8 | 355 | 1015 | 24020 | 25390 | 574 | 16/22 |
| Contrôle | 8000 | C | 2/9 | 2/9 | 4/8 | 590 | 987 | 16298 | 17875 | 8674 | 10/12 |
| Contrôle | 8000 | D | 7/9 | 7/9 | 7/8 | 238 | 9210 | 10858 | 20306 | 1075 | 610/643 |

Les chiffres de tokens sont les sommes par cohorte au budget par mission indiqué. La latence p50/p95 couvre le classement et les lectures simulées, avec l'index chargé pour B et C. D rouvre le graphe et revalide les sources. A lance rg. Les latences incluent ces différences de parcours et la charge du poste. Les percentiles portent sur quatre ou huit missions distinctes.

Sur le contrôle, D retrouve davantage de faits que A aux deux plafonds identiques, avec davantage de tokens réellement transmis (+18,8 % et +3,9 % respectivement). À 8 000 tokens, D manque le fait de la mission `pet-name` et deux des neuf symboles. B retrouve tous les faits avec huit symboles sur neuf. À 2 000, C ne retrouve aucun des huit faits. Les résultats justifient un parcours D sur demande. Ils ne mesurent ni l'adoption par un agent, ni les tokens facturés.

## Indexation et relations

| Index | Projet | Fichiers analysés / réutilisés à chaud | Initial / chaud (ms) | Octets | Extraites | Résolues | Inférées | Ambiguës | Non résolues |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Historique | Stock | 10 / 10 | 723 / 553 | 36252 | 73 | 0 | 0 | 0 | 0 |
| Historique | Petclinic | 57 / 57 | 1357 / 987 | 1878540 | 2812 | 0 | 0 | 0 | 0 |
| Enrichi | Stock | 10 / 10 | 558 / 600 | 61742 | 90 | 9 | 4 | 0 | 22 |
| Enrichi | Petclinic | 57 / 57 | 855 / 682 | 3452907 | 3589 | 370 | 255 | 16 | 1923 |

Le RSS maximal du processus de banc complet était de 141 332 Kio pour A/B et de 186 740 Kio pour le rejeu B/C/D. Il inclut Node, le tokenizer et le banc. L'indexation incrémentale chronométrée relit les empreintes des fichiers inchangés. Les tests de modification, renommage, suppression et changement de branche vérifient séparément l'invalidation.

Les sept relations positives figées sont retrouvées (4/4 réglage, 3/3 contrôle). Sur les trois méthodes contrôlées de Petclinic, les cinq occurrences d'appels avec une cible de projet reconnue correspondent au code source (3 résolues, 2 inférées, dont deux lectures de `Visit.getDate`). Dix autres sites y restent non résolus. Sur stock, les cinq relations avec cible reconnue issues des quatre annotations correspondent aux fichiers, dont deux usages JUnit du même type. Cette précision locale porte sur les relations annotées et leurs sites. Le reste du graphe n'a pas fait l'objet d'une annotation exhaustive.

## Reproduction locale

Réutiliser le projet de banc stock ou le préparer avec `node benchmarks/prepare-stock.mjs`, puis y superposer les quatre sources de `benchmarks/tasks/graph-java-overlay` en préservant leurs chemins. Le contrôle utilise une copie Git propre du SHA Petclinic ci-dessus. Indiquer les deux chemins locaux au banc, sans utiliser un dépôt métier.

```powershell
node benchmarks/java-orientation.mjs BCD all $stock $petclinic .mana-validation/p22
node benchmarks/java-orientation-summary.mjs $rapportHistoriqueAB $rapportBCD
```

Le reçu historique A/B a été produit sur le palier 0. Pour reproduire cette référence sur ce palier, employer le mode `AB all` sur les mêmes deux projets. Le comparateur vérifie les empreintes du corpus et de l'oracle. Le projet de contrôle reste hors du dépôt Mana. Le banc n'exécute aucun correctif de mission et ne sollicite aucun modèle.

## Sources étudiées

| Projet et révision | Fichiers consultés et utilisation |
|---|---|
| Graphify `9d5aaf128f36a4b58fdff617434b3fb114dbbd19`, Apache-2.0 | `graphify/resolver_registry.py`, `graphify/extract.py`, `graphify/extractors/resolution.py`, tests `test_java_overloads.py` et `test_java_type_resolution.py`. Résolution après extraction, propriétaire et arité. Adaptation indépendante dans l'index Mana. |
| Aider `5dc9490bb35f9729ef2c95d00a19ccd30c26339c`, Apache-2.0 | `aider/repomap.py`, `tests/basic/test_repomap.py`. Personnalisation des références et exploitation de la carte existante de Mana. |
| Headroom `fd5e1f5c83481216073d89bcfcda3e2d152fa6dc`, Apache-2.0 | `headroom/transforms/anchor_selector.py`. Pondération par la requête et diversité entre passages. Sélecteur propre à Mana. |
| Serena / SolidLSP `46f5dca7a0847be965bee988b4efa3ca14cedb3b` | `src/serena/symbol.py` (GPL-3.0-or-later), `src/solidlsp/language_servers/eclipse_jdtls.py` (MIT). Étude des identités, plages et préconditions du backend. Aucun code importé. |
| Distill `0f2dd0ad7f6a1e24971c6017fb6c68f9c4f9a460`, Apache-2.0 | `crates/codegen/distill-shell/src/session/compaction_segments.rs`. Persistance et références de segments étudiées. Le parcours Java utilise directement le fichier source et son empreinte. |
| Context Mode `fed860191fd42aacc25ead6ed8a1442f9a0d73c0`, ELv2 | `bench/search/heldout.mjs`. Principe du contrôle indépendant uniquement. |
| Spring Petclinic, Apache-2.0 | Projet de contrôle externe, version figée dans l'oracle. |

## Suite recommandée

Mesurer sur un nouveau contrôle le choix entre carte historique, sélection d'une méthode et lecture complète, en incluant le prix des empreintes, des coordonnées et des lectures de rattrapage. Pour Retrieval, prioriser les cibles actuellement manquées et les tests reliés à une modification. Pour Context, comparer la valeur marginale d'un passage supplémentaire à celle d'un renvoi au fichier. Valider ensuite l'adoption dans une session autorisée. Les 532 090 tokens historiques de lectures fenêtrées mesurent une exposition potentielle.
