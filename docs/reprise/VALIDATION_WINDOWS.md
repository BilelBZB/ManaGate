# Reprise du 3 décembre 2026

Le bundle complet fournit le commit initial `5124703` et le socle V2 `0c8e04d`. Ils sont conservés dans le même historique. La première installation du ZIP a révélé l’absence de l’analyseur de couverture, ignoré par le motif Git `coverage/`. La version restaurée passe les tests Codex et Claude historiques. Le lanceur de tests appelle le compilateur local via Node sur les trois systèmes. Le point d’entrée des benchmarks utilise une URL de fichier portable.

## Reproduire les mesures

Avec Node 22, exécuter `npm ci`, `npm run check` et `npm run upstream:verify`. Les fixtures contrôlent les éléments critiques et les affirmations interdites. Leur pourcentage de réduction inclut le surcoût du texte retourné. Par exemple, le rapport multi-module extrait plus d’information que la seule console, car il lit aussi les rapports XML.

Le pilote SQL utilise trois sessions neuves par condition, en ordre ABC, BCA, CAB. Le prompt demande de lire un diagnostic synthétique et de fournir le SQLSTATE et le nom de la contrainte. A reçoit les flux originaux, B la sortie du reducer générique identique à la v0.1 et C la sortie du reducer PostgreSQL V2. Le test porte sur le contenu d’une observation injectée dans le prompt. Il ne couvre ni l’exécution des outils par le modèle, ni la correction du code, ni les coûts d’index ou de récupération.

| Condition | Bonnes réponses | Tokens entrée + sortie par session |
|---|---:|---:|
| A, observation brute | 3/3 | 21 280 |
| B, reducer générique historique | 3/3 | 18 781 |
| C, reducer PostgreSQL V2 | 3/3 | 18 797 |

Modèle réellement accepté `gpt-6.2-sol`, effort `low`, CLI Codex 0.172.0. C utilise 11,7 % de tokens de moins que A et 16 de plus que B. Les tokens en cache sont inclus une seule fois dans les entrées. Le cache fournisseur varie selon les sessions. Les neuf lignes de télémétrie se trouvent dans `benchmarks/reports/diagnostic-pilot-2026-12-03.jsonl`. Pour répéter sous Windows, construire le projet puis exécuter `benchmarks/run-diagnostic-pilot.ps1 -RunDirectory <nouveau-dossier-vide>`.

## Commandes de reprise

- `node dist/cli/index.js graph index` indexe les sources visibles depuis le dépôt Git courant. `graph search <terme>` lit le dernier index du workspace.
- `state checkpoint [fichiers...]` enregistre branche, commit et empreintes des fichiers explicitement désignés. `state resume` signale la dérive. Utiliser le même identifiant de session validé pour reprendre après expiration de la session automatique.
- `result page <id> stdout 0 8192` renvoie un curseur en octets pour la page suivante. Remplacer stdout par stderr pour l’autre flux.
- `skills search <termes>` liste les profils sélectionnés. `skills show <id>` affiche le texte du profil.
- La distribution expose `mana` et `mana-mcp`. Dans un client MCP, utiliser le transport stdio, la commande `node` et un argument contenant le chemin absolu de `dist/mcp/server.js`. Choisir un répertoire de travail de test et un `MANA_HOME` isolé. Pour revenir en arrière, retirer cette entrée de la configuration du projet et fermer le client.
- Pour rejouer le socle d’origine, utiliser le bundle conservé ou le commit `0c8e04d` dans un espace isolé. Les nouveaux champs du registre sont facultatifs. Conserver le registre avant toute utilisation d’une ancienne version susceptible de le réécrire.

La protection distante de main a renvoyé HTTP 403 pour ce dépôt privé avec le forfait GitHub du compte. Tous les pushes de reprise sont en avance rapide.
