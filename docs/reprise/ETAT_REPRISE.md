# État de reprise Mana Gate — 3 décembre 2026 (Europe/Paris)

## Résultat

Une base Git locale `main` a été créée à partir du ZIP `mana-gate-v0.1-step0-step1-hardened.zip`. Le ZIP original est inchangé ; son arborescence source, ses fixtures et ses tests sont conservés. Les anciens fichiers compilés `dist/` ont été exclus du dépôt de développement (reproductibles par build), sans supprimer le ZIP d'origine. Le socle est committé séparément de l'incrément V2. Aucun dépôt public n'a été créé. Aucun push n'a été fait.

## Code source repris et adapté

| Origine au commit épinglé | Snapshot exact | Code intégré / état |
|---|---|---|
| ECC | `references/upstream/snapshots/ecc/scripts/lib/hook-session.js` | `src/core/state/hook-session.ts`, raccordement à `resolveSessionId`. Priorité du JSON de hook, fallbacks ECC/Claude, hachage par workspace et validation override explicite. CLI `mana session hook`. Aucun hook installé. |
| Graphify | `references/upstream/snapshots/graphify/graphify/validate.py` | `src/core/graph/validate.ts`. Port TypeScript du validateur, validation des IDs/relations, requête de voisinage bornée avec confiance et provenance. CLI `mana graph validate/query`. **Pas encore d'extraction AST ni d'index incrémental.** |
| RTK | `references/upstream/snapshots/rtk/src/filters/liquibase.toml` | `src/reducers/liquibase/compact.ts` et `reducer.ts`, sélecteur dans runner commun. Règles adaptées, stderr intégral, préservation des erreurs, provenance de lignes, fallback si pas de réduction estimée. Les 4 cas de test originaux sont convertis en fixture ; pas de succès artificiel sur sortie vide. Le raccordement au runner complet reste à tester avec les dépendances. |
| Public APIs | Notice MIT exacte ; format source étudié via API GitHub | `src/core/tools/catalog.ts` : adaptation du format du catalogue, recherche locale bornée, pas de requête réseau. **README catalogue complet et parseur Python original restent à importer.** |
| Autres références | Commits exacts dans `sources.lock.json` | Acquisition et intégration à réaliser depuis le poste Codex ; pas de revendication d'un import complet. |

Neuf blobs originaux (trois fichiers source/règle et six fichiers de notices/licences) ont été reconstitués à l'identique et leurs SHA Git comparés aux valeurs retournées par GitHub. `node scripts/import-upstream.mjs --verify` réussit. Les originaux ne sont pas exécutés au démarrage. Les trois adaptations source sont intégrées à la base TypeScript existante et le catalogue a un nouveau parseur local. Les licences/notices et la provenance sont conservées.

## Tests et contrôles

- 44 tests Node réussis sur le sous-ensemble compilable sans dépendances npm : 31 tests historiques et 13 nouveaux. Les quatre cas RTK sont vérifiés dans l'un des nouveaux tests. Résultat TAP : `TESTS_OFFLINE.txt`.
- Compilation TypeScript stricte de ce sous-ensemble avec Node 22.16.0, tsc global 5.8.3 et types Node déjà présents dans l'environnement. Les nouvelles unités pures passent, de même que les tests historiques sélectionnés du runner, sécurité, redaction, session, stockage, state, coverage et métriques.
- Script d'import testé sur un petit dépôt Git synthétique local : export du blob exact, vérification, re-import idempotent et refus d'écraser une modification locale. Plan et vérification des 9 blobs amont exécutés. Téléchargement réseau réel non exécuté avec succès.
- Publication : syntaxe et dry-run du script vérifiés. Création réelle/push non testés.
- Installation `npm install --offline --ignore-scripts --no-audit --no-fund --fetch-retries=0` : échec `ENOTCACHED` sur `@modelcontextprotocol/sdk`. Le registre npm et les hôtes codeload/raw GitHub ne se résolvent pas dans le conteneur. Typecheck complet tenté avec les types Node globaux : erreurs dues aux paquets absents (MCP SDK, zod, yaml, fast-xml-parser, gpt-tokenizer) et types MCP qui en dépendent. **Build complet, tests Maven/MCP/fixtures et intégration des clients non validés.** Aucun faux stub introduit. Aucun lockfile créé à la main.
- Aucun benchmark de tokens GPT-6.2/Codex exécuté ; les objectifs du prompt sont des hypothèses de travail, pas des mesures.

