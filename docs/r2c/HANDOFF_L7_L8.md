# Mana Gate R6 — contribution préparatoire L7 / L8

**Date :** 7 décembre 2026. **Base inspectée :** `770eca58c35ceb4707163550525069cc81c2d497` (`claude/r6-l2-run`). Vérification de l'absence de collision des nouveaux chemins également sur `5a24db116ecb04110e2c67c0df9f990fc7dbd830`. Il ne s'agit pas d'une nouvelle branche publiée, ni d'une livraison qualifiée.

## Objectif et intégration

Claude travaille sur L5. Les fichiers de ce lot sont exclusivement des ajouts. Ils n'altèrent ni `main.rs`, ni `lib.rs`, ni Cargo.toml/Cargo.lock, ni les fichiers TypeScript, ni le profil de validation existant. Les trois exemples Cargo permettent de qualifier ces fonctions isolément avant de les raccorder au produit. Conserver les sources de référence, notices et tests historiques.

| Lot | Ajout | Référence existante | Statut |
|---|---|---|---|
| L7 | `native/src/graph_core/mod.rs` | `validate.ts`, `name-path.ts` | Port écrit, non compilé |
| L7 | `native/src/graph_core/sql.rs` | `sql.ts` | Port écrit, non compilé |
| L7 | `native/src/graph_core/ranking.rs` | `map.ts` | Port écrit, non compilé |
| L7 | `native/src/graph_core/java.rs` | `java-resolve.ts`, `spring.ts` | Port écrit, non compilé |
| L7 | `native/examples/graph_core_parity.rs`, `benchmarks/native/graph-core-parity.mjs` | Oracle réel compilé, graphes extraits par les parseurs actuels | Contrat écrit ; non exécuté contre Rust |
| L8 | `native/src/l8_os_lock.rs`, `native/examples/l8_lock_probe.rs`, `benchmarks/native/l8-os-lock-contract.mjs` | Décision système de L8 | Prototype isolé, non activé, non compilé |
| L8 | `native/src/l8_doctor_probe.rs`, `native/examples/l8_doctor_probe.rs` | SQLite embarqué de L5 (`rusqlite = 0.43.0`, bundled) | Sonde écrite, non compilée |

Le lot Graph opère exclusivement sur des graphes JSON déjà extraits. Il ne lit aucun fichier source, ne lance aucune commande et ne remplace pas l'indexeur. Il conserve les relations statiques, les incertitudes, les coordonnées UTF-16 du scanner SQL et les projections bornées. Le classement réutilise le tokenizer et la conversion de nombres JavaScript de Mana Gate.

## Qualification ciblée à faire par Claude / Codex

1. Vérifier le dépôt canonique, le SHA de reprise, l'état Git, les worktrees/processus concurrents, le disque et les règles d'`AGENTS.md` et `docs/reprise/WORKTREES_TMP.md`. Créer une branche isolée depuis la tête compatible, sans affecter Claude. Réutiliser les caches existants. Ne rien publier si la permission Actions désactivée ne peut être confirmée. Ne supprimer aucun espace existant.
2. Appliquer le patch additif uniquement après `git apply --check` sur cette branche. Relire le diff. Les tests existants restent inchangés. Ne pas remplacer un fichier qui aurait été créé entre-temps. Si Claude a déjà porté la même fonction, comparer et intégrer une seule implémentation, pas deux.
3. Vérifier `rustc -V` : le prototype de verrou système requiert Rust 1.89+. Générer la politique et les fichiers auxiliaires de compilation avec les scripts existants, en réutilisant l'environnement défini par `docs/validation-locale.md`. `npm run build` doit compiler l'oracle TypeScript à la révision retenue. Ne pas inventer le lockfile ni télécharger de dépendance sans autorisation ciblée.
4. Formater et compiler les exemples. Exemple de commandes à adapter aux chemins confirmés du poste (PowerShell, depuis la racine du dépôt) :

