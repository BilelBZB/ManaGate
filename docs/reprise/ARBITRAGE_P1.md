# Arbitrage final P1 sur Windows x64

Branche de revue `codex/finalisation-p1`. Le premier envoi publie `f93a6ab81357cbfb9c6017d1115ebb1adead402d`. Son profil complet précédent a échoué sur le p95 chaud de SessionStart (163 ms pour un plafond de 150 ms). Le banc E3 de ce commit a mesuré **+2,899092 % en CLI et +7,676994 % en MCP** en rappel complet historique, contre les références −9,1 % et −4,4 %. Requêtes comprises, les hausses étaient de **3,317242 %** et **9,072905 %**. Le rappel ciblé économisait respectivement **42,616660 %** et **37,021909 %**.

## Cause et correction

À froid, les observations 1 et 3 affichent en entier deux inventaires Git. Les observations 2 et 4 les replient. En scénario C le client rappelle complètement chacune de ces deux cibles. À la sixième observation, le client dispose déjà du premier rappel. Sur la base, le coût des rappels précédents place à nouveau la livraison complète devant le marqueur. Les cinq paires CLI et MCP reproduisent cette retransmission. Le contrôle à politique fixe garde le marqueur.

La lecture complète de la représentation canonique enregistre maintenant son empreinte sur l’observation présentée après vérification des octets. L’arbitre conserve les coûts historiques de projet. Il ne leur applique un coût marginal de récupération nul que si **toutes** les dépendances du candidat ont été rappelées complètement par le même consommateur, dans la même session et la même génération, avec des preuves vivantes et des empreintes concordantes. Le coût d’enveloppe reste inclus. La révision du ledger provoque une nouvelle sélection si un rappel concurrent a changé cet état. Les lectures ciblées continuent à débiter leur propriétaire et peuvent faire préférer `full`. Un échec de mémorisation conserve la politique prudente.

Le marqueur, le contrat versionné, les permissions MCP et le mécanisme de pliage Headroom restent ceux du jalon précédent. La politique de projet conserve son format puisque les observations historiques enregistrent toujours les mêmes coûts effectifs. Un registre de projet entraîné ne certifie jamais qu’un autre agent a reçu une preuve.

## Mesures E3

Variation médiane de consommation en pourcentage face à Git, sur cinq répétitions dans chaque case. Les colonnes A, B et C incluent commandes, rappels et schéma. La dernière colonne C reprend exactement l’assiette du seuil historique, avec livraison, schéma et réponses de rappel. Aucune mesure fournisseur.

| Version | Surface | Politique | A sans rappel | B ciblé | C complet | C historique |
|---|---|---|---:|---:|---:|---:|
| Avant | CLI | Fixe | −45,71 | −42,41 | −8,66 | −9,17 |
| Avant | CLI | Froide | −45,61 | −42,53 | +3,34 | +2,91 |
| Avant | CLI | Entraînée | −45,64 | −42,57 | +1,97 | +1,75 |
| Avant | MCP | Fixe | −39,87 | −36,95 | −3,13 | −4,58 |
| Avant | MCP | Froide | −39,88 | −36,90 | +9,05 | +7,65 |
| Avant | MCP | Entraînée | −39,88 | −37,00 | +8,42 | +7,12 |
| Après | CLI | Fixe | −45,71 | −42,55 | −8,85 | −9,32 |
| Après | CLI | Froide | −45,66 | −42,49 | −8,76 | −9,24 |
| Après | CLI | Entraînée | −45,70 | −42,51 | **−9,44** | **−9,83** |
| Après | MCP | Fixe | −39,93 | −37,06 | −3,07 | −4,53 |
| Après | MCP | Froide | −39,96 | −36,96 | −3,09 | −4,55 |
| Après | MCP | Entraînée | −39,89 | −36,97 | **−3,02** | **−4,48** |

Chaque essai entraîné utilise le registre alimenté par le passage froid immédiatement précédent, puis ouvre une **nouvelle conversation** et un nouveau cache de rappels. Le contrôle fixe enregistre les coûts observés dans un registre indépendant. Aucun des groupes d’E3 n’atteint sa huitième décision dans ces deux passages. L’exploration est donc fausse sur ce corpus. Son déclenchement déterministe est testé séparément. Le statut Git protégé n’a aucun coût arbitré.

**Qualité.** B et C restituent 20/20 faits dans toutes les répétitions. A restitue 10/20. Les trois chemins `component-17.txt`, `component-103.txt`, `component-186.txt` manquent aux observations 2 et 6. À l’observation 4, leurs trois statistiques et le total des 200 fichiers manquent. L’oracle Git ne contient aucun diagnostic critique. La preuve de protection des diagnostics relève des tests métier. L’adoption par un agent reste à mesurer.

