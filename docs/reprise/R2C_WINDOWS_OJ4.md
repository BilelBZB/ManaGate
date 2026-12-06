# R2c sur Windows et contrôle indépendant OJ4

## Décision de livraison

La branche d’adoption conserve le lanceur de `897b37d`. Le candidat natif améliore la latence et la mémoire du hook court, mais une mise à jour du fichier de session diverge de TypeScript. Le correctif natif attend la parité sur ce cas. L’option OJ4 multi-sections est disponible pour des essais explicites. R1.1 attend les approbations du propriétaire.

## R2c — Profil des processus

Windows x64, Node 22.21.1, Rust **debug** sur le cache existant. Chaque échantillon lance un nouveau processus. Après deux passages de préparation, le banc relève 15 temps muraux. Le temps de chaque ligne inclut le lancement. Le profil de chargement du CLI utilise la sortie d’usage de `--help` (code 2). Les chiffres décrivent ce poste et ces entrées.

| Parcours | Min (ms) | p50 (ms) | Max (ms) |
|---|---:|---:|---:|
| Node à vide | 198,4 | 209,3 | 255,4 |
| Node et chargement du CLI Mana | 256,0 | 279,0 | 319,8 |
| Git status direct | 241,1 | 255,8 | 274,1 |
| Git status par le lanceur natif | 406,3 | 426,3 | 459,9 |
| Git status par Node | 601,6 | 632,7 | 722,4 |
| Git status -s délégué à Node | 570,7 | 585,0 | 659,7 |
| Hook Claude, sortie courte, natif | 158,0 | 173,7 | 183,8 |
| Hook Claude, sortie courte, Node | 302,4 | 348,0 | 378,7 |

Sur cinq mesures supplémentaires du processus racine, le hook natif consomme au p50 46,875 ms de CPU et 9 351 168 octets de pic de mémoire résidente. Node consomme 171,875 ms et 46 026 752 octets. Les deux sorties identiques coûtent un token local `o200k_base`. Le chronométrage distinct du contrat de parité donne 157,6 et 293,1 ms au p50. La différence de 174,3 ms dans le tableau concerne uniquement le hook court. [Mesures Windows](../../benchmarks/reports/r2c-hook-windows-debug.json)

### Contrat de parité et reproduction

Bundle SHA-256 `143421821c149322180a0c75e7a979d0b78fcfad7ea05638f295aa6c7627b89c`. Révision native `ede7712192bb4b25a04e1a8c7a371b9f9dcb1d23`, parent unique `897b37de6445c295c301b9c62d70d6c1d815147f`. La branche locale de qualification `codex/r2c-windows-qualification` à `f82e79ff14dc2eb777d61c46acd7f146a7e64fad` ajoute les adaptations du banc Windows et la sonde indépendante. Les fichiers produit du candidat restent ceux du bundle.

- Les sept chemins natifs passent avec Node absent du PATH et des états identiques octet pour octet. Douze cas délégués passent. Le répertoire Windows accentué figure parmi les délégations. Les cas ASCII vérifient la dérivation de session avec résolution du chemin et passage en minuscules.
- La création exclusive du verrou et le remplacement ordinaire ont été exercés. Un handle Windows qui interdit le remplacement provoque `EPERM` et la délégation conserve le fichier existant. La sonde n’a pas observé séparément `EBUSY`.
- **Écart reproduit.** Initialiser un état avec deux hooks courts, écrire sa révision zéro sous la forme JSON `0.0`, puis appeler une fois chaque implémentation sur le même état initial. Rust conserve les octets `0.0` et TypeScript sérialise `0`. L'identifiant de session et la valeur numérique concordent. La parité du fichier échoue.
- Sur la branche de qualification, `node scripts/validate.mjs processes --debug-only` conserve le reçu rouge du contrôle Windows supplémentaire (`2026-12-06T22-55-19.225Z-15096`). `node scripts/validate.mjs full --debug-only` y passe (`2026-12-06T22-57-27.665Z-36144`, 22 tests Rust réussis, un ignoré). Ce dernier profil exclut les contrats processus. Les reçus sont sous `.mana-validation/`.
- Reproduction sur cette branche avec le binaire debug installé à côté de la distribution JS compilée : `node benchmarks/native/hot-path-profile.mjs <mana.exe> 15`, `node benchmarks/native/hook-parity.mjs <mana.exe>` et `node benchmarks/native/hook-windows.mjs <mana.exe>`. Le programme auxiliaire de mesure Windows peut être passé en second argument à la dernière commande.

### Où intervient déjà Rust

