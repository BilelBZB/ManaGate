# Clôture de P3 et adoption du profil de projet

## Notation reproduite

Claude avait fixé ses réponses avant le pilote. `node benchmarks/p3/comprehension/close-v3.mjs` vérifie les empreintes des trois fichiers publiés, de la fixture et des soumissions, puis appelle le correcteur original sur les deux versions de l’oracle v3. Les preuves et compteurs historiques restent consultables. [Oracles](../../benchmarks/results/p3-oracles/) · [Dossier V](../../benchmarks/results/p3a-v3/V/)

| Cellule | Réponses exactes | Citations, original | Citations, addendum | Tokens fournisseur | Audit |
|---|---:|---:|---:|---:|---|
| V1 natif | 8/8 | 6/8 | 7/8 | 103 535 | UNKNOWN |
| V2 RTK | 8/8 | 7/8 | 8/8, réussite | 162 425 | UNKNOWN |
| V3 Mana H0 | 8/8 | 6/8 | 7/8 | 123 028 | UNKNOWN |

Q4 accepte aussi le site d’appel `setMode.accept(entry, getUnixMode(wrapperScript, entryName, path));` fourni par l’évaluateur. Les citations Q7 de V1 et V3 font 18 et 19 lignes pour 16 autorisées. Les trois cellules sont exclues de la comparaison stricte. H0 a fait zéro appel Mana. Avec une observation par traitement, ces coûts ne permettent aucune estimation de l’effet de Mana. Au total, le registre compte six lancements Codex sur douze, zéro Claude Code sur six, 556 932 tokens fournisseur connus et deux consommations inconnues.

| Engagement | SHA-256 vérifié |
|---|---|
| v2 | `f33ca89c119e1d012db95ecb9bc921f81d13d0d6361c308ec9866ba573c81d09` |
| v3 | `a447caa8fe84a971d688f0382a296ec17425e111d6811e29752eece5be2bca7f` |
| Addendum Q4 | `87fe3cb5c6032674a8e0a0a5172ec854eb37094005f8e1713b3d5608ca584074` |

## Consolidation et confiance

À la consolidation, la PR nº 3 était ouverte et fusionnable. La branche de revue part de sa tête `b1e5546`. Le commit de fusion `8cb2fc2` intègre `308e574` sans conflit. Les deux branches contenaient déjà le même fichier de contrôle du packaging. La décision sur la PR et sur cette branche appartient au propriétaire.

L’option `--adoption` de l’activation existante installe un guide et le profil fixe `context`. Le serveur lit la racine du projet depuis sa déclaration. La branche dynamique historique `auto` garde sa politique. Les opérations spécialisées peuvent ainsi être découvertes par `mana_lookup`, tandis que les commandes CLI de réduction et de reprise restent accessibles. Le guide est conservé dans le journal réversible du projet.

| Mesure locale o200k_base | Résultat |
|---|---:|
| tools/list context / developer / full | 109 / 340 / 447 |
| Outils exposés respectivement | 1 / 4 / 5 |
| Écart aux trois chiffres du mandat | 0 / 0 / 0 |
| Instructions initiales de recette (par client) | 12 |
| Même fichier Codex avec le guide minimal historique | 86 |
| Avec adoption, fichiers Codex / Claude | 101 / 103 |
| Ajout mesuré dans ces fichiers | 89 / 91 |

Le profil context économise 338 tokens de schémas locaux par description face à full. Le guide seul reste sous 100 tokens supplémentaires dans la recette. Son petit marqueur varie à l’activation. Les coûts portent sur les fichiers et sur la liste sérialisée, avant les enveloppes du client. L’effet sur la facturation du fournisseur reste inconnu.

La recette de consolidation est un petit projet local distinct du dossier de qualification historique, conservé dans `.mana-validation/recette-adoption`. Son lanceur `node ./mana.mjs` utilise le candidat compilé du worktree. Les deux clients ont des fichiers de projet actifs. Le diagnostic local indique que Codex attend la confiance du dossier et que Claude Code attend l’approbation du MCP. Le premier appel en session normale et la restitution effective du guide restent à constater. Les tests de transport stdio utilisent des clients synthétiques identifiés dans un autre projet. [Procédure et vérification](../usage-quotidien.md)

Le rapport passif lit les reçus de Mana par projet et client. Les listes de schémas réussies et les tentatives de lookup sont comptées séparément. Une requête de vérification explicite confirme la disponibilité du marqueur et le succès de l’appel. Une utilisation ordinaire reste de provenance inconnue jusqu’à son éventuelle annotation par l’opérateur. Les agrégats survivent au redémarrage. Seuls les 64 derniers identifiants peuvent recevoir une annotation. Aucune requête, réponse ou instruction du propriétaire n’est écrite dans ces reçus. Les appels CLI sans identité cliente et les lectures du shell natif échappent à ces statistiques.

