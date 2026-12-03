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


## Jalon du 3 décembre — contexte, mesures et exécution native

Depuis la racine du dépôt, `npm ci` puis `npm run build` produisent la CLI. `node dist/cli/index.js doctor` inspecte le runtime. `node dist/cli/index.js mcp` lance le serveur stdio. Le jeu de dépendances du benchmark stock se prépare séparément de l’installation de Mana. L’index FTS utilise le SQLite de Node. Aucune configuration globale de hook n’a été installée.

La suite Windows compte 71 tests réussis, un ignoré et zéro échec. Les 18 fixtures ont conservé tous leurs diagnostics annotés. Contrôle positif de la mission de développement avec reprise : huit tests MockMvc, compilation Angular, assertions de disponibilité et de réservation Angular et SQL réussis dans une copie indépendante. Ces témoins sont des correctifs déterministes. Leur succès ne mesure pas celui d’un agent.

Le dépôt de produit utilise le worktree initial. Les dépôts de tâches synthétiques sont sous .tmp-dist. Relevé du disque : 12,59 Gio libres sur C:, 116,4 Mio dans le cache de recherche, 15,1 Mio sous .tmp-dist hors cibles de jonction, 74,7 Mio pour les tâches de benchmark et leurs dépendances, 105,0 Mio dans les dépendances racine. Les archives de Téléchargements et le répertoire C:/tmp ont été préservés pendant ce jalon. Pour désactiver la dernière configuration, retirer les entrées de projet ajoutées pour la recette et reprendre la distribution précédente avec un registre sauvegardé. Le jalon précédent publié est f40ca4c.
