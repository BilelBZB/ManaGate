# Mana Gate · Qualification Windows et premier pilote · 13 décembre 2026

**Prêt pour un pilote réversible sur ManaGate après accord. La clôture globale reste ouverte.** Le profil release a réussi ses 98 étapes. L’essai réel n’a pas été activé. La [procédure du pilote](#pilote-managate-après-accord-de-bilel) figure en fin de suivi. La [coordination publiée au commit `5af0c8b`](https://github.com/BilelBZB/ManaGate/blob/5af0c8b5363a07796f0a2f65aa7adcf28b8b68a5/docs/r2c/CONTROLES_PREALABLES_WINDOWS_f32786d.md) consigne la relecture indépendante de Claude transmise par Bilel, sans nouveau défaut bloquant. Les résultats Linux ne sont pas additionnés aux résultats Windows.

| Lot | Verdict | Motif |
|---|---|---|
| R0 | **PASS Windows** | Profil release incluant full, 98/98. Les tests de liens vont jusqu’aux assertions. Gel de TypeScript, aides, refus natifs, sécurité, conservation des preuves et stress du verrou contrôlés. |
| R6 | **Paquet autonome validé, clôture ouverte** | Les contrôles Windows et le parcours d’installation isolé sont concluants. Les écarts stricts OEM sont documentés. Le benchmark A/B/C/D du candidat reste non exécuté. |
| R2 | **PASS sur le corpus de sortie** | 10/10 sections, 13/13 faits critiques, 29,12 % du coût de référence et 36/36 réponses complètes dans leur budget. |
| Graph R2b | **PASS fonctionnel, 62 GAP** | 370/370 obligations, aucune divergence ni perte. Les 62 refus de couverture restent soumis à décision explicite. |

Le [registre de corrections](https://github.com/BilelBZB/ManaGate/blob/c5f45aa39a74e3de9dd042e3ded33f25e56cf513/docs/r2c/CORRECTIONS_WINDOWS_FINAL.md) garde ses résultats initiaux. Le rapport de `e45f3ad` reste en échec à 95/98, SHA-256 `d2ce204994a4710733a0629581f3bf58411ec26a52b8177bc6954db8e9b996bd`. Son manifeste historique de 526 fichiers est conservé. L’[état préalable du 12 décembre](https://github.com/BilelBZB/ManaGate/blob/8d88e3f441680acf2e5e26a55811bf187f687df2/docs/r2c/CONTROLES_PREALABLES_WINDOWS_f32786d.md) conserve les anciens EPERM. Le présent suivi remplace ses conclusions de disponibilité et son ancien seuil disque. Les [critères R0, R6 et R2](CLOTURE_R0_R6_R2.md) et le [périmètre Graph](R2B_GRAPH_CLOTURE_2b057e7.md) restent distincts.

## Candidat et paquet retenu

- Branche `codex/fix-qualif-windows-20261212`, sources et validateur testés à `79cb937d9c4367a82b5e46ff01a77da87d8c8cdc`, arbre `604d574ed305275930a06878b0739f47bdce88c4`. Depuis `f32786d86027afecd8cfff9d968bdac210189f5b`, les seules différences avant recette sont deux rapports et la dérogation disque dans `scripts/validate.mjs`. Aucun changement du produit ni intégration de `472a200`. Les commits de coordination `5af0c8b5363a07796f0a2f65aa7adcf28b8b68a5` et de publication du présent suivi sont documentaires. Ce fichier reste le suivi opérationnel unique.
- Windows x64, Node 22.21.1, Rust et Cargo 1.100.1, cible `x86_64-pc-windows-gnu`, Git `2.56.1.windows.2`. Build release `--offline --locked --no-default-features --features prebuilt`. Les caches Cargo et Node existants ont servi au profil.
- Racine du worktree de recette, notée W dans les chemins locaux, `$HOME\Documents\Personal\ManaGate\.tmp-dist\w12\work`. Tous les noms de reçus commençant par `../` partent de W. Les journaux détaillés et les binaires restent locaux.

**Dossier natif retenu**, produit par la dernière étape du profil et utilisé tel quel, sans renommage, installation globale ni reconditionnement de livraison.

```text
$HOME\Documents\Personal\ManaGate\.tmp-dist\w12\work\.mana-validation\2026-12-12T23-07-08.524Z-44700\native-package
```

| Objet | SHA-256 |
|---|---|
| `mana.exe` du paquet et `bin/mana.exe` épinglé, 57 357 312 octets | `3c9ad9e5590c9b57bf62da39db9bca42c2a157456e8fa17549014a765a261a5b` |
| `MANIFEST.json`, tailles et empreintes des 44 entrées | `1041ed1b49969cbbafb44e1d8e172fb163bc5727c4a4c408323f99b1861f3ff3` |
| Inventaire de 45 fichiers, manifeste inclus, 58 018 839 octets | `3905fe95baf44434c37f3a9d4e8885ded3fe3639264eba074ba4eda06e7d0526` |
| Reçu final `report.json` | `5a9b8811fb14b542d2db69b49f2db735a00ab28d46972b68d045551d67dc8686` |

L’inventaire par fichier est dans `../final-package-Ot9f9v/package-evidence/inventory.json`. Son empreinte d’ensemble utilise les chemins relatifs POSIX triés, avec, pour chaque ligne UTF-8, le SHA-256 en minuscules, deux espaces, le chemin et LF. Contrôle indépendant du manifeste contre les 43 ressources attendues, dont 25 licences et 7 notices. Licence et provenance bpe-openai présentes. Aucun `dist/` ou marqueur `.mana-hybrid`. Aucune occurrence des chemins locaux recherchés en UTF-8 ou UTF-16LE sur les 45 fichiers.

Le smoke sans Node ni Python réussit 9/9. Les 14 cas CLI sur PATH vide réussissent 14/14, y compris les refus attendus. Le contrat `self-install-contract.mjs` confirme sur une nouvelle fixture privée la vérification, l’installation, trois refus, l’auto-mise à jour, la préservation des données, le retour arrière et la désinstallation de cette seule installation d’essai (`../final-install-Vdpl9w`). L’archive hybride du profil ne sert pas au pilote.

## Traçabilité de la campagne

La commande finale dans W utilise le lanceur local de recette. Le seuil dérogatoire est de **10 000 000 000 octets**. Les heures de cette section sont en UTC.

```powershell
node ../job.cjs resume13 node scripts/validate.mjs release --windows-f32786d-10gb --keep-going --reuse=2026-12-12T22-05-09.318Z-34564
```

| Reçu sous `W/.mana-validation/` | État conservé et décision |
|---|---|
| `2026-12-12T20-58-09.634Z-43964` | **FAIL 97/98**. Après 91 positions, le natif ne trouve plus Git à `src/assertion-intersection.ts:8:7` à 21 h 14 min 35 s. Le Git initial était en 2.51.2. Le nouveau `git.exe` a été créé à la même seconde. Échec d’environnement, distinct d’un refus de typage. La position repasse isolément (`../graph-point-gpvoGn`), puis dans la campagne. Empreinte de Git modifiée, aucun transfert de ce reçu au suivant. |
| `2026-12-12T22-05-09.318Z-34564` | **INTERROMPU** par redémarrage, reçu brut resté `running`. 39 étapes terminées, 1 090 positions Graph enregistrées. Vérification du PID disparu et des empreintes, copie de la trace dans `../final-git-EwpGuR`. Seul le verrou orphelin autorisé a été renommé en `active.2026-12-12T22-05-09.318Z-34564.interrupted.lock`. |
| `2026-12-12T23-07-08.524Z-44700` | **PASS 98/98**. Du 12 à 23 h 07 au 13 à 01 h 43. Code 0, aucune étape bloquée ou perturbée, arbre propre et inchangé, 69 étapes exécutées et 29 reprises par le validateur. Le contrat Graph élargi a redémarré à la première position. |

La chaîne a été vérifiée à nouveau avec `reuseReader`, sur les mêmes outils, verrous de dépendances, identité des commandes, dépendances et binaires. Les 179 journaux et annexes des 98 étapes et les trois exécutables épinglés correspondent à leurs empreintes (`../chains13-KAYBvB/chains.json`). Le reçu parent des 29 reprises a pour SHA-256 `bcaf8015734311cd12ec35c147cf1dbfbe9d2fd15f5c30567636b392e4f5fb8f`. Les constructions, tests Rust et paquets ont été exécutés à nouveau. C: comptait 56 737 165 312 octets libres au début de la reprise, au moins 56 568 090 624 aux six contrôles avant compilation et 52 569 341 952 à la fin. Aucun autre déplacement de verrou, aucune purge ou modification de worktree concurrent.

## Liens et contrôles obligatoires

Le réglage Windows `AllowDevelopmentWithoutDevLicense` vaut 1. Les processus Node ordinaires et `node --test` ont un jeton d’intégrité moyenne, sans `SeCreateSymbolicLinkPrivilege` visible. Le test effectif établit la capacité de ce processus. Aucune élévation ou modification de droits. Les sondes vérifient le type du lien et l’égalité des cibles résolues. Reçus `../prereq-kNrt0k`, `../prereq-CjnJdw` et `../prereq-PUnAZ4`.

| Contrôle | Lien effectivement créé | Résultat dans le profil final |
|---|---|---|
| Integration | `GEMINI.md` vers `AGENTS.md` | Rejoué, 30 scénarios, 210 comparaisons natives, 0 écart. |
| Checkpoint | `no-node/git.exe` vers Git hôte et `link.txt` vers `a.txt` | Rejoué, 40 scénarios, 307 comparaisons natives, 0 écart. |
| Maven | `TEST-link.xml` vers `outside.xml` | Le collecteur écarte le rapport externe. Test nº 29 exécuté dans le journal parent accepté, sans directive SKIP. 212/212 tests Node, aucun ignoré. |

Les contrôles ciblés indépendants dans `../links-target-JzMY7u` avaient déjà donné 210/210, 307/307 et 5/5 pour Maven. Dans le profil, Rust réussit 125 tests de bibliothèque et 4 du lanceur. **NON EXÉCUTÉ** hors des critères de clôture, le test `dashboard::tests::capture_terminal_frames` exige un terminal interactif et un répertoire privé. Il ne figure pas parmi les réussites.

- **R0 et R6** — 143 cas d’aide, 155 requêtes MCP, 52 cas MCP context, 18 cas Hook Replace, 9 177 contrôles du shim Windows et 400 commandes de parité retrieval sans écart. Stress du verrou avec huit concurrents et 320 puis 620 incréments. Activation native testée uniquement sur fixtures, 50 contrôles sur 12 profils.
- **Maven et encodage** — 14/14 rendus TS et natifs Maven/Liquibase. Le témoin historique en flux brut reste à 0/14. Le shim MCP vérifie huit points, deux lancements et deux preuves. Le contrat des flux Windows a bien tourné, 48 vérifications et 3 cas cmd. `run-parity` sur 131 étapes reste **FAIL en parité historique stricte**, 43 différences sur les entrées OEM. Le contrat fonctionnel fondé sur les octets connus donne 0 écart résiduel. Le détail des inventaires rg diffère intentionnellement du rendu TS figé.
- **Hors profil** — `../checks13-FyD4iA` contient les comparaisons de tokenisation avec `98fd5c3`, 229 602 tokens de chaque côté, 0 différence sur 140 textes. Unicode, 0 écart sur les 62 588 cas historiques et les 63 160 cas du checkout lors du test. Les deux opérations par chemin SQLite passent aux longueurs 176, 248, 252 et 268, en ASCII et avec accents et espaces. Les six cas d’inventaire rg passent.
- **R2** — Le contrat natif et les deux contrôles `skill-selection-v3` et `skill-multi-control` ont été exécutés. Sur `oj4-control-v3`, 8 questions, 11 passages verbatim, 1 abstention, 2 138/7 341 tokens, aucun fait critique perdu. Les 36 compositions totalisent 6 180 tokens livrés pour 5 318 tokens de parties. Les contrôles négatifs sont détectés et les 201 cas de parité des skills concordent. Les corpus antérieurs conservent leurs limites, notamment 12/14 sections et 23/23 faits en multi, et 7/8 sections sur le contrôle de section.

## Graph et limites de couverture

Le contrat élargi a traité les 2 040 positions en CLI ordinaire, en 6 559 487 ms. Les 4 080 paires de début et fin ont été contrôlées par moteur, position, code de sortie et résultat. 84 refus communs, 1 894 réponses identiques sur les 1 956 de l’oracle, 62 refus natifs connus, 0 refus inattendu et 0 divergence. Les 370 obligations sont satisfaites. SHA-256 du dump `fd8f9960a5af033da6da28ccaa0a40e0660fc90541a81da0a52feda998da1fb8`.

Comparaison sur les mêmes clés avec les références du socle `ec3a023` dans `../diff13-KYAUGl`. Aucune perte, aucun nouveau refus, aucune divergence, aucun changement d’oracle, aucune position manquante. Gains de 24 sur les règles et d’un sur le composite. Le composite compte 47 réponses identiques, 10 refus et 44 obligations. Les contrats scope (20 réponses), result (13 cas) et batch-boundary (10 contrôles) sont conformes.

Le contrat historique `--reference=dd343a0944d608fae33161b84253d85f312477c6` a été exécuté séparément, en CLI ordinaire, sur 617 positions. 584/584 réponses, 93/93 obligations, 0 refus supplémentaire et 0 divergence. Le reçu `../graph13-Q4iU1a` contient aussi les sept tirages figés de 150 positions, chacun en `--batch-diagnostic` avec 16 recoupements CLI. Arbres ManaGate `ec6df5a35f7acdf153ab21505cf891eb81e499c3` et Angular `b12cda66d61e77d4f393a582445f98c2210184bc`. Les tirages avec répétition servent au décompte absolu. Les différentiels utilisent les positions distinctes et ne montrent aucune perte ni changement d’oracle.

| Projet et graine | Distinctes | Identiques | Refus communs | Refus en plus | Divergences | Couverture de l’oracle |
|---|---:|---:|---:|---:|---:|---:|
| mana-11 | 150 | 69 | 81 | 0 | 0 | 100 % |
| mana-42 | 149 | 58 | 92 | 0 | 0 | 100 % |
| mana-99 | 150 | 65 | 85 | 0 | 0 | 100 % |
| mana-5 | 149 | 64 | 86 | 0 | 0 | 100 % |
| angular-11 | 148 | 59 | 91 | 0 | 0 | 100 % |
| angular-7 | 147 | 60 | 90 | 0 | 0 | 100 % |
| angular-99 | 149 | 78 | 72 | 0 | 0 | 100 % |

<details>
<summary>Les 62 refus de couverture à soumettre à Bilel, par fichier et ligne:colonne</summary>

Sous `benchmarks/native/fixtures/impact-rules/`. Les refus ne sont pas acceptés pour la clôture par le seul fait que le contrat les reconnaît.

| Fichier | Positions |
|---|---|
| `src/any-key-table.ts` | `8:39`, `9:61` |
| `src/assertion-intersection.ts` | `11:21`, `12:53`, `14:56`, `17:32`, `18:51`, `23:22`, `24:50`, `27:38`, `30:24`, `31:51`, `33:62`, `36:24`, `37:52`, `39:74`, `42:22`, `43:51`, `44:51`, `46:72`, `49:24`, `50:55`, `52:66` |
| `src/confined-literal.ts` | `2:22`, `6:29`, `6:56` |
| `src/enum-computed.ts` | `2:26`, `2:68`, `3:54`, `5:37` |
| `src/guard-family.ts` | `11:36`, `12:51` |
| `src/guard-flow-catch.ts` | `2:24`, `2:41`, `11:107` |
| `src/guard-flow.ts` | `1:37`, `2:37`, `11:87`, `12:90`, `13:80`, `14:83`, `15:99` |
| `src/inline-union-family.ts` | `1:38`, `1:75`, `9:55`, `11:52` |
| `src/namespace-flow-bad.ts` | `1:14` |
| `src/namespace-flow-negative.ts` | `4:38` |
| `src/nullish-record-flow.ts` | `8:31`, `10:105`, `10:126` |
| `src/spread-context.ts` | `10:26`, `11:53` |
| `src/tuple-number-index.ts` | `2:28`, `4:81` |
| `src/tuple-open-shapes.ts` | `5:27`, `6:26`, `7:27`, `11:66`, `12:69`, `13:71`, `17:88` |

</details>

## Réserves et décisions encore ouvertes

- **R6 et Graph** — Décision de Bilel sur les 62 limites. **Benchmark non lancé** pour A/B/C/D sur ce candidat. L’autorisation du pilote n’emporte pas celle d’une campagne comparative ou fournisseur.
- **Recherche littérale** — Dans le contrat MCP du candidat, `native/src\lot A\café.rs:` donne deux lignes et `native/src/lot A/café.rs:` zéro. Sur le corpus de recette `ec3a023`, les [mesures antérieures](CORRECTIONS_WINDOWS_FINAL.md#mesures-locales-de-recette) retrouvent 481/481 lignes et 87/87 fichiers en cinq recherches guidées dans les deux ordres, après un inventaire initial sans ligne complète. Cela ne démontre pas une récupération autonome. Context Mode retrouvait 378 et 350 lignes.
- **Latences historiques**, conservées avec leur provenance, sans nouvelle campagne. Surcoûts CLI médians de +247,32 ms pour status et +275,23 ms pour diff, au-dessus du repère indicatif de 100 ms. Démarrage MCP Mana de 208,1 et 213,2 ms, Context Mode de 520,1 et 484,5 ms. Aucune conclusion de coût fournisseur.
- **Pilote réel** — Accord explicite de Bilel requis. Les deux appels et leur restauration en conditions réelles restent NON EXÉCUTÉS. Aucune modification réelle de client ou de magasin durant cette préparation. La première décision attendue est l’accord pour l’essai borné ci-dessous, en connaissance des limites. Cet accord n’accepte pas les refus Graph pour la clôture.

Le registre local `../resume13-Io5qsX/preuves-79cb937.json` réunit 395 empreintes relatives au dépôt canonique. SHA-256 `713ac7d5f43d44d75d857bb989c2c5920e3d17fd4c6a6a0271839f7cfdb634db`. Les travaux concurrents, reçus d’échec et d’interruption sont conservés.

## Pilote ManaGate après accord de Bilel

**Préparé, non activé.** Les blocs PowerShell ont été analysés sans lancement de client. Le contrôle initial des 44 empreintes et une relecture Git sur magasin isolé ont été vérifiés. Les clients réels et leur reconnaissance n’ont pas été testés. Utiliser uniquement le worktree de recette `.tmp-dist\w12\work` du dépôt ManaGate, hors production. Le checkout canonique contient des travaux distincts. Aucune installation globale. Le [guide d’adoption](../adoption-claude-codex.md) prévoit `--adoption` pour activer le guide et le seul outil MCP `mana_lookup`. Tester Claude Code, le désactiver, vérifier la restauration, puis répéter avec Codex. Aucun hook à ajouter.

### 1. Préparer et sauvegarder

Après accord explicite pour le pilote, ouvrir un PowerShell dédié. Garder cette console pour tout l’essai. Réserver le worktree à cette seule opération. Si une autre session y travaille, si le projet est déjà activé, si la branche ou le contenu diffère, arrêter. Ne pas utiliser MyPilot, MyERP ni un dossier de fixture. La confiance du dossier, l’approbation du serveur et tout éventuel budget fournisseur relèvent de Bilel. Ne faire aucune requête facturable sans budget explicite.

```powershell
$ErrorActionPreference = 'Stop'
$root = Join-Path $HOME 'Documents\Personal\ManaGate\.tmp-dist\w12\work'
Set-Location -LiteralPath $root
$sha = '79cb937d9c4367a82b5e46ff01a77da87d8c8cdc'
$run = '2026-12-12T23-07-08.524Z-44700'
$pkg = Join-Path $root ".mana-validation\$run\native-package"
$mana = Join-Path $pkg 'mana.exe'
$manifest = Join-Path $pkg 'MANIFEST.json'
function Assert-ManaPilotTree {
    $branch = git branch --show-current
    if ($LASTEXITCODE -ne 0 -or $branch -ne 'codex/fix-qualif-windows-20261212') { throw 'Branche inattendue' }
    $state = git status --porcelain
    if ($LASTEXITCODE -ne 0 -or $state) { throw 'Worktree indisponible' }
    git diff --quiet $sha HEAD -- . ':(exclude)docs/r2c/CONTROLES_PREALABLES_WINDOWS_f32786d.md'
    if ($LASTEXITCODE -ne 0) { throw 'Source différente du candidat' }
    if (Test-Path -LiteralPath '.tmp-dist\local-validation\active.lock') { throw 'Validation active' }
}
Assert-ManaPilotTree
if ((Get-FileHash -LiteralPath $manifest).Hash -ne '1041ed1b49969cbbafb44e1d8e172fb163bc5727c4a4c408323f99b1861f3ff3') { throw 'Manifeste différent' }
$entries = (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).files
foreach ($item in $entries) {
    $file = Join-Path $pkg $item.path
    if ((Get-Item -LiteralPath $file).Length -ne $item.size -or
        (Get-FileHash -LiteralPath $file).Hash -ne $item.sha256) { throw $item.path }
}
if ($entries.Count -ne 44 -or (Test-Path "$pkg\.mana-hybrid") -or (Test-Path "$pkg\dist")) { throw 'Paquet inattendu' }
$backup = Join-Path $env:LOCALAPPDATA ('ManaGate-Pilot-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup | Out-Null
$backup
$files = 'CLAUDE.md','.mcp.json','AGENTS.md','AGENTS.override.md','.codex/config.toml','.codex/hooks.json','.claude/settings.local.json'
function Get-ManaPilotState {
    foreach ($rel in $files) {
        $path = Join-Path $root $rel
        $digest = 'ABSENT'
        if (Test-Path -LiteralPath $path) {
            $item = Get-Item -LiteralPath $path -Force
            if ($item.PSIsContainer -or $item.LinkType) { throw "Cible à examiner $rel" }
            $digest = (Get-FileHash -LiteralPath $path).Hash
        }
        "$digest  $rel"
    }
}
foreach ($dir in '.claude','.codex') {
    if ((Test-Path -LiteralPath $dir) -and (Get-Item -LiteralPath $dir -Force).LinkType) { throw $dir }
}
$before = @(Get-ManaPilotState)
$before | Set-Content -LiteralPath "$backup\before.txt" -Encoding UTF8
foreach ($rel in $files) {
    if (Test-Path -LiteralPath $rel) {
        $dest = Join-Path $backup $rel
        [IO.Directory]::CreateDirectory((Split-Path -Parent $dest)) | Out-Null
        [IO.File]::Copy((Join-Path $root $rel), $dest, $false)
        if ((Get-FileHash -LiteralPath $dest).Hash -ne (Get-FileHash -LiteralPath $rel).Hash) { throw $rel }
    }
}
function Invoke-ManaPilotJson {
    $reply = & $mana @args
    if ($LASTEXITCODE -ne 0) { throw 'Commande Mana en échec' }
    $reply -join [Environment]::NewLine | ConvertFrom-Json
}
function Assert-ManaPilotStopped {
    $servers = Get-Process -Name mana -ErrorAction SilentlyContinue | Where-Object Path -eq $mana
    if ($servers) { throw 'Binaire du pilote encore actif. Fermer normalement le client puis revérifier.' }
}
function Assert-ManaPilotRestored {
    $delta = Compare-Object $before @(Get-ManaPilotState)
    if ($delta) { $delta; throw 'Restauration incomplète' }
    Assert-ManaPilotTree
}
Assert-ManaPilotStopped
Assert-ManaPilotRestored
$initial = Invoke-ManaPilotJson adoption report
if ($initial.clients | Where-Object installed -ne 'inactive') { throw 'Activation préexistante à examiner' }
$env:MANA_HOME = Join-Path $backup 'pilot-home'
New-Item -ItemType Directory -Path $env:MANA_HOME | Out-Null
$doctor = Invoke-ManaPilotJson doctor
if ($doctor.runtime -ne 'rust') { throw 'Moteur inattendu' }
$doctor.clients
$env:MANA_SESSION_ID = 'pilotproof'
$projectHead = git rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0) { throw 'HEAD indisponible' }
& $mana run -- git rev-parse --verify HEAD
if ($LASTEXITCODE -ne 0) { throw 'Preuve Git absente' }
$proof = Invoke-ManaPilotJson recall last --lines stdout 1 1
if ($proof.stream -ne 'stdout' -or $proof.text.Trim() -ne $projectHead) { throw 'Preuve Git différente' }
$proof | ConvertTo-Json | Set-Content -LiteralPath "$backup\proof.json" -Encoding UTF8
```

Conserver le chemin affiché de `$backup` en privé. Les fichiers peuvent contenir des secrets. Pour la syntaxe vérifiée, voir `native/src/integration/activation.rs` et `native/src/integration.rs`. Le profil écrit `CLAUDE.md` et `.mcp.json` pour Claude, le guide Codex et `.codex/config.toml` pour Codex. Le guide est `AGENTS.override.md` s’il existe et contient du texte, sinon `AGENTS.md`. Les deux fichiers de hooks sont des témoins. Lancer les clients depuis cette console pour leur transmettre `MANA_HOME`. Contrôler que le serveur hérite bien de cette variable. Une règle de filtrage du client peut l’empêcher. Si la réception dans ce magasin n’est pas observée, interrompre l’essai sans modifier la configuration globale.

### 2. Essai réel séquentiel

Définir ces fonctions dans la même console. Une nouvelle entrée MCP demandée et réussie doit faire progresser `guideConfirmed`. La fonction `record_adoption` attend précisément `springboot-tdd check-xxxxxxxx` avec les huit chiffres hexadécimaux du guide concerné. Ni le libellé « Guide check » ni son point final n’entrent dans la requête. Une liste d’outils ou un succès ancien ne suffit pas.

```powershell
function Start-ManaPilot([ValidateSet('claude','codex')][string]$Client) {
    Assert-ManaPilotRestored
    $initial = Invoke-ManaPilotJson adoption report
    if ($initial.clients | Where-Object installed -ne 'inactive') { throw 'Profil déjà actif' }
    if (Test-Path -LiteralPath "$backup\$Client-before.json") { throw 'Conserver les témoins du précédent essai' }
    $initial | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath "$backup\$Client-before.json" -Encoding UTF8
    $state = Invoke-ManaPilotJson activate $Client --adoption
    if ($state.state -ne 'active') { throw 'Activation non confirmée' }
    $now = (Invoke-ManaPilotJson adoption report).clients | Where-Object client -eq $Client
    if ($now.installed -ne 'active' -or !$now.adoptionEnabled) { throw 'Profil incorrect' }
    git status --short
}
function Test-ManaPilot([ValidateSet('claude','codex')][string]$Client) {
    $base = Get-Content -LiteralPath "$backup\$Client-before.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    $old = $base.clients | Where-Object client -eq $Client
    $health = Invoke-ManaPilotJson doctor
    if ($health.clients.$Client -ne 'active') { throw 'Client non installé dans ce projet' }
    $report = Invoke-ManaPilotJson adoption report --verify
    $report | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath "$backup\$Client-after.json" -Encoding UTF8
    $now = $report.clients | Where-Object client -eq $Client
    $now | Select-Object client,installed,recognition,successfulMcpUse,calls,successful,requested,guideConfirmed
    $call = $now.recent | Where-Object { $_.id -gt $old.calls -and $_.kind -eq 'skill' -and $_.success -and $_.origin -eq 'requested' }
    if ($now.installed -ne 'active' -or !$now.adoptionEnabled -or $now.recognition -ne 'recognized' -or
        $now.successfulMcpUse -ne 'observed' -or !$call -or $now.successful -le $old.successful -or
        $now.guideConfirmed -le $old.guideConfirmed) { throw 'Appel non prouvé. Passer à la désactivation.' }
}
function Stop-ManaPilot([ValidateSet('claude','codex')][string]$Client) {
    if ($env:MANA_HOME -ne (Join-Path $backup 'pilot-home') -or
        !(Test-Path -LiteralPath "$backup\$Client-before.json") -or
        (Get-Location).Path -ne $root) { throw 'Vérifier le contexte du pilote' }
    $state = Invoke-ManaPilotJson deactivate $Client
    if ($state.state -ne 'inactive') { throw 'Désactivation non confirmée' }
    if ((Invoke-ManaPilotJson adoption report).clients | Where-Object installed -ne 'inactive') { throw 'Profil encore actif' }
    Assert-ManaPilotRestored
    Assert-ManaPilotStopped
    'Profils inactifs, serveur arrêté et fichiers restaurés'
}
```

**Claude Code en premier.** Après accord, exécuter les deux commandes séparément. Vérifier les changements annoncés avant d’ouvrir le client.

```powershell
Start-ManaPilot claude
claude
```

Dans le client, examiner la demande de confiance et le serveur de projet `mana` dans `/mcp`. Vérifier que la commande pointe vers le binaire du paquet retenu. Après approbation et seulement si l’appel réel est autorisé, donner cette instruction une seule fois à chaque client dans sa propre session.

> Lis dans ton guide de projet le marqueur « Guide check » de ton client. Appelle exactement une fois l’outil MCP mana_lookup du serveur mana, avec kind égal à skill et query composé de springboot-tdd, d’une seule espace et du marqueur check-xxxxxxxx exact, sans point final. Donne le résultat renvoyé. N’utilise ni commande shell ni outil de substitution. Ne modifie rien.

Quitter normalement Claude, puis exécuter la vérification. Exécuter l’arrêt même si le contrôle échoue, avant tout autre essai.

```powershell
Test-ManaPilot claude
Stop-ManaPilot claude
```

**Codex ensuite**, uniquement si l’appel Claude est prouvé et le contrôle de restauration réussi. Répéter la vérification de confiance, `/mcp` et la même instruction avec le marqueur Codex. Quitter Codex avant les deux dernières commandes.

```powershell
Start-ManaPilot codex
codex
Test-ManaPilot codex
Stop-ManaPilot codex
```

### 3. Arrêt ou reprise après incident

Si le client refuse ou si une étape échoue, le fermer et lancer uniquement `Stop-ManaPilot claude` ou `Stop-ManaPilot codex` selon le client en cours, dans la console du pilote avec le même `MANA_HOME`. La désactivation gérée restitue les originaux et retire ses seuls fichiers créés si leur contenu est intact. En cas de conflit, conserver le journal et les sauvegardes. Ne forcer aucune restauration. Vérifier manuellement la différence avant de poursuivre.

Si la console est perdue, reprendre les définitions de chemins et de fonctions sans refaire la sauvegarde ni activer. Renseigner `$backup` avec le chemin conservé (`$backup = Read-Host 'Chemin complet de la sauvegarde'`), puis exécuter les lignes suivantes avant l’arrêt du client concerné.

```powershell
$env:MANA_HOME = Join-Path $backup 'pilot-home'
$before = @(Get-Content -LiteralPath "$backup\before.txt" -Encoding UTF8)
(Invoke-ManaPilotJson adoption report).clients | Select-Object client,installed
```

Après restauration, fermer la console dédiée. Le pilote utilise le dossier natif directement. Aucun `mana self rollback` n’est nécessaire sans installation antérieure. Le paquet, les preuves et la sauvegarde restent en place. Ne pas arrêter un processus de force. Ne commiter aucune configuration du pilote.
