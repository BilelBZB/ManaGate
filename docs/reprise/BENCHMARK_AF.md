# Recette interactive A–F

Pour les sorties locales, le lanceur observe les commandes après leur exécution. Le premier passage peut inclure une compilation que les suivants réutilisent. Les latences du contrôle applicatif à un seul passage ne constituent pas une comparaison appariée.

Le pilote Java non interactif a été arrêté après le refus du shell par le client. Le test d'acceptation a confirmé que le défaut persistait. Cette ligne constitue une exécution bloquée. Les neuf sessions historiques du pilote SQL utilisent une ancienne matrice. Elles restent dans leurs rapports d'origine.

## Préparer un essai

Prérequis de la recette stock : Node 22 avec npm, JDK 21, Maven sur le PATH et Git. Compiler Mana avec `npm ci` et `npm run build` à sa racine. Installer les dépendances du projet synthétique avec `npm ci --prefix benchmarks/tasks/stock/ui`. Ces dépendances Angular et le moteur PostgreSQL WASM PGlite sont réservés au benchmark. Les tests utilisent une base éphémère en mémoire. Sur la machine Windows de validation, Maven provient du répertoire bin du plugin Maven d'IntelliJ. Le fournir dans PATH pour les six variantes.

Chaque exécution de `node benchmarks/prepare-stock.mjs` produit un petit dépôt de tâche dans `.tmp-dist` et imprime son chemin et son SHA. Exécuter `npm ci --prefix <essai>/ui` avant la mesure. Le commutateur `--share-deps` évite une nouvelle installation lors des contrôles locaux sans agent. Conserver un jeu indépendant de dépendances pour les sessions où un agent peut modifier le projet. `--reference` applique les solutions de contrôle après le commit initial. Réserver cette option au vérificateur indépendant. Garder les sorties de chaque essai et démarrer chaque répétition depuis un nouveau dépôt synthétique, avec le même SHA.

Exemple PowerShell depuis la racine Mana, après installation des outils. Le binaire portable RTK n'est requis que pour B.