**Coût transitoire.** En C froid, le cumul avec requêtes reste excédentaire jusqu’à **K = 5** sur les dix essais. Le pic atteint 256 tokens en CLI et 698 en MCP, schéma inclus. La sixième observation clôt chaque essai en économie, de 692 à 720 tokens en CLI et de 238 à 257 en MCP. Cette borne décrit les six commandes du corpus.

**Conservation.** Les 90 essais après correction produisent 265 appels de rappel. Les 82 173 tokens de contenu sont tous attribués une fois, avec 0 non attribué sur ce corpus. Le registre de projet ajoute 1 260 tokens d’enveloppes aux rappels MCP concernés, soit 83 433 tokens. Le passage d’entraînement est soustrait avant de vérifier un registre réutilisé. Un test indépendant couvre aussi un rappel non attribué et compare les deux lectures CLI/MCP à leurs vraies réponses. Chaque demande du banc nomme une dépendance du contrat effectivement livré. Les rappels complets MCP empruntent la CLI, conformément à l’interface autorisée. Un même ID rappelé complètement ne génère plus de nouvelle requête dans cette simulation.

**Arbitrage.** Accepter les médianes observées et conserver l’exploration actuelle. Le gain historique MCP entraîné varie de 4,329974 % à 4,553938 %. Une paire sur cinq manque le seuil de 4,4 % de 0,070026 point, tout en économisant 2,846887 % requêtes incluses. En CLI, le minimum entraîné est 9,754884 %. Les cinq essais entraînés des deux surfaces consomment moins que le témoin. Une politique qui impose systématiquement `full` au groupe empêcherait la réutilisation mesurée à la sixième observation.

## SessionStart

Dix nouveaux processus Node par série et vingt appels chauds après le premier appel d’un autre processus. Les temps de démarrage proviennent du profil du vrai chemin `mana hook claude`. Le temps avant entrée dans le hook comprend le démarrage de Node, les imports et la lecture de l’événement. Les colonnes sont des quantiles de mesures imbriquées.

| P95 en ms | Node bootstrap | Avant entrée dans le hook | Corps à froid | Corps à chaud | Commande entière |
|---|---:|---:|---:|---:|---:|
| Avant, pendant les bancs | 75,36 | 372,13 | 629,80 | 32,49 | 1 175,30 |
| Avant, charge réduite | 49,54 | 266,08 | 437,52 | 25,68 | 904,23 |
| Après | 42,01 | 223,58 | **84,70** | **20,00** | 476,57 |

Avant correction, l’initialisation des tables BPE pour comptabiliser l’injection coûte 374,12 ms au p95 de la deuxième série. Le hook utilise maintenant l’index de rangs o200k exact déjà distribué, avec repli sur le compteur complet en cas d’index indisponible ou de texte hors limites. L’étape indexée coûte 26,07 ms au p95. Le seuil du corps reste 150 ms. Les mesures localisent le dépassement à froid. L’ancienne mesure chaude de 163 ms n’avait aucune décomposition et sa cause précise reste indéterminée. La charge machine a varié entre les séries.

## Preuves et rejeu

Les deux versions utilisent le corpus, l’oracle et les seuils historiques. Les identifiants réels de résultat ont des coûts BPE variables. Les statistiques par paire ci-dessous conservent les coûts non arrondis. Avant correction, l’exécutable de référence reprend la base avec un commutateur de contrôle fixe sans effet sur la politique par défaut. Les exécutables, homes, registres et reçus expérimentaux sont conservés dans le worktree.

- [1 080 décisions, moteurs, coûts estimés, indicateurs d’exploration, cibles et imputations](../../benchmarks/reports/p1-arbitrage/decisions.jsonl)
- [180 mesures complètes et décomposition par paire](../../benchmarks/reports/p1-arbitrage/trials.jsonl)
- [Mesures individuelles de SessionStart](../../benchmarks/reports/p1-arbitrage/session-start.json)
- [Jalon antérieur, oracle et résultats Spring](CLOTURE_P1.md)

Depuis la racine, `node benchmarks/e3-arbitrage.mjs SORTIE cli C 5 dist` enregistre les trois régimes. Les deux surfaces sont `cli` et `mcp`, les scénarios sont `A`, `B` et `C`. Conserver deux répertoires de résultats `before` et `after` sous la même racine pour exécuter `node benchmarks/e3-arbitrage-report.mjs RACINE SORTIE_RAPPORT`. Le vérificateur contrôle la qualité, les gains ciblés, la conservation de la mesure de contenu et les seuils historiques médians entraînés. `node benchmarks/session-start-phases.mjs SORTIE.json` mesure les phases du hook sur un projet local jetable. Les preuves brutes de cette exécution sont sous `.mana-validation/P1-arbitrage/`.