```powershell
# Réutiliser la configuration CARGO_HOME, RUSTUP_HOME, CARGO_TARGET_DIR et PATH déjà qualifiée.
# MANA_LAB_POLICY doit désigner la politique générée pour ce SHA par les scripts existants.
cargo fmt --manifest-path native/Cargo.toml --all
cargo build --manifest-path native/Cargo.toml --offline --locked --no-default-features --features prebuilt --example graph_core_parity --example l8_lock_probe --example l8_doctor_probe
```

Les exemples sont volontairement des exécutables de test, pas une deuxième CLI produit. Utiliser les exécutables réels issus du target partagé et les SHA des sources testées. Ne pas lancer un build release sous 25 Gio de libre. Si `cargo fmt --all` touche des fichiers existants, examiner et isoler ces écarts ; ne pas embarquer de reformatage hors périmètre.

```powershell
# Remplacer les chemins par ceux constatés dans le target debug de ce build.
node benchmarks/native/graph-core-parity.mjs <target>/debug/examples/graph_core_parity.exe --json
node benchmarks/native/l8-os-lock-contract.mjs <target>/debug/examples/l8_lock_probe.exe --json
& <target>/debug/examples/l8_doctor_probe.exe
```

`graph-core-parity` charge les vrais modules dans `dist/core/graph`. Il compare les réponses JSON, erreurs et rendus de map, et les arêtes Java/Spring à partir de graphes extraits par TypeScript. Les scripts ne déclarent PASS que si les assertions passent. Les oracles et cas historiques ne sont pas modifiés. Le contrat n'établit pas la parité byte-à-byte de la sérialisation des graphes, ni celle des parseurs AST natifs. Il faut également qualifier le profil Cargo par défaut. Toute divergence reste documentée ; ne pas assouplir les assertions pour obtenir artificiellement un résultat vert.

Le contrat du verrou écrit exclusivement dans un répertoire synthétique créé par lui, conservé pour inspection. Il vérifie la contention, les délais, la libération au décès du processus détenteur et la persistance du fichier verrou. La sonde SQLite utilise exclusivement une base en mémoire : MATCH, BM25, snippet, fts5vocab. Elle ne modifie aucun index du projet.

## L7 — travaux restant à développer

- Choisir et épingler les parseurs TS/JS et Java après validation sur Windows ; ne pas substituer des regex à l'AST. Porter `extractFile`, `extractJava`, `routes.ts` (Spring HTTP et Angular HttpClient), les liens entre routes/imports et la résolution sémantique d'impact. Le contrat `symbolImpact` actuel utilise le TypeScript Language Service et son identité de symbole : un simple rapprochement textuel n'est pas équivalent.
- Raccorder le Graph à l'index incrémental natif, maintenir les protections des sources Git-visibles, exclusions, non-suivi de symlinks/jonctions, limites de taille, masquage et vérification des empreintes. Préserver la version du format et les coordonnées originales. Décider explicitement du changement de version d'extracteur/cache. Comparer les graphes, pas seulement le nombre de symboles.
- Porter `selection.ts` sans exposer de fichier sensible, source périmée ou extrait non vérifié. Réutiliser le classement, le tokenizer et les mécanismes de sécurité existants.
- Intégrer au seul module Graph produit, puis à la CLI, `lookup` et aux profils MCP. Aucun second moteur concurrent permanent. Reprendre les tests graph-index/java/routes/selection/sql et les corpus Java existants.
- Tester et corriger les cas limites : ordre Unicode, offsets UTF-16, nombres aux limites, substituts Unicode isolés, chemins Windows/UNC, classes locales, overloads, imports ambigus, erreurs de parseurs et sérialisation JS exacte lorsque le contrat public l'impose. Les modules utilisent `serde_json::Value` pour les échanges structurés, pas encore le `JsValue` ordonné du produit ; un raccordement qui exige des octets identiques doit utiliser la sérialisation appropriée.

