# Développer et publier Mana Gate sur le poste local

GitHub Actions est désactivé sur `BilelBZB/ManaGate`. Les trois définitions historiques sont archivées sous [docs/history/github-actions](history/github-actions/). L’autorisation explicite du propriétaire est requise pour changer cette politique. GitHub héberge le code, les branches, les PR et les versions.

## Profils

Quand la consigne disque impose uniquement TypeScript, Node et les tests Rust debug, utiliser `node scripts/validate.mjs full --debug-only`. Son reçu porte le profil distinct `full-debug-only` et énumère les étapes natives omises. La qualification de release et les contrôles exigeant un reçu `full` conservent leurs exigences habituelles.

Exécuter depuis le worktree existant avec Node 22+, Git, Cargo, rustfmt et les dépendances du lockfile présentes. Sur Windows PowerShell, `node` fonctionne directement et `npm.cmd run validate -- fast` est également disponible.

| Commande | Opérations |
|---|---|
| `node scripts/validate.mjs fast` | Contrôle des sources, compilation TypeScript incrémentale, vérification Rust et tests Rust du moteur et de la TUI |
| `node scripts/validate.mjs full` | Profil fonctionnel de jalon. Tests unitaires et d’intégration, fixtures, contrats de sécurité, redaction, RTK, processus, rétention, preuves et rendus métier |
| `node scripts/validate.mjs benchmark --samples=5` | Rejeu local apparié Git natif, RTK 0.49.0 et parcours Mana. De 2 à 50 échantillons, 10 par défaut. Temps, BPE exact, récupération, CPU et mémoire selon l’hôte |
| `node scripts/validate.mjs release` | Sur un commit propre, exécute le profil complet, assemble l’archive de l’hôte, vérifie son SHA-256, l’extrait et teste la CLI installée |

Les cibles individuelles sont `typescript`, `rust`, `unit`, `integration`, `fixtures`, `security`, `retention`, `processes`, `maven`, `tui` et `tokenizers`. La cible Maven compare les preuves Surefire/Failsafe, les causes Spring/SQL, les sorties Liquibase et les projections archivées. Les fixtures utilisent les données capturées. Pour vérifier un vrai build sur un projet local préparé, utiliser `mana run -- mvn -o -B test`, puis `mana result report <ID>`. Le test Rust de TUI vérifie les huit vues sur deux tailles. La qualification du paquet Unix lance également le test dans trois pseudo-terminaux. Sous Windows, ouvrir le paquet dans un terminal du projet, naviguer par 1–8, redimensionner la fenêtre, puis appuyer sur q et vérifier le retour au shell.

Le contrôle RTK utilise `MANA_COMPARE_RTK` ou l’exécutable déjà présent sous `.tmp-dist/rtk-benchmark/bin`. Sur Windows les compteurs CPU et mémoire concernent le processus mesuré, descendants exclus. Sur Linux le banc utilise GNU time. Les coûts d’enveloppe et la récupération sont vérifiés sur les représentations envoyées. Les compteurs fournisseur relèvent d’une recette distincte soumise à un budget autorisé.

## Environnement et conservation

Les profils réutilisent `node_modules`, la résolution Cargo verrouillée hors ligne et le même `CARGO_TARGET_DIR`. Le poste Windows peut aussi réutiliser sa toolchain GNU portable sous `.tmp-dist/rust-local`. Les compilations TypeScript produisent leurs métadonnées incrémentales dans `.tmp-dist/local-validation`. La release ne sélectionne que les fichiers TypeScript émis par la compilation du commit. L’activation de l’incrémentalité Cargo reste configurable pour une toolchain locale. La cible `tokenizers` compare séparément les deux implémentations exactes.

### Partager la toolchain portable entre deux worktrees : ne pas utiliser de jonction

`.tmp-dist/` est ignoré par Git, donc un worktree secondaire n’a pas la toolchain portable. La tentation est d’y créer une jonction NTFS (`mklink /J`) vers le `.tmp-dist/rust-local` du worktree principal. **Cela ne fonctionne pas** : l’édition de liens mingw échoue dès le premier paquet, y compris sur un `hello.rs` trivial.

