# Retrieval GPT v3 — résultats de mesure

Statut : measurements-completed. Ce statut ne clôture pas R2b.

| Passage | Mode | Complètes | Éléments | Tokens cumulés | Erreurs techniques/relecture |
|---|---|---:|---:|---:|---:|
| reference-default | line | 9/18 | 32/47 | 11489 | 0/0 |
| reference-default | passage | 15/18 | 42/47 | 23022 | 0/0 |
| reference-default | hybrid | 15/18 | 42/47 | 23237 | 0/0 |
| reference-default | grep | 17/18 | 46/47 | 4523 | 0/0 |
| reference-default | find (session) | 0/18 | 0/52 | 324 | 0/0 |
| reference-default | find --sessions | 3/18 | 24/52 | 17255 | 0/0 |
| reference-default | find --sessions --here | 3/18 | 24/52 | 17291 | 0/0 |
| candidate-default | line | 9/18 | 32/47 | 11489 | 0/0 |
| candidate-default | passage | 15/18 | 42/47 | 23022 | 0/0 |
| candidate-default | hybrid | 15/18 | 42/47 | 23237 | 0/0 |
| candidate-default | grep | 17/18 | 46/47 | 4523 | 0/0 |
| candidate-default | find (session) | 0/18 | 0/52 | 324 | 0/0 |
| candidate-default | find --sessions | 13/18 | 39/52 | 31499 | 0/0 |
| candidate-default | find --sessions --here | 13/18 | 39/52 | 31535 | 0/0 |
| candidate-hybrid | line | 9/18 | 32/47 | 11483 | 0/0 |
| candidate-hybrid | passage | 15/18 | 42/47 | 23016 | 0/0 |
| candidate-hybrid | hybrid | 15/18 | 42/47 | 23231 | 0/0 |
| candidate-hybrid | grep | 17/18 | 46/47 | 4523 | 0/0 |
| candidate-hybrid | find (session) | 0/18 | 0/52 | 324 | 0/0 |
| candidate-hybrid | find --sessions | 7/18 | 24/52 | 26982 | 0/0 |
| candidate-hybrid | find --sessions --here | 7/18 | 24/52 | 27018 | 0/0 |
| reference-hybrid | line | 9/18 | 32/47 | 11474 | 0/0 |
| reference-hybrid | passage | 15/18 | 42/47 | 23007 | 0/0 |
| reference-hybrid | hybrid | 15/18 | 42/47 | 23222 | 0/0 |
| reference-hybrid | grep | 17/18 | 46/47 | 4523 | 0/0 |
| reference-hybrid | find (session) | 0/18 | 0/52 | 324 | 0/0 |
| reference-hybrid | find --sessions | 7/18 | 24/52 | 26968 | 0/0 |
| reference-hybrid | find --sessions --here | 7/18 | 24/52 | 27004 | 0/0 |

Le témoin find(session) part d’une session vide : son absence de résultat est attendue.
Grep reçoit des termes figés par l’annotateur : c’est un témoin assisté.
Les catégories se recoupent, ne pas sommer leurs totaux.
Les coûts incluent les identifiants variables : ±3 % n’est pas un intervalle statistique établi.
Aucun résultat fournisseur, aucune mesure de latence release. Les cinq limites connues restent consignées.
