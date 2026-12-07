# Inventaire interne de provenance de Mana Gate

Mana Gate est un produit propriétaire dans un dépôt privé. Les fichiers d’origine, les licences, les révisions et les comparatifs sont conservés pour la traçabilité. Les notices distribuées sont regroupées dans [le dossier dédié](../../references/upstream/notices/). L’inventaire ci-dessous distingue le code chargé en production, les adaptations traçables et les références historiques.

| Nature | Source et point d’emploi |
|---|---|
| Code chargé directement | Le classement des skills charge le fichier CommonJS épinglé `references/upstream/snapshots/ecc/scripts/lib/context-retrieval.cjs` depuis `src/core/tools/local-skills.ts`. |
| Documents chargés directement | `src/core/tools/skill-profiles.json` référence quatre profils épinglés d’ECC, d’Anthropic Skills et de Claude Plugins. La CLI et le lookup utilisent aussi le catalogue Public APIs épinglé. |
| Filtres dérivés | `scripts/compile-filter-profiles.mjs`, `src/reducers/filter-data.ts` et le registre natif incorporent les règles TOML épinglées de RTK. Les adaptations spécialisées se trouvent dans `src/reducers/{developer-tools,git-tree,psql}.ts`, `src/reducers/liquibase/compact.ts` et `native/src/{filters,developer,postgres,git_diff,maven/lanes}.rs`. |
| Adaptations traçables | Déduplication et sélection dans `src/core/context/{span-dedup,novelty}.ts` (Headroom), vieillissement dans `native/src/cascade.rs` (SQZ), validation et SQL dans `src/core/graph/{validate,sql}.ts` (Graphify), identité de session dans `src/core/state/hook-session.ts` (ECC) et catalogue dans `src/core/tools/catalog.ts` (Public APIs). |
| Extraits de référence et protocoles | Les manifestes épinglés et preuves couvrent notamment les extraits Claude dans `references/internal/claude-code/`, les bancs OpenJarvis, les inspirations de retrieval, le SDK et les formats d’intégration de clients. L’extrait `budget-excerpt.ts` est une archive interne. Les usages et adaptations sont recensés dans la matrice. |
| Dépendances d’exécution | Les lockfiles Cargo et npm identifient les bibliothèques liées ou livrées. Le générateur d’alpha inventorie les crates résolues. |

Les [manifestes de sources](../../references/upstream/sources.lock.json), [sources de recherche](../../references/upstream/research.lock.json), [matrice d’intégration](INTEGRATION_MATRIX.md) et [corpus de parité](PARITE_ALPHA.md) restent les références détaillées. Le témoin RTK 0.49.0 du banc local utilise `MANA_COMPARE_RTK` ou l’exécutable déjà présent dans `.tmp-dist/rtk-benchmark/bin`. Le profil `research` comprend le comparatif de recherche Context Mode à 50 questions.

Le chantier de remplacement des implémentations tierces est clos. Mana Gate conserve les moteurs, composants intégrés, fonctionnalités et preuves historiques. La feuille de route Rust-first continue selon les besoins techniques et les gains mesurés. Les notices et attributions restent dans le dossier dédié et les sources concernées.
