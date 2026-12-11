# Retrieval GPT v2 — synthèse automatique du complément (adaptateur corrigé)

Aucun seuil de qualification ajouté après lecture. Ces scores ne ferment pas tout R2b.
Le témoin `find (session)` part d’une session vide : son absence de réponse est attendue.

| Passage | Mode | Complètes | Éléments | Tokens cumulés | Erreurs techniques/relecture |
|---|---|---:|---:|---:|---:|
| reference-default | line | 6/18 | 17/40 | 6386 | 0/0 |
| reference-default | passage | 10/18 | 28/40 | 13883 | 0/0 |
| reference-default | hybrid | 9/18 | 25/40 | 14139 | 0/0 |
| reference-default | grep | 15/18 | 36/40 | 2680 | 0/0 |
| reference-default | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| reference-default | find --sessions | 0/18 | 8/39 | 13912 | 0/0 |
| reference-default | find --sessions --here | 0/18 | 8/39 | 13948 | 0/0 |
| candidate-default | line | 6/18 | 17/40 | 6368 | 0/0 |
| candidate-default | passage | 10/18 | 28/40 | 13865 | 0/0 |
| candidate-default | hybrid | 9/18 | 25/40 | 14121 | 0/0 |
| candidate-default | grep | 15/18 | 36/40 | 2680 | 0/0 |
| candidate-default | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| candidate-default | find --sessions | 8/18 | 24/39 | 14671 | 0/0 |
| candidate-default | find --sessions --here | 8/18 | 24/39 | 14707 | 0/0 |
| candidate-hybrid | line | 6/18 | 17/40 | 6383 | 0/0 |
| candidate-hybrid | passage | 10/18 | 28/40 | 13880 | 0/0 |
| candidate-hybrid | hybrid | 9/18 | 25/40 | 14136 | 0/0 |
| candidate-hybrid | grep | 15/18 | 36/40 | 2680 | 0/0 |
| candidate-hybrid | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| candidate-hybrid | find --sessions | 1/18 | 6/39 | 19286 | 0/0 |
| candidate-hybrid | find --sessions --here | 1/18 | 6/39 | 19322 | 0/0 |
| reference-hybrid | line | 6/18 | 17/40 | 6383 | 0/0 |
| reference-hybrid | passage | 10/18 | 28/40 | 13880 | 0/0 |
| reference-hybrid | hybrid | 9/18 | 25/40 | 14136 | 0/0 |
| reference-hybrid | grep | 15/18 | 36/40 | 2680 | 0/0 |
| reference-hybrid | find (session) | 0/18 | 0/39 | 324 | 0/0 |
| reference-hybrid | find --sessions | 1/18 | 6/39 | 19548 | 0/0 |
| reference-hybrid | find --sessions --here | 1/18 | 6/39 | 19584 | 0/0 |

Les coûts incluent les identifiants aléatoires de chaque laboratoire. Un écart ponctuel de quelques pourcents ne démontre pas à lui seul un gain ; aucune marge statistique de ±3 % n’est établie.
Les durées debug ne constituent pas un benchmark de performance release.
Les catégories peuvent se recouper : ne pas additionner leurs totaux.
