# Qualification réelle des agents

## Revue et missions de remplacement

La matrice réelle utilise désormais `freight` et `downtime`. Le dossier [Isolation des cellules](P3_ISOLATION.md) décrit les deux missions de remplacement, les contrôles métier, le coffre privé, les deux options d’environnement et les conditions de réouverture. Le lanceur sur le checkout de l’orchestrateur refuse une cellule avant réservation. Les résultats historiques ci-dessous documentent les répétitions précédentes.

## Décision sur ce poste

Le banc a exécuté cinq cellules déterministes et vérifié deux missions Spring hors ligne. La campagne fournisseur est suspendue avant la première réservation. Avec le profil de lecture restreint de Codex Windows, le processus a pu lire les deux sentinelles synthétiques externes, dont une placée à côté du vérificateur. Le processus pouvait écrire dans la cellule et lire le cache Maven. L'ouverture du fichier Maven en écriture a été refusée. Une seconde sonde avec refus à la racine a reproduit la lecture externe. Pour lancer la campagne, il faut un environnement où cette même sonde échoue à lire les deux sentinelles et réussit les contrôles positifs. Le lancement réel refait ces contrôles.

Aucun échantillon de consommation fournisseur, d’adoption spontanée ou d’économie globale n’est disponible pour P3. La campagne Claude supplémentaire reste disponible sur le papier. La matrice appariée utilise un seul client. Les options de découverte restent expérimentales.

## Missions historiques retirées de la campagne réelle

| Mission | Travail demandé | Vérification indépendante |
|---|---|---|
| allocation | Calculer disponibilité et réservations non couvertes dans plusieurs emplacements, ignorer les lots non vendables, garder le contrat HTTP | Emplacements déséquilibrés, valeurs longues, statut de la référence absente |
| inbound | Projeter les arrivages selon la dernière révision de chaque livraison et une échéance inclusive | Versions dans le désordre, annulation, déplacement après échéance, statut de la référence absente |

La consigne, les sources initiales et la liste des fichiers modifiables sont dans `benchmarks/p3/missions.mjs`. Le POM provient du projet Stock versionné. Seuls le contrôleur et le service peuvent être soumis. `verifier.mjs` reconstruit un projet vierge, vérifie les empreintes des fichiers autorisés, y ajoute les tests indépendants et lance Maven hors ligne. Les deux états initiaux ont échoué sur des assertions métier, les deux corrections partielles ont réussi les tests publics et échoué sur les tests indépendants, les deux références ont réussi les deux suites, et les altérations du POM ont été refusées. Une erreur Maven liée aux permissions du bac d’exécution a également été conservée dans le premier reçu. Seules les références synthétiques écrites pour le banc ont été exécutées sur l’hôte. Un correctif fournisseur doit passer le vérificateur confiné.

## Stockage et traitement

Chaque cellule et son contrôle utilisent un projet temporaire distinct et un dépôt Maven de tête vide. Maven 3.9 utilise `-o`, `maven.repo.local` et `maven.repo.local.tail`. Les fichiers et les octets du cache partagé de 46 162 897 octets ont la même empreinte avant et après chacune des cinq cellules. La fixture et le contrôle ont occupé ensemble entre 125 255 et 190 625 octets logiques par cellule, état de traitement inclus une seule fois. La préparation de la fixture a pris de 712 à 758 ms. Ces chiffres excluent les journaux centraux, les allocations temporaires Maven et le coût du cache déjà présent.

Les deux projets P3 n’utilisent aucune dépendance Node de fixture. Pour l’ancien banc multilangage, le partage de `node_modules` exige un volume monté en lecture seule et une empreinte stable. Une jonction sur le volume Windows courant ne suffit pas. Le banc historique qui impose son moteur dans `check.mjs` conserve sa propre cohorte. Les agents P3 reçoivent uniquement la consigne métier. Aucune commande de contrôle ne leur impose l’utilisation de Mana ou de RTK.

