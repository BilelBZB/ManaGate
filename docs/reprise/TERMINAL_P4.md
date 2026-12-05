# Terminal et distribution Windows

Le lanceur natif ouvre les huit vues dans un terminal interactif avec `mana` sans argument. Les commandes CLI, le worker et le serveur MCP gardent leurs sorties habituelles. La TUI utilise la palette olive et or, les demi-cellules RVB, le dessin compact et le dessin ASCII de l’identité livrée. Une fenêtre étroite réserve sa largeur au contenu. `NO_COLOR=1` utilise les couleurs du terminal. Avec Windows Terminal ou `COLORTERM=truecolor`, les cellules utilisent les couleurs originales.

| Vue | Source | Utilisation |
|---|---|---|
| Overview | Projet courant, index présent sur disque, dernière observation | Vérifier le périmètre de travail |
| Projects & Agents | Journaux d’activation du projet | C pour Codex minimal, A pour Claude, puis Entrée ou Échap |
| Live Sessions | Résultats de la session courante | Rafraîchissement toutes les trois secondes |
| Token Analytics | Compteurs o200k, modes de livraison, événements de récupération | Économie locale et coûts enregistrés |
| Context & Memory | État, checkpoint, index Java, catalogue partagé des skills | Identifier la source à consulter |
| Mana Bridge | Missions et révisions de la session | Retrouver la commande de reprise |
| Benchmark Lab | Reçu choisi par `MANA_BENCH_REPORT`, ou pilote historique Sol embarqué | Identifier la provenance et le statut métier |
| Settings & Diagnostics | Stockage sélectionné et reçu explicite `MANA_VALIDATION_REPORT` | Vérifier le profil et l’état des contrôles |

Les flèches horizontales ou Tab changent de vue, 1 à 8 ouvrent directement un écran. J/K et les flèches verticales font défiler. R relit les données. Q quitte. L’absence de session, d’index, de reçu ou de mission s’affiche dans la vue concernée. Les lectures de résultats sont bornées ; le terminal signale un total partiel. L’index sur disque peut nécessiter un `mana graph index` après une modification de code. Les options de présentation P3 restent expérimentales.

## Installer et vérifier une version

Dans le dossier qui contient l’archive et l’empreinte de cette même qualification locale, donner un nom de **nouveau dossier vide** à chaque version. Prérequis pour les commandes TypeScript et MCP : Node 22 ou version compatible et Git sur le PATH. Les modules Node du produit, les tables BPE, le moteur Rust, la TUI et les notices sont dans le paquet. Les essais Maven exigent en plus le JDK et Maven du projet.

```powershell
$archive = (Resolve-Path .\mana-alpha-win32-x64.tar.gz).Path
$expect = ((Get-Content -LiteralPath ($archive + '.sha256') -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expect) { throw 'Archive invalide' }
$installDir = Join-Path $env:LOCALAPPDATA ("ManaGate/versions/" + $expect.Substring(0,12))
if (Test-Path -LiteralPath $installDir) { throw 'Ce dossier existe déjà' }
New-Item -ItemType Directory -Path $installDir | Out-Null
tar -xzf $archive -C $installDir
if ($LASTEXITCODE) { throw 'Extraction incomplète' }
$manaExe = Join-Path $installDir 'mana/mana.exe'
& $manaExe doctor
& $manaExe
```

Dans la racine du projet choisi, les commandes suivantes testent et activent uniquement ce projet. Le nom court `mana` est disponible pendant le terminal courant si son dossier est sur le PATH.

```powershell
$priorPath = $env:PATH
$env:PATH = (Split-Path $manaExe) + ';' + $env:PATH
mana reduce --memory -- git status
mana graph index
mana graph select 'stock availability'
mana skills search spring
mana gain
mana activate codex --minimal
mana deactivate codex
$env:PATH = $priorPath
```

Pour une mise à jour, vérifier et extraire l’archive suivante dans un dossier de version distinct. Si un projet utilise le MCP ou des hooks avec chemin absolu, le désactiver avec la version antérieure, puis le réactiver avec la nouvelle. Pour revenir en arrière, effectuer ces deux opérations dans l’ordre inverse et rétablir le chemin de l’ancien lanceur. Aucun service de démarrage n’est nécessaire.

## Qualification

`node scripts/validate.mjs tui` exécute la compilation et les contrats natifs. `node scripts/validate.mjs release` exécute le profil complet et qualifie l’extraction hors du dépôt. Le contrat installé vérifie les empreintes des fichiers graphiques, une recherche de symbole, le contenu d’un skill, une mission Bridge, une consultation MCP réelle et l’activation réversible. Les contrôles existants couvrent le tokenizer, les flux, Maven, la rétention et la récupération des preuves. Les archives, captures et rapports individuels sont des livrables locaux. La compatibilité de l’interface avec Linux et macOS demande une exécution sur les hôtes correspondants.

Les captures de qualification proviennent du tampon réellement dessiné dans Windows Terminal. Le test interactif explicite est nommé `dashboard::tests::capture_terminal_frames` et attend `MANA_TUI_CAPTURE_DIR` sur un dossier local existant. `benchmarks/native/render-terminal-capture.ps1 -Directory <dossier>` transforme les cellules enregistrées en PNG. Ce rendu permet de vérifier le texte et les couleurs indépendamment de la disponibilité de la capture du bureau.