## Acquisition et publication : blocage et suite

Compte GitHub connecté vérifié : `BilelBZB`. Recherche du dépôt `BilelBZB/ManaGate` : HTTP 404. Le connecteur expose les opérations sur les dépôts existants mais pas la création d'un nouveau dépôt. `gh` n'est pas installé dans le conteneur, et la résolution réseau directe échoue. Il est donc impossible de créer/publier le dépôt dans cet environnement.

Cible décidée : **BilelBZB/ManaGate**, privé, branche `main`. Le script de publication exige le compte attendu et la visibilité privée, vérifie le remote, refuse une divergence et confirme le SHA distant. Aucune commande forcée. L'authentification GitHub CLI et l'accès à Internet doivent être établis sur le poste réel. Le dépôt ne contient pas les autres ZIP SAAMP ni le document de credentials du projet.

Neuf dépôts de référence publics épinglés avec commit exact : Graphify, ECC, RTK, Distill, Codex, plugins Claude officiels, skills Anthropic, Public APIs et SDK MCP. Les commandes `upstream:fetch` et `upstream:import` sont livrées. Le premier récupère des arbres peu profonds en cache bare ; le second copie des chemins sélectionnés, sans checkout/installation automatique. Ne pas confondre les 9 références épinglées avec les 9 repos intégralement téléchargés : ce n'est pas le cas. Le plan de sélection est initial et doit être complété pour les 5 sources restantes et les composants plus larges. Les références propriétaires divulguées ne sont pas incorporées.

## Priorités suivantes (exécuter, ne pas s'arrêter à l'audit)

1. Publier le socle dans le dépôt privé vérifié, installer les dépendances et versionner le vrai lockfile ; exécuter le check complet.
2. Télécharger les neuf arbres épinglés et importer les composants/tests pertinents. Compléter le registre d'intégration et raccorder les imports plutôt que créer des implémentations concurrentes.
3. Étendre Reduce (Git, Angular, SQL, npm, Docker), puis Graph (extraction réelle), Memory/Context (checkpoints et reprise), Skills/Tools (sélection et catalogue intégral), adaptateurs clients et distribution.
4. Durcir la frontière MCP historique avant tout élargissement : le classifieur n'est pas une sandbox et les exécutables autorisés peuvent accepter des options/configurations actives. Les nouvelles lectures graph/catalogue sont CLI locales, explicitement sélectionnées. Tests de chemins réels et de permissions restent à réaliser.
5. Benchmark A/B/C à qualité constante avec modèle/effort effectivement accessible, comptage exact quand disponible et prise en compte du cache/overhead. Aucun gain global acquis.

## Espaces de travail

Chantier réalisé dans `/mnt/data/ManaGate` (un seul dépôt local, pas de worktree Git supplémentaire). Des petits répertoires isolés de compilation/test et un dépôt synthétique d'import ont été créés dans `/mnt/data`, hors de la livraison. Aucun accès à C: ; aucun nettoyage sur le poste utilisateur, aucune suppression du ZIP original ni des autres documents. Le cache d'acquisition externe n'a pas été créé par un téléchargement réussi. Les répertoires temporaires ne sont pas inclus dans le bundle/ZIP source. Ne pas supprimer de travaux locaux sur le poste réel sans inventaire et autorisation. `WORKTREES_TMP.md` décrit les règles permanentes.

## Fichiers à transmettre à Codex

`PROMPT_CODEX_FINAL.md` est le prompt unique de reprise ; il remplace les versions précédentes. `ARCHITECTURE_V2.md` distingue ce qui est livré de la cible. `MASTER_PLAN_V1.md` et `MASTER_PLAN_V2.md` sont les références historiques et de conception. Le bundle Git livré contient les commits ; le ZIP de sources est une vue sans historique. Pour préserver l'historique, cloner le bundle avec `--origin bootstrap`, laisser `origin` libre pour le dépôt privé.
