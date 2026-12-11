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
| Matrice entièrement « qualifié » | Matrice de clôture par module dans `MIGRATION_RUST_ONLY.md` (`2c97d2f`), sur 34 lignes : 11 qualifiées sous Windows sur `98fd5c3` avec un code inchangé, 3 mixtes, 13 modifiées et testées sous Linux, 6 nouvelles, 1 de code Windows seul (décodage console). Aucune qualification n'est reportée sur du code modifié | `ec3a023` (Linux) ; `98fd5c3` (Windows) | Linux + Windows | Ouvert jusqu'au rapport Windows | Qualifier sous Windows les lignes **L**, **N** et **W\*** (prompt C à J) | Codex |
| Banc A/B/C/D publié | Rapport `8588ca9` : A, B, C et D (RTK 0.49.0) publiés. Bras Context Mode NON EXÉCUTÉ sur `98fd5c3`. **Décision de Bilel** : Context Mode reste dans la campagne ; la récupération ponctuelle et isolée de Node portable et du paquet 2.2.11 est autorisée sous Windows, sans installation globale | `98fd5c3` | Windows | Publié, un bras tiers à exécuter | Bras Context Mode sur `ec3a023` (prompt J) | Codex |
| Mesure MCP persistante en release | Référence Linux, avant les lots de la nuit : démarrage 11–13 ms, 20,6 Mio. Mesure release après les lots NON EXÉCUTÉE (disque < 25 Gio) | `1294a3f` | Linux | Partiel | Mesure release sous Windows (prompt J) | Codex |
| Graph sans régression | Contrat complet : 1 687/1 728 identiques, 41 refus, 0 divergence, obligations complètes | `76a840d` (code identique à `ec3a023`) | Linux | PASS sous Linux | Différentiel contre `98fd5c3` (`lost`, `newRefusals` et `divergent` à 0) et valeurs absolues sous Windows (prompts E et I) | Codex |
| Tokenizer inchangé | `token-count-diff` : 140 textes, 0 différence avec le binaire release du 10 décembre | `ec3a023` | Linux | PASS sous Linux | Même comparaison avec le binaire `98fd5c3` conservé de sa qualification (prompt E) | Codex |
| Lancement Windows profilé | `launch-phases.mjs` existe ; dernière mesure Windows sur `98fd5c3` (`PERFORMANCE_LANCEMENT.md`) | `98fd5c3` | Windows | Qualifié sur `98fd5c3` | Profil sur `ec3a023` (prompt E) | Codex |
| Bascule L8 : archive distribuée sans Node | **Décision de Bilel, 11 décembre** : l'archive d'utilisation est le paquet Rust autonome ; l'hybride reste une référence de qualification | — | — | Décidé | Qualifier le paquet autonome de `ec3a023` (prompt D) | Codex |
| Verrou système | **Décision de Bilel, 11 décembre** : `File::lock` est reporté après la 1.0, à deux conditions : le verrou actuel est revalidé sur le candidat, et aucun défaut de concurrence n'est ouvert. Sous Linux, `file-lock-parity` (stress compris) est PASS sur `ec3a023`, et aucun défaut n'est connu | `ec3a023` | Linux | Condition Linux remplie | `file-lock-parity` sous Windows (profil C). Tout défaut annule le report | Codex |

**Verdict R6 : prêt pour qualification.** Les décisions de périmètre sont prises ; la matrice est à jour ; il ne reste que la recette Windows.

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

**Nouvelle preuve, produit natif (v2) :** `node benchmarks/skill-closure-native.mjs <mana> --out=…`, script pris au commit `2c97d2f` (`2c97d2fb257d160be553b1b9a04fd31f78fd2ef1`). Rapport : `benchmarks/reports/r2-closure-native-linux.json`.

La preuve échoue si le corpus de sortie passe sous 90 % de rappel, sous 100 % de faits critiques ou au-dessus de 30 % de coût. Ses contrôles négatifs vérifient que les mêmes fonctions détectent :
- un passage inventé, dans l'envoi compact comme dans la réponse JSON ;
- un fait critique supprimé ;
- chaque dépassement de seuil, la limite exacte de 30 % restant acceptée.

Une réponse « document complet » est comparée au document source réel.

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
| Composition (`skills compose`) | 36 compositions : chaque partie est l'envoi compact verbatim du skill, le budget est respecté, les skills omis ou abstenus sont nommés, rien n'est coupé. **Coût :** la ligne `tokens=` additionne les coûts des envois `select` de chaque skill (5 615 sur les 36 cas). Ce n'est **pas** le coût exact de la réponse finale : texte livré complet, enveloppe, séparateurs et ligne de fin compris, celle-ci coûte **6 365** tokens. Les parties insérées coûtent 7 tokens de moins que leurs coûts annoncés (retour à la ligne final retiré) | `ec3a023` | Linux | PASS, écart documenté | Rejouer sous Windows | Codex |

