# Reprise du chantier Rust-only — note de passation entre sessions Claude

**Reprise Windows R6**. Voir [le jalon Windows](R6_WINDOWS_JALON.md) pour les résultats, le point de départ actif et les travaux qui conditionnent la livraison Rust-only.
La branche active Windows est `codex/r6-rust-only-final`. Reprendre depuis sa tête. Les révisions ci-dessous correspondent aux étapes historiques. Le jalon principal donne les reçus de la recette Windows et les défauts encore ouverts.

Dernière mise à jour : 7 décembre 2026, session 5 (suite) — branche active `claude/r6-l2-run`. Le plan, l'analyse et la matrice d'avancement sont dans `docs/r2c/MIGRATION_RUST_ONLY.md`. Ce fichier-ci dit **où reprendre** et **comment travailler**.

## Branches

| Branche | Tête | Contenu | Qualification Windows |
|---|---|---|---|
| `main` | `5d34160` | R6 ouvert, `ae18551` (span-dedup), `9bcd6fe` (L1 + correctif du verrou, L2 générique, L3 signaux/codecs/deltas/nouveauté/coût/paquets), `7feddd7` (L3 livraison : span-contract, delivery) | **qualifié** (Codex, réserves dans ses rapports) |
| `claude/r6-l2-run-fix` | `56581cf` | `8286a4e` + correctif d'encodage des preuves (`stream::copy_text`) — **candidat de fusion L2 Run** | requalification demandée (Codex a vu 157 écarts à `8286a4e`) |
| `claude/r6-l2-run` | `765cd44` (+ documentation) | `56581cf` fusionné + L2 étendu, retrieval, stats/état, observe, MCP `developer`/`auto`, hook complet sauf preuves d'invite, checkpoints, pipelines, coverage, codec, benchmark, doctor --context, adoption | en attente (prompt unique de qualification) |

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

**Reprise ultérieure (branche ChatGPT)** : voir [REPRISE_CHATGPT_FINALISATION.md](REPRISE_CHATGPT_FINALISATION.md) pour le nouveau candidat, ses modifications non compilées et les travaux L5/L7/L8 restant réellement ouverts. L'état historique Claude ci-dessous est conservé comme référence de départ.

État au commit `d5f6026` (`claude/r6-l2-run`) : contributions ChatGPT `cd733a4` (L7 graph core) et `269150f` (L8 verrou OS, sonde FTS5) fusionnées et compilées (`graph-core-parity` 819 cas 0 écart, `l8-os-lock-contract` 960/960, sonde FTS5 sur SQLite 3.54.1). L5 natif : recherche FTS5, `promptPack`, `tools search`, `skills search|show|sections|select [--multi [--compact]]`, `skills discover|open-local` (`local_skills.rs`, `yaml-rust2 =0.13.2`), classeur ECC (`ranking.rs`). `select`, `discover` et `open-local` n'ont qu'un contrôle ponctuel (sorties identiques) : **contrats à écrire** (`skills-parity` à étendre : select sur toutes les skills et objectifs générés ; discover/open-local sur racines synthétiques, `MANA_SKILL_ROOTS`, doublons, liens, YAML invalide, alias).

Reste L5 (au commit `765cd44`) :
1. **Bridge** : porté (`bridge.rs` : import JSON/Markdown/`~~~yaml`, deltas, `export … json`, `diff`, `report`, `verify`, `record`, `handoff`, `session_state::put_mission`), contrôle ponctuel identique à TypeScript. Restent délégués : `export … md` (format exact de `yaml.stringify` : écrire un émetteur dédié ou épingler une bibliothèque équivalente) et `context` (graph, L7). **Contrat `bridge-parity` à écrire.**
2. **MCP** : `mana_lookup` (evidence → `search::find_evidence`/`search_evidence` avec `MANA_RETRIEVAL_MODE`, catalog → `catalog.rs`, skill → `skills::find_skills` ou `local_skills::discover` pour `discover:`, graph → L7), puis profils `context` et `full` dans `mcp.rs` (schémas et ordre des outils de `src/mcp/server.ts`, `recordAdoption` si `MANA_ADOPTION_RECEIPTS=1`). Bloqué seulement par le graph natif (un serveur MCP ne peut pas déléguer un seul appel).
3. **Contrats à écrire** pour `skills select|discover|open-local` et `bridge` (seuls des contrôles ponctuels ont été faits, consigne de Bilel : priorité au code, GPT reprend la qualification).

Puis L7 (extraction TS/JS et Java, routes, sélection, raccordement du `graph_core`) et L8 (activate/doctor natifs, verrou système unique, paquet autonome sans Node), selon `docs/r2c/HANDOFF_L7_L8.md`.

Outils de la session 5 réutilisables : `js_regex.rs` (regex JavaScript sans `u` → Rust), `collate.rs` (`localeCompare` ASCII), `win_shim.rs` (`cross-spawn`), `stream::copy_text` (décodage `StringDecoder`), `codec::read_local_text` (`readLocalText`), `integration.rs` (journal d'activation), `checkpoint.rs` (`withinBudget`). Les contrats CLI comparent sortie, code et magasin, et comptent les réponses natives par `MANA_NATIVE_TRACE`. `run-parity` accepte `MANA_RUN_PARITY_DUMP=<fichier>` pour vider les écarts complets.

## Règles du propriétaire (rappel)

Claude développe sans attendre Codex et fusionne dans `main` les SHA qualifiés sous Windows (vérifier l'impact de la fusion, prévenir après) ; Codex compile, teste, mesure sous Windows les seules modifications concernées et rapporte les défauts de logique sans les corriger ; prompts Codex complets et prêts à envoyer. À chaque livraison : pourcentage de Rust (octets des sources `native/src/*.rs` sur `src/*.ts` + Rust), fonctionnalités portées, raccordées, qualifiées, modules restants, branches et SHA, prompt Codex ciblé. Aucune campagne fournisseur, aucun GitHub Actions, aucun frais, aucune suppression, aucun push forcé, aucun build release sous 25 Gio, aucune activation sur MyPilot/MyERP ou la PROD. Le verrou ne se rouvre pas avant L8.
