# Audit fonctionnel et préparation R1–R5 (branche `claude/r1-r5-prep`)

Base : candidat R6 figé `98fd5c3`. Cette branche ne modifie pas le candidat. Les chiffres sont mesurés sous **Linux x64 de développement**, sur le binaire natif de `98fd5c3`. La qualification Windows reste celle de Codex.

Méthode : pour chaque jalon de `docs/ROADMAP.md`, on confronte le critère de sortie au code présent et aux contrats exécutables. Le code prime sur les anciennes cartes de conception.

## R1.1 — Instructions et qualification technique

| Critère de la roadmap | État dans le code | Preuve |
|---|---|---|
| Profil d'adoption optionnel construit sur `minimal-mcp` et `auto`, sans mécanisme concurrent | Présent : `activate --adoption`, profil `adoption` en TypeScript (`src/core/integration/activate.ts`) et en natif (`native/src/integration/activation.rs`) | `activation-native-contract` : 50 contrôles, 12 profils, 0 écart |
| Coût des schémas du profil `context` (≈ 109 tokens, à re-mesurer) | **109 tokens o200k** re-mesurés sur le binaire natif ; un seul outil, `mana_lookup` | `tools/list` du serveur MCP natif |
| Instruction de moins de 100 tokens | Indication d'adoption de 61 tokens ; guide minimal complet de 73 tokens | `countTokens` sur `adoptionHint` et `minimalGuide` |
| Cohérence entre instruction et outils pendant toute la connexion | Test qui échoue si le guide cite un outil absent de `tools/list` | `tests/adoption-profile.test.ts` (l. 37-40) ; parité natif/TypeScript du guide (`activation-native-contract`) |
| Claude au-delà de `standard` | `adoption` est accepté pour Claude (comme `standard` et `observe`) ; `minimal` reste refusé pour Claude | `activate.ts:259-260`, contrat d'activation |
| Activation et désactivation réversibles, restauration octet pour octet | Couvert par les contrats existants | `activation-native-contract`, `integration-parity` (0 écart) |
| Paquet autonome | MCP du profil `context` servi sans Node | `mcp-context-parity` : 4 profils, 52 cas, Node absent du PATH, 0 écart |

**Constat.** R1.1 est techniquement prêt, y compris dans le paquet Rust autonome. Ce qui manque relève des décisions réservées à Bilel, et non du code : les deux approbations normales Codex/Claude, puis le premier appel réussi réel dans chaque client. Aucune activation n'a été faite ici.

## Matrice des capacités (état au commit de cette section)

Légende des niveaux :
- **Développé** : le code existe.
- **Raccordé** : il est accessible par la CLI, le MCP ou le hook.
- **Testé** : un contrat ou un test exécutable le couvre (Linux ici).
- **Qualifié** : une recette Windows de Codex l'a validé.
- **Utilisé** : des reçus locaux de Bilel prouvent un usage réel.

« Natif » : servi par le binaire Rust sans Node, vérifié en sondant chaque famille de commandes sur un paquet natif seul (binaire + `references/`).

