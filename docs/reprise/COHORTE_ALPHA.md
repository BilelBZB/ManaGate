# Recette fournisseur de l’alpha

La cohorte `native-alpha-1` utilise la mission Stock, Sol puis Astra, effort low, et trois répétitions par profil. Les identifiants N, R, M et H correspondent à Codex natif, RTK, Mana Minimal et Mana Adaptive complet. Les ordres sont N R M H, R M H N et M H N R. Les variantes historiques A–F gardent leurs définitions.

Définir et obtenir l’autorisation du propriétaire pour le modèle, le nombre maximal de cellules et le budget de consommation avant tout appel. Le banc exige une cellule explicite et sa confirmation par variable d’environnement. Ce contrôle limite les lancements par invocation. Le client ne garantit pas de plafond de tokens au sein d’une cellule. Conserver les preuves d’autorisation et les compteurs hors des traces publiées.

## Préparation Windows

Utiliser Node 22+, Java 21, Maven, le client Codex authentifié et l’archive Mana installée. Depuis le dépôt de recherche, conserver le cache Maven hors ligne `.tmp-dist/adaptive-maven-seed`, les dépendances existantes de `benchmarks/tasks/stock/ui` et le binaire témoin RTK. Chaque essai dispose de sa propre fixture. Le banc exige les trois échecs métier sur l’état initial avant toute requête fournisseur.

```powershell
$env:PATH = 'C:\Tools\apache-maven-3.9.16\bin;' + $env:PATH
$env:MANA_BENCH_NATIVE = (Get-Command mana.exe -ErrorAction Stop).Source
$env:MANA_BENCH_RTK = (Resolve-Path .tmp-dist/rtk-benchmark/bin/rtk.exe).Path
$env:MANA_PROVIDER_APPROVED_CELL = "gpt-6.2-sol:1:N"
node benchmarks/adaptive-mission.mjs --operational --interactive --cell=gpt-6.2-sol:1:N
```

Remplacer le modèle, la répétition et la lettre pour chaque cellule. Le banc lance le client dans la fixture assignée avec la consigne commune et le sandbox workspace-write. M active les instructions minimales du projet. H expose le profil MCP complet. Les trois contrôles métier passent par l’adaptateur identique du projet, qui sélectionne le moteur assigné. Après clôture du client, le vérificateur indépendant applique uniquement les trois fichiers proposés à une autre copie et ajoute ses tests cachés. Le résultat de vérification est écrit dans le fichier `results.jsonl` indiqué par le banc.

Dans cette recette, le client interactif conserve la configuration utilisateur et les approbations habituelles. Garder la même configuration et les mêmes outils de base pour toute la répétition. Le banc réserve `--ignore-user-config` au sous-programme `codex exec`, qui accepte cette option. Le profil H utilise le serveur MCP et le rendu natif du paquet installé. Distinguer les cellules interactives des cellules non interactives dans toute comparaison.

Après la fermeture du client, rattacher le rollout local exact de la session au fichier de la cellule.

```powershell
node benchmarks/attach-stock-rollout.mjs <results.jsonl> <rollout.jsonl>
```

Le rattachement vérifie le projet, l’heure de démarrage, la consigne exacte, le modèle, l’effort et l’empreinte du transcript. Il crée `results.metered.jsonl` à côté du résultat initial. Ce fichier contient les compteurs fournisseur, les marqueurs de compaction et le résultat du vérificateur. Un échec métier reste inscrit avec ses compteurs. Une trace ne permettant pas de confirmer l’identité de la mission ou les compteurs laisse la cellule incomplète. Les traces brutes restent locales. Les tokens cachés et de raisonnement sont des sous-ensembles des totaux. `mana benchmark transcript <fichier.jsonl>` permet également d’inspecter les compteurs pris isolément.

## Première tentative

Les trois précontrôles métier ont abouti dans l’environnement de recette. Sol a signalé un refus de politique sur les trois vérifications avec un espace de travail en lecture seule. La trace contient zéro appel exécuté, 38 076 tokens d’entrée dont 32 768 cachés, et 150 en sortie. Le vérificateur a échoué. Le relevé agrégé est dans `benchmarks/reports/operational-readiness.json`. Cette cellule est exclue de l’estimation d’économies. La campagne appariée reprend dans une session interactive où la fixture est utilisable avec les approbations normales.