N utilise l’environnement de base. R reprend le document de sensibilisation de RTK 0.49.0 référencé par `AGENTS.md`, selon `hooks/codex/README.md` et `hooks/rtk-awareness-full.md` à `b1c0dc00649c50fbe8930f849c800d4d6ca12091`. Les fichiers sont installés dans le projet synthétique. H utilise l’activation Codex du projet, le profil MCP complet et un index de graphe préparé hors mesure d’adoption. H1 ajoute une consigne courte ; H2 ajoute une piste de lecture sur une réponse de graphe comportant plusieurs correspondances. Chaque cellule possède son état local. La désactivation précède la vérification des fichiers soumis.

| Rejeu à blanc | Adoption scriptée | Contrôle métier | Instructions | Schémas MCP | Indication conditionnelle |
|---|---|---|---:|---:|---:|
| N | sans traitement | réussi | 0 | 0 | 0 |
| R | oui | réussi | 291 | 0 | 0 |
| H0 | aucune | réussi | 0 | 500 | 0 |
| H1 | oui | partiel refusé | 35 | 500 | 0 |
| H2 | oui | réussi | 0 | 500 | 20 |

Comptage local exact o200k des instructions et du tableau sérialisé de schémas. Pour R, le total inclut le document référencé si le client le lit. H1 et H2 ont reçu respectivement 1 490 et 1 510 tokens locaux de récupération dans ce scénario. Les 20 tokens conditionnels de H2 figurent déjà dans ces 1 510. Les 1 430 tokens synthétiques par cellule testent le parseur. Ils sont conservés dans un champ propre aux simulations.

## Commandes Windows

Depuis le worktree P3, après compilation locale, définir les emplacements des installations existantes. Sur le poste qualifié, le dépôt canonique est le dossier frère `ManaGate`. Les commandes exécutant des sondes enregistrent uniquement leurs résultats locaux.

```powershell
$env:JAVA_HOME = (Resolve-Path "$env:USERPROFILE/.jdks/corretto-21.0.10").Path
$env:MANA_P3_MAVEN = (Resolve-Path 'C:/Tools/apache-maven-3.9.16').Path
$env:MANA_P3_TAIL = (Resolve-Path '../ManaGate/.tmp-dist/adaptive-maven-seed').Path
$env:MANA_P3_RTK = (Resolve-Path '../ManaGate/.tmp-dist/rtk-benchmark/bin/rtk.exe').Path
$env:MANA_P3_RTK_SOURCE = (Resolve-Path '../ManaGate/.mana-upstream-cache/rtk').Path
$env:MANA_P3_CODEX = (Get-Command codex.exe).Source
$env:PATH = "$env:MANA_P3_MAVEN/bin;$env:JAVA_HOME/bin;$env:PATH"
$env:MANA_P3_ORACLE_DIR = (Resolve-Path "$env:USERPROFILE/Documents/Personal/ManaGate-P3-Private/review-v1").Path
node --test benchmarks/p3/contracts.test.mjs benchmarks/p3/sealed.test.mjs
node benchmarks/p3/probe-missions.mjs
node benchmarks/p3/dry.mjs
node benchmarks/p3/isolation.mjs
node benchmarks/p3/account.mjs
node benchmarks/p3/report.mjs
```

Le parcours sec a son point d’entrée propre et refuse les arguments d’exécution. Le rapport `dry-<date>.json` sous `.mana-validation/p3/` contient les résultats détaillés, les temps, la mémoire et le CPU de l’orchestrateur, ainsi que l’espace logique courant. La sonde de compte utilise les méthodes de métadonnées de l’app-server, sans ouvrir de conversation. Sur ce poste elle a identifié le compte ChatGPT, une fenêtre avec 93 % restants au relevé, aucun crédit additionnel disponible, et `gpt-5.6-luna` à effort `medium`. La disponibilité est revérifiée par cellule.

## Campagne réelle sous conditions