```
error: linking with `x86_64-w64-mingw32-gcc` failed: exit code: 1
  = note: ld: cannot find crt2.o: No such file or directory
          ld: cannot find crtbegin.o: No such file or directory
          ld: cannot find -lkernel32: No such file or directory
          …
```

`rustc --print sysroot` renvoie pourtant le chemin réel, et la même compilation réussit dès que `CARGO_HOME`, `RUSTUP_HOME` et le `PATH` désignent ce chemin réel. Le pilote `gcc` livré dans `bin/self-contained` dérive ses répertoires de recherche de l’emplacement de son propre exécutable ; atteint à travers la jonction, il ne retrouve plus le `lib/self-contained` qui contient `crt2.o` et les `.a`.

À faire à la place, depuis le worktree secondaire, en pointant le chemin **réel** du cache partagé :

```powershell
$cache = "C:\Users\<vous>\Documents\Personal\ManaGate\.tmp-dist\rust-local"
$env:CARGO_HOME   = "$cache\cargo"
$env:RUSTUP_HOME  = "$cache\rustup"
$env:CARGO_TARGET_DIR = "$cache\target"
$sc = "$cache\rustup\toolchains\stable-x86_64-pc-windows-gnu\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained"
$env:PATH = "$sc;$cache\ucrt64\bin;$env:CARGO_HOME\bin;$env:PATH;C:\Program Files\Git\mingw64\bin"
node scripts/validate.mjs fast
```

`scripts/local-validation-env.mjs` détecte alors `cargo` sur le `PATH`, n’active pas son mode portable et respecte le `CARGO_TARGET_DIR` fourni. Une jonction reste en revanche sans effet de bord pour `node_modules` et pour les dépendances du projet stock sous `benchmarks/tasks/stock/ui/node_modules`, qui ne participent pas à l’édition de liens. Le `CARGO_TARGET_DIR` partagé est pris sous verrou par Cargo : deux profils lancés en parallèle s’attendent au lieu de se corrompre.

Chaque invocation écrit un rapport dans `.mana-validation/<date>-<pid>/report.json`, avec le SHA, l’état du worktree, la plateforme, les durées, les journaux, les chemins utilisés et l’espace libre avant/après. Le scratch dédié est `.tmp-dist/local-validation/<date>-<pid>`. Le verrou `active.lock` empêche deux profils de modifier les mêmes builds. Si une exécution est interrompue brutalement, consulter le PID et le rapport avant d’intervenir sur le verrou. Les fixtures Maven réelles peuvent réutiliser le dépôt hors ligne déjà préparé du projet. Les opérations lourdes vérifient la réserve de 10 Gio. Conserver les rapports, worktrees, caches et sauvegardes selon [la politique du projet](reprise/WORKTREES_TMP.md).

