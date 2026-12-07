# Reprise du chantier Rust-only — note de passation entre sessions Claude

Dernière mise à jour : 7 décembre 2026, session 5 (suite) — branche active `claude/r6-l2-run`. Le plan, l'analyse et la matrice d'avancement sont dans `docs/r2c/MIGRATION_RUST_ONLY.md`. Ce fichier-ci dit **où reprendre** et **comment travailler**.

## Branches

| Branche | Tête | Contenu | Qualification Windows |
|---|---|---|---|
| `main` | `5d34160` | R6 ouvert, `ae18551` (span-dedup), `9bcd6fe` (L1 + correctif du verrou, L2 générique, L3 signaux/codecs/deltas/nouveauté/coût/paquets), `7feddd7` (L3 livraison : span-contract, delivery) | **qualifié** (Codex, réserves dans ses rapports) |
| `claude/r6-l2-run-fix` | `56581cf` | `8286a4e` + correctif d'encodage des preuves (`stream::copy_text`) — **candidat de fusion L2 Run** | requalification demandée (Codex a vu 157 écarts à `8286a4e`) |
| `claude/r6-l2-run` | `22e1291` (+ documentation) | `56581cf` fusionné + L2 étendu, retrieval, stats/état, observe, MCP `developer`/`auto`, hook complet sauf preuves d'invite, checkpoints, pipelines, coverage, codec, benchmark, doctor --context, adoption | en attente (prompt unique de qualification) |

Fusion dans `main` après qualification Windows : d'abord `claude/r6-l2-run-fix` (`56581cf`), puis `claude/r6-l2-run`. `claude/r6-l3-delivery` est absorbée jusqu'à `7feddd7` ; son dernier commit (`abb48e9`, documentation) arrive avec `claude/r6-l2-run`. Les branches `claude/r2c-span-dedup`, `claude/r6-l1-socle` et `claude/r6-l2-execution` sont absorbées par `main` jusqu'aux SHA qualifiés ; les commits de documentation postérieurs arrivent avec les fusions suivantes.

## Méthode (à garder)

1. Lire le module TypeScript ; repérer ce qui est déjà natif (`native/src`) pour ne rien réécrire.
2. Porter dans `native/src/<module>.rs`, en reproduisant la sémantique JavaScript qui influence la sortie : longueurs UTF-16 vs points de code, `trim` ECMAScript, `\s`/`\b`/`/i` sans `u` (voir `security.rs`, `generic.rs`, `execute.rs`), nombres via `js_json::number_to_string`, objets via `js_json` (ordre des clés, `undefined` = emplacement omis).
3. Exposer `mana internal <op>` (requêtes JSON ligne par ligne) dans `native/src/main.rs`.
4. Écrire `benchmarks/native/<module>-parity.mjs` : oracle = module TypeScript compilé dans `dist/`, 0 écart exigé ; l'ajouter au profil `processes` de `scripts/validate.mjs`. Pour un parcours complet, comparer les deux CLI et leurs magasins comme `run-parity.mjs` (mêmes identifiants via `MANA_TEST_RESULT_ID` et le préchargement qui alimente `createShortId`, garde `NODE_OPTIONS` sur les étapes natives).
5. Compiler : `export MANA_LAB_POLICY=$PWD/.tmp-dist/local-validation/policy.json; mkdir -p $(dirname $MANA_LAB_POLICY); node benchmarks/native/export-policy.mjs $MANA_LAB_POLICY; (cd native && cargo fmt --all && cargo build --offline --locked --release --no-default-features --features prebuilt)`. `npm ci` et `npm run build` sur un poste neuf.
6. Tests ciblés (directive du 7 décembre) : les contrats du module touché et de ses dépendances, plus `validate fast` ; pas de rejeu des batteries déjà qualifiées sans modification concernée. Committer (attribution Claude), pousser la branche (`test ! -e .github/workflows` avant), mettre à jour la matrice et le journal.

Défauts connus de la sandbox Linux, sans lien avec le chantier : test unitaire Maven (`launches.txt`), cas `memory` du banc `parity.mjs`, `child-lifecycle` intermittent, contrôle de confidentialité du paquet (`HOME=/root`). Le proxy refuse la publication des tags et la lecture de la permission Actions. La cible Windows ne peut pas être compilée ici : tout code `cfg(windows)` est vérifié par Codex.

## Prochaines étapes

1. **Qualification Windows** : prompt Codex unique (`56581cf`, puis la tête de `claude/r6-l2-run`), puis fusions dans `main`.
2. **L5 — restes** : `skills select` (porter le classeur ECC `context-retrieval.cjs` et `skillSectionRanker`), `skills discover|open-local` et `bridge` (crate YAML autorisée), `mana_lookup` natif dans `mcp.rs` (evidence et catalog déjà portés ; skill et graph à brancher), profils MCP `context` et `full`.
3. **L7 et L8** : confiés en parallèle à une autre session (GPT) ; se coordonner sur `native/src/lib.rs`, `main.rs` et le profil `processes` avant fusion. Décisions déjà prises : `activate` écrit le binaire natif `mana mcp`, `doctor` entièrement natif (version, architecture, SQLite, FTS5 réel, stockage et index, clients, MCP, hooks), verrou système, distribution autonome.

Outils de la session 5 réutilisables : `js_regex.rs` (regex JavaScript sans `u` → Rust), `collate.rs` (`localeCompare` ASCII), `win_shim.rs` (`cross-spawn`), `stream::copy_text` (décodage `StringDecoder`), `codec::read_local_text` (`readLocalText`), `integration.rs` (journal d'activation), `checkpoint.rs` (`withinBudget`). Les contrats CLI comparent sortie, code et magasin, et comptent les réponses natives par `MANA_NATIVE_TRACE`. `run-parity` accepte `MANA_RUN_PARITY_DUMP=<fichier>` pour vider les écarts complets.

## Règles du propriétaire (rappel)

Claude développe sans attendre Codex et fusionne dans `main` les SHA qualifiés sous Windows (vérifier l'impact de la fusion, prévenir après) ; Codex compile, teste, mesure sous Windows les seules modifications concernées et rapporte les défauts de logique sans les corriger ; prompts Codex complets et prêts à envoyer. À chaque livraison : pourcentage de Rust (octets des sources `native/src/*.rs` sur `src/*.ts` + Rust), fonctionnalités portées, raccordées, qualifiées, modules restants, branches et SHA, prompt Codex ciblé. Aucune campagne fournisseur, aucun GitHub Actions, aucun frais, aucune suppression, aucun push forcé, aucun build release sous 25 Gio, aucune activation sur MyPilot/MyERP ou la PROD. Le verrou ne se rouvre pas avant L8.
