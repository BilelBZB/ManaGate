# Mana Adaptive sur Windows

Ce jalon prolonge le commit privé `1e290e0`. L’arbitrage s’applique à la prochaine observation présentée. Le client garde le contrôle de son historique et des approbations.

## Activer un projet

Depuis le dépôt Mana Gate, avec Node 22 et les dépendances installées, exécuter une fois `npm.cmd run build` puis `npm.cmd link --offline`. Sur une installation neuve, installer d’abord les dépendances du lockfile avec `npm.cmd ci`. Le lien fournit la commande `mana` et doit rester sur le PATH du client pour exécuter ses hooks. La CLI et le serveur MCP utilisent le même build.

Depuis la racine du projet de travail, avant de démarrer le client habituel, exécuter les commandes souhaitées.

```powershell
mana activate codex
mana doctor
codex
```

`mana activate claude` prépare Claude Code. Codex reçoit un serveur MCP local et un hook PreCompact. Son shell natif conserve sa propre sortie. Claude Code reçoit le serveur, PreCompact et un hook PostToolUse sur Bash. L’activation conserve les réglages existants et laisse les demandes de confiance au client. Un conflit de nom de serveur est signalé avant installation. Les tests exercent cette configuration sur des fichiers de projet. La session Codex du pilote a chargé le serveur avec des options de lancement. La session Claude reste à valider avec un compte connecté.

```powershell
mana gain --history
mana stats
mana deactivate codex
mana deactivate claude
```

Le journal de restauration privé se trouve dans le cache Mana de l’utilisateur. La désactivation rétablit les fichiers dans leur état initial. Si un fichier a été édité depuis l’activation, Mana indique son nom et conserve le journal. Fermer puis rouvrir le client pour prendre en compte le changement.

## Choix de la représentation

Le moteur part du résultat canonique de Reduce. Il chiffre les candidats admissibles avec `o200k_base`. Pour une sortie courte du shell avec un code de sortie connu, il peut restituer séparément stdout et stderr après expurgation. Les sorties Maven et Liquibase peuvent contenir des faits extraits de rapports et suivent leur politique propre. Une sortie tabulaire propose des encodages plats et imbriqués. Chaque proposition doit reconstruire le JSON initial à l’identique. Un delta doit reconstruire et vérifier les empreintes des deux flux.

Le budget dépend de la mission, de la pertinence et de la récence. Une référence ou un pack porte un coût de récupération estimé, supérieur lorsque l’objectif apparaît dans le résultat. Cette pénalité est une hypothèse de sélection. Les comptes rendus financiers doivent utiliser les compteurs fournisseur. Le processus garde un historique borné des essais de codec et de pack. Après plusieurs essais coûteux sans avantage pour un même type et ordre de grandeur, il diffère temporairement ces moteurs puis les sonde à nouveau.

Une erreur répétée garde ses diagnostics. Un ancien résultat sert de base uniquement dans la conversation et la génération correspondantes, si les fichiers sont encore disponibles. Une compaction ou un changement d’objectif invalide les hypothèses de présentation. La recherche FTS examine huit observations récentes. Si aucune ne contient tous les termes, elle explore les observations plus anciennes par groupes de huit, jusqu’à 32. Elle indique le nombre de résultats plus anciens encore omis. Le RAW expurgé reste interrogeable selon la rétention habituelle. Les appels sans identité de conversation durable utilisent une identité de processus. Les compteurs de hooks dans `mana stats` distinguent résultat remplacé, sortie courte, commande non couverte, syntaxe composée, format inconnu, absence de gain et compaction.

`mana graph impact ui/stock.component.ts 4 14` localise les références d’un symbole TypeScript par ligne et colonne (base 1). Le service de langage examine les fichiers TypeScript indexés, résout les modules relatifs et identifie les fichiers de tests parmi les références. Les alias tsconfig, les templates Angular, les binaires tiers et les serveurs LSP Java restent hors de ce périmètre.

## Sorties de commandes et profil

| Sortie en échec | Natif | RTK | Reduce | Adaptive |
|---|---:|---:|---:|---:|
| Test Spring MockMvc | 1 865 | 723 | 411 | 217 |
| Test Angular | 225 | 209 | 249 | 225 |
| Test PostgreSQL PGlite | 598 | 598 | 613 | 598 |

Un passage par cellule. Le vérificateur de sortie exige le code 1, le test Spring, ses compteurs et l’assertion 0 contre −3, le diagnostic Angular et la divergence SQL. Pour Angular et SQL, les deux flux expurgés sont restitués. Le rapport contient les indicateurs détaillés. [Mesures de sortie](../../benchmarks/reports/adaptive-stock-2026-12-03.json)

Pour le statut Git de 120 fichiers non suivis, les médianes de trois passages sont 183 ms en natif, 294 ms avec RTK et 712 ms avec la CLI Mana. L’appel au tokenizer reste un coût important à froid. Sur un autre statut Git, portant sur un seul fichier modifié et des arguments identiques dans les trois voies, les médianes sont 179 ms en natif, 744 ms dans la CLI et 293 ms sur MCP stdio. L’ouverture du serveur a coûté 785 ms et son premier appel 536 ms. Sur la première CLI de ce second test, le tokenizer prend 215 ms pour son initialisation, les écritures instrumentées 6 ms, l’empreinte 4 ms et la sélection 1 ms. Ces durées sont inclusives. Le serveur stdio déjà livré permet de réutiliser les ressources. Aucun service Windows supplémentaire n’est requis. [Statut Git volumineux](../../benchmarks/reports/adaptive-git-2026-12-03.json) · [Profil du processus persistant](../../benchmarks/reports/adaptive-persistent-git.json)

