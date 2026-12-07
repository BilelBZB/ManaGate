# Reprise du chantier Rust-only — note de passation entre sessions Claude

Dernière mise à jour : 7 décembre 2026, session 3 (suite) — branche active `claude/r6-l3-delivery`. Le plan, l'analyse et la matrice d'avancement sont dans `docs/r2c/MIGRATION_RUST_ONLY.md`. Ce fichier-ci dit **où reprendre** et **comment travailler**.

## Branches (dans l'ordre d'empilement)

| Branche | Tête | Contenu | Qualification Windows |
|---|---|---|---|
| `main` | `a8283dd` | R6 ouvert, plan, matrice | — |
| `claude/mana-hybrid-reference` | `987de55` | référence hybride figée (oracle B) ; tag `mana-hybrid-reference` à créer par Codex | — |
| `claude/r2c-span-dedup` | `ae18551` | L3 : `span_dedup.rs` + `span-dedup-parity` | en attente |
| `claude/r6-l1-socle` | `dc8188f` | L1 : `file_lock.rs`, `js_json.rs`, `session_state.rs` (+ hook via le registre générique), `retention.rs`, `security.rs`, correction de `policy-rules.mjs` | en attente |
| `claude/r6-l2-execution` | voir `git log` | L2 : `generic.rs` (compilation corrigée pour tous les tokenizers) ; L3 : `signals.rs`, `codec.rs`, `raw_delta.rs`, `novelty.rs`, `engine_cost.rs`, `pack.rs` — au-dessus de L1 | en attente |

`claude/r2c-span-dedup` part de `987de55` ; `claude/r6-l1-socle` part de `main`. À fusionner dans `main` après qualification Windows, dans cet ordre : span-dedup, L1, L2.

## Méthode (à garder)

1. Lire le module TypeScript ; repérer ce qui est déjà natif (`native/src`) pour ne rien réécrire.
2. Porter dans `native/src/<module>.rs`, en reproduisant la sémantique JavaScript qui influence la sortie : longueurs UTF-16 vs points de code, `trim` ECMAScript, `\s`/`\b`/`/i` sans `u` (voir `security.rs`, `generic.rs`), nombres via `js_json::number_to_string`, objets via `js_json` (ordre des clés, `undefined` = emplacement omis, voir `session_state.rs`).
3. Exposer `mana internal <op>` (requêtes JSON ligne par ligne) dans `native/src/main.rs`.
4. Écrire `benchmarks/native/<module>-parity.mjs` : oracle = module TypeScript compilé dans `dist/`, cas fixes + générateur déterministe, 0 écart exigé ; l'ajouter au profil `processes` de `scripts/validate.mjs`.
5. Compiler : `export MANA_LAB_POLICY=$PWD/.tmp-dist/local-validation/policy.json; node benchmarks/native/export-policy.mjs $MANA_LAB_POLICY; (cd native && cargo fmt --all && cargo build --offline --locked --release --no-default-features --features prebuilt)`. `npm run build` avant les contrats.
6. Valider `npm run validate -- processes` et `fast`, committer (attribution Claude), pousser la branche (`test ! -e .github/workflows` avant). Mettre à jour la matrice et le journal de `MIGRATION_RUST_ONLY.md`.

Contrats L3 ajoutés au profil `processes` : `codec-parity`, `raw-delta-parity`, `novelty-parity` (rapporte les bascules dues au compresseur sans échouer), `engine-cost-parity`, `pack-parity`. Défauts connus de la sandbox Linux, sans lien avec le chantier : test unitaire Maven (`launches.txt`), cas `memory` du banc `parity.mjs`, `child-lifecycle` intermittent, contrôle de confidentialité du paquet (`HOME=/root`). Le proxy refuse la publication des tags. La cible Windows ne peut pas être compilée ici : tout code `cfg(windows)` est vérifié par Codex.

## Prochaines étapes