## Sélection des sections ECC

`mana skills select <skill> <objectif>` applique le classement ECC à champs pondérés et n-grammes aux titres et aux lignes propres à chaque section. L’extrait contient la section complète, ses coordonnées, la hiérarchie des titres, l’empreinte du fichier et la commande pour obtenir le document intégral. Le classement s’exécute uniquement sur demande. Le classement de découverte des skills et les schémas existants gardent leur fonctionnement. [Source ECC embarquée](../../references/upstream/snapshots/ecc/scripts/lib/context-retrieval.cjs)

Le contrôle figé par `a608a31` compte huit questions ayant une section pertinente et deux hors sujet. Le sélecteur reçoit seulement le nom du skill et la question. À la première évaluation, sept sections ont été proposées, toutes pertinentes. Le rappel atteint 7/8 et la précision 7/7. Deux abstentions correspondent aux questions hors sujet. Une question sur le test HTTP du contrôleur demande une lecture complémentaire. Les titres attendus n’ont servi à aucun réglage après cette mesure.

| Coût de lecture ou qualité | Résultat local |
|---|---:|
| Dix consultations complètes, commandes comprises | 10 005 tokens |
| Dix sélections, coordonnées et appels compris | 2 052 tokens |
| Sélections avec lecture intégrale simulée pour le seul objectif pertinent manqué | 3 007 tokens |
| Sections pertinentes entièrement livrables dans 256 tokens par demande | 3/8 |
| Documents entiers livrables à ce budget | 0 |
| Rappels complets exécutés par le client dans ce banc | 0 |

La comparaison à budget fixe porte sur des sections entières. La mesure historique à titre connu donne toujours 16/16 faits avec 193 à 215 tokens contre 955 pour le document complet, et 4/16 dans son préfixe. L’usage en session et les gains fournisseur restent à mesurer. [Contrôle figé](../../benchmarks/fixtures/oj4-section-control.json) · [Banc de sélection](../../benchmarks/skill-section-selection.mjs)

## Matrice du plan

| Périmètre | Fonction disponible ou étude | Limite et suite |
|---|---|---|
| Core, Reduce, Security, Metrics | Registre, filtres, chemins Rust/TS, expurgation et preuves, compteurs OJ1/F14 | Attribution prospective de RTK aux commandes littérales vérifiables. Les anciens reçus restent inchangés. |
| Adaptive, Context, Codec | Arbitre et dédup P1, contrats de spans, budgets, représentations réversibles | Bénéfices locaux selon le coût des rappels. RTK, SQZ, Headroom, TOON et les autres sources conservent leurs périmètres qualifiés. |
| Graph, Retrieval | Navigation Java/Spring, recherche de passages, ancres et sélection sur demande | Carte historique par défaut. Les contrôles Graphify, Aider, Serena, Context Mode et Distill figurent dans les qualifications P2. |
| Memory, Bridge | Checkpoints et reprise par mission, transfert explicite avec preuves | La reprise nécessite un projet et des données de mission. |
| Skills, Tools, MCP | Catalogue ECC, profils MCP, accès par section précise ou par objectif | La sélection par objectif est expérimentale. Le profil de projet est une option pour Codex et Claude. |
| OJ0, OJ1, F14 | Provenance OpenJarvis, critères de validité, porte de non-régression, Pareto, masquage | P3 est clos. |
| OJ2 | Analyse de répétitions sur les observations effectivement reçues | Les sept relectures historiques étaient hors de portée. |
| OJ3 | Identité des représentations et attribution des rappels P1 disponibles | Prochaine étape : rapprocher des résultats vérifiés et des usages attribuables avant d’envisager l’apprentissage. |
| OJ4 | Sélection de sections ECC sur objectif et contrôle indépendant | Pas de port complet d’OpenJarvis ni de promotion de profil. |
| OJ5 à OJ7 | Feuille de route conservée | En attente de données et de bénéfices démontrés. |

[Sources et décisions du lot P2](FINALISATION_P2.md) · [OpenJarvis et F14](OPENJARVIS_INTEGRATION_OJ0_OJ1.md)

## Reproduction locale

Depuis le worktree compilé, lancer `node benchmarks/mcp-profiles.mjs`, `node benchmarks/skill-section-cost.mjs`, `node benchmarks/skill-section-selection.mjs` et `node benchmarks/p3/comprehension/close-v3.mjs`. La dernière commande réutilise le cache public Spring Initializr déjà provisionné. Sous le seuil disque, utiliser `node scripts/validate.mjs full --debug-only`. Le reçu de cette validation est distinct du reçu de qualification native release.
