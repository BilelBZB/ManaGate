# Installer l’alpha native de Mana Gate

Le paquet contient la CLI `mana`, le noyau Rust et les modules TypeScript avec leurs dépendances de production. Installer Git et Node.js 22 ou supérieur pour utiliser l’ensemble de la CLI. Les commandes ci-dessous utilisent GitHub CLI déjà connecté au dépôt privé. L’installation consiste à extraire une archive dans un nouveau dossier utilisateur.

## Windows x64, PowerShell

```powershell
$ErrorActionPreference = 'Stop'
$manaRepo = 'BilelBZB/ManaGate'
$manaReleases = gh release list --repo $manaRepo --limit 80 --json tagName,isDraft | ConvertFrom-Json
$manaTag = ($manaReleases | Where-Object { !$_.isDraft -and $_.tagName -like 'native-alpha-*' } | Select-Object -First 1).tagName
if (!$manaTag) { throw 'Aucune alpha native publiée' }
$manaDir = Join-Path $env:LOCALAPPDATA "Programs\ManaGate\$manaTag"
if (Test-Path -LiteralPath $manaDir) { throw "Dossier déjà présent : $manaDir" }
New-Item -ItemType Directory -Path $manaDir | Out-Null
$manaAsset = 'mana-alpha-win32-x64.tar.gz'
gh release download $manaTag --repo $manaRepo --dir $manaDir --pattern $manaAsset --pattern "$manaAsset.sha256"
if ($LASTEXITCODE) { throw 'Échec du téléchargement' }
$manaArchive = Join-Path $manaDir $manaAsset
$manaExpected = ((Get-Content -LiteralPath "$manaArchive.sha256" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $manaArchive -Algorithm SHA256).Hash -ne $manaExpected) { throw 'Empreinte invalide' }
tar.exe -xzf $manaArchive -C $manaDir
if ($LASTEXITCODE) { throw 'Échec de l’extraction' }
$env:PATH = (Join-Path $manaDir 'mana') + ';' + $env:PATH
Get-Command mana.exe
```

Utiliser le répertoire d’un projet Git existant comme répertoire courant. La première commande utilise le chemin Rust de l’alpha. La deuxième utilise le parcours habituel de réduction et de stockage. La troisième affiche les statistiques de session.

```powershell
mana.exe reduce --memory -- git status
mana.exe reduce -- git status
mana.exe gain
```

## Linux x64 et macOS Intel

```sh
set -eu
mana_repo=BilelBZB/ManaGate
mana_tag=$(gh release list --repo "$mana_repo" --limit 80 --json tagName,isDraft --jq '[.[] | select(.isDraft == false and (.tagName | startswith("native-alpha-")))][0].tagName')
case "$mana_tag" in native-alpha-*) ;; *) exit 1 ;; esac
test "$(uname -m)" = x86_64
case "$(uname -s)" in
  Linux) mana_asset=mana-alpha-linux-x64.tar.gz ;;
  Darwin) mana_asset=mana-alpha-darwin-x64.tar.gz ;;
  *) exit 1 ;;
esac
mana_dir="$HOME/.local/opt/mana/$mana_tag"
test ! -e "$mana_dir"
mkdir -p "$mana_dir"
gh release download "$mana_tag" --repo "$mana_repo" --dir "$mana_dir" --pattern "$mana_asset" --pattern "$mana_asset.sha256"
(
  cd "$mana_dir"
  case "$(uname -s)" in
    Linux) sha256sum -c "$mana_asset.sha256" ;;
    Darwin) shasum -a 256 -c "$mana_asset.sha256" ;;
  esac
  tar -xzf "$mana_asset"
)
export PATH="$mana_dir/mana:$PATH"
command -v mana
mana reduce --memory -- git status
```

Le changement de `PATH` concerne le terminal courant. Fermer ce terminal rétablit le chemin précédent. Une installation ultérieure possède son propre dossier de version. Les preuves et sessions du projet utilisent le stockage Mana existant.

## Parcours disponibles

| Commande depuis un projet | Comportement |
|---|---|
| `mana reduce --memory -- git status` ou `git diff` après le séparateur | Rust exécute Git une fois et restitue stdout et stderr expurgés sur leurs canaux. Le code de sortie est transmis. Aucune preuve sur disque. |
| `mana reduce --memory -- git log --max-count=5` | Même chemin. Le journal par défaut et la limite numérique sont pris en charge. |
| `mana reduce --memory -- git ls-tree -r HEAD` | Même chemin pour l’arbre de HEAD, avec ou sans `-r`. |
| `mana reduce --memory -- git status --porcelain=v1` | La CLI transmet les arguments au moteur TypeScript avant de démarrer Git. La sortie explicite conserve son format. |
| `mana reduce -- git diff` | Sélection adaptative Rust et publication conditionnelle des preuves. `MANA_STORAGE=memory` active la politique mémoire pour le processus. |
| `mana recall ID stdout 0 2048` | Lecture ciblée d’une preuve effectivement conservée dans la session courante. |
| `mana doctor`, `mana gain`, `mana mcp` | Diagnostic, mesures et serveur MCP du produit. Le serveur conserve ses règles d’autorisation. |