1. **L3 — livraison : portée** sur `claude/r6-l3-delivery` (empile L1 + correctif du verrou, L2/L3 et `claude/r2c-span-dedup`). Modules : `signals.rs`, `codec.rs`, `raw_delta.rs`, `novelty.rs`, `engine_cost.rs`, `pack.rs`, `span_dedup.rs`, `span_contract.rs`, `delivery.rs` (`makeAnchor`, `chooseDelivery`, `minimalDelivery`, `holdTargets`, `deliver` = `SessionStateStore.deliver`). Contrats : `span-contract-parity`, `delivery-parity` (1 500 cas, 8 modes), `deliver-parity` (séquences réelles, `state.json`/`reduced.json`/`engine-cost.json` identiques octet pour octet). **Non raccordé** : rien n'appelle encore `delivery::deliver` dans le parcours réel. Restent dans `src/core/context` : `recall-origin`, `resume-pack`, `native-hook`, `session-policy`, `observation` (simulation `observeOnly`).
2. **L2 — route native fidèle au TypeScript (prochaine étape, c'est elle qui raccorde L3).** La route `reduce` native actuelle (`capture::run_scoped`) est le parcours « laboratoire » R2C : format de sortie propre, ni registre de session ni `chooseDelivery`. À écrire, dans l'ordre, chaque pièce avec son contrat :
   a. **Exécuteur** = `runCommand` (`src/core/process/runner.ts`) : identifiant `createShortId` (alphabet `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`), `store.create` exclusif, `normalizeEnvironment` (`LC_ALL=C`, `NO_COLOR=1`, `TERM=dumb` si absents), lancement sans shell (shims Windows `cross-spawn` pour `mvn|npm|npx|tsc|ng|gradle|liquibase` en CLI), rédaction en flux vers `stdout.log`/`stderr.log` (0600) via `stream.rs`/`filters::redact` (déjà natifs, contrat `filter-token-redaction`), délai 30 min avec arrêt de l'arbre (`lifecycle.rs`), `metadata.json` (`redactCommandArgs` de `redaction/value.ts` à porter, `securityClass` via `security.rs`), puis `pruneIfDueBestEffort` (`retention.rs`).
   b. **`reduceExecution`** (`src/core/execution/execute.ts`) : route du registre (`execution/registry.ts`), réducteurs Maven (`maven/` natif + `reports.ts` à porter), Liquibase (`liquibase.rs`), outils de développement (`developer.rs`/`filters.rs`, à vérifier contre `reducers/developer-tools.ts` et `filter-pipeline.ts`), générique (`generic.rs`) ; champs `observationVersion`, `processStatus`, `exitCode`, `timedOut`, `reducerMs` (à exclure de la comparaison).
   c. **`finalizeResult`** → `delivery::deliver` (fait).
   d. **Rendu CLI** du résultat livré (`src/cli`), puis remplacement de la délégation à Node dans `main.rs` pour `run`/`reduce`, en gardant les protections Build sous Windows. Oracle : la commande `mana run` TypeScript sur les mêmes commandes, sorties et magasins comparés.
3. **L4** CLI et intégrations, **L5** Retrieval/Memory/Bridge/Skills (YAML, classement ECC), **L6** MCP natif (JSON-RPC stdio, profils `context`/`developer`/`full`), **L7** Graph (nouvelles crates : autorisation de Bilel requise), **L8** bascule sans Node et banc A/B/C/D.

## Règles du propriétaire (rappel)

Claude développe et fusionne dans `main` après qualification Windows verte ; Codex compile, teste, mesure sous Windows et rapporte les défauts de logique sans les corriger ; prompts Codex complets et prêts à envoyer. Aucune campagne fournisseur, aucun GitHub Actions, aucun frais, aucune suppression, aucun push forcé, aucun build release sous 25 Gio, aucune activation sur MyPilot/MyERP ou la PROD.