| Capacité (objectif « dépasser RTK et Context Mode ») | Développé | Raccordé | Testé | Qualifié | Utilisé |
|---|---|---|---|---|---|
| Réduction des sorties (`run`, `reduce`, réducteurs git/Maven/Liquibase/psql/tsc/rg, hook) | Oui, natif | CLI, hook, MCP | `run-parity` 130 étapes 0 écart ; fixtures 94/94 faits critiques, 3 807 tokens délivrés contre 44 579 bruts | Oui : recette 8aea58f (win-shim 9 177/0, Maven réel CLI/MCP, paquet release) | Inconnu ici : reçus de Bilel requis (R1.2) |
| Livraison adaptative (modes, déduplication, nouveauté, coût par moteur) | Oui, natif | CLI, MCP | Contrats internes de parité (delivery, engine-cost, novelty, span-contract) | Oui (lots L3 de la recette R6) | Inconnu |
| Récupération de contexte (`context find/search`, `recall`, `result show/grep/around`, FTS5) | Oui, natif | CLI, MCP | `retrieval-parity` 0 écart | Oui (recette R6) | Inconnu |
| Compréhension du code — Graph (`index`, `search`, `map`, `select`, `impact`) | Oui ; index natif par défaut depuis `3d165a2` | CLI, MCP (`mana_lookup` kind graph) | Historique 584/584 ; élargi 1 584/1 627 ; 320 obligations ; Graph Corpora v3 PASS | Partiel : 8aea58f qualifié ; `98fd5c3` en cours chez Codex ; 4 refus réels non acceptés | Inconnu |
| Mémoire persistante (`state goal/checkpoint/resume`, missions Bridge, `handoff`) | Oui, natif | CLI, MCP | `checkpoint-parity`, `bridge-parity` 188/0, `session-state-parity` | **Partiel** : checkpoint et intégration NON EXÉCUTÉS sous Windows (EPERM sur les symlinks) | Inconnu |
| Skills contextuels (`skills search/show/sections/select/discover/open-local`, catalogue d'outils) | Oui, natif | CLI, MCP (kind skill) | Corpus figé `oj4-control-v3` : rappel 10/10, faits critiques 13/13, **coût 33,0 % (cible ≤ 30 %)** | Partiel : parité qualifiée ; critère R2 non atteint | Inconnu |
| Détection des travaux répétitifs (`mana repeats`, consultatif) | Oui, natif, **nouveau** (`8525cb5`) | CLI seulement | Tests unitaires ; `repeats-contract` (paquets natif et hybride, sans Node) PASS | Non | Non |
| Apprentissage local | Coût par moteur avec exploration 1/8 : oui. Évaluation hors ligne face à l'arbitre, bandit : **non** | Livraison adaptative | Parité `engine-cost` | Coût par moteur : oui ; reste : non | Inconnu |
| Mesure réelle (`stats`, `gain` par famille de réducteurs, `session policy`, `adoption report`, `benchmark transcript`, `coverage`, banc A/B/C/D/E) | Oui, natif (banc : Node) | CLI | `metrics-parity` ; banc vérifié avec un serveur de substitution pour Context Mode | Partiel : banc final en attente chez Codex | Inconnu |
| Adoption (R1.1) : profil, instruction, cohérence | Oui, natif | `activate --adoption`, MCP `context` | Voir R1.1 ci-dessus | Partiel : décisions de Bilel en attente | Non : aucune activation faite |

## Expérience utilisateur : installation, activation, diagnostic, mise à jour, désactivation

| Étape | État | Écart |
|---|---|---|
| Installation | Archive à extraire (paquet release qualifié), sans installateur ni ajout au `PATH` | Pas de parcours guidé ; R4b demande au plus 5 étapes manuelles |
| Activation | `mana activate <client> [--adoption]`, réversible, restauration octet pour octet | — |
| Diagnostic | `mana doctor` : moteur, version, SQLite, clients, états installé / reconnu / appel MCP réussi ; `doctor --context` | — |
| Mise à jour | Aucune commande : remplacement manuel de l'archive | À concevoir : vérification de l'archive, conservation des données |
| Désactivation et désinstallation | `mana deactivate <client>` retire les seules configurations gérées par Mana ; preuves et historiques conservés | Pas de désinstallation du binaire guidée |

## Anomalies démontrées et corrigées sur cette branche

- `90a9410` : une erreur d'usage validée par schéma (par exemple `mana bridge report m1`, l'identifiant de mission étant un UUID) affichait le vidage JSON multiligne de zod, plus une pile JavaScript côté hybride. Elle affiche maintenant une ligne lisible, `Error: Invalid input: …`, identique en TypeScript et en natif. Les issues elles-mêmes ne changent pas.

## Développements sur cette branche

- `8525cb5` : `mana repeats`, rapport consultatif des répétitions (R5), entièrement en Rust, en lecture seule sur les reçus existants.

## Reste à traiter sur cette branche

- R1.2 dans le détail.
- R2 : nouveau corpus de réglage distinct du corpus figé, pour viser ≤ 30 % sans omettre de contrainte.
- R3 : rapport multi-sessions par famille.
- R5 : évaluation hors ligne face à l'arbitre.
- Parcours d'installation et de mise à jour.
- Raccorder `repeats` au MCP.
- Refus Graph.

## Refus Graph : diagnostic suivant (branche distincte)

`src/reducers/developer-tools.ts:73:86` (propriété `source` de `CommandExecution`) : l'oracle rend 20 références et **exclut** les deux usages qui bloquent le natif :
- `run.source` dans `tests/passthrough-contract.test.ts:36:75`, où `run = {...e, ...execution}` avec `execution: Partial<CommandExecution>` ;
- la clé déstructurée de `onFold` dans `src/core/context/span-contract.ts:114:21`, qui appartient à un autre type.

La règle vient de la sémantique de décomposition de TypeScript (`getSpreadType`, `getSpreadSymbol`) : une propriété du résultat reste le symbole d'origine seulement si un seul opérande la fournit sans changer son caractère optionnel ou en lecture seule. Optionnelle dans l'opérande de droite, elle devient un symbole transitoire, non relié, qui n'est pas une référence. Pour la modéliser exactement, il faut le caractère optionnel des membres et des types `Partial<…>`. Le même site bloque `recall-origin.ts:85:63`. C'est le prochain chantier Graph : aucune réponse approchée d'ici là.
