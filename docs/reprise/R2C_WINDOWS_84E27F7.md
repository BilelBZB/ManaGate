# Qualification Windows du lot Claude 84e27f7

Les validations Windows x64 sur `84e27f72b005570f69201839efd2b0316a705000` passent. La promotion attend encore le respect de l’ordre entre contrôle du registre et verrou.

| Contrôle | Résultat |
|---|---|
| `npm run build` et compilation native debug | Réussis |
| `validate processes --debug-only` | Vert. Hook 35/35, dont 12 natifs et 23 délégués. Git court 10/10. Sonde Windows 11/11. Contrats de cycle de vie et de flux réussis. |
| `validate full --debug-only` | 210 tests Node réussis et 1 ignoré, 43 contrats, 29 fixtures, 25 tests Rust réussis et 1 ignoré. |
| Contrôle supplémentaire de l’ordre du verrou | Écart reproduit avec une révision `0.5`. |

Le binaire sans Node disponible délègue chacune des onze formes numériques de la sonde, y compris les deux décimaux dont TypeScript change l’écriture. Le contrat du hook exerce aussi `sinceFull: 0.25` dans un objet imbriqué. Le test du partage Windows conserve le registre après le refus `EPERM`.

Dans `native/src/hook_fast.rs`, `count_hook` ouvre `.state.lock` avec `create_new(true)` et écrit le PID avant la validation des nombres dans `increment`. La sonde Windows prépare un registre synthétique en deux passages TypeScript, écrit `revision: 0.5`, puis surveille le répertoire pendant un hook sans Node sur le PATH. Elle observe trois notifications du verrou. Le hook délègue, le verrou est retiré et les octets du registre sont préservés. La vérification avant verrou est une exigence distincte. Un contrôle sous verrou reste nécessaire face aux écritures concurrentes. Le code commun de Claude est soumis à sa revue sur ce point.

Les deux reçus verts se trouvent sous `.mana-validation/`, dans `2026-12-07T06-08-44.774Z-37924` et `2026-12-07T06-13-55.869Z-22012`. Le profil debug donne 163,3 ms pour le hook court via Rust et 285,4 ms via Node dans cette série. L’écart de charge entre séries limite les comparaisons entre révisions. Le profil de démarrage release et la qualification R4a attendent 25 Gio libres. La route Build Windows conserve sa délégation.

## Troisième corpus OJ4

Le corpus a été figé dans `57341d7` avant tout changement expérimental. SHA-256 `382b4983cb9907fbb6df193b0211ff89981f428baba2248a7e7455d0bfbedd68`. Huit requêtes, dont six sur le skill web, une sur Spring et une sur PostgreSQL. Mesure : `node benchmarks/skill-selection-v3.mjs` après compilation. Le banc vérifie l’empreinte du corpus, les plages littérales et la reconstruction de l’enveloppe.

Le compact historique restitue 13/13 faits critiques et les dix rubriques attendues, avec une abstention correcte, aucun document complet et aucun rappel simulé. Il consomme 2 422 tokens contre 7 341 pour lire systématiquement les documents, soit 33,0 %. L’expérience `7a79fd6`, qui compare les coûts des deux réponses dans le format réellement rendu, aboutit aux mêmes résultats. Les corpus ouverts restent respectivement à 3 065 et 5 858 tokens avec rappels simulés. Le troisième corpus montre la qualité des passages retenus, avec zéro occasion d’éviter une restitution intégrale. Le produit conserve le classement et la décision de restitution existants.

## Adoption et disque

La recette attend la confiance du dossier Codex et l’approbation du serveur MCP de projet Claude. Les usages réussis restent non observés. La liste locale `.mana-validation/RECUPERATION_R2C_NUMEROTEE.md` porte sur les sorties synthétiques régénérables dont les identifiants de qualification ne sont pas cités dans les rapports ou reçus publiés vérifiés. La compression des chemins historiques attend l’accord du propriétaire.
