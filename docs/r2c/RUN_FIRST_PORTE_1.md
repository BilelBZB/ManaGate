# Mana Gate RUN-FIRST · Porte 1

**INCONCLUANT pour les deux clients. Je recommande de suspendre la V1.** Sur la seule session qui fournit des sorties shell, le gain net mesurable sous hypothèse de flux fusionné est de **0,78 %**. Même en incluant les sorties sans code de retour, il atteint **6,14 %** avec restitution des lignes critiques, loin des **15 %** requis. Aucune commande Claude Code ne permet de juger ce client. Un chiffre global identique à Codex ne constitue donc pas une seconde observation.

Le tableau donne d’abord le scénario à code de retour connu, puis le scénario élargi entre parenthèses. Celui-ci suppose une réussite pour les 144 sorties sans statut. Les deux conservent le même dénominateur, y compris les résultats non traités. Les coûts sont en tokens locaux.

| Indicateur | Claude Code | Codex | Total |
|---|---:|---:|---:|
| Sessions analysées, dont avec sorties shell retenues | 2 dont 0 | 22 dont 1 | 24 dont 1 |
| Commandes shell repérées, puis observations textuelles | 0 | 362 / 363 | 362 / 363 |
| Tokens bruts, enveloppes incluses | 0 | 361 627 | 361 627 |
| Interceptions historiques prouvées | Sans objet | 0 prouvée | 0 prouvée |
| Couverture actuelle simulée du hook Claude | Non mesurable | 0 % | 0 % des sorties observées |
| Couverture potentielle en commandes | Non mesurable | 30 · 8,29 % (174 · 48,07 %) | 30 · 8,29 % (174 · 48,07 %) |
| Volume couvert | — | 20 799 · 5,75 % (188 138 · 52,03 %) | 20 799 · 5,75 % (188 138 · 52,03 %) |
| Tokens délivrés par Mana, avant relecture | — | 357 071 (291 404) | 357 071 (291 404) |
| Réduction initiale Mana | — | 1,26 % (19,42 %) | 1,26 % (19,42 %) |
| Instruction + requêtes + réponses | — | 18 + 46 + 1 668 (18 + 754 + 47 252) | 18 + 46 + 1 668 (18 + 754 + 47 252) |
| Relectures critiques réelles | — | 3 (51) | 3 (51) |
| Coût complet Mana | — | 358 803 (339 428) | 358 803 (339 428) |
| **Économie nette Mana** | **Inconnue** | **2 824 · 0,78 % (22 199 · 6,14 %)** | **2 824 · 0,78 % (22 199 · 6,14 %)** |
| Économie brute et nette RTK sans récupération | — | 452 · 0,12 % (12 225 · 3,38 %) | 452 · 0,12 % (12 225 · 3,38 %) |
| Faits critiques livrés directement par Mana sur les captures traitées | — | 114/123 (949/1 179) | 114/123 (949/1 179) |
| Faits critiques récupérés exactement par Mana | — | 9/9 (230/230) | 9/9 (230/230) |
| Faits critiques perdus, Mana / RTK pipe | — | 0 / 8 (0 / 175) | 0 / 8 (0 / 175) |
| Latence Mana p50 / p95 en ms | — | 373 / 459 (339 / 438) | 373 / 459 (339 / 438) |
| Latence RTK p50 / p95 en ms | — | 326 / 378 (285 / 365) | 326 / 378 (285 / 365) |
| Latence de relecture Mana p50 / p95 en ms | — | 338 / 341 (282 / 373) | 338 / 341 (282 / 373) |

## Limites qui déterminent la décision

