# Mission Codex — qualification Windows des lots R6 publiés par Claude (Mana Gate)

Tu es chargé de **compiler, tester et mesurer sous Windows x64** les branches R6 de la migration Rust-only de Mana Gate (`BilelBZB/ManaGate`). Tu **ne corriges aucun défaut de logique** : tu les reproduis, tu les isoles et tu les rapportes. Claude corrige, puis tu requalifies. Bilel arbitre.

## Règles impératives (propriétaire)

- Lire d'abord `AGENTS.md`, `docs/validation-locale.md`, `docs/reprise/WORKTREES_TMP.md`, puis `docs/r2c/REPRISE_SESSION.md` et `docs/r2c/MIGRATION_RUST_ONLY.md` sur la branche `claude/r6-l2-execution`.
- Aucun GitHub Actions (ni workflow, ni dispatch, ni runner hébergé), aucun service payant, aucune campagne fournisseur, aucun appel d'API externe.
- Aucune suppression ni aucun nettoyage de worktree, de `C:\tmp`, de cache, de base, de sauvegarde ou de fichier ignoré. Aucun push forcé. Aucune modification de `main`.
- Aucun build `release` (profil `release` de `validate.mjs`) si l'espace libre est inférieur à 25 Gio. Vérifier l'espace libre, les processus actifs et l'état du worktree avant chaque profil lourd.
- Aucune activation sur MyPilot, MyERP ou la production.
- Compilation **hors ligne** (`--offline --locked`) avec le cache Cargo du poste. Si une crate manque au cache, **ne rien télécharger** : arrêter l'étape et rapporter le nom et la version manquants (le propriétaire autorisera ou non un téléchargement unique).
- Réutiliser `node_modules`, le cache Cargo et le `CARGO_TARGET_DIR` existants. Pour un worktree secondaire, suivre la section « Partager la toolchain portable entre deux worktrees » de `docs/validation-locale.md` (pas de jonction NTFS pour la toolchain).
- Tu ne pousses aucun code. Seule exception autorisée : l'étape 0 (tag).

## Branches à qualifier, dans cet ordre

| Ordre | Branche | Commit à qualifier | Contenu |
|---|---|---|---|
| 1 | `claude/r2c-span-dedup` | `ae18551` | L3 : `span_dedup.rs`, contrat `span-dedup-parity` |
| 2 | `claude/r6-l1-socle` | `dc8188f` | L1 : `file_lock.rs`, `js_json.rs`, `session_state.rs` (+ hook via le registre générique), `retention.rs`, `security.rs`, correction de `policy-rules.mjs` |
| 3 | `claude/r6-l2-execution` | `47bde08` | L1 + L2 (`generic.rs`, compilation corrigée pour tous les tokenizers) + L3 (`signals.rs`, `codec.rs`, `raw_delta.rs`, `novelty.rs`, `engine_cost.rs`, `pack.rs`) |

La branche 3 est empilée sur la branche 2. Le commit qui suit `47bde08` n'ajoute que ce document : le code à qualifier est celui de `47bde08`. Qualifier chaque branche **au commit indiqué** (pas à une tête plus récente) ; si la tête distante diffère, le signaler et qualifier quand même le commit indiqué.

## Étape 0 — référence hybride

Si le tag `mana-hybrid-reference` n'existe pas encore sur le dépôt distant : le créer sur `987de55` (`git tag mana-hybrid-reference 987de55` puis `git push origin mana-hybrid-reference`, jamais `--force`). S'il existe déjà sur un autre commit, ne rien toucher et le signaler.

## Étape 1 — préparation (pour chaque branche)

1. `git fetch origin <branche>` ; créer un worktree dédié au commit indiqué, selon `docs/reprise/WORKTREES_TMP.md`.
2. Contrôles de publication : `.github/workflows` absent ou sans YAML exécutable ; permission Actions du dépôt toujours désactivée (si elle ne peut pas être lue, le noter).
3. Noter : SHA, `node --version`, `rustc -vV`, `cargo --version`, toolchain (MSVC ou GNU portable), espace libre, processus Mana/Node/Cargo actifs.

## Étape 2 — profils de validation (pour chaque branche)

Dans l'ordre, en conservant chaque rapport `.mana-validation/<date>-<pid>/report.json` :