**Corpus de sortie : `oj4-control-v3`, provenance et chronologie de gel** (décision de Bilel : corpus de sortie prévu) :
- **9 décembre 2026, 17 h 37** : le corpus et son empreinte `382b4983…` sont commités ensemble (`6c03b21`). Il compte 8 questions, 10 sections attendues et 13 faits critiques annotés. Il n'a plus changé depuis.
- **10 décembre, `19803f1`** : changement du sélecteur (choix de section tenant compte des titres), **réglé sur `oj4-multi-control` seulement**, comme le consigne le message du commit. Sur `oj4-control-v3`, la sélection reste identique ; le coût passe de 33,0 % à 30,09 % par l'enveloppe `mana.skill.v2` seule, approuvée par Bilel.
- **10 décembre, `22f7d41`** : `fullCommand` implicite omis de l'enveloppe, approuvé par Bilel, sans changement de sélection. Le coût passe de 30,09 % à **29,12 %**, avec 13/13 faits critiques.
- **11 décembre, `75f576b`** (`compose`) : aucun effet sur `select`. La parité octet pour octet sur `oj4-control-v3` le confirme.

**Anciens contrôles, publiés avec leurs limites** (non contraignants pour la sortie, définitions officielles) :

| Contrôle | Mode | Rappel des sections | Faits critiques | Coût | Limite |
|---|---|---|---|---|---|
| `oj4-multi-control` (corpus de réglage de `19803f1`) | sélection simple | 8/14 (57 %) | 12/23 | 81 % simulé | rappel et critiques insuffisants en sélection simple |
| `oj4-multi-control` | `--multi` | 12/14 (85,7 %), plus 2 sections couvertes par 1 réponse « document complet » | 23/23 | 46 % simulé | rappel sous 90 %, coût au-dessus de 30 % |
| `oj4-section-control` | sélection simple | 7/8 (87,5 %) | — | — | rappel sous 90 % |

Ces chiffres sont publiés tels quels. Ils n'entrent pas dans la porte de sortie, qui s'applique au corpus indépendant figé avant tout réglage.

**Verdict R2 : prêt pour qualification.**

---

## Éléments manquants, et seulement eux

| # | Élément | Jalon | Responsable |
|---|---|---|---|
| 1 | Reçu `validate release --keep-going` sur `ec3a023` sous Windows, avec `file-lock-parity` (condition du report de `File::lock`) | R0, R6 | Codex, après GO |
| 2 | Paquet autonome construit avec ce binaire release, et `self-install-contract` | R6 | Codex |
| 3 | Les **23 lignes** de la matrice à confirmer en tout ou partie (3 mixtes, 13 **L**, 6 **N**, 1 **W\***) : profil C, encodage (H), différentiel Graph, tokenizer, profil de lancement, MCP release, bras Context Mode (E, I, J) | R6 | Codex |
| 4 | R2 sous Windows : `skill-selection-v3`, `skill-multi-control` et la preuve `skill-closure-native` ; pour `compose`, coût de chaque réponse complète (enveloppe comprise) relevé contre son budget, distinct de la somme des parties (script de `2c97d2f`, binaire de `ec3a023`) | R2 | Codex |
| 5 | Fusion dans `main` : après le rapport Windows et un accord séparé de Bilel | R0 | Bilel |

**Décisions consignées (Bilel, 11 décembre) :**
- archive d'utilisation : le paquet Rust autonome ;
- `File::lock` reporté après la 1.0, sous conditions ;
- Context Mode maintenu, avec une récupération isolée autorisée ;
- `oj4-control-v3` comme corpus de sortie R2.

## Backlog post-1.0

Il ne remplace ni ne supprime aucun critère engagé :
- exposition MCP de `mana memory` ;
- coût annoncé par `compose` : afficher le coût exact de la réponse finale, en plus de la somme par skill ;
- verrou système `File::lock` (report décidé, sous conditions) ;
- les 7 refus Graph historiques restants (assertions, tuples), qui relèvent de R2b et non de R6.

## En cas de blocage externe

Si la recette Windows ou une approbation tarde, le prochain jalon réalisable sans Windows ni approbation est la préparation documentaire de **R4a/R4b** (installation, mise à jour, retour arrière, désinstallation, diagnostic). Elle ne se lance qu'une fois R0/R6 et R2 consignés, et pas en parallèle de tous les R.

**Références conservées pour la recette :** produit `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, preuve R2 `2c97d2fb257d160be553b1b9a04fd31f78fd2ef1`, documentation de clôture `c9a4e93`. Ce commit n'y ajoute que les précisions de Bilel destinées à Codex.

**Verdicts :** un verdict séparé pour R0, R6 et R2 après la campagne. Tout échec obligatoire, ou tout contrôle obligatoire non exécuté, reste ouvert, sans élargissement du périmètre.