## L8 — travaux restant à développer et garde-fous

- Le verrou OS fourni est **un candidat**, et ne remplace pas le fichier PID actuel. Ne jamais utiliser un verrou `.oslock` et le protocole `.lock` hybride sur un même stockage writable. Les fichiers `.oslock` doivent rester stables : ne pas les effacer ou les renommer à la libération. Le module suppose un répertoire privé, vérifié et stable ; la vérification initiale de type de fichier n'est pas une sandbox ni une protection complète contre les substitutions de chemin concurrentes.
- Avant toute bascule : inventorier les instances/clients utilisant les anciens verrous, préserver les données, arrêter normalement les instances concernées avec accord de l'opérateur, établir une version/époque de stockage et refuser les accès hybrides incompatibles. Tester le rollback ; ne pas restaurer un ancien exécutable qui écrirait simultanément dans un stockage natif. Aucun verrou réel touché par les fichiers fournis.
- Raccorder tous les consommateurs de verrou à un protocole unique, conserver timeout et reprise, et refaire les stress/tests de crash sur Windows. Le passage Rust-only n'est pas une preuve suffisante de compatibilité OS.
- Porter `activate`/`deactivate` en réutilisant le journal actuel, avec configuration du chemin absolu du binaire `mana mcp`, même profil/env, contrôles et approbations des clients, refus de conflits, restauration octet pour octet. Ne pas éditer les fichiers d'un vrai client pendant la recette : uniquement des workspaces synthétiques.
- Intégrer la sonde SQLite au `doctor` natif, puis les contrôles du binaire, du stockage, des configurations, de la reconnaissance des MCP et de l'usage effectif. Un simple `compile_option_used` ne suffit pas ; ne pas confondre test de la sonde et état d'un index réel.
- Finaliser les profils MCP, hooks et CLI sans délégation Node ; test du paquet extrait dans un environnement sans Node/Python pour le processus Mana lui-même. Vérifier les assets/notices, les tailles et les SHA. Ne retirer les sources TypeScript d'exécution ou dépendances distribuées qu'après la parité. Node reste possible pour la toolchain de tests, non pour le produit installé.
- Qualification globale `full`/`release`, recette de la distribution, benchmark A/B/C/D à qualité constante. Ne pas lancer de campagne fournisseur dédiée, de GitHub Actions ni de service payant.

## Contrôles effectués lors de cette contribution

- Lecture GitHub des sources de référence et de la matrice ; aucun nouveau chemin en collision lors du dernier relevé.
- `node --check` vert pour les deux nouveaux scripts JavaScript.
- Les requêtes SQL de la sonde FTS5 ont été exécutées dans une base locale en mémoire (SQLite 3.46.1 via Python) : résultats attendus. Ce n'est pas le moteur Rust embarqué de la version cible.
- Cargo/rustc absents de l'environnement de rédaction. GitHub inaccessible en Git direct (DNS) ; seuls les outils de lecture du dépôt fonctionnent. La permission Actions ne peut pas être vérifiée par le connecteur. **Aucune compilation Rust, aucun contrat différentiel Rust/TS, aucun test Windows et aucun push effectués.** Ces fichiers constituent une proposition de portage, à compiler/corriger/qualifier sur le poste réel.
- Aucun accès C:, aucun worktree utilisateur créé ou supprimé, aucune configuration utilisateur/PROD modifiée. Les fichiers de contribution sont conservés dans le conteneur de rédaction.

Sources : modules internes `src/core/graph/`, `native/src/integration.rs`, `src/core/integration/activate.ts`, `native/Cargo.toml`, `docs/r2c/MIGRATION_RUST_ONLY.md`, `docs/r2c/REPRISE_SESSION.md` (base `770eca58`) ; documentation Rust standard `https://doc.rust-lang.org/std/fs/struct.File.html#method.try_lock`, `https://doc.rust-lang.org/std/fs/enum.TryLockError.html` (API stable à partir de 1.89).