1. `node scripts/validate.mjs fast`
2. `node scripts/validate.mjs processes` (contient tous les contrats différentiels TypeScript/Rust, et `hook-windows` sous Windows)
3. `node scripts/validate.mjs tokenizers`
4. `node scripts/validate.mjs full` (si l'espace et le temps le permettent ; sinon `full --debug-only`, en le précisant)
5. Profil Cargo par défaut, qui ne compilait pas avant `e72c823` : depuis `native/`, avec `MANA_LAB_POLICY` exporté comme le fait `validate.mjs`, exécuter `cargo build --offline --locked` (sans `--features`) puis `cargo test --offline --locked`.

Contrats attendus selon la branche :
- branche 1 : `span-dedup-parity` ;
- branche 2 : `file-lock-parity`, `js-json-parity`, `session-state-parity`, `retention-parity`, `security-parity`, `hook-parity`, `hook-windows` ;
- branche 3 : ceux de la branche 2, plus `generic-parity`, `signals-parity`, `codec-parity`, `raw-delta-parity`, `novelty-parity`, `engine-cost-parity`, `pack-parity`.

## Étape 3 — points de vigilance spécifiques à Windows

Pour chacun, rapporter le résultat explicitement, même s'il est vert :

1. **Verrous** (`file-lock-parity`, `session-state-parity`, `engine-cost-parity`) : contention mixte TypeScript/Rust, verrous en suppression différée (erreurs 32/33, accès refusé), aucune perte de mise à jour.
2. **Clé d'espace de travail** (`engine-cost-parity`) : sous Windows, Rust passe par `std::path::absolute` puis met en minuscules, comme `workspaceKey` ; vérifier lettres de lecteur, chemins relatifs avec `..`, séparateur final, `.git` fichier (worktree) et répertoire.
3. **Collation** (`engine-cost-parity`) : `localeCompare` dépend de la locale ICU de Node (probablement `fr-FR` sur le poste) ; rapporter la locale résolue (`Intl.Collator().resolvedOptions().locale`) et le nombre d'écarts de collation.
4. **Deflate** (`novelty-parity`) : le contrat n'échoue pas sur les bascules dues au compresseur (miniz_oxide contre la zlib de Node) mais les compte. Rapporter `deflateFlips`, `deflateChecks`, `meanGapDifference`, `maxGapDifference` et `previewFlips`, et les comparer aux valeurs Linux : 16 / 2 749, 0,0131, 0,3012, 12.
5. **Dépendance `flate2 = "=1.1.11"`** (nouvelle dépendance directe, branche 3) : elle était déjà verrouillée comme dépendance de build de `bpe-openai`. Confirmer que la compilation hors ligne la trouve dans le cache du poste (profil par défaut **et** profil `prebuilt`). Sinon, appliquer la règle des crates manquantes.
6. **Code `cfg(windows)`** jamais compilé sous Linux : `engine_cost::resolve`, `file_lock::sharing_error`, `session_state` (écriture sans mode Unix). Toute erreur de compilation ou de comportement est à rapporter.
7. **Hook natif** (`hook-parity`, `hook-windows`) : cas natifs contre cas délégués à Node (attendu : 27 sur 36 natifs), latence Windows.
8. **Défauts connus sous Linux** (test unitaire Maven `launches.txt`, cas `memory` de `parity.mjs`, `child-lifecycle` intermittent, confidentialité du paquet) : indiquer s'ils apparaissent sous Windows et, s'ils apparaissent, s'ils existent aussi sur `main` au même poste (exécuter alors la même étape sur `main` pour trancher « préexistant » ou « régression »).

## Étape 4 — mesures

Pour chaque branche, sans campagne fournisseur, sur le poste :
- durées de chaque étape des profils ;
- latence de `mana internal <op>` à froid pour `codec`, `raw-delta`, `novelty`, `engine-cost` et `pack` (lancement du processus et une requête), comparée au lancement du lanceur Rust seul ;
- taille du binaire `mana.exe` des profils `prebuilt` et par défaut, avant et après la branche 3 (comparer au commit `d4a11bd`).

## Rapport attendu

Un rapport unique en français, structuré ainsi :

1. **Synthèse** : par branche et SHA, verdict « qualifié Windows » ou « non qualifié », avec la raison bloquante.
2. **Environnement** : versions, toolchain, locale ICU, espace libre avant et après.
3. **Tableau des étapes** : profil, étape, PASS/FAIL, durée, chemin du `report.json`.
4. **Contrats différentiels** : la ligne JSON `--json` de chaque contrat (cas, écarts) ; pour tout écart, les quatre premiers exemples tels qu'imprimés et une commande de reproduction minimale.
5. **Points de vigilance 1 à 8** : résultat de chacun.
6. **Mesures** de l'étape 4.
7. **Défauts** : pour chacun, symptôme, reproduction, fichier ou fonction en cause (hypothèse marquée comme telle), préexistant ou régression. Aucun correctif appliqué.
8. **Ce qui n'a pas pu être exécuté**, et pourquoi.

Ne déclarer une branche « qualifiée » que si `fast`, `processes`, `tokenizers` et le profil Cargo par défaut sont verts, et que `full` est vert ou que ses échecs sont démontrés préexistants sur `main`.