- **Échantillon.** Fenêtre du 9 au 13 décembre 2026 inclus, heure de Paris, arrêtée le 13 en cours de journée. Sélection avant mesure de toutes les archives locales stables attribuables au dépôt et à ses worktrees, sans seuil de taille ni sélection par outil. Une session active et un fichier récent écartés. Les 27 fichiers Codex retenus représentent 22 identités. Six fichiers reprennent la même session source. Déduplication de 281 appels répétés par identifiant. Les sorties retenues datent des 10, 11 et 12. Les deux sessions Claude ne contiennent aucun Bash. Les archives absentes de ce poste et la fin de journée sont inconnues.
- **Unité de compte.** Les 362 appels repérés statiquement incluent les fonctions auxiliaires d’exécution reconnues. Le nombre exact de processus lancés par du code dynamique est inconnu. Les 363 observations incluent neuf suivis sans nouveau lancement et des groupes de plusieurs commandes. Les réponses différées sont rattachées par identifiant de cellule. Hors corpus, 66 cellules écartées par le filtre de périmètre, 6 sensibles, 10 mixtes, 78 autres, 1 sans réponse. Trois attentes sans origine reconnue avant déduplication. Aucun bloc non textuel dans le corpus retenu.
- **Couverture.** Hors scénario élargi, 188 appels repérés et 173 489 tokens restent inchangés. Ils correspondent à 124 observations sans association univoque, 42 partielles ou altérées au décodage, 21 suivis ou groupes avec suivi et 2 troncatures explicites. Le scénario principal laisse aussi intacts les 167 339 tokens sans statut. Un marqueur historique sans reçu concordant dans le magasin local ne prouve aucune interception. La couverture historique réelle reste inconnue. Le hook Bash ne couvre aucune sortie Codex. Aucun test de routage réel.
- **Fidélité du banc.** Rust `79cb937d9c4367a82b5e46ff01a77da87d8c8cdc`, SHA-256 `3c9ad9e5590c9b57bf62da39db9bca42c2a157456e8fa17549014a765a261a5b`. Sur dix fixtures contrôlées, `run` et `observe -` concordent sur statut, sorties après normalisation des seuls identifiants de preuve et première ligne relue. Les cas couvrent UTF-8, sorties courtes et longues, erreur, flux mixtes, Git, recherche et PowerShell composé. Les captures historiques sont déjà décodées et sans séparation fiable de stderr. On les traite comme un flux stdout unique, huit statuts non nuls inclus. Aucune prétention de reproduire les octets, les durées, le répertoire ou les flux d’origine. Aucune commande historique réexécutée.
- **Coût et incertitude.** Comptage local `o200k_base` des blocs visibles joints par saut de ligne, 346 931 tokens de corps et 14 696 de différence de cadrage, échappement compris. Les références émises sont déjà dans la livraison. On soustrait ensuite une instruction hypothétique par session, les commandes de relecture et leurs réponses JSON complètes. Le besoin de relecture et les positions sont fournis par un oracle, sans coût de découverte. Le manifeste privé et les empreintes des captures ont été figés avant le rejeu. Les temps incluent le lancement local de chaque processus, hors commande d’origine. Ni quota, ni facture, ni temps d’un client intégré ne sont mesurés. Simuler un échec au lieu d’un succès aux 144 statuts inconnus donne 6,17 % nets. Ces deux hypothèses ne bornent pas le potentiel sur les données manquantes.
- **Faits.** Union des lignes critiques de `scoreFacts` et d’une sélection indépendante avant mesure, première, médiane et dernière occurrence par classe d’erreurs, bilans de tests, fichiers et lignes, identifiants et avertissements. Le critère historique par sous-chaîne donne 122 omissions et 8,47 % nets dans le scénario élargi. Le contrôle complémentaire exige la ligne entière et ajoute 108 cas ambigus. Les 230 lignes ont été retrouvées à leur position sur la preuve désignée, en comptant les relectures supplémentaires. Sur les 89 sorties longues traitées, 129 des 178 lignes neutres de milieu et de fin sont visibles directement, 157 après ces relectures et 178 après 21 consultations de contrôle supplémentaires. Les imputer aussi coûte 1 858 tokens et ramène le gain à 5,62 %. La fidélité du reste du contenu demeure indéterminée.
- **RTK.** Version 0.49.0, exécutable identique à celui de l’archive Windows vérifiée contre l’empreinte épinglée. Même entrée, même comptage. Le comparateur existant sélectionne `pipe` automatique sur les 174 captures. Les commandes PowerShell sont conservées entières, sans attribuer à un filtre spécialisé le résultat d’un sous-processus. RTK livre 361 175 tokens (349 402 en élargi) et ne fournit aucune référence de récupération pour les omissions de ce parcours sans archivage. Le net à fidélité égale reste inconnu. L’hypothèse d’une copie externe avec renvoi complet des 16 résultats touchés selon le critère par sous-chaîne coûterait 15 515 tokens, soit −0,91 % nets. Ce coût hypothétique n’est pas une relecture RTK. Le traitement par tube est plus simple et plus rapide, avec une fidélité moindre ici.

## Où se fait le gain

Les chiffres indiquent les appels repérés et les tokens bruts, puis le solde élargi après relectures, avant les 18 tokens d’instruction commune. La famille décrit la tâche identifiable dans la commande. Sur 174 entrées, 173 passent par la représentation PowerShell entière et une par Git directement.

- Lectures de fichiers et inventaires, 79 / 123 430, **+14 604**. Commandes composées, 75 / 61 111, **+3 951**. Git, 9 / 25 271, **+2 674**.
- Node, 21 / 14 092, **+521**. Tests et compilations, 7 / 3 318, **+450**. Diagnostics, 4 / 7 147, **+48**.
- Recherche, 7 / 6 060, **−31**. Au total, 44 des 174 traitements coûtent plus qu’ils ne rapportent, dont 25 lectures. Les 160 appels de famille indéterminée et leurs suivis représentent 121 198 tokens sans gain imputé.

**Décision proposée à Bilel.** Le seuil économique échoue sur Codex dans les scénarios mesurés. L’avantage de Mana sur la récupération est réel dans cet échantillon, mais le coût de restitution efface l’essentiel du gain initial. L’absence de données Claude et la concentration sur une session interdisent de généraliser. Ne pas engager l’étape 2 sur cette base.
