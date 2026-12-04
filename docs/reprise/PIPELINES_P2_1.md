# Qualification des commandes composées

Le candidat intégré de P2.0b contient le commit de fusion `2b4db89` et le correctif Windows `f272ac6`. La sonde de temporisation historique échouait 2 fois en 20 essais isolés avant que le descendant ait signalé son démarrage. Avec un acquittement explicite, elle a réussi 20 essais sur 20. Le contrôle distinct sur le chemin distribué garde son échéance absolue de 1 500 ms et sa limite de 3 000 ms. Le reçu historique en échec reste consultable.

Le premier candidat P2.1 a rencontré un délai de verrou pendant le test de checkpoint concurrent. Une reproduction par signal a confirmé que la collecte des preuves Git et fichiers occupait le verrou de session. Le correctif collecte ces preuves avant le verrou et exécute Git de façon asynchrone. La lecture de l’objectif courant, la génération et l’écriture atomique du checkpoint restent dans la section protégée.

## Utilisation

Le binaire plateforme accepte un seul argument contenant le pipeline complet. Depuis PowerShell, les apostrophes extérieures empêchent l'expansion par le shell appelant.

```powershell
mana reduce --shell powershell -- 'Get-ChildItem | Select-Object -First 10'
mana reduce --shell bash -- 'git status --short | head -n 10'
```

Sous Windows, le parcours utilise Windows PowerShell avec `-NoProfile -Command`, ou Git Bash avec `-c` lorsqu'il est installé sous Program Files, puis Bash du PATH en son absence. Sur Unix, les programmes demandés sont `pwsh` et `bash`. Le shell reçoit le texte intact et décide du code de sortie. L'appelant garde le contrôle de `pipefail`, de `$?` et de `$LASTEXITCODE`. Le noyau natif masque les secrets sur deux flux distincts, y compris les résultats binaires. Une interruption renvoie 130 et un dépassement du délai renvoie 124. Le délai provient de la politique native existante. Avec la politique actuelle, la restitution intégrale évite tout stockage de preuve et tout pointeur. Le lanceur Node exige le binaire de la même installation pour ce parcours.

Le classificateur lexical sert à choisir une représentation d'une observation finale. Une forme candidate à la mesure doit encore démontrer au moins 10 % d'économie nette, conserver les diagnostics et préserver les faits sur le périmètre commun. La liste des formes actives est vide. En conséquence le binaire peut rendre directement les deux flux et le guide Codex garde sa taille initiale. La commande explicite reste facultative. Chaque invocation conserve les approbations du client sur le pipeline complet.

Claude Code traite une observation Bash après exécution. Le hook accepte le champ booléen facultatif `noOutputExpected: false` observé sur le client installé. Pour les formes non qualifiées il rend `{}` et journalise le motif. Une réponse interrompue, une image, une structure inconnue ou des diagnostics sur stderr conservent le résultat du client. La table de décision et le banc importent le même classificateur. Le shell natif Codex conserve son propre résultat. Aucune commande MCP de lancement de shell n'est exposée.

## Reproduction locale

Construire avec `node scripts/validate.mjs full`. Le profil vérifie les deux flux du parcours distribué sur des commandes synthétiques. Des tests complémentaires mesurent la latence et exercent les clients réellement installés.

```text
node benchmarks/native/pipeline-contract.mjs <binaire-mana>
node benchmarks/native/claude-pipeline-smoke.mjs <exécutable-claude>
codex sandbox -P :read-only -C <dépôt-synthétique> -- <binaire-mana> reduce --shell powershell -- "'codex-local' | Select-Object -First 1"
```

Le test Claude configure un client isolé et un serveur HTTP de fixture lié à la boucle locale. Il rend une demande Bash prédéfinie et vérifie le contenu renvoyé et le compteur de hook du produit. Le client conserve ses contrôles de permission. Ce test n'engage aucun modèle. Le test Windows complémentaire s'exécute avec le compilateur .NET Framework local. Il mesure le pic de mémoire du processus lanceur et, pour PowerShell, le pic déclaré par le shell. Les pages de ces processus peuvent être partagées. Le test d'interruption vérifie d'abord que seuls le contrôleur, Mana et le shell occupent sa console privée avant d'y envoyer Ctrl‑C.

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /out:.tmp-dist\PipelineWindows.exe benchmarks\native\fixtures\PipelineWindows.cs
& .tmp-dist\PipelineWindows.exe <binaire-mana> .tmp-dist
```

## Étude sur des observations enregistrées

Depuis la racine du worktree, utiliser le manifeste autorisé et les noms des deux répertoires privés de référence déjà obtenus en P2.0b. Répéter la commande pour `rank`, `shadow` et `qualified`.

```text
node --permission --allow-fs-read=* --allow-fs-write=.mana-replay benchmarks/pipeline-study.mjs <manifeste> <run-P2.0b> rank <summary-b-P2.0b>
```

Le banc apparie les observations physiques avec leurs reçus d'origine. Il répartit l'enveloppe d'une cellule découpée par différences successives du compte BPE. Le total des parts égale le coût physique compté une seule fois. La ligne des faits sur l'observation physique fait foi. Les faits des segments ne sont pas additifs. La langue du shell vient des métadonnées de l'appel, de son enveloppe explicite ou, à défaut, du contexte enregistré. Le banc conserve les sorties ambiguës.

- `rank` mesure les formes lexicalement admissibles avec le reducer de tête et les protections du produit.
- `shadow` évalue le coût et la qualité d'une réduction hypothétique de toutes les sorties, même lorsque la lecture de code, les effets de bord ou le format explicite écartent cette réduction du produit.
- `qualified` applique les choix livrés. Les scénarios sans rappel, ciblé, canonique et RAW ont les mêmes oracles qu'en P2.0b. Les rapports privés séparent livraison, requêtes, réponses, instructions et schémas. Le témoin complet est Mana Minimal P2.0b. Les mesures historiques Adaptive sont indiquées séparément.

Les mesures par session, les dénominateurs et le classement du corpus restent dans les reçus locaux ignorés. Une adoption parfaite par Codex est une borne haute. La baisse de tokens fournisseur et l'adoption en situation de développement restent inconnues.

## Provenance

RTK v0.49.0 `b1c0dc00649c50fbe8930f849c800d4d6ca12091` et la révision develop disponible `c089965bb45fab320403b5f560969d92b22b4f65` ont été examinés sous licence Apache-2.0. Les références lues sont `src/discover/lexer.rs`, `src/discover/registry.rs`, `src/discover/rules.rs` et `LICENSE`. L'analyse Mana reprend les principes de séparation des segments cités, de protection des formats explicites et de repli sur une forme incertaine. Elle possède un parcours lexical PowerShell distinct des règles Bash. L'exécution du texte original est toujours déléguée au shell choisi.