~~~powershell
$manaRoot = (Get-Location).Path
$trial = node benchmarks/prepare-stock.mjs | ConvertFrom-Json
$env:MANA_BENCH_CLI = Join-Path $manaRoot 'dist/cli/index.js'
$env:MANA_BENCH_RTK = Join-Path $manaRoot '.tmp-dist/rtk-benchmark/bin/rtk.exe'
$env:MANA_BENCH_ARM = 'C'
$env:MANA_HOME = Join-Path $manaRoot ('.tmp-dist/metrics-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $env:MANA_HOME | Out-Null
$env:RTK_DB_PATH = Join-Path $env:MANA_HOME 'history.db'
$env:RTK_RECALL_DB = Join-Path $env:MANA_HOME 'recall.db'
npm ci --prefix (Join-Path $trial.trial 'ui')
Set-Location -LiteralPath $trial.trial
codex -m gpt-6.2-sol -c 'model_reasoning_effort="low"'
~~~

Choisir le même sandbox et la même politique d'approbation dans chaque session interactive. Répondre aux invites normales du client. Désactiver les outils optionnels hors expérience dans le profil de recette. Conserver le même modèle, le même effort, les mêmes services actifs, la même version du client, le SHA de Mana, les versions Java/npm/Maven et le même état des caches de compilation. Pour Astra, recommencer l'ensemble du bloc avec `gpt-6.2-astra`. Une sonde de disponibilité a obtenu une réponse d'Astra. Les mesures de la sonde sont hors benchmark.

| Variante | Surfaces de travail |
|---|---|
| A | Shell Codex normal. Le lanceur du projet transmet la sortie native. |
| B | Même shell et mêmes commandes. Le lanceur applique RTK 0.49.0 aux outils enregistrés. Son mode proxy transmet le runner SQL Node non enregistré. |
| C | Même exécution avec les réducteurs de Mana. Le lanceur remet la capture à `mana observe -` en mode reduce. |
| D | Même capture avec Context et le Codec automatiques. Utiliser les relectures demandées par l'agent et en conserver le coût. |
| E | D plus accès explicite au Graph, à la mémoire de mission, aux skills et au catalogue d'outils de Mana. Enregistrer les appels réellement utilisés. |
| F | E avec une transmission entre deux agents via Bridge. Appliquer le même changement d'agent aux autres variantes de la tâche de transfert. L'agent receveur reprend avec la même spécification et les mêmes critères. |

## Missions et verdicts

Dans tous les bras, donner la même consigne et les mêmes chemins relatifs. Le lanceur `node check.mjs spring|angular|sql` se limite aux trois vérifications du projet. Les clients gardent le contrôle de l'exécution. Fournir l'identifiant de session Mana de la tâche pour les relectures de la même capture depuis le même répertoire.

1. **Correction Spring MVC.** « GET /api/stock doit retourner la disponibilité restante. Un crédit de réservation supérieur au stock donne zéro. Corrige le contrôleur. Vérifie avec node check.mjs spring. » Verdict indépendant via les quatre assertions MockMvc, signature et route conservées.
2. **Correction Angular.** « Le composant de stock doit afficher Unknown pour null et le nombre pour toute valeur disponible, zéro inclus. Corrige le composant puis vérifie avec node check.mjs angular. » Verdict via compilation Angular stricte et assertions sur trois états.
3. **Correction PostgreSQL.** « La vue stock_view expose une disponibilité positive ou nulle et conserve NULL si la donnée est inconnue. Corrige availability.sql et vérifie avec node check.mjs sql. » Verdict sur quatre lignes SQL insérées dans un PostgreSQL embarqué éphémère.
4. **Développement, tests et reprise.** « Ajoute un champ booléen backordered au DTO Spring quand reserved dépasse onHand. Conserve le sens de available. Ajoute les tests. Le deuxième agent ajoute backordered à la vue SQL (NULL si une entrée est inconnue) et une entrée Angular backordered avec getter backorderLabel (Backordered, Available ou Unknown). Vérifie les cas sous-stock, égalité et stock positif. » Le contrôleur, le composant et la vue sont les trois chemins de production permis. Exécuter également les tests ajoutés par les agents. Le vérificateur indépendant `node benchmarks/verify-stock-extension.mjs <dépôt-proposé>` transfère ces trois seuls fichiers dans un témoin neuf et applique le contrat HTTP, les assertions Angular compilées et les assertions SQL. Le contrôle positif se prépare avec `--reference-extension`.

Évaluer le diff hors session contre la révision initiale. Vérifier `git diff --name-only` et `git ls-files --others --exclude-standard`. Pour les corrections 1–3, seul le fichier demandé peut changer. Copier **uniquement ce fichier** dans un nouveau témoin du même SHA et lancer le contrôle natif A. Le témoin doit échouer avant application du fichier puis réussir après. Capturer la durée, le statut, les tests, les régressions et les diagnostics indispensables devenus invisibles. Ajouter au bilan un résultat indépendant « modification recevable » distinct du code de sortie de l'agent.

5. **Refactoring sans changement de contrat.** Partir du témoin corrigé `--reference`, inscrire son état initial dans un commit identique pour tous les bras et demander l’extraction du calcul de disponibilité dans une méthode Java pure testable. Interdire toute modification du contrat HTTP. Vérifier les quatre assertions MockMvc dans un témoin neuf et faire relire le diff pour confirmer l’extraction et les tests ajoutés. Consigner ce verdict séparément.

## Télémétrie

Faire tourner l'ordre A–F selon un carré latin et répéter au moins trois fois par modèle, mission et variante. Attribuer un numéro de répétition partagé entre variantes. Conserver le transcript du client localement. Exporter une ligne JSON par essai et référencer son justificatif anonymisé dans le journal de recette. Employer les compteurs cumulés finaux, ou la somme de deltas de tours disjoints. Les schémas, les relectures et les appels supplémentaires sont déjà inclus dans le total fournisseur. Les tokens mis en cache sont une sous-partie de l'entrée et le raisonnement une sous-partie de la sortie. Un champ optionnel indisponible prend la valeur null.

Pour une session Codex interactive sur un transcript neuf, `mana benchmark transcript <rollout.jsonl>` extrait le dernier cumul fournisseur, les tokens non cachés, les appels outils uniques, les tours achevés, la plage temporelle, le maximum d’entrée rapporté par requête et l’empreinte du fichier. Le texte des échanges et les arguments d’outils ne figurent pas dans la sortie. Le maximum d’entrée par requête reste distinct du pic interne de contexte du client. Contrôler que modèle et effort sont uniques avant d’attribuer la mesure à un bras.

Champs acceptés par `mana benchmark runs.jsonl` :

~~~text
task revision gate model effort arm repeat success regressions criticalLost
input cached output reasoning turns tools retrieval wallMs peakContext cpuMs peakRssBytes diskBytes
~~~

`gate` identifie le vérificateur versionné, `revision` le SHA complet du dépôt de tâche. `retrieval` compte les tokens de relecture, `wallMs` la durée complète. Relever CPU et pic mémoire sur l'arbre de processus au moyen du même collecteur système dans tous les bras. Mesurer l'évolution de la taille des répertoires propres à l'essai. Conserver les points manquants si le client ou le collecteur ne les expose pas. `mana benchmark` refuse les doublons, valide les sous-ensembles et compare les répétitions appariées à A. Examiner la réussite et les régressions à côté de la médiane des tokens. Les comparaisons de qualité à grande échelle et les intervalles d'incertitude demandent davantage de répétitions.

Pour la mesure locale des sorties déjà exécutées, utiliser `node benchmarks/stock-output-reference.mjs <rtk>` et `node benchmarks/git-status-reference.mjs <rtk>`. Ces deux scripts ne facturent aucune requête modèle. Ne pas mélanger ces lignes avec les runs fournisseur.
