# Retrieval GPT v2 — synthèse automatique

Aucun seuil de qualification ajouté après lecture. Ces scores ne ferment pas tout R2b.
Le témoin `find (session)` part d’une session vide : son absence de réponse est attendue.

| Passage | Mode | Complètes | Éléments | Tokens cumulés | Erreurs techniques/relecture |
|---|---|---:|---:|---:|---:|
| reference-default | line | 6/18 | 17/40 | 4904 | 3/0 |
| reference-default | passage | 10/18 | 27/40 | 11010 | 3/0 |
| reference-default | hybrid | 9/18 | 24/40 | 11266 | 3/0 |
| reference-default | grep | 13/18 | 31/40 | 2489 | 3/0 |
| reference-default | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| reference-default | find --sessions | 0/18 | 6/39 | 14266 | 0/0 |
| reference-default | find --sessions --here | 0/18 | 6/39 | 14302 | 0/0 |
| candidate-default | line | 6/18 | 17/40 | 4901 | 3/0 |
| candidate-default | passage | 10/18 | 27/40 | 11007 | 3/0 |
| candidate-default | hybrid | 9/18 | 24/40 | 11263 | 3/0 |
| candidate-default | grep | 13/18 | 31/40 | 2489 | 3/0 |
| candidate-default | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| candidate-default | find --sessions | 7/18 | 18/39 | 15080 | 0/0 |
| candidate-default | find --sessions --here | 7/18 | 18/39 | 15116 | 0/0 |
| candidate-hybrid | line | 6/18 | 17/40 | 4901 | 3/0 |
| candidate-hybrid | passage | 10/18 | 27/40 | 11007 | 3/0 |
| candidate-hybrid | hybrid | 9/18 | 24/40 | 11263 | 3/0 |
| candidate-hybrid | grep | 13/18 | 31/40 | 2489 | 3/0 |
| candidate-hybrid | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| candidate-hybrid | find --sessions | 1/18 | 5/39 | 19235 | 0/0 |
| candidate-hybrid | find --sessions --here | 1/18 | 5/39 | 19271 | 0/0 |
| reference-hybrid | line | 6/18 | 17/40 | 4910 | 3/0 |
| reference-hybrid | passage | 10/18 | 27/40 | 11016 | 3/0 |
| reference-hybrid | hybrid | 9/18 | 24/40 | 11272 | 3/0 |
| reference-hybrid | grep | 13/18 | 31/40 | 2489 | 3/0 |
| reference-hybrid | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| reference-hybrid | find --sessions | 1/18 | 5/39 | 19462 | 0/0 |
| reference-hybrid | find --sessions --here | 1/18 | 5/39 | 19498 | 0/0 |

Les coûts incluent les identifiants aléatoires de chaque laboratoire. Un écart ponctuel de quelques pourcents ne démontre pas à lui seul un gain ; aucune marge statistique de ±3 % n’est établie.
Les durées debug ne constituent pas un benchmark de performance release.
Les catégories peuvent se recouper : ne pas additionner leurs totaux.