La CLI consulte le registre natif avant de lancer une commande. Les formes non qualifiées passent au moteur TypeScript livré dans l’archive. Chaque client conserve ses approbations.

## Reproduire les essais du noyau

Depuis le dépôt, avec les dépendances Node déjà installées, Node 22+, Cargo et rustc. Sous Linux ou macOS, dans un répertoire temporaire privé propre à l’essai :

```sh
npm run build
mana_scratch=$(mktemp -d)
export CARGO_TARGET_DIR="$mana_scratch/target"
export MANA_LAB_POLICY="$mana_scratch/policy.json"
node benchmarks/native/export-policy.mjs "$MANA_LAB_POLICY"
cargo build --manifest-path native/Cargo.toml --release --locked --no-default-features --features prebuilt
export MANA_HOME="$mana_scratch/proofs" MANA_NATIVE_SESSION=DEMO
"$CARGO_TARGET_DIR/release/mana-representation-lab" capture auto git status
# Si la sortie contient result=XXXXXXXX, utiliser cet identifiant dans la même session.
"$CARGO_TARGET_DIR/release/mana-representation-lab" recall XXXXXXXX stdout
```

`memory` restitue les flux expurgés, `auto` conserve les résultats réduits, en échec, signalés ou dépassant la limite de capture en mémoire, et `store` demande la conservation explicite. Une référence n’est émise qu’après publication des deux flux et des métadonnées. Le lecteur natif vérifie les empreintes des deux flux avant d’en restituer un. Le bail de rétention couvre le délai de la commande et deux heures supplémentaires. La rétention peut temporairement dépasser son budget lorsque toutes les preuves restantes ont un bail actif. Le plafond de stockage natif est de 64 Mio par flux. Au-delà ou sur refus d’écriture, la CLI restitue l’observation expurgée. Un appel de laboratoire doit utiliser un stockage temporaire isolé par projet et une session explicite.

Les distributions de latence, les comptes de tokens, les paramètres de compilation et les conditions du comparatif sont consignés dans [les résultats du jalon](RESULTATS_ALPHA_NATIVE.md).

## Prochain chantier proposé

| Ordre | Travail | Condition pour passer à l’étape suivante |
|---|---|---|
| 1 | Qualifier le parcours Rust persistant pour la CLI quotidienne. Raccorder le choix de session et de mission, le journal des métriques et les métadonnées à tous les consommateurs existants. | `gain`, `recall`, les checkpoints et la rétention donnent les mêmes résultats sur des preuves anciennes et nouvelles. Le repli avant exécution s’exerce avec les permissions du client. |
| 2 | Migrer Maven et Liquibase. Reprendre les états RTK par phase et module, puis relier les rapports Surefire/Failsafe frais et les preuves XML immuables au contrat Mana. | Même statut processus/build/tests, mêmes identifiants, causes SQL et omissions sur les 13 fixtures Maven, puis sur des builds réels parallèles et interrompus. Le remplacement de TypeScript exige la parité métier intégrale. |
| 3 | Comparer les coûts fournisseur sur une mission longue avec correctif vérifié indépendamment. Commencer par natif, RTK et Mana, puis isoler les profils minimal et complet. | Trois répétitions appariées, ordre alterné, mêmes modèle et effort, projet et permissions. Rapporter cache, raisonnement disponible, tokens, outils, relances, retrieval, latence et réussite. Sol puis Astra selon accès. |
| 4 | Concevoir l’interface terminal native Ratatui/Crossterm à partir des besoins observés en usage réel. | Prototype futur sur enregistrements synthétiques, lecture des contrats partagés pour sessions, gains, diagnostics et preuves. Tester redimensionnement, clavier, accessibilité et retour propre au terminal sur les trois systèmes. |

Le protocole fournisseur et la première tentative de cette cohorte sont consignés dans COHORTE_ALPHA.md.

## Parcours adaptatif installé

Avec les archives contenant le nouveau lanceur, `mana reduce -- git status` sélectionne la sortie la moins coûteuse entre le texte expurgé et le résumé avec reçu. La même sélection couvre les formes qualifiées de Git, rg, grep, cat, psql et des filtres déclaratifs. Les commandes de build Windows restent gérées par le lanceur TypeScript. `mana reduce --memory -- git diff` traite les flux en mémoire.

