# Reprise du chantier Rust-only — note de passation entre sessions Claude

Dernière mise à jour : 7 décembre 2026, session 4 — branche active `claude/r6-l2-run`. Le plan, l'analyse et la matrice d'avancement sont dans `docs/r2c/MIGRATION_RUST_ONLY.md`. Ce fichier-ci dit **où reprendre** et **comment travailler**.

## Branches

| Branche | Tête | Contenu | Qualification Windows |
|---|---|---|---|
| `main` | `65afe5e` | R6 ouvert, plus `ae18551` (span-dedup) et `9bcd6fe` (L1 + correctif du verrou, L2 générique, L3 signaux/codecs/deltas/nouveauté/coût/paquets) | **qualifié** (Codex, réserves dans son rapport) |
| `claude/r6-l3-delivery` | `abb48e9` | L3 : `span_contract.rs`, `delivery.rs` (+ docs après `9bcd6fe`) | en attente |
| `claude/r6-l2-run` | voir `git log` | L2 raccordé : `exec_route.rs`, `session.rs`, `runtime.rs`, `execute.rs`, `mana run` natif dans `main.rs` — empilée sur `claude/r6-l3-delivery` | en attente |

Fusion dans `main` après qualification Windows : `claude/r6-l3-delivery` puis `claude/r6-l2-run` (cette dernière contient la première). Les branches `claude/r2c-span-dedup`, `claude/r6-l1-socle` et `claude/r6-l2-execution` sont absorbées par `main` jusqu'aux SHA qualifiés ; les commits de documentation postérieurs arrivent avec les fusions suivantes.

## Méthode (à garder)

1. Lire le module TypeScript ; repérer ce qui est déjà natif (`native/src`) pour ne rien réécrire.
2. Porter dans `native/src/<module>.rs`, en reproduisant la sémantique JavaScript qui influence la sortie : longueurs UTF-16 vs points de code, `trim` ECMAScript, `\s`/`\b`/`/i` sans `u` (voir `security.rs`, `generic.rs`, `execute.rs`), nombres via `js_json::number_to_string`, objets via `js_json` (ordre des clés, `undefined` = emplacement omis).
3. Exposer `mana internal <op>` (requêtes JSON ligne par ligne) dans `native/src/main.rs`.
4. Écrire `benchmarks/native/<module>-parity.mjs` : oracle = module TypeScript compilé dans `dist/`, 0 écart exigé ; l'ajouter au profil `processes` de `scripts/validate.mjs`. Pour un parcours complet, comparer les deux CLI et leurs magasins comme `run-parity.mjs` (mêmes identifiants via `MANA_TEST_RESULT_ID` et le préchargement qui alimente `createShortId`, garde `NODE_OPTIONS` sur les étapes natives).
5. Compiler : `export MANA_LAB_POLICY=$PWD/.tmp-dist/local-validation/policy.json; mkdir -p $(dirname $MANA_LAB_POLICY); node benchmarks/native/export-policy.mjs $MANA_LAB_POLICY; (cd native && cargo fmt --all && cargo build --offline --locked --release --no-default-features --features prebuilt)`. `npm ci` et `npm run build` sur un poste neuf.
6. Tests ciblés (directive du 7 décembre) : les contrats du module touché et de ses dépendances, plus `validate fast` ; pas de rejeu des batteries déjà qualifiées sans modification concernée. Committer (attribution Claude), pousser la branche (`test ! -e .github/workflows` avant), mettre à jour la matrice et le journal.

Défauts connus de la sandbox Linux, sans lien avec le chantier : test unitaire Maven (`launches.txt`), cas `memory` du banc `parity.mjs`, `child-lifecycle` intermittent, contrôle de confidentialité du paquet (`HOME=/root`). Le proxy refuse la publication des tags et la lecture de la permission Actions. La cible Windows ne peut pas être compilée ici : tout code `cfg(windows)` est vérifié par Codex.

## Prochaines étapes

1. **L2 — étendre `mana run` natif** (chaque route portée cesse d'être déléguée ; `execute::native_reducer` décide avant exécution) :
   a. **Outils de développement** : `reduceDeveloperTool` (`src/reducers/developer-tools.ts`) et ses pièces `git-status.ts`, `git-tree.ts`, `git-explore.ts`, `exploration.ts`, `psql.ts`, `filter-pipeline.ts` (`filters::streams` existe : vérifier `filterStdout` contre `protected`), `compilerDiagnostics`, `porcelainEntries`. Le chemin par défaut est le TypeScript (`MANA_RENDERER` non natif) : `dev-render` n'est pas l'oracle. Étendre `run-parity` avec de faux `git`, `rg`, `ls`, `tsc`, `psql`, `docker` et les profils déclaratifs.
   b. **Maven** : `prepareMaven` (`-B`), `reportFiles` + `reports.ts` (XML Surefire ; `maven/` natif existe), `reduceMaven`. Sous Windows, `mvn` reste délégué tant que les shims ne sont pas natifs.
   c. **Shims Windows** : résoudre `mvn|npm|npx|tsc|ng|gradle|liquibase(.cmd|.bat)` comme `cross-spawn` (PATHEXT, `cmd.exe /d /s /c` et l'échappement des métacaractères), à faire qualifier par Codex ; puis retirer la délégation correspondante.
   d. `--memory` (`runInMemory`), `--observe` (`recordSimulation`, `src/core/context/observation.ts`), `mana reduce` (mode `minimal`, `CaptureSink`), puis la route MCP `executeManaCommand` (L6).
2. **L3 — restes** : `recall-origin`, `resume-pack`, `native-hook`, `session-policy`, `observation`.
3. **L4** CLI et intégrations, **L5** Retrieval/Memory/Bridge/Skills (YAML, classement ECC), **L6** MCP natif (JSON-RPC stdio, profils `context`/`developer`/`full`), **L7** Graph (nouvelles crates : autorisation de Bilel requise), **L8** bascule sans Node, verrou système et banc A/B/C/D.

## Règles du propriétaire (rappel)

Claude développe sans attendre Codex et fusionne dans `main` les SHA qualifiés sous Windows (vérifier l'impact de la fusion, prévenir après) ; Codex compile, teste, mesure sous Windows les seules modifications concernées et rapporte les défauts de logique sans les corriger ; prompts Codex complets et prêts à envoyer. À chaque livraison : pourcentage de Rust (octets des sources `native/src/*.rs` sur `src/*.ts` + Rust), fonctionnalités portées, raccordées, qualifiées, modules restants, branches et SHA, prompt Codex ciblé. Aucune campagne fournisseur, aucun GitHub Actions, aucun frais, aucune suppression, aucun push forcé, aucun build release sous 25 Gio, aucune activation sur MyPilot/MyERP ou la PROD. Le verrou ne se rouvre pas avant L8.
