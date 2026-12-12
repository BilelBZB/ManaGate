# MANA GATE — FEUILLE DE ROUTE CONSOLIDÉE

Version du 6 décembre 2026, à valider par Bilel ; **état mis à jour le 11 décembre 2026** (section ci-dessous).
Bases historiques : main `ed57a3b`, PR nº 3 `b1e5546`, branche v3 `308e574`. Références actuelles : `main` `5d34160` (aucune fusion), candidat R6 `98fd5c3` (qualifié sous Windows), candidat stable R1–R5 `429bb02`, candidat de la nuit `a84b90a`, **candidat recommandé `ec3a023`** (11 décembre, fin de journée), branche de développement `claude/r1-r5-next`, référence hybride `mana-hybrid-reference` `987de55`.

## Principe directeur

Livrer régulièrement un Mana utilisable, obtenir que les agents s'en servent vraiment, mesurer ce qu'il rapporte, puis augmenter progressivement son intelligence. Les critères de qualification servent à piloter, pas à bloquer les livraisons. On distingue toujours quatre choses : la capacité technique, l'adoption par les agents, les économies locales et les économies fournisseur.

Mana Gate conserve ses moteurs, le code tiers intégré et les contrats existants. Les travaux Rust-first restent guidés par les mesures de performance et les tests de compatibilité.

## État au 11 décembre 2026, fin de journée (branche `claude/r1-r5-next`)

**Niveaux :**
- **développé** : le code existe ;
- **raccordé** : accessible par la CLI, le MCP ou le hook ;
- **testé** : contrat ou test exécutable, sous Linux ici ;
- **qualifié** : recette Windows de Codex sur le SHA concerné ;
- **utilisé** : reçus d'usage réel de Bilel.

« Natif » signifie servi par le binaire Rust sans Node.

**Décision permanente du 11 décembre :** Rust est le seul moteur applicatif. La référence TypeScript est figée à `1294a3f` (`scripts/verify-ts-freeze.mjs`). La délégation à Node n'existe plus que dans un paquet explicitement hybride (`.mana-hybrid`). Voir `docs/r2c/MIGRATION_RUST_ONLY.md`.

