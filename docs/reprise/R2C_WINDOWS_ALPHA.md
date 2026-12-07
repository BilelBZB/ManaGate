# Qualification Windows du lot R2c et enveloppes OJ4

## Décision pour l’alpha

La PR nº 4 reste la consolidation de P3 et de l’adoption, au choix du propriétaire. La route Rust expérimentée sur `f3808a810e9cd90816b4a4f8ec4f11ee01ee50dd` reste hors promotion. Deux formes numériques encore acceptées par Rust donnent un fichier de session différent du contrat JavaScript. Le banc de diagnostic conserve ces entrées, les chronométrages et la branche de Claude sans réécriture.

## Contrats sous Windows x64

| Contrôle | Résultat |
|---|---|
| Hook Claude | 31 cas réussis, dont 12 natifs sans Node sur le PATH et 19 délégués. Le cas Windows supplémentaire exerce un chemin accentué. Les compteurs, les répertoires natifs et les octets du hook sont comparés. |
| Git status court | 10/10 pour le statut de sortie, stdout et stderr. Cinq états de dépôt, chacun avec `-s` et `--short`. La comparaison explicite des deux flux a été rejouée sur `4aa2425`. |
| Sonde numérique Windows étendue | 9/11. L’ancien échec `0.0` passe par délégation. Les lectures avec verrou exclusif et le repli après `EPERM` conservent le registre. |
| Cycle de vie et flux de pipelines | Les deux contrats passent. |
| `full --debug-only` à la tête de Claude | 209 tests Node réussis et 1 ignoré, 43 contrats, 29 fixtures, 25 tests Rust réussis et 1 ignoré. Ce profil exclut les contrats processus. |
| `processes --debug-only` avec la sonde étendue | Reçu en échec sur les deux nombres ci-dessous. Le profil de base avec la sonde historique `0.0` est vert. |

La révision est amorcée avec le même état synthétique. Le premier passage masque Node sur le PATH pour détecter les cas réellement natifs. Le second écrit la référence avec TypeScript. Le fichier Rust garde `1000000000000000.3` ou `562949953421312.3`, tandis que JavaScript produit respectivement `1000000000000000.2` et `562949953421312.2`. Les valeurs correspondent au même nombre binaire pour chaque paire. Le critère de promotion porte sur les octets. La suite recommandée est une délégation conservatrice pour les décimales dont la forme canonique n’est pas garantie, à vérifier sur les mêmes deux entrées.

Le correctif de Claude pour `0.0`, `1.50`, `5E-1`, `0.0000001`, `1e21` et l’entier 2⁵³+1 fonctionne. Les tests ajoutent deux décimales supplémentaires, le seuil `0.000001` et deux autres écritures non canoniques. Les mesures conservent la version corrigée des répertoires ASCII/Unicode du banc Windows. Une première exécution de l’adaptation du banc avait échoué à l’initialisation du répertoire synthétique ; ce reçu est conservé.

## Tableau hot-path-profile du candidat Claude

Node 22.21.1, Rust debug. Quinze processus frais par parcours après deux passages de préparation. Tous les nombres sont des mesures locales. Min et max décrivent la dispersion de ces quinze passages. Les colonnes de phases indiquent les **horodatages cumulatifs** depuis l’entrée du lanceur en microsecondes. Les autres colonnes sont en millisecondes.

| Parcours | Min | p50 | Max | Hors processus | Interne | Phases cumulées en µs |
|---|---:|---:|---:|---:|---:|---|
| Node vide | 187,7 | 204,5 | 260,4 | — | — | — |
| Node et CLI, aide (sortie 2) | 250,8 | 277,7 | 306,4 | — | — | — |
| Git status direct | 250,1 | 269,6 | 286,8 | — | — | — |
| Git status, route Rust | 422,2 | 442,4 | 464,6 | 169,2 | 271,182 | scope 1092, capture 271136, output 271168 |
| Git status, route TS | 623,6 | 647,1 | 696,8 | — | — | — |
| Git status -s direct | 248,9 | 265,9 | 333,8 | — | — | — |
| Git status -s, route Rust | 389,5 | 441,0 | 502,7 | 167,2 | 272,375 | scope 980, capture 272322, output 272358 |
| Git status -s, route TS | 417,9 | 441,2 | 471,0 | — | — | — |
| Git status -sb par Node via lanceur | 506,9 | 552,7 | 634,4 | 552,4* | 0,345 | délégation avant Node |
| Hook, autre dossier | 152,1 | 166,1 | 184,5 | 165,3 | 0,773 | stdin 234, parse 344, output 720 |
| Hook court, route Rust | 157,5 | 168,9 | 179,9 | 162,8 | 5,307 | stdin 252, parse 360, workspace 624, lock 2104, write 4912, unlock 5257, output 5296 |
| Hook court, route TS | 294,3 | 317,2 | 356,8 | — | — | — |

\* Pour la délégation `-sb`, le lanceur émet sa ligne avant de lancer Node. « Hors processus » inclut alors l’exécution du délégué. Les médianes de colonnes ne s’additionnent pas exactement.

Sur le hook court, l’intervalle interne du verrou jusqu’à la fin de l’écriture représente environ 2,8 ms. Le reste du temps vient principalement de la création, du chargement et de la sortie du processus. L’effet éventuel de l’antivirus n’a pas été isolé. Le prochain comparatif de release attend le seuil disque de 25 Gio.

