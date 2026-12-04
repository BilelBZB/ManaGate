# Revue P1 — attribution des rappels et intégrité des preuves

Base Windows x64 `32d924197290b1568959d96e052859245521002d`. Les tests fonctionnels et le seuil expérimental E3 ont deux verdicts distincts. **Le rappel complet régresse sur les deux surfaces.** Le rappel ciblé restitue les vingt faits et dépasse 25 % d’économie.

## Reproductions et corrections

| Contrôle | Sur la base publiée | Comportement vérifié après correction |
|---|---|---|
| Propriétaire du rappel | Lire A après une livraison B repliée débitait le moteur de A. | La CLI et le serveur MCP stdio débitent B pour une plage de A couverte par son contrat. Après deux rappels coûteux, la livraison comparable suivante passe de `spans` à `full`. |
| Recherche | `context find` perdait les identifiants. `context search` pouvait débiter la représentation consultée. | Le journal inscrit les IDs des résultats effectivement retournés dans `candidates`. L’arbitre laisse le coût de recherche non attribué. |
| Indication de rappel | Le texte contenait littéralement `<id>`. | Pour un segment, la suggestion exécutable est `mana result show ID PREMIÈRE-DERNIÈRE`. Ses bornes inclusives comptent les lignes canoniques à partir de 1. Pour plusieurs segments, une commande par ID distinct restitue chaque cible complète. La transformation Headroom par défaut conserve ses marqueurs et sa parité. |
| Intégrité | Un ajout dans stdout était lisible à travers les interfaces RAW alors que le reçu réduit restait intact. | Le rappel vérifie l’empreinte des deux flux. Une lecture endommagée signale une erreur avant restitution. La plage canonique correspond au segment du contrat. Le texte réduit valide reste consultable après une altération du RAW. |
| Collecteur Maven de repli | 4 097 rapports acceptés à l’inventaire, deux projections dépassant ensemble 8 Mio acceptées, XML contenant un octet UTF-8 invalide admis. | L’inventaire en dépassement et la projection cumulée en dépassement ne certifient aucune suite. Le XML non décodable est inutilisable. Le test sans worker exerce aussi XML malformé, fichier de plus de 16 Mio, profondeur et jonction Windows. Le vrai lien symbolique de fichier exige un privilège Windows distinct. |

Le journal garde l’ID demandé dans `resultId`, l’observation responsable dans `chargedTo` et le moteur dans `attribution`. Un propriétaire de segment doit être présenté, vivant et de la même session, du même consommateur et de la même génération. Un rappel complet couvre tous les segments de la cible. Un rappel partiel doit intersecter une plage démontrable. Une recherche, un reçu expiré, une attribution indécidable ou plusieurs propriétaires possibles laissent le coût dans les métriques globales. La politique de projet passe à `engine1.policy3.span1` pour séparer les anciens débits de l’apprentissage corrigé.

Les coordonnées RAW et canoniques peuvent différer à cause des en-têtes ou des sélections du reducer. Le rapprochement vérifie l’alignement des lignes ou leur unicité dans les deux textes. Le ledger conserve jusqu’à 512 propriétaires de segments encore vivants sortis des 128 observations ordinaires. En cas de dépassement ou d’incertitude sur un ancien ledger, les coûts concernés restent globaux jusqu’à expiration. Ce registre sert à la comptabilité. Une compaction invalide les hypothèses de présentation. Les autorisations MCP sont inchangées.

## E3, un rejeu local

Un passage du banc mécanisme et une invocation du banc oracle à cinq répétitions par scénario et par surface, soit trente séquences. Comptage o200k_base, sans fournisseur. Pourcentages de **variation de consommation** face à la même séquence Git native. Une hausse est signalée par le signe +.

| Mesure | CLI | MCP |
|---|---:|---:|
| Livraison seule, scénario sans rappel, hors requêtes et schéma | −46,09 % | −46,21 % |
| A · sans rappel, requêtes et schéma inclus | −45,62 % | −39,93 % |
| B · rappel ciblé, requêtes, schéma et réponses inclus | −42,62 % | −37,02 % |
| C · rappel complet, périmètre historique | **+2,90 %** | **+7,68 %** |
| C · rappel complet, requêtes également incluses | **+3,32 %** | **+9,07 %** |
| Référence historique demandée pour C | −9,10 % | −4,40 % |

Le mécanisme Headroom seul transmet 3 362 tokens sur 7 409 (−54,6 %). Avec la règle diagnostique du banc de mécanisme, le total est de 3 374 (−54,5 %). Le marqueur exécutable a été comparé au littéral historique sur exactement les mêmes sorties, identifiants compris. En scénario A, la médiane des trois indications représente **24 tokens additionnels en CLI (0,55 % de la livraison)** et **20 en MCP (0,46 %)**.

Les scénarios B et C restituent **20/20**. A en restitue **10/20** dans chacune des dix séquences CLI/MCP. L’oracle compte chaque observation séparément. Les faits absents sont les chemins `component-17.txt`, `component-103.txt`, `component-186.txt` à l’observation 2, les statistiques de ces trois fichiers (deux lignes changées, une insertion et une suppression) et le total `200 files changed, 200 insertions(+), 200 deletions(-)` à l’observation 4, puis les mêmes trois chemins à l’observation 6. Aucun de ces dix faits n’est un diagnostic critique.

En scénario C, deux livraisons comportent une indication de rappel, contre trois en A et en B. Sur la première paire C, les réponses de rappel complet coûtent exactement autant qu’à la base (2 965 CLI, 2 963 MCP). La livraison passe de 4 311 à 5 309 tokens en CLI et de 4 303 à 5 299 en MCP. Ce résultat est cohérent avec la perte de priorité de `spans` après débit des rappels. Le banc compte une seule lecture complète par ID distinct. Son assertion historique CLI échoue et les résultats enregistrés montrent également l’échec du seuil MCP. Le scénario C MCP résout les preuves complètes par la CLI. Adoption réelle par un agent et consommation fournisseur non mesurées.

## Spring, reprise des cinq paires déjà qualifiées

| Paire | Témoin | Mana | Ratio |
|---|---:|---:|---:|
| 1 | 1 873 | 231 | 0,123332 |
| 2 | 1 825 | 231 | 0,126575 |
| 3 | 1 825 | 234 | 0,128219 |
| 4 | 1 825 | 231 | 0,126575 |
| 5 | 1 825 | 230 | 0,126027 |

Médiane **0,126575**, arrondie à **0,1266**. Étendue **0,004888**, écart-type d’échantillon **0,001775**. La cible 0,1257 est inférieure à la médiane de 0,000875. À corps constant, remplacer uniquement les cinq identifiants réels par le même identifiant de contrôle donne 227 tokens pour chaque sortie. Les résultats publiés utilisent les vrais identifiants récupérables. Aucun nouveau banc Spring ni ajustement du reducer pour ce seuil.

Les données de clôture se trouvent dans `.mana-validation/P1-cloture/`, notamment `mechanism.json`, `oracle.json`, `oracle.err` et les reproductions avant/après. Les cinq paires Spring et le contrôle BPE se trouvent dans `.mana-validation/P1-L4b/stock.json` et `stock-id-sensitivity.json`. Le collecteur Rust et les binaires natifs n’ont pas changé.