| Mécanisme | Fréquence et chemin d’exécution |
|---|---|
| Registre, capture et expurgation | À chaque `reduce` éligible. `main.rs` appelle `registry::classify` avant exécution puis `capture::run_scoped`. `stream.rs` traite les flux et `filters.rs` applique les politiques aux formes qualifiées. Le lanceur délègue les autres arguments. |
| Git, recherche, lecture, PostgreSQL | Par commande admissible. `registry::reduce` répartit status, diff (`git_diff::compact`), log, ls-tree, recherche et chemins, lecture et builds. `postgres::compact` est routé pour les deux formes `psql --list` et `--version`. Sur Windows les formes build du registre sont déléguées. |
| Preuves et tokens | Selon les besoins de la capture et de la récupération. Le moteur compte exactement les représentations utiles et confirme les preuves persistées. `proof::verified` intervient au rappel. Portage ultérieur soumis à ces contrats. |
| Maven, Liquibase | Sur les commandes métier concernées. L’orchestration TS conserve l’autorité d’exécution. `maven::collect`, les lanes, XML et `renderer.rs` exposent collecte et rendu au worker. Liquibase a son rendu spécialisé. |
| Adaptive, déduplication et vieillissement | Sélection par observation éligible et coûts attribués aux rappels. Le chemin TS conserve l’arbitre, les générations et les contrats de spans. Rust propose déjà `cascade::preview` par l’opération interne `age-preview`. |
| Retrieval et Graph | À la demande, sur indexation, requête ou rappel. Les implémentations TS de passages et de graphe servent de référence. Le profil du hook n’a mesuré aucun gain de migration ici. |
| Memory, Bridge et Skills | Lors d’un checkpoint, d’une reprise, d’une transmission ou d’une consultation. Les interfaces client, le partage explicite et le classement ECC restent dans leur orchestration existante. |

La prochaine intervention R2c peut d’abord rétablir la parité des états sérialisés par un autre outil. Ensuite, `git status -s` est un candidat d’étude pour une route native conservant le format demandé. Son p50 actuel est de 585,0 ms. Le profil ne mesure ni la fréquence de cette forme ni son gain à arguments identiques après portage. La suppression d’un parcours TypeScript devra attendre ses tests différentiels et une mesure bout en bout.

## OJ4 — Multi-sections sur option

`mana skills select <skill> --multi "<objectif>"` réutilise le classement ECC pour les sous-questions et rend les sections avec leurs titres, lignes et empreinte du document. Les paragraphes d’avertissement et rubriques de prérequis explicitement marqués accompagnent les extraits. Une sélection partielle incertaine peut rendre le document entier. L’abstention fournit la commande de lecture complète. La route ordinaire reste accessible sous `mana skills select <skill> "<objectif>"`.

Le commit `964661e` fige dix nouvelles demandes, quatorze sections attendues et vingt-trois faits critiques, avant le code de `5f17503`. SHA-256 du corpus `398a85fef42b49314bf0f611aff28fa3f4fd980b4a4f93fe61d4d48d71b25246`. Seuls le texte du skill et l’objectif entrent dans le sélecteur. L’évaluation vérifie les plages et l’empreinte sur le corps source. Deux demandes doivent entraîner une abstention. [Corpus figé](../../benchmarks/fixtures/oj4-multi-control.json)

| Nouveau contrôle, mêmes dix demandes | Une section | Multi-sections |
|---|---:|---:|
| Rappel des sections explicitement sélectionnées | 7/14 | 9/14 |
| Précision des sections explicitement sélectionnées | 7/8 | 9/11 |
| Faits critiques directement visibles | 10/23 | 22/23 |
| Abstentions attendues réussies | 2/2 | 2/2 |
| Documents entiers livrés d’emblée | 0 | 2 |
| Rappels intégraux supplémentaires simulés | 6 | 1 |
| Faits critiques avec ces rappels | 23/23 | 23/23 |
| Commandes et réponses directes (tokens locaux) | 2 096 | 5 490 |
| Coût avec rappels simulés, sur 10 005 tokens en lectures complètes | 8 099 (80,95 %) | 6 445 (64,42 %) |
| Moyenne des ratios par demande, rappels compris | 80,85 % | 64,77 % |

Les documents entiers comptent pour les faits visibles. Le rappel des sections mesure uniquement les choix explicites de rubriques. Le fait manquant en sortie directe concerne la demande sur les simulations Mockito et les données de test. L’enveloppe JSON d’une réponse complète contribue à son coût. Le seuil de 30 % de coût moyen, les 90 % de rappel de sections et la restitution directe de la totalité des faits critiques restent ouverts. Le banc simule la lecture du document entier lorsque l’oracle décèle un manque. Aucune adoption spontanée ni consommation fournisseur n’a été mesurée. [Résultats détaillés](../../benchmarks/reports/oj4-multi-control.json)

Le contrôle historique conserve 7/8 en rappel, 7/7 en précision, 3 007 tokens sur 10 005 en comptant le rappel simulé. Le test de récupération à titre fourni restitue toujours 16/16 faits pour 193 à 215 tokens par consultation. Reproduction : `node benchmarks/skill-multi-control.mjs`, `node benchmarks/skill-section-selection.mjs`, `node benchmarks/skill-section-cost.mjs`.

## Adoption, ressources et décision

Le projet de recette contient les guides de projet. La vérification locale indique `project-untrusted` pour Codex et `approval-pending` pour Claude Code. Les deux clients ont zéro appel demandé, zéro appel spontané déclaré et zéro succès dans les reçus de recette. Le marqueur du guide confirme sa disponibilité. Son chargement et un appel réussi en session normale restent à observer après les deux approbations. La procédure figure dans la [clôture d’adoption](CLOTURE_P3_ADOPTION.md).

L’inventaire par chemin se trouve dans `.mana-validation/INVENTAIRE_R2C.md` sur le poste. Les chemins personnels et les données de travail restent locaux. Il distingue les tailles inclusives des worktrees, les jonctions, les fichiers à plusieurs liens et les preuves irremplaçables. L’ouverture du chantier avec 23,84 Gio libres a limité la qualification aux builds debug. La [roadmap fournie](../ROADMAP.md) porte le SHA-256 `fb002d8eba4824c28ac55de71c5507bd1a20d5831dbb5e47283ece387a3d940e`.