À arguments identiques, `git status -s` donne 441,0 ms en Rust et 441,2 ms en TS sur le profil tracé. Le contrôle distinct sans trace a donné 436,9 et 479,0 ms, avec des intervalles qui se recouvrent. L’ancien lanceur déléguait ces arguments et avait été mesuré à 585,0 ms sur une autre série. Le gain de routage par rapport à cette série historique ne permet pas de promettre le même gain face à la CLI TS appelée directement. La parité du format est démontrée sur les cinq états du banc.

### Ventilation de la capture

La capture occupait environ 270 ms, ce qui a justifié des marques internes à la bibliothèque. Le même lanceur conserve un traceur unique, activé par `MANA_NATIVE_TRACE=1`. Les workers de bibliothèque ne démarrent pas le traceur. Les marques transportent uniquement des noms de phase et des temps.

| Deuxième profil (ms) | Git status | Git status -s |
|---|---:|---:|
| Mur p50 / hors processus | 443,5 / 169,6 | 474,7 / 183,2 |
| Lancement de l’enfant, écart des médianes | 77,2 | 79,6 |
| Attente et drainage des deux flux, écart des médianes | 191,7 | 206,5 |
| Réduction, écart des médianes | 0,022 | 0,025 |
| Comparaison BPE / écriture de preuve sélective | Aucun appel sur cette entrée | Aucun appel sur cette entrée |

Dans cette seconde série, une exécution de `git status -s` natif atteint 5 061,7 ms. Les résultats incluent cet échantillon. La réduction occupe moins de 0,03 ms sur ces entrées. Le prochain travail de performance utile est de mesurer le coût de lancement sur le binaire release et la fréquence réelle des hooks longs. [Agrégats et phases des deux séries](../../benchmarks/reports/r2c-final-windows.json)

### Fréquence des hooks et route Build

Le stockage de sessions Mana résolu pour le propriétaire comporte deux répertoires de session, sans fichier `state.json` au relevé. Le total de `hookCounts` disponible dans ce stockage est **0 pour toutes les raisons** (aucune clé observée, aucun registre illisible). Les homes temporaires des bancs ne sont pas inclus. Aucun historique de client ni contenu de session n'entre dans ce décompte. La fréquence en conditions réelles reste inconnue.

`native/src/main.rs` délègue `Route::Build` sous Windows. `capture.rs` refuse explicitement les shims de développement Windows. Le chemin TS gère les lanceurs `.cmd`, notamment npm. Une réactivation requerrait un contrat avec les shims npm, tsc et ng réellement installés, les chemins avec espaces, les arguments littéraux, le code de sortie, les flux, l’interruption de l’arbre de processus et la vérification d’exécution unique. Cette route conserve sa délégation.

## OJ4 — Format moins coûteux, sélection identique

`mana skills select <skill> --multi --compact "<objectif>"` transmet un en-tête JSON versionné `mana.skill.v1`, suivi des passages en texte original. Les index de lignes, les titres et leurs parents, l’empreinte du document, les contraintes séparées et la commande de lecture intégrale restent disponibles. Les longueurs des passages sont exprimées en octets UTF-8. Les appels existants conservent leur sortie JSON.

| Régression de format, coûts locaux o200k_base | JSON multi-sections | Format compact |
|---|---:|---:|
| Anciennes dix demandes, sélection directe | 2 240 | 2 110 |
| Anciennes dix demandes, rappels compris | 3 195 | 3 065 |
| Dix demandes multi-sections, sélection directe | 5 490 | 4 903 |
| Dix demandes multi-sections, rappels compris | 6 445 | 5 858 |
| Restitution intégrale Java, référence directe à 955 tokens | 1 212 | 1 053 |
| Restitution intégrale SQL, référence directe à 1 046 tokens | 1 245 | 1 139 |

Les vingt réponses sont reconstruites à l’identique par un lecteur indépendant, coordonnées, titres et empreinte compris. Trois formes ont aussi été comparées à travers la CLI : document entier, sections et abstention. Sur le corpus multi-sections, 22/23 faits critiques sont visibles d’emblée et 23/23 après le même rappel intégral simulé. Les deux abstentions restent identiques. La comparaison inclut la commande et son argument de format. Il s’agit d’un contrôle de non-régression sur corpus ouverts. La prochaine qualification du classement exigera un troisième corpus préalablement figé. [Résultats par question](../../benchmarks/reports/oj4-envelope-regression.json)

## Recette et reproduction

- R1.1 attend la confiance du dossier dans Codex et l’approbation du MCP de projet dans Claude Code. Les deux activations sont installées ; les compteurs d’appel demandé, spontané déclaré et réussi sont tous à zéro. Le guide est disponible. La recette attend un usage en session normale.
- Pour OJ4, après compilation locale, lancer `node benchmarks/skill-envelope-cost.mjs`, puis `node scripts/validate.mjs full --debug-only`.
- Pour reproduire les constats Rust, utiliser la branche de diagnostic `codex/r2c-windows-final` et le target partagé. Commandes : `node scripts/validate.mjs processes --debug-only`, `node benchmarks/native/hot-path-profile.mjs <mana.exe debug> 15 --trace`, `node benchmarks/native/hook-windows.mjs <mana.exe debug>`. Le test numérique doit reproduire les deux échecs avec le code de Claude.
- La proposition de récupération, les témoins SHA-256 et les numéros de chaque chemin restent sur le poste, sous `.mana-validation/RECUPERATION_R2C_NUMEROTEE.md`. Aucun fichier existant du propriétaire n’a été supprimé ni compressé.
