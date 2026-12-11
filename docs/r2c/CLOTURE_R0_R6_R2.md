# Clôture R0/R6 et R2 — checklist finie

**Date :** 11 décembre 2026.

**Candidat de qualification :** `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, figé. Aucune fonctionnalité ne lui est ajoutée. Les commits suivants de `claude/r1-r5-next` ne contiennent que de la documentation et des scripts de preuve, exécutables contre le binaire construit à `ec3a023`.

**Références conservées :** `98fd5c3` (R6 qualifié sous Windows), `429bb02`, `a84b90a`, `main` (`5d34160`), `mana-hybrid-reference` (`987de55`). Les rapports historiques restent en place, dont la qualification Windows de `98fd5c3` (branche `codex/r6-qualif-98fd5c3`, `8588ca9`, fichier `docs/r2c/R6_QUALIF_WINDOWS_DIFF.md`).

**Règle de verdict :** un jalon n'est à 100 % que si tous ses critères obligatoires sont satisfaits. Sans Windows, le verdict est « prêt pour qualification » ; sans décision de Bilel, « en attente d'approbation » ; jamais « terminé ».

**Responsables :** Codex (recette Windows, après GO), Bilel (décisions), Claude (preuves et documentation).

Les critères sont repris tels quels de `docs/ROADMAP.md` (§ R0, § R2, § R6) et de `docs/r2c/MIGRATION_RUST_ONLY.md`.

---

## R0 — Clôture et consolidation

**Sortie (roadmap) :** `validate full` vert, aucune régression critique, aucune preuve ni fonctionnalité perdue.

| Critère | Preuve | SHA testé | Plateforme | Verdict | Restant | Responsable |
|---|---|---|---|---|---|---|
| `validate full` vert | Sources, `ts-freeze`, typecheck, tests TS et fixtures : PASS. Les 64 contrats natifs du profil, lancés un par un : PASS. L'étape `rust-tests` n'a pas tourné (rustc 1.97 < 1.98) | `ec3a023` (binaire du code de `76a840d`, identique) | Linux | Partiel | `validate release --keep-going` sous Windows, qui contient `full` (prompt C) | Codex |
| Aucune régression critique | `cargo test` 131/131 ; `npm test` 211 réussis, 0 échec ; parités run, delivery, deliver, retrieval, bridge, skills, MCP, checkpoint : 0 écart ; Graph : 0 divergence | `ec3a023` | Linux | PASS sous Linux | Confirmation par le reçu Windows | Codex |
| Aucune preuve ni fonctionnalité perdue | `verify-ts-freeze` : 0 violation ; tag et branche `mana-hybrid-reference` intacts ; rapports R6 conservés ; l'aide native documente toutes les formes de l'ancien usage (`cli-usage-parity` : 0 forme perdue) ; `native-only-refusal` PASS | `ec3a023` | Linux | PASS sous Linux | Paquet natif Windows (prompt D) | Codex |
| P3 clos, résultats conservés, pas de relance | Roadmap § R0 ; oracles et addendum Q4 conservés | — | — | PASS | — | — |
| Fusion dans `main` | Hors critère de sortie ; listée comme restante dans la roadmap | — | — | En attente d'approbation | Décision de Bilel, après la qualification | Bilel |

**Verdict R0 : prêt pour qualification.** Seul élément manquant : le reçu `validate release --keep-going` sous Windows sur `ec3a023`.

---

## R6 — Exécution Rust-only

**Sortie (roadmap) :**
- archive sans Node ;
- matrice entièrement « qualifié » ;
- banc A/B/C/D publié.

**Décisions réservées à Bilel :** la bascule L8 (retrait de Node de l'archive).

### Déjà qualifié sous Windows sur `98fd5c3` (rapport `8588ca9`, verdict Codex « R6 qualifié sur Windows »)

- **Paquets et build.** Release sans Node ni Python : smoke 9/9, 44 empreintes du manifeste, scan de confidentialité à zéro occurrence. Build Zig debug et release, `cargo fmt`, 74/74 tests.
- **Maven et shims.** Maven CLI et MCP en release : 6 scénarios, intégrité des preuves. Win-shim : 9 177 contrôles, 0 écart.
- **Contrats.** run (130 étapes natives sur 131, 0 écart), observe-error, native-only refusal, MCP context, CLI usage (magasin isolé).
- **Graph.** Historique 584/584 ; élargi 1 584/1 627, 0 divergence ; réel Angular PASS ; réel Mana 252/256, 0 divergence ; Corpora v3 PASS, avec un test négatif.
- **Banc A/B/C/D publié :** latence, CPU, mémoire, tokens, index et requêtes Graph, conservation des faits critiques (B et C : 94/94).

### Changé depuis `98fd5c3`

Ces lots ne sont pas qualifiés sous Windows :
- Contenu de `429bb02` :
  - grep groupé ;
  - `validate` (poursuite après échec, 25 Gio, paquet natif, réutilisation de reçus) ;
  - skills `mana.skill.v2` ;
  - condensats de livraison.
- Rust seul moteur (`a173629`) : gel TypeScript, délégation à Node seulement dans un paquet `.mana-hybrid`.
- Nouvelles commandes et nouveaux comportements Rust-only :
  - apprentissage local sécurisé ;
  - aide native ;
  - `context find --sessions` et mots vides en mode ligne ;
  - `mana memory` ;
  - `skills compose` ;
  - erreurs natives explicites.
- Graph : union réaffectée, avec 2 refus en moins.
- Contrats ajoutés à `validate`.

### Checklist R6

| Critère | Preuve | SHA testé | Plateforme | Verdict | Restant | Responsable |
|---|---|---|---|---|---|---|
| Archive sans Node | Paquet release autonome qualifié (smoke, empreintes, confidentialité, parcours sans Node) | `98fd5c3` | Windows | Qualifié sur `98fd5c3` | Requalifier le paquet construit avec le binaire release de `ec3a023`, même SHA-256 (prompt D) | Codex |
| Le produit ne dépend pas d'un `dist/` présent par hasard | Marqueur `.mana-hybrid` ; 14 contrats hybrides verts sans marqueur ; `native-only-refusal` PASS | `ec3a023` | Linux | PASS sous Linux | Confirmation dans le paquet Windows (prompt D) | Codex |
| Matrice entièrement « qualifié » | La matrice de `MIGRATION_RUST_ONLY.md` est restée à son « état au démarrage ». Elle ne reflète ni la qualification de `98fd5c3`, ni la décision Rust seul | — | — | **Manquant (documentaire)** | Mettre la matrice à jour module par module, chaque statut adossé à un contrat du rapport `8588ca9` ou au profil de `ec3a023`. Aucun statut « qualifié » sans preuve Windows | Claude, puis Codex pour ce qui reste à qualifier |
| Banc A/B/C/D publié | Rapport `8588ca9` : A, B, C et D (RTK 0.49.0) publiés. Le bras Context Mode est NON EXÉCUTÉ (paquet 2.2.11 non mis en cache hors ligne, Node < 24) | `98fd5c3` | Windows | Publié, avec un bras tiers manquant | Context Mode, si la comparaison est retenue : fournir le paquet 2.2.11 et un Node 24 portable vérifiés par empreinte (prompt J) | Bilel (fourniture), puis Codex |
| Mesure MCP persistante en release | Référence Linux, avant les lots de la nuit : démarrage 11–13 ms, 20,6 Mio. Mesure release après les lots NON EXÉCUTÉE (disque < 25 Gio) | `1294a3f` | Linux | Partiel | Mesure release sous Windows (prompt J) | Codex |
| Graph sans régression | Contrat complet : 1 687/1 728 identiques, 41 refus, 0 divergence, obligations complètes | `76a840d` (code identique à `ec3a023`) | Linux | PASS sous Linux | Différentiel contre `98fd5c3` (`lost`, `newRefusals` et `divergent` à 0) et valeurs absolues sous Windows (prompts E et I) | Codex |
| Tokenizer inchangé | `token-count-diff` : 140 textes, 0 différence avec le binaire release du 10 décembre | `ec3a023` | Linux | PASS sous Linux | Même comparaison avec le binaire `98fd5c3` conservé de sa qualification (prompt E) | Codex |
| Lancement Windows profilé | `launch-phases.mjs` existe ; dernière mesure Windows sur `98fd5c3` (`PERFORMANCE_LANCEMENT.md`) | `98fd5c3` | Windows | Qualifié sur `98fd5c3` | Profil sur `ec3a023` (prompt E) | Codex |
| Bascule L8 : archive distribuée sans Node | La décision du 11 décembre fait de Rust le seul moteur ; le paquet hybride reste produit pour les références | — | — | **En attente d'approbation** | Bilel confirme que l'archive distribuée est le paquet natif seul, et que le paquet hybride n'est plus qu'une référence | Bilel |
| Point reporté à L8 : verrou système | `file_lock.rs` qualifié (0 perte sur 6 200 incréments, Windows). Le remplacement par `File::lock` est inscrit « Report à L8 » | — | — | Ouvert | Bilel décide s'il est obligatoire pour la sortie R6 ou s'il passe au backlog post-1.0. Proposition : backlog, puisque le verrou actuel est qualifié | Bilel |

**Verdict R6 :**
- côté technique, **prêt pour qualification** ;
- côté jalon, **en attente d'approbation** (bascule L8 et statut du verrou système).

Un seul manquant interne : la mise à jour de la matrice, qui relève de moi, avant le GO Codex.

---

## R2 — Sélection intelligente des skills

**Sortie (roadmap) :**
- rappel ≥ 90 % ;
- 100 % des éléments critiques ;
- coût moyen ≤ 30 % du document complet (sommaires, requêtes, sections et rappels inclus) ;
- aucun passage inventé ;
- cas multi-sections et document complet publiés ;
- corpus indépendant figé avant tout réglage, avec empreinte commitée et éléments critiques annotés.

**Objectif atteint et conservé :** 29,12 %, 13/13 faits critiques. Je ne fais aucune nouvelle optimisation.

**Nouvelle preuve, produit natif :** `node benchmarks/skill-closure-native.mjs <mana> --out=…`. Rapport : `benchmarks/reports/r2-closure-native-linux.json`.

Elle mesure le binaire Rust lui-même, depuis un paquet qui ne contient que le lanceur et les skills embarqués, et avec les définitions exactes des bancs officiels. Les chiffres officiels, eux, étaient mesurés sur la référence TypeScript figée.

| Critère | Preuve | SHA testé | Plateforme | Verdict | Restant | Responsable |
|---|---|---|---|---|---|---|
| Corpus indépendant figé, empreinte commitée, critiques annotés | `oj4-control-v3` `382b4983…`, `oj4-multi-control` `398a85fe…` et `oj4-section-control` `036f51d8…` : empreintes recalculées identiques aux `.sha256` commités | `ec3a023` | Linux | PASS | — | — |
| Rappel ≥ 90 % | Corpus de sortie `oj4-control-v3` : 10/10 sections attendues (100 %), abstention correcte | `ec3a023` | Linux | PASS | Rejouer sous Windows | Codex |
| 100 % des éléments critiques | `oj4-control-v3` : 13/13 ; contrôle multi-sections : 23/23 | `ec3a023` | Linux | PASS | Rejouer sous Windows | Codex |
| Coût moyen ≤ 30 %, tout compris | Natif : appel et envoi 2 138 contre commande `show` et document 7 341 = **29,12 %**, aucune lecture complète supplémentaire | `ec3a023` | Linux | PASS | Rejouer sous Windows | Codex |
| Aucun passage inventé | Chaque passage livré est le texte exact des lignes annoncées du skill (11 + 23 + 7 passages) ; une réponse « document complet » vaut le corps entier | `ec3a023` | Linux | PASS | Rejouer sous Windows | Codex |
| Produit natif identique à la référence | Envoi compact identique octet pour octet sur les 8 questions de v3 ; réponses identiques sur les 20 du contrôle multi (mode simple et mode multi) et sur les 10 du contrôle de section ; `skills-parity` 201/0 | `ec3a023` | Linux | PASS | Rejouer sous Windows | Codex |
| Cas multi-sections et document complet publiés | Contrôle multi : 1 réponse « document complet », des cas multi-sections, publiés dans le rapport | `ec3a023` | Linux | PASS | — | — |
| Composition (`skills compose`) | 36 compositions : chaque partie est l'envoi compact verbatim du skill, le budget est toujours respecté, les skills omis ou abstenus sont nommés, rien n'est coupé. `skills-compose-contract` PASS | `ec3a023` | Linux | PASS, avec un point mineur | Voir point 2 ci-dessous ; rejouer sous Windows | Codex ; Bilel pour le point 2 |

**Points à trancher par Bilel, sans développement sur le candidat :**
1. **Corpus de référence de la sortie R2.** Le corpus figé `oj4-control-v3` satisfait tous les seuils. Les deux contrôles antérieurs, utilisés pendant la mise au point, restent sous les seuils :
   - contrôle multi-sections : rappel des sections 12/14 (85,7 %), coût simulé 46 %, critiques 23/23 ;
   - contrôle de section simple : rappel 87,5 %.

   Je propose de confirmer `oj4-control-v3` comme corpus de sortie, conformément à la règle « corpus indépendant figé avant tout réglage », et de publier les deux autres comme contrôles.
2. **Formulation du coût dans `compose`.** Le coût annoncé par skill est celui de son envoi compact, tel que `select` le produit avec son retour à la ligne final. Le texte inséré, lui, perd ce retour à la ligne : 7 tokens d'écart au total sur 16 parties. L'aide dit « coût exact ». Je propose de documenter ce sens, puis de décider après la qualification s'il faut l'aligner dans une version suivante. Aucun changement sur `ec3a023`.

**Verdict R2 : prêt pour qualification**, sous réserve de la décision 1.

---

## Éléments manquants, et seulement eux

| # | Élément | Jalon | Responsable | Type |
|---|---|---|---|---|
| 1 | Reçu `validate release --keep-going` sur `ec3a023` sous Windows | R0, R6 | Codex, après GO | Qualification |
| 2 | Paquet natif construit avec ce binaire release, et `self-install-contract` | R6 | Codex | Qualification |
| 3 | Différentiel Graph contre `98fd5c3`, comparaison du tokenizer, profil de lancement, mesure MCP release | R6 | Codex | Qualification |
| 4 | R2 sous Windows : `skill-selection-v3`, `skill-multi-control` et `skill-closure-native` | R2 | Codex | Qualification |
| 5 | Mise à jour de la matrice R6, adossée aux preuves | R6 | Claude | Documentaire, interne |
| 6 | Bascule L8 : l'archive distribuée est le paquet natif seul | R6 | Bilel | Approbation |
| 7 | Verrou système : obligatoire pour R6 ou backlog post-1.0 | R6 | Bilel | Approbation |
| 8 | Bras Context Mode du banc D : fournir paquet et Node 24, ou l'écarter | R6 | Bilel | Approbation ou fourniture |
| 9 | Corpus de sortie R2 = `oj4-control-v3` | R2 | Bilel | Approbation |
| 10 | Fusion dans `main` après la qualification | R0 | Bilel | Approbation |

**Points 1 à 4 :** ce sont les points C, D, E, I et J du prompt unique `PROMPT_CODEX_QUALIF_NUIT_11DEC.md`, auquel j'ajoute la preuve R2 native. Rien n'est lancé avant ton GO.

## Backlog post-1.0

Il ne remplace ni ne supprime aucun critère engagé :
- exposition MCP de `mana memory` ;
- alignement du coût annoncé par `compose` sur le texte inséré ;
- verrou système `File::lock`, si Bilel ne le retient pas pour R6 ;
- les 7 refus Graph historiques restants (assertions, tuples), qui relèvent de R2b et non de R6.

## En cas de blocage externe

Si la recette Windows ou une approbation tarde, le prochain jalon réalisable sans Windows ni approbation est la préparation documentaire de **R4a/R4b** (installation, mise à jour, retour arrière, désinstallation, diagnostic). Elle ne se lance qu'une fois R0/R6 et R2 consignés, et pas en parallèle de tous les R.
