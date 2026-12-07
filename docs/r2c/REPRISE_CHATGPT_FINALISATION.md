# R6 — reprise de la finalisation par ChatGPT

Date : 7 décembre 2026. Branche `chatgpt/r6-finalisation`, base exacte de Claude `a45c3b8d9d4e5328421cfd9d1e4c8e486fe9fa5a` (`claude/r6-l2-run`). Cette branche est un **candidat de développement non compilé**, pas une livraison qualifiée. Les oracles TypeScript restent intacts. Ne pas fusionner dans main avant qualification.

## Code ajouté et raccordé

| Commit | Périmètre |
| --- | --- |
| `068c3c6` | L5 : émetteur Markdown adapté au schéma Bridge et à yaml 2.9.1, notice ISC conservée ; identité Win32 des fichiers et skills discover/open-local ; extension skills-parity et nouveau bridge-parity. |
| `bb61a69` | L7 : cache Graph, contrôle des sources et empreintes, extraction SQL, réutilisation des entrées AST inchangées, relations et sélection, recherche/map/query/validate/index raccordés ; L5 bridge context ; graph-workspace-parity. |
| `19de6d2` | L5 : mana_lookup, schémas/dispatch/métriques des profils MCP context/full/auto, reçus adoption, contrat mcp-context-parity. Une connexion MCP ne délègue pas un appel isolé à Node. |
| `7b0710d` | L8 : activation/désactivation réversibles avec journal existant, commande MCP native, doctor passif et sonde FTS5, contrat activation-native-contract dans des espaces synthétiques. |
| Dernier commit | Normalisation des séparateurs Windows, borne des fichiers de configuration, version produit dans doctor, présente note. |

Les quatre nouveaux contrats et skills-parity étendu sont déclarés dans `scripts/validate.mjs`, profil processes. Aucun nouveau résultat de test n'est revendiqué. La qualification Linux précédemment rapportée par Claude (graph core 819/819, prototype verrou 960/960, FTS5) concerne ses propres SHA, pas ce candidat.

## Reste réellement à développer (ordre conseillé)

1. **L5 YAML :** terminer `native/src/bridge_markdown.rs` pour tous les scalaires validés, notamment chaînes multilignes longues, styles folded/literal/quoted, contrôles et coupures UTF-16. Comparer à yaml 2.9.1 sur les documents générés, octet pour octet ; conserver le refus/repli préalable à toute écriture jusqu'à la parité. Compléter les contrats d'erreurs, de symlink/junction et de reçu obsolète sur Windows. Vérifier la correspondance Win32/Node de l'identité, de l'horodatage et des champs de reçu.
2. **L7 AST :** intégrer de vrais parseurs TS/JS et Java (crates autorisées, versions et licences à vérifier, cache commun, Cargo.lock généré réellement). Comparer la sémantique complète de `src/core/graph/index.ts`, des extracteurs de routes et de `symbolImpact`. Le callback `graph_workspace::index_with` est le point d'intégration ; le candidat actuel n'extrait nativement que SQL et réutilise le cache AST valide. Il abandonne la transaction si un nouveau fichier AST doit être extrait : aucune réécriture incomplète du cache. Ne pas substituer des heuristiques regex au parseur sémantique ni revendiquer une parité basée sur le seul comptage des symboles. Tester une indexation froide puis mutations/suppressions, TS/JS et Java, résolutions Angular/Spring et offsets UTF-16 ; indexation et impact doivent fonctionner sans Node.
3. **L8 doctor :** porter les sondes actives de reconnaissance/version des clients et adoption --verify ; le diagnostic actuel est explicitement passif, l'absence de preuve est unknown/not-probed. Comparer à l'oracle, sans activer d'agent réel ni lancer de campagne fournisseur.
4. **L8 verrou et autonomie :** conserver le verrou partagé hybride tant que Node peut ouvrir le magasin. Raccorder le prototype verrou OS déjà présent uniquement avec un protocole de bascule cohérent, excluant toute coexistence dangereuse sur le même magasin. Qualifier conflits, interruption, récupération et rollback. Finir la parité BOM des tokenizers, les variantes renderer/profil, et tous les chemins Delegate avant de retirer le repli Node. Vérifier la distribution native (aucun Node/dist nécessaire en usage, y compris première indexation AST et MCP complet), notices et installation/désinstallation sur espace synthétique. Garder les références et contrats TS pour la comparaison.
5. **Compilation / qualification :** rustfmt sur les fichiers concernés (le présent candidat n'a pas été formaté avec rustfmt), résolution réelle des crates/lock si nécessaire, compilation Windows MSVC et correction de tous les défauts ; comparer aussi les retours/erreurs et magasin des profils MCP. Aucun build release sous 25 Gio de libre. Réutiliser les worktrees et caches existants. Ne pas effacer de données. Le prompt unique Codex définitif vient après fermeture de ces travaux ; inclure alors les résultats du correctif L2 `56581cf` et les deltas ultérieurs à la dernière qualification. Ne rejouer ni batteries déjà qualifiées sans impact ni campagnes fournisseur ; benchmark global A/B/C/D seulement au candidat complet.

## Vérification de cette livraison

Lecture des sources à la base Claude, revue des raccordements, publication par API GitHub sur branche isolée. L'environnement ne dispose pas de Cargo/rustc/rustfmt ni de résolution réseau permettant d'acquérir la toolchain. Aucun build, test différentiel ou benchmark du nouveau code n'a été exécuté. Pas de modification des worktrees Windows, de main, des branches de Claude, du paramétrage Actions ou de la production. L'ajout Win32 active une feature d'une crate déjà verrouillée ; pas de lockfile artificiel. La preuve attendue est un résultat d'exécution des contrats réels, pas la seule existence du code.

Les règles de `AGENTS.md`, `MIGRATION_RUST_ONLY.md` et `REPRISE_SESSION.md` restent applicables.