```sh
mana reduce -- git log --max-count=30
mana reduce -- rg -nH -F -- StockController src/main/java/bench/StockController.java
mana recall <ID> stdout 0 4096
mana gain --history
mana state checkpoint
```

Le premier appel avec stockage utilise le résolveur de session et la rétention communs. Les appels ordinaires suivants réutilisent le pointeur du projet. Les missions et sessions nommées passent par le résolveur partagé. La lecture vérifie les empreintes des deux flux natifs. Le compteur local porte sur les observations conservées. Les passages directs sans preuve ne fournissent aucune télémétrie fournisseur.

## Interface terminal

Depuis le projet, lancer `mana` dans un terminal interactif. Les deux flux d’entrée et de sortie doivent être des terminaux. Les commandes scriptées gardent leur interface habituelle.

| Touche | Action |
|---|---|
| 1 à 8, Tab, flèches gauche et droite | Choisir un écran |
| Flèches haut et bas, j et k | Faire défiler les lignes |
| r | Relire les données du projet |
| c ou a dans Projects & Agents | Préparer l’activation ou la désactivation de Codex ou Claude Code |
| Entrée ou Échap | Confirmer ou annuler l’action proposée |
| q, Échap ou Ctrl+C | Quitter et restaurer le terminal |

Overview, Projects & Agents, Live Sessions, Token Analytics, Context & Memory et Mana Bridge lisent les fichiers du projet courant. Live Sessions rafraîchit les exécutions consignées. La présence d’un journal d’activation indique une configuration gérée. La procédure partagée vérifie les modifications utilisateur avant toute restauration. Settings & Doctor affiche la plateforme, le stockage et la politique. `mana doctor` effectue les sondes du runtime TypeScript.

Token Analytics présente les tokens locaux des sorties conservées et les coûts locaux de récupération. Benchmark Lab affiche le pilote fournisseur historique identifié comme tel. Pour ouvrir un relevé de cohorte, définir `MANA_BENCH_REPORT` sur son fichier local `results.jsonl`. Une lecture incomplète du stockage est signalée à l’écran. Aucun transcript brut n’est nécessaire. Le terminal lit les données dans son propre processus. Les actions de configuration explicites appellent brièvement le gestionnaire commun livré dans l’archive.

Pour le rendu expérimental de Maven et Liquibase sous PowerShell, exécuter `$env:MANA_MAVEN_RENDERER = "native"`, puis `mana run -- mvn -B verify`. La suppression de cette variable rétablit le rendu TypeScript. Les rapports XML frais, la rétention et les checkpoints utilisent le stockage commun.

## Rendu natif des observations

Dans PowerShell, `$env:MANA_RENDERER = "native"` active le rendu qualifié pour Maven, Liquibase, npm, TypeScript, Angular et PostgreSQL. Sous Linux ou macOS, utiliser `export MANA_RENDERER=native`. Le moteur normal exécute la commande et collecte ses preuves une fois. Le rendu peut ensuite utiliser Rust dans la même installation. Les anciennes commandes avec `MANA_MAVEN_RENDERER` restent disponibles pour Maven et Liquibase. Pour revenir au réglage par défaut sous PowerShell, exécuter `Remove-Item Env:MANA_RENDERER`. Sous Unix, utiliser `unset MANA_RENDERER`.

En mode MCP, le processus Rust de rendu démarre à la première observation compatible et se termine après cinq secondes sans activité. Son protocole privé accepte uniquement des observations bornées à 8 Mio. Il ne contient aucun lancement de commande ni accès au stockage. Une erreur de transport ou un rendu concurrent peut réutiliser le chemin TypeScript sur la même capture. La CLI ponctuelle utilise le même moteur de rendu en une invocation.

Le checkpoint conserve jusqu’à huit reçus natifs récents sur 256 entrées examinées, avec indication d’inventaire partiel. `mana state resume` vérifie les empreintes des deux flux et signale les reçus indisponibles ou altérés. Leur présence dans le checkpoint ne présume aucune connaissance du modèle.

Pour inspecter un échec Maven, relever l’identifiant affiché, puis lancer `mana result report <ID>` pour le manifeste et `mana result report <ID> 1` pour le premier rapport. La lecture vérifie l’empreinte de la projection archivée. Le mode natif rejette les DTD et limite la taille des messages de rendu à 8 Mio. Un rapport malformé est signalé comme inexploitable. Les entrées trop grandes pour le transport natif peuvent utiliser le parseur TypeScript sur les mêmes octets dans la limite de collecte de 16 Mio par fichier. Les deux moteurs utilisent les mêmes contrôles de fraîcheur et de rétention.