Pour profiler un parcours, définir `MANA_PROFILE_FILE` avec un chemin JSONL local. Les lignes ne contiennent que des compteurs et des durées. Sur trois observations structurées, la création de deux index FTS a pris 20,1 ms et les deux requêtes 1,0 ms au total. Le test vérifie la reconstruction et facture les 123 tokens de récupération. [Mesure structurée et profil](../../benchmarks/reports/adaptive-context-profile.json)

## Pilote fournisseur

Même commit de fixture, prompt et effort low, trois sessions Codex Sol distinctes. Le vérificateur indépendant reconstitue un dépôt de test avec les trois fichiers modifiés et fait passer les contrats Spring, Angular et PostgreSQL.

| Variante | Entrée | Dont cache | Sortie | Dont raisonnement | Durée agent | Shell / MCP | Vérificateur |
|---|---:|---:|---:|---:|---:|---:|---|
| A Codex natif | 242 093 | 217 472 | 1 000 | 77 | 141,6 s | 12 / 0 | Réussi |
| B Codex + RTK | 180 434 | 167 552 | 1 002 | 88 | 123,2 s | 11 / 0 | Réussi |
| E Codex + Mana complet | 268 276 | 241 664 | 1 239 | 68 | 126,2 s | 12 / 1 | Réussi |

Chaque agent a aussi émis une modification de fichiers. E totalise 269 515 tokens, soit 10,9 % de plus que A. La base RTK enregistre quatre commandes. Dans E, l’adaptateur de la fixture a traité six des douze appels shell. Trois observations ont diminué, deux ont conservé la taille du RAW et une a grandi. Les six sorties totalisaient 2 194 tokens locaux avant traitement et 1 169 après. Le schéma MCP a coûté 500 tokens locaux. Une récupération MCP a exigé une approbation indisponible. Les trois agents ont rencontré un problème de dépendance Maven dans leur propre session. RTK a également signalé un répertoire de configuration indisponible lors du test Angular. Ces sessions mesurent une intégration instrumentée par la fixture et ne permettent pas d’estimer une couverture générale du shell. Les empreintes des transcriptions, conservées localement, figurent dans les résultats. [Compteurs fournisseur et couverture](../../benchmarks/reports/adaptive-sol-abe-2026-12-03.json)

## Rejouer en interactif

Préparer les dépendances une fois sur la machine de recette. Maven et Java doivent être sur le PATH. La commande test du témoin échoue sur l’assertion de stock attendue. RTK 0.49.0 est nécessaire uniquement pour B, sélectionnable via `MANA_BENCH_RTK`.

```powershell
npm.cmd ci --prefix benchmarks/tasks/stock/ui
$fixture = node benchmarks/prepare-stock.mjs | ConvertFrom-Json
$seed = Join-Path (Get-Location) '.tmp-dist/adaptive-maven-seed'
Push-Location $fixture.trial
mvn.cmd -B "-Dmaven.repo.local=$seed" test
Pop-Location
node benchmarks/adaptive-mission.mjs --interactive --cell=gpt-6.2-sol:1:E
```

Lancer une cellule par session en gardant les permissions habituelles. Pour chaque modèle, les ordres des trois répétitions sont A/B/E, B/E/A, puis E/A/B. Remplacer le modèle par `gpt-6.2-astra` pour la seconde série. Chaque cellule démarre avec un nouveau dépôt synthétique, son propre cache de dépendances et la même mission. Le lanceur déclenche le vérificateur indépendant au retour du client. Conserver le rollout du client et passer son chemin à `mana benchmark transcript` pour obtenir les compteurs fournisseur. Comparer les séries interactives entre elles. Une première répétition Sol non interactive est archivée. Les autres répétitions, Astra, la compaction provoquée en session et les essais sur un projet métier restent ouverts.

## Vérification du jalon

Sous Windows, 77 tests ont réussi. Le test MCP d’exécution de rg et de récupération du dernier résultat a été ignoré dans cet environnement. Les 18 fixtures ont conservé tous les diagnostics exigés. La vérification des snapshots importés et des 62 blobs de recherche a été rejouée. Le contrôle de contenu du paquet npm ne trouve ni archive de recherche ni extrait de budget propriétaire. Les temps CPU/RAM des processus enfants des sessions fournisseur et la taille de chaque requête modèle ne sont pas disponibles dans ces traces. Le profil de processus local est publié séparément.

## Provenance et limites

Le codec imbriqué reprend le principe des colonnes récursives décrit dans `packages/toon/src/encode/tabular.ts` de TOON, révision `604e4999`. L’encodage Mana, la vérification octet pour octet et le validateur sont propres au projet. Les essais couvrent les clés de prototype littérales, les clés avec point, les valeurs nulles et les lignes mal formées. La stratégie d’admission reprend la question du coût des étages étudiée dans OpenHands PipelineCondenser. La durée de validité par génération et l’arbitrage par pertinence se distinguent des niveaux d’âge fixes étudiés dans SQZ. Le service de langage TypeScript apporte des références résolues dans le graphe existant, en suivant le cas d’usage de recherche de déclaration étudié dans Serena. L’algorithme de classement PageRank d’Aider et les ponts d’exécution de MCP Compressor restent des références de recherche.

Les fonctions historiques de Claude Code sont conservées dans les références privées du dépôt et vérifiées par empreinte. Le runtime utilise désormais un extrait Unicode et un allocateur de budget Mana dont les choix sont évalués sur le coût du texte sérialisé. Le paquet npm n’embarque pas ces fonctions historiques. L’historique Git privé conserve les anciens commits. Une diffusion publique demanderait un contrôle de l’intégralité des livrables et de leur historique.