| Objectif | Développé | Raccordé | Testé | Qualifié | Utilisé | Restant |
|---|---|---|---|---|---|---|
| **R0** consolidation | oui | — | `npm test` 211/0, `cargo test` 131/131 | R6 `98fd5c3` | — | fusion dans `main` (décision de Bilel) |
| **R1.1** profil d'adoption, instruction < 100 tokens, cohérence instruction/outils | oui, natif | `activate --adoption`, MCP `context` (109 tokens) | `activation-native-contract`, `mcp-context-parity` 52/0 | partiel | non | approbations Codex et Claude, puis premier appel réel |
| **R1.2** adoption observée | oui, natif (`adoption report|label`) | CLI | `integration-parity` | non | non | usage réel ; guide : `docs/adoption-claude-codex.md` |
| **R2** skills (≤ 30 %, critiques 100 %) et composition | oui, natif (`mana.skill.v2`, `skills compose`) | CLI, MCP | figé `oj4-control-v3` : **29,12 %**, 13/13 critiques, `skills-parity` 201/0 ; `skills-compose-contract` | parité qualifiée R6 ; v2 et composition à qualifier | non | qualification Windows |
| **R2b** récupération (ligne, passages, hybride, grep, entre preuves et entre sessions) | oui, natif (`context find --sessions [--here]`, mots vides en mode ligne) | CLI, MCP | banc v2 (code de sortie, localisation, restitution complète, tokens cumulés, éléments obligatoires, sources figées par révision). Référence v1 : ligne 21, passages 21, hybride 21, grep 21 sur 24 (−28 % de tokens en ligne ; la seule perte est un succès accidentel). Réglage : `find --sessions` 4/4 | parité R6 | non | corpus de qualification par GPT (second annotateur) ; écarts de langue anglais/français |
| **R2b** livraison (digests critiques, forme, diff) | oui, natif | CLI, MCP, hook | `hard-delivery-quality`, `delivery-digest-contract`, corpus de régression | non | non | nouveau corpus de qualification (l'ancien a servi au réglage du diff moyen) |
| **R2b** Graph | oui, natif | CLI, MCP | historique 584/584 ; élargi **1 687**/1 728, 0 divergence, 347 obligations | partiel (8aea58f, 98fd5c3) | non | 7 refus historiques : 3 assertions (intersection après `asserts x is T`, réponses à plusieurs propriétaires) et 4 tuples (optionnel, variadique, indice dynamique, `length` d'un reste vide) |
| **R2c/R6** moteur Rust-only | oui | lanceur natif par défaut | 54 contrats natifs de `validate` PASS sous Linux, 0 échec (8 demandent les binaires lab, exemple ou release, et `hook-windows` est réservé à Windows) ; 0 délégation sur les familles de l'aide | R6 `98fd5c3` | — | qualification Windows du candidat de la nuit |
| **R3** rentabilité | oui, natif (`value`, `gain`, `stats`, `benchmark`) | CLI | `value-report-contract`, `metrics-parity` | partiel | non | 10–15 sessions réelles ; aucune économie fournisseur déduite des tokens locaux |
| **R3** benchmark agent A–G | lanceurs C–F natifs, profils isolés A–G (`arm-profile.mjs`) | — | répétition à blanc PASS : SQL et Angular (contrôles positifs, négatifs, mauvaise correction), mauvaise correction Spring définie ; comptabilité native des défaillances injectées | non (Spring à exécuter sous Windows) | — | qualification Spring puis étalonnage, avec ton accord (`BENCH_AGENT_R3_ETALONNAGE.md`) |
| **R4a/R4b** installation, mise à jour, retour arrière, désinstallation, diagnostic | oui, natif (`mana self`, `doctor`) | CLI | `self-install-contract`, `doctor-native-contract` ; erreurs natives explicites (`graph validate|query`, `tools search`, index Graph absent) | partie Windows à qualifier | non | parcours Windows ; diffusion et 1.0 sur décision de Bilel |
| **R1/R3** mémoire, reprise, relais, workflows | oui, natif (`memory resume|handoff|workflows`), sur les moteurs existants (session, point de contrôle, recherche entre sessions) | CLI | `memory-contract` PASS : sessions liées par objectif et projet, échecs ouverts, preuves, coût exact par élément, budget, aucune écriture dans une autre session | non | non | usage réel ; exposition MCP à décider |
| Aide native | oui (`native/src/help.rs`) | `mana help [commande]`, `<commande> --help` | `cli-usage-parity` fonctionnel (32 familles, 143 cas) ; test unitaire : toute sous-commande dispatchée est documentée | non | — | — |
| **R5** répétitions | oui, natif | CLI, MCP (`repeats:`, `reuse:`) | `repeats-contract`, `repeats-reuse-mcp-contract` | non | non | usage réel |
| **R5** apprentissage local | oui, natif. Contextes outil, langage, projet. Politique promue **désactivée** jusqu'à `enable <id>` ; seuils de promotion distincts des seuils expérimentaux ; complétude, comparabilité et génération du moteur vérifiées ; écritures atomiques sous verrou ; rollback ; audit en quatre parties | `mana learn [promote|status|enable <id>|disable|reset|rollback|audit]`, livraison | `learn-contract` v3 PASS (concurrence comprise), 12 tests unitaires | non | non | assez d'observations réelles pour une promotion ; aucune activation sur ton poste |


## Ordre et parallélisme

```
R0 ──► R1.1 (qualif. technique) ──► R4a alpha ──► R1.2 adoption observée
                                         │
                                         ├──► R2  skills              ┐
                                         ├──► R2b moteurs historiques ├─ en parallèle, sans attendre
                                         ├──► R2c noyau natif Rust    │
                                         └──► R3  rentabilité         ┘
                                                     │
                                         R4b Windows 1.0 (après la 1re revue R3)
                                         R5  Capacités avancées (au fil des données)
```

Aucune période d'attente sans développement : pendant que l'usage quotidien alimente les mesures, R2, R2b et R3 avancent.

| Chantier | Priorité |
|---|---|
| R0 consolidation, R1 adoption, R4a alpha | P0 |
| R2 skills, R3 mesures, R2b Graph/Retrieval/Adaptive | P1 |
| R2c étapes 0–1 : profilage et chemin chaud natif | P1 |
| R4b Windows 1.0, apprentissage hors ligne, R2c étapes 2–5 | P2 |
| Détection avancée des répétitions | P3 |
| Intelligence hybride locale | P4 |

---

## R0 — Clôture et consolidation (mandat Codex prêt)

- P3 clos. On conserve les résultats bruts, la notation, les oracles originaux (`f33ca89c…`, `a447caa8…`) et l'addendum Q4 (`87fe3cb5c6032674a8e0a0a5172ec854eb37094005f8e1713b3d5608ca584074`). Registre : 6/12 lancements Codex, 0/6 Claude Code, 556 932 tokens connus, 2 consommations inconnues. On ne relance pas P3.
- PR nº 3 fusionnée par Bilel. La branche d'adoption consolidée part du nouveau main (merge, sans rebase). `codex/p3-v3-adoption` reste intacte.
- Matrice des moteurs et Master Plan actualisés.

**Sortie :** `validate full` vert, aucune régression critique, aucune preuve ni fonctionnalité perdue.

## R1 — Adoption effective

### R1.1 — Instructions et qualification technique
- Profil d'adoption optionnel, construit à partir de `minimal-mcp` et `auto`. Aucun mécanisme concurrent.
- Point de départ : profil `context` (environ 109 tokens de schémas, à re-mesurer) et commandes CLI `mana …` explicites pour Reduce/Adaptive, puisque `context` n'expose pas `mana_run`.
- Instruction de moins de 100 tokens locaux. Elle indique quand utiliser Graph, Retrieval, Reduce/Adaptive, Skills, Memory/Bridge. Les outils natifs restent préférés quand ils sont plus simples ou nécessaires au respect des permissions. Aucun contournement après un refus.
- Cohérence entre instruction et outils garantie pendant toute la connexion MCP : profil figé à l'activation, ou instruction conditionnelle. Un test échoue si l'instruction cite un outil absent.
- Claude : étendre le support au-delà de `standard`, ou documenter qu'il reste en `standard` dans cette étape.

**Sortie R1.1 :** premier appel réussi dans Codex et dans Claude Code, après les deux approbations normales de Bilel. Activation et désactivation réversibles, restauration octet pour octet. **C'est ce qui débloque R4a.**

### R1.2 — Adoption observée (pendant l'usage de l'alpha)
- `mana adoption report` étend les statistiques et le stockage existants : pas de nouvelle télémétrie.
- États distingués : activation installée, instructions chargées, outils reconnus, schémas découverts, appel demandé, appel spontané, appel réussi, appel utile.
- Source unique : les reçus de Mana. Aucune lecture des historiques ou transcriptions Codex/Claude. Ce qui n'est pas attribuable reste « inconnu ». Un `mana_state` seul ne prouve pas l'adoption.
- Périmètre prioritaire : Codex et Claude Code. Gemini reste compatible et testé localement, sans bloquer R1.

**Sortie R1.2 :** au moins un appel spontané et utile de Graph, de Retrieval et de Reduce, sur des tâches réellement adaptées. Aucune tâche fabriquée pour atteindre le seuil. Le passage en mode par défaut demande des observations répétées et une décision de Bilel.

## R4a — Alpha Windows consolidée

- Paquet Windows versionné, qui réutilise le packaging existant (ou un paquet déjà qualifié, si il convient). Mode adoption optionnel.
- Guide : installation, activation, mise à jour, retour arrière.
- On vérifie le paquet réellement distribué.
- Aucune revendication d'économie fournisseur.

**Sortie :** installation qualifiée ; CLI, TUI et `doctor` qui démarrent ; activation réversible ; parcours locaux essentiels fonctionnels.

## R2 — Sélection intelligente des skills

- Réutiliser le classement des skills, les sommaires, sections, métadonnées et objectifs. Garder coordonnées, versions et empreintes. Permettre l'abstention et le retour au document complet. Conserver prérequis, restrictions et dépendances.
- Corpus indépendant figé avant tout réglage, avec empreinte commitée et éléments critiques annotés. On ne règle pas le classement sur ce corpus.

**Sortie :** rappel ≥ 90 % ; 100 % des éléments critiques ; coût moyen ≤ 30 % du document complet (sommaires, requêtes, sections et rappels inclus) ; aucun passage inventé ; cas multi-sections et document complet publiés. L'objectif de coût ne justifie jamais l'omission d'une contrainte critique.

## R2b — Moteurs historiques (backlog continu)

| Domaine | Écart observé | Garde-fou |
|---|---|---|
| Graph Java/Spring | Petclinic : meilleure couverture, mais pas encore d'économie à qualité égale | Pas de LSP global ni de dépendance lourde pour l'instant |
| Retrieval | Top-5 par passages : 45/50 contre 49/50 | Pas de promotion automatique de l'hybride, plus coûteux |
| Réduction | Familles à opportunité mesurée | Ne pas compresser plus si les rappels annulent le gain |
| Continuité et Mana Bridge | Pertinence des checkpoints et des reprises | Mesurer l'information récupérée et le coût complet |

**Règle d'entrée pour chaque amélioration :** un problème observé, un scénario reproductible, une comparaison avant/après, une qualité au moins égale, un coût net mesuré. Ce n'est pas un programme de réécriture.

## R2c — Noyau natif Rust, d’abord le chemin chaud

> **Mise à jour du 7 décembre 2026 :** R2c est prolongé par **R6 — Exécution Rust-only** (ci-dessous). Les étapes ci-après restent valables comme première phase.

**Cible initiale :** une architecture Rust-first pour les traitements exécutés à chaque commande.

**Constat qui oriente l'ordre.** L'écart historique `git status` 219 ms (TS) contre 93 ms (Rust autonome) vient probablement surtout du démarrage de Node à chaque commande, et non des algorithmes. À vérifier en premier par une mesure : temps de démarrage Node seul, puis chargement des modules, puis traitement. Migrer un module dans un processus Node déjà lancé n'enlève pas ce coût. Le gain principal vient d'un **chemin chaud entièrement natif** : hook ou `run` → capture → filtre → masquage → tokenizer → reçu, sans démarrer Node.

**Ordre :**
0. **Profilage du chemin chaud** (Windows, commandes réelles), avec ventilation démarrage / modules / traitement. Ce profil décide de la suite.
1. Chemin chaud natif : capture (déjà en Rust), filtres Mana Reduce (`native/src/filters.rs`, `git_diff.rs`, `maven/`, `liquibase.rs`, `postgres.rs` existent déjà), masquage (parité TS=Rust déjà testée), tokenizer, écriture du reçu et des preuves (`proof.rs`).
2. Décision Adaptive dans ce même chemin, si le profil montre qu'elle oblige à démarrer Node.
3. Déduplication, vieillissement et codecs, si mesurés sur le chemin chaud.
4. Retrieval et indexation Graph : seulement sur gain mesuré (indexation lourde, gros dépôts). Ils sont appelés rarement, le démarrage y pèse peu.
5. Memory, Bridge, Skills : rester en TypeScript, sauf besoin mesuré.

**Règles :**
- Réutiliser les moteurs de `native/` et les composants intégrés compatibles.
- Chaque migration est comparée avant/après sur latence, mémoire, tokens, intégrité des preuves et qualité. Résultat de sortie **identique octet pour octet** sur le corpus de rejeu existant, sauf écart justifié.
- Double implémentation tolérée uniquement le temps de la qualification, avec un test de parité TS/Rust. L'ancien parcours TS est retiré seulement après qualification et décision consignée. Pas de duplication permanente.
- Aucune nouvelle dépendance lourde sans justification.
- Les compilations Rust consomment beaucoup de disque : relever C: avant ; aucun build release sous 25 Gio ; réutiliser le répertoire `target` existant.
- R2c améliore la latence, pas directement les tokens : aucune revendication d'économie fournisseur sur cette base.

**Priorité : P1 pour l'étape 0 (profilage) et l'étape 1 (chemin chaud) ; P2 pour la suite.** R2c ne doit pas retarder R1 ni l'alpha R4a.

**Sortie de l'étape 1 :** sur Windows, la latence ajoutée par Mana sur les commandes courantes (`git status`, `git diff`, `mvn test`) est mesurée et publiée, avec une cible indicative ≤ 100 ms au p50. La parité de sortie est vérifiée et `validate full` est vert.

## R6 — Exécution Rust-only (décision du 7 décembre 2026)

**Cible :** Mana Gate fonctionne sans Node.js ni Python. Un exécutable principal porte la CLI, le MCP, les hooks et la TUI, sous Windows (prioritaire), Linux et macOS. Toutes les fonctionnalités, tous les formats, contrats, preuves, licences et attributions sont conservés.

**Méthode :** lots L0 à L8 décrits dans `docs/r2c/MIGRATION_RUST_ONLY.md`, qui tient aussi la matrice d'avancement. L'implémentation TypeScript, figée sous le tag `mana-hybrid-reference`, sert d'oracle : chaque moteur porté reçoit un contrat différentiel ajouté à `validate`. Claude développe ; Codex qualifie chaque lot sous Windows ; Claude fusionne après une qualification verte. Le lanceur délègue à Node tout ce qui n'est pas porté, si bien que le produit reste utilisable à chaque étape.

**Réserves :** la migration n'économise pas de tokens par elle-même. Le graphe (L7) change d'analyseurs (TypeScript et Lezer vers des crates Rust), d'où une parité mesurée sur le graphe produit. Les nouvelles crates demandent un téléchargement unique autorisé par Bilel.

**Sortie :** archive sans Node, matrice entièrement « qualifié », banc A/B/C/D publié (natif, hybride, Rust, outils tiers).

**Décisions réservées à Bilel :** le téléchargement des nouvelles crates et la bascule L8 (retrait de Node de l'archive).

**Décisions de clôture (Bilel, 11 décembre 2026)**, détaillées dans `docs/r2c/CLOTURE_R0_R6_R2.md` et `docs/r2c/MIGRATION_RUST_ONLY.md` :
- l'archive d'utilisation est le paquet Rust autonome, l'hybride reste une référence de qualification ;
- `File::lock` est reporté après la 1.0, si le verrou actuel est revalidé sur le candidat et qu'aucun défaut de concurrence n'est ouvert ;
- Context Mode est maintenu dans la campagne ;
- aucune fusion dans `main` avant le rapport Windows et un accord séparé.

Le candidat de qualification est `ec3a023`, figé.

## R3 — Rentabilité et attribution

- Trois niveaux séparés : économie locale observée, potentiel simulé (mode observation), consommation fournisseur rapportée. Le premier ne permet pas de déduire le troisième.
- Mesures : tokens bruts et livrés, enveloppes, rappels, instructions, schémas MCP, consultations Graph/Skills/Memory, latence, mémoire, disque, qualité.
- Les coûts fixes se comptent à la session ; une éventuelle répartition par moteur suit une convention explicite. Aucune double comptabilisation entre moteurs.
- Apprentissage hors ligne en préparation : réutiliser `engine-cost.ts` et l'arbitre existant. Pas de second système d'apprentissage.
- Première revue après environ 10 à 15 sessions normales **et** au moins 30 occasions pertinentes. Sinon, verdict « insuffisamment mesuré ». Ce sont des seuils de pilotage, pas une preuve statistique.
- Un moteur déficitaire n'est pas désactivé globalement. On préfère une désactivation contextuelle ou un retour au natif, selon la famille de commande et la taille. La capacité reste disponible explicitement.

**Sortie :** rapport initial par famille, avec coûts fixes et variables et recommandations justifiées. Validation de Bilel avant tout changement de comportement par défaut. Puis un rapport mensuel.

## R4b — Windows 1.0

**Sortie :**
- installation reproductible en 5 étapes manuelles maximum, hors prérequis ;
- aucun contournement des approbations ;
- activation, désactivation, mise à jour et retour arrière qualifiés ;
- `doctor` qui distingue les états installé, reconnu et utilisé ;
- CLI et TUI fonctionnelles ; tests locaux complets verts ;
- provenance et licences vérifiées, notamment pour les extraits historiques Claude Code, avant toute diffusion élargie ;
- la désinstallation retire uniquement les configurations gérées par Mana ; preuves et historiques conservés, leur suppression étant une opération séparée et explicitement autorisée ;
- recette dans un répertoire d'installation neuf, sans nouveau compte Windows, et présentée comme telle, pas comme une machine vierge.

Linux et macOS restent dans le périmètre de portabilité, sans bloquer la 1.0.

## R5 — Capacités avancées de Mana Gate

- **Détection des répétitions :** mode consultatif sur des répétitions observées ; on distingue les relances légitimes ; aucun blocage sans preuve de non-régression.
- **Apprentissage hors ligne :** évaluation hors ligne face à l'arbitre existant, avec les critères de qualification de Mana Gate. Bandit actif seulement avec assez d'observations comparables par famille. Aucune optimisation autonome des permissions.
- **Skills et mémoire :** suite de R2 (composition de workflows, mémoire contextualisée). Aucune injection d'instructions non vérifiées.
- **Sécurité :** les protections de base (masquage, intégrité, isolation des projets, droits minimaux, traçabilité) s'appliquent à tous les jalons ; les améliorations avancées arrivent progressivement.
- **Qualification :** couvert par R3, R4a et R4b. Pas d'infrastructure de benchmark séparée.
- **Parcours hybride :** exploratoire ; aucun modèle, runtime lourd ou service supplémentaire sans justification.

## Contraintes permanentes

- Aucune campagne fournisseur dédiée, aucun GitHub Actions, aucun frais supplémentaire, aucune clé API.
- Aucun contournement des protections, aucun changement administratif Windows non autorisé.
- Aucun `git clean`, `reset --hard`, `push --force`, `prune` ni retrait forcé de worktree ; aucune purge de caches, bases ou secrets.
- Disque C: : alerte à 30 Gio, aucun build release sous 25 Gio.
- Aucune activation automatique sur MyPilot, MyERP ou une autre application métier ; aucun accès à la production.
- Aucune fusion automatique dans main. Ne jamais demander ni écrire de jeton, mot de passe ou clé.
- Chaque livraison donne : SHA, tests, résultats, réserves, bilan disque, et une liste unique et testée des actions manuelles de Bilel.

## Décisions réservées à Bilel

1. Fusion de la PR nº 3 (R0).
2. Les deux approbations normales Codex/Claude (R1.1).
3. Passage du mode adoption par défaut (après R1.2 et R3).
4. Tout changement de comportement par défaut d'un moteur (R3).
5. Passage en 1.0 et diffusion élargie (R4b).
6. Retrait d'un parcours TypeScript remplacé par Rust (R2c).

## Indicateurs : indices et preuves

L'absence de relance d'une commande brute après un appel Mana est un **indice** d'utilité, pas une preuve. Les statistiques gardent trois classes séparées : prouvé, indice, inconnu.