| Étape | Mission | Ordre | Limite cumulée |
|---|---|---|---:|
| A | freight | A1 N, A2 R, A3 H0 | 3 |
| B | freight | B1 H0, B2 R, B3 N | 6 |
| Qualification | downtime | Q1 H0, Q2 H amélioré, Q3 H amélioré, Q4 H0 | 10 |
| Réserve | mission de la cellule remplacée | S1, S2, avec cause d’invalidité du banc | 12 |

En prenant les trois seuls totaux historiques Sol comme bornes illustratives, une cellule représente environ 181 436, 243 093 ou 269 515 tokens (bas, central, haut). Trois cellules donnent 544 308 / 729 279 / 808 545. Les six premières donnent 1 088 616 / 1 458 558 / 1 617 090. Les dix cellules planifiées donnent 1 814 360 / 2 430 930 / 2 695 150. Les douze donnent 2 177 232 / 2 917 116 / 3 234 180. Les missions, le modèle et l’effort ont changé. Ces nombres ne prédisent ni prix ni pourcentage de quota. Budget autorisé de pilotage 4 millions, alerte par cellule à 400 000, contrôle de 400 000 avant chaque départ. Le client remonte sa consommation après les tours et peut dépasser l’alerte. L'abonnement inclut également l’activité de l’orchestrateur.

La commande historique `real.mjs A1` est bloquée dans le checkout. La reprise requiert un transport qualifié vers une cellule et un correcteur séparés. Suivre la recette d’isolation avant toute réservation.

L’entrée réelle exige également une qualification complète locale sur le SHA propre, le reçu complet de répétition, un cache intact, la connexion ChatGPT, l’absence de clés API dans l’environnement de l’enfant, un modèle compatible et une réserve de quota. Le seuil local prudent de 35 % laisse du quota pour terminer la qualification. Les identifiants restent dans le home client existant. Les sessions sont éphémères. Le registre commun aux worktrees est dans `.mana-validation/p3/provider-ledger.json` du dépôt canonique. Il réserve avant lancement. Une réservation orpheline conserve son coût inconnu et sa place. Après vérification de l’arrêt de son processus, `node benchmarks/p3/recover.mjs A1 --mark-interrupted` permet d’enregistrer l’interruption sous le même identifiant autorisé.

Une cellule invalide interrompt la progression de la cohorte. Une correction métier insuffisante ou la non-adoption restent des résultats recevables. Pour la qualification sur downtime, renseigner `MANA_P3_IMPROVED` avec H1 ou H2 après analyse du pilote. Pour un remplacement autorisé, `MANA_P3_REPLACES` désigne la cellule originale. Le rapport garde les échecs et les compteurs connus, et groupe par mission, empreinte de fixture, version et configuration effectivement servie. Les appels sans métadonnées de modèle ou d’effort demeurent inexploitables pour la comparaison appariée. Le lancement fournisseur, le drainage lors d’une vraie interruption et le rattachement de la télémétrie du modèle servi restent à qualifier sur un hôte confiné.

## Suites et réserves

P3.2 et P3.3 ne disposent d’aucune observation fournisseur pour choisir H1 ou H2. Conserver les deux expériences sur demande. Les 752 faits neutres manquants de P2 sont issus d’une recherche textuelle exacte, espaces compris. Les plages ciblées sont sélectionnées par l’oracle historique. Les agrégats disponibles ne distinguent pas une différence d’espacement d’une information réellement perdue ; une attribution quantitative demanderait un rejeu instrumenté avant tout changement du moteur. Aucun défaut de Retrieval n’a été établi dans ce lot.

Les branches P1 et P2, les preuves privées, les caches et les archives restent conservés. Le rapport disque détaillé figure dans `.mana-validation/p3/DISQUE.md`. Chaque commit du banc peut être annulé sur une branche de revue par `git revert <sha>`, en ordre inverse. Les reçus locaux et le registre de consommation ne font pas partie des commits.