Windows x64 est la plateforme principale. Pour Linux, exécuter le même point d’entrée dans une distribution WSL déjà installée, avec ses dépendances et un target Linux. Pour macOS, qualifier sur un Mac local lorsque disponible. La dernière qualification historique des trois hôtes porte sur [49eb7b80](https://github.com/BilelBZB/ManaGate/releases/tag/native-alpha-49eb7b80). Une archive locale qualifie uniquement la plateforme indiquée dans son reçu.

## Publication et retour arrière

1. Vérifier `git status --short --branch`, la branche cible et le SHA. Commiter les modifications à qualifier.
2. Exécuter `node scripts/validate.mjs release`. Le répertoire indiqué contient le rapport, l’archive, son fichier SHA-256 et `qualification.json`. Le contrôle du paquet vérifie la récupération d’une preuve, la détection d’une altération et l’exécution unique du fallback.
3. Vérifier `gh api repos/BilelBZB/ManaGate/actions/permissions` et la valeur `enabled: false`. Suspendre les push si la vérification échoue. Vérifier aussi l’absence de YAML dans `.github/workflows`. Pousser le commit qualifié avec un push normal.
4. Depuis le répertoire `release` du rapport, publier l’archive et son empreinte sur un nouveau tag du dépôt privé. Indiquer dans les notes le SHA et les plateformes réellement testées.

```powershell
$recu = Get-Content -Raw qualification.json | ConvertFrom-Json
$archive = Get-Item "mana-alpha-$($recu.platform)-$($recu.arch).tar.gz"
if ((Get-FileHash $archive.FullName -Algorithm SHA256).Hash -ne $recu.sha256) { throw 'Empreinte invalide' }
$tag = 'local-alpha-' + $recu.source.Substring(0,8)
gh release create $tag $archive.FullName "$($archive.FullName).sha256" qualification.json --repo BilelBZB/ManaGate --target $recu.source --prerelease --title $tag --notes "Qualification locale $($recu.platform) $($recu.arch), commit $($recu.source)."
```

Conserver l’ancienne installation dans son dossier versionné. Pour revenir en arrière, repointer le PATH de la session sur ce dossier et lancer `mana doctor`. Pour annuler une modification du code publiée, créer un commit `git revert`, le qualifier localement et publier un nouveau tag. Les anciennes archives et leurs preuves restent consultables.

## Comparaisons des moteurs hors ligne

Après préparation du cache de recherche existant, lancer `node scripts/validate.mjs research`. Ce profil vérifie les empreintes des neuf snapshots historiques et des douze sélections de recherche, puis compare les moteurs sur les mêmes entrées. `PYTHON` peut désigner un interpréteur local. Les résultats JSON restent dans le rapport de la session.

Le profil `research` compare aussi Context Mode à la recherche Mana sur les mêmes 50 questions. Il lance trois serveurs MCP locaux successifs et conserve les compteurs par appel dans `retrieval-heldout.json`. En utilisation courante, `mana context search <id> "texte"` retourne les lignes et `mana context search <id> --passages "texte"` ajoute leur voisinage. Pour choisir le comportement de `mana_lookup`, définir `MANA_RETRIEVAL_MODE` dans l’environnement du serveur MCP puis le relancer. Les valeurs sont `line` (par défaut), `passage` et `auto` (expérimental).

Avec `MANA_MCP_PROFILE=auto`, une nouvelle connexion commence avec le profil de recherche tant que la session manque de mesures sur des commandes MCP et de coût observé pour une liste exposant `mana_run`. Les profils explicites `developer` et `full` permettent de recueillir ces mesures. `mana session policy` indique le motif, le gain local global et la part attribuable au MCP. Les compteurs MCP sont inclus dans le total de session.

## Échéance Unix et flux hérités

La capture native rend 124 à l’échéance et 130 sur annulation. Sous Unix, une fois la fin du processus principal confirmée, la disparition de son groupe (ESRCH) permet de terminer la capture. Les lecteurs stdout et stderr écoutent un descripteur de réveil privé. Sa fermeture leur permet de finaliser le préfixe capturé avec les règles d’expurgation habituelles. Un descendant ayant appelé `setsid` peut continuer sa propre exécution après le retour de Mana.

Pour reproduire sur Linux avec `sh` et `setsid` (util-linux), utiliser une réserve locale de dépendances Rust, puis lancer depuis le worktree les commandes ci-dessous. Le profil `processes` teste aussi le binaire réel avec un descendant détaché qui conserve les flux au-delà de l’échéance. Le chronométrage inclut la fin des deux lecteurs.

```sh
node scripts/validate.mjs processes
export MANA_LAB_POLICY="$PWD/.tmp-dist/local-validation/policy.json"
cargo test --manifest-path native/Cargo.toml --locked --offline --release --no-default-features --features prebuilt --lib lifecycle::tests::
```

Le poste Windows de cette reprise dispose de WSL sans distribution installée. Les tests conditionnés par `cfg(unix)` restent à exécuter sur un hôte Linux local.
