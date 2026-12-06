# Adoption et rentabilité sur Windows

## Reconnaissance du projet

Le diagnostic lit la déclaration et la vue effective du client du PATH. Dans le projet synthétique, Codex CLI 0.174.0 a signalé un projet non approuvé. Claude Code 2.1.336 a signalé un serveur de projet en attente d’approbation. Les deux installations locales étaient actives. Aucun appel MCP réussi n’a été observé pour ces clients dans ce projet. La désactivation a restauré la fixture. La répétition à blanc H0 utilisait séparément le binaire Codex 0.152.1 et un transport MCP explicite.

Un inventaire d’outils ne prouve aucune utilisation. Le témoin local conserve uniquement le couple projet/client après un appel MCP réussi pour un client identifié. Un retour `unknown` laisse la reconnaissance indéterminée. Les appels CLI explicites ne permettent pas toujours d’identifier leur client. Le profil Claude d’observation ne comporte ni schéma MCP, ni instruction permanente. [Usage quotidien](../usage-quotidien.md)

## Coût du contexte

| Coût local mesuré en o200k_base | Avant | Candidat |
|---|---:|---:|
| Instructions codex-minimal installées dans un fichier vide | 83 | 73 |
| Schémas MCP context, 1 outil | 113 | 109 |
| Schémas MCP developer, 4 outils | 389 | 340 |
| Schémas MCP full, 5 outils | 500 | 447 |
| Sortie Git de la recette d’usage, 31 tokens natifs | 54 | 31 |
| Recherche synthétique, 256 coordonnées, 2 560 tokens natifs | 3 432 | 2 560 |

Les mesures MCP portent sur le tableau JSON du véritable `tools/list`. Un transport MCP garde sa propre enveloppe. Le passthrough CLI restitue les flux expurgés en préservant leur séparation et le code de sortie. L’arbitre peut conserver une représentation plus longue quand elle apporte des preuves structurées absentes des flux natifs.

Le relevé historique de la petite session affichait 1 090 tokens locaux supplémentaires. Le correctif élimine les 23 tokens d’enveloppe Git. À demandes et réponses explicites inchangées, le rappel coûte encore 24 tokens et les consultations de contexte 1 043, soit 1 067 tokens. Le relevé du contexte comprend 76 de graphe, 19 de recherche de skill et 948 de contenu de skill. Une session composée uniquement de la petite commande ou de son observation a un surcoût de contexte nul. Refaire volontairement les lectures conserve leur coût. Le seul compteur `simulation.grossPotential` est une estimation brute avant rappels. La simulation travaille sans connaissance de livraisons antérieures. Le temps local et le stockage des preuves restent à la charge du poste.

Le relevé autorisé de développement comptait 12 756 411 tokens d’entrée, dont 12 587 264 en cache et 169 147 hors cache, et 28 181 en sortie. Le cache représente **98,67 % de l’entrée** et **98,46 % du total** de 12 784 592. Sur C1, il représente **79,46 % de l’entrée**. Le fournisseur ne ventile pas le cache par outil. À titre d’illustration avec un préfixe réutilisé intégralement, raccourcir les cinq schémas de 53 tokens enlève environ 53 tokens d’entrée fraîche lors de leur première exposition et 53 tokens en cache à chaque réutilisation. Une économie de 140 tokens sur le corps d’un diff concerne sa première insertion puis éventuellement les reprises en cache. Ces exemples emploient le BPE local. Le tarif, la facturation par composant, l’économie fournisseur et l’effet sur le quota restent inconnus.

## Seuils de rentabilité

Pour une présentation donnée, le premier gain strict arrive quand le RAW dépasse la somme du corps transmis, de son enveloppe et de ses rappels. Pour imputer un coût permanent à cette opération, ajouter sa part d’instructions et de schémas une seule fois. La longueur seule ne définit pas un seuil universel.

Soixante observations synthétiques à froid ont couvert dix familles, avec 0, 1, 4, 16, 64 ou 256 lignes ou blocs ajoutés à un exemple fixe. Les nombres ci-dessous sont les **premières tailles brutes testées** produisant un gain strict. Chaque rappel utilise la requête CLI effective et la réponse vérifiée pour une ligne, comptées séparément. Les besoins d’un agent sur une mission peuvent demander d’autres lignes ou plusieurs rappels.

| Famille | Sans rappel | Avec un rappel | Maximum exploré |
|---|---:|---:|---:|
| Git diff | 309 | 309 | 8 501 |
| Maven | 215 | 599 | 2 135 |
| PostgreSQL | 2 093 | 2 093 | 2 093 |
| Générique | 1 792 | 1 792 | 1 792 |
| Git status | aucun | aucun | 1 843 |
| Recherche rg | aucun | aucun | 2 560 |
| npm | aucun | aucun | 1 803 |
| TypeScript | aucun | aucun | 1 315 |
| Angular | aucun | aucun | 1 553 |
| Liquibase | aucun | aucun | 2 076 |

Sur le diff de 309 tokens, Mana livre 169 tokens, enveloppe CLI comprise. La requête et la réponse d’un rappel d’une ligne coûtent 41 tokens. Le bénéfice net correspondant est de 99 tokens. Sur le petit échec Maven de 87 tokens, le rendu des preuves coûte 199 tokens avant rappel. La conservation des statuts, causes et preuves reste prioritaire. Une référence économique n’établit pas à elle seule qu’une seule ligne satisferait toute la mission.

Sur le petit dépôt Java synthétique, les deux indexations successives ont pris 1 374 et 1 002 ms côté CLI et livré 19 tokens chacune si leur sortie est lue. La requête exacte du symbole a rendu 76 tokens avec citation en 1 208 ms. Le home isolé occupait 3 030 octets logiques après les deux indexations et une première requête. Ces temps incluent le démarrage du processus.


La première extension du passthrough à tous les grands inventaires a fait échouer 14 contrats de déduplication et d’attribution. Le candidat conserve les inventaires canoniques qualifiés qui servent de base aux pointeurs. La comparaison supplémentaire avec les flux natifs est limitée aux rendus de recherche, npm, TypeScript et Angular. Les 36 tests ciblés d’adoption, de références et de coût sont ensuite passés. La sonde MCP synthétique a vérifié que la découverte des schémas et un appel refusé ne créent aucun témoin. Seul l’appel réussi a créé le témoin du client déclaré. Ce nom de client est une indication du protocole, sans valeur d’attestation d’identité.

## Observation et suite

`mana gain` sépare les tokens effectivement transmis des simulations. L’observation Claude couvre les événements Bash compatibles effectivement reçus. L’observation CLI demande une invocation explicite. Le relevé historique autorisé comportait 223 lectures classées, 81 recherches et sept retours au même fichier. Les sept relevaient du shell natif Codex, zéro était visible par Mana au moment de l’exécution. Aucun gain Loop Guard n’est imputable à ces événements. OJ2 reste en analyse hors ligne, OJ3 attend des traces attribuables et OJ4 à OJ7 restent dans la feuille de route.

Pour reproduire les contrôles avec les dépendances existantes, compiler avec `node node_modules/typescript/bin/tsc -p tsconfig.test.json`, puis exécuter `node --test .tmp-test/tests/adoption-value.test.js`. Les schémas se mesurent avec `node benchmarks/mcp-profiles.mjs` après la compilation produit. Les résultats restent distincts de la campagne fournisseur. [Dossier public C](../../benchmarks/results/p3a-v2/C/metrics.json)
