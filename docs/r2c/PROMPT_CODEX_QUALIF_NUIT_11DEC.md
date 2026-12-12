# Prompt Codex — qualification Windows unique (candidat du 11 décembre)

Ce prompt **remplace** `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` (candidat `429bb02`, jamais exécuté) et la version de la nuit (candidat `a84b90a`). Une seule campagne couvre tout ce qui a changé depuis le candidat R6 `98fd5c3`. Pendant la recette, aucun développement n'est ajouté au candidat.

**À ne lancer qu'après le GO explicite de Bilel.**

---

Tu qualifies sous Windows le candidat **`ec3a0230f2634d92ba9d3c133667c74aefcc6975`** de la branche `claude/r1-r5-next`. **L'arbre qualifié reste `ec3a023`** : construis le binaire depuis ce SHA, dans un worktree détaché propre. Les commits suivants ne contiennent que de la documentation et des scripts de preuve. Le script de preuve R2 est pris au commit **`2c97d2fb257d160be553b1b9a04fd31f78fd2ef1`** (`git show 2c97d2f:benchmarks/skill-closure-native.mjs > <dossier temporaire>\skill-closure-native.mjs`, ou un second worktree à ce SHA) et exécuté contre le binaire de `ec3a023`, sans modifier l'arbre qualifié.
- **Références figées, n'y touche pas :** `a84b90a` (candidat de la nuit), `429bb02` (candidat stable R1–R5), `98fd5c3` (candidat R6 qualifié), `main` (`5d34160`), `mana-hybrid-reference` (`987de55`).

## Règles

- **Git et GitHub :** aucun merge dans main, aucun push forcé, aucun workflow exécutable ni déclenché.
- **Fichiers :** aucune suppression, purge, `git clean` ni `reset --hard`, aucun nettoyage de worktree, de `C:\tmp` ou de cache, même pour libérer de l'espace. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- **Activation et stockage :**
  - aucune activation réelle (Claude, Codex, MyPilot, MyERP, profils d'agents réels) ;
  - aucune activation de politique apprise sur le poste ;
  - aucune migration du magasin réel ; V2 uniquement sur copies isolées.
- **Fournisseurs et protections :** aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- **Poste :** aucune installation globale, ni `setx`, ni modification du PATH, ni exclusion antivirus.
- **Paquets :** ne distribue pas le paquet debug ; préserve remappage des chemins, notices et protections.
- **Verdicts.** Un contrôle bloqué (EPERM, antivirus, droits, réseau, outil absent) est **NON EXÉCUTÉ**, avec sa cause exacte. Il n'est **jamais** compté comme PASS, ni contourné.
- **Aucun double passage.** Un contrôle déjà réussi dans la campagne n'est pas relancé, et une étape couverte par `validate` n'est pas rejouée à la main.

## A. GitHub Actions (lecture seule, avant tout)

1. Relis `gh api repos/BilelBZB/ManaGate/actions/permissions`. Attendu : `"enabled": false`.
2. Vérifie qu'aucun YAML exécutable n'existe dans `.github/workflows` au SHA qualifié.
3. Si la lecture est impossible, note-le et ne pousse rien.

## B. Poste : espace, worktrees, `C:\tmp`

Avant toute compilation, puis en fin de recette, relève, **en lecture seule** :
- l'espace libre de C: ;
- `git worktree list` ;
- la taille de `C:\tmp` et de ses sous-dossiers de premier niveau.

Rapporte les valeurs ; ne déplace et ne supprime rien. Sous 25 Gio libres, aucun build release : passe aux étapes qui n'en ont pas besoin et note-le. Relève aussi l'espace avant **chaque** compilation.

## C. Validation release, en une seule campagne

1. Sur l'arbre propre au SHA qualifié : **`node scripts/validate.mjs release --keep-going`**, une seule fois.
   - `--keep-going` enregistre chaque échec et continue les étapes restantes ; le reçu reste en échec s'il y en a eu un.
   - Ne relance pas une étape déjà réussie : en cas de reprise, utilise `--reuse=<runId>`, qui vérifie plateforme, chaîne d'outils, verrous, binaires et intégrité du reçu.
2. Le profil contient désormais, en plus des contrats historiques :
   - `ts-freeze` (aucun fichier de `src/` différent de `1294a3f`) ;
   - les contrats fonctionnels Rust-only : `learn-contract` v3, `context-find-sessions-contract`, `memory-contract`, `skills-compose-contract`, `repeats`, `repeats-reuse-mcp`, `value-report`, `delivery-digest`, `graph-default-backend`, `hard-delivery-quality` (corpus `regression` et `qualification`) ;
   - l'aide native (`cli-usage-parity`, devenu fonctionnel) ;
   - les contrats qui construisent un paquet hybride écrivent `.mana-hybrid` ;
   - `file-lock-parity`, stress compris : c'est la condition du report de `File::lock` après la 1.0. Tout défaut de concurrence est rapporté comme ÉCHEC et annule ce report.
3. Rapporte :
   - le chemin du reçu ;
   - chaque étape, son verdict et sa durée ;
   - la **SHA-256 complète du binaire release**. Toutes les étapes suivantes utilisent ce binaire, sans autre build release.

## D. Paquet natif, avec ce même binaire release

1. `node scripts/package-native.mjs <mana.exe release> <dossier neuf hors dépôt> --smoke`.
2. C'est l'archive d'utilisation retenue (le paquet hybride n'est qu'une référence). Vérifie :
   - que le binaire du paquet a la même SHA-256 que celui de C ;
   - les empreintes du `MANIFEST.json`, l'absence de chemin local, les licences et notices ;
   - un parcours sans Node ni Python.
3. `node benchmarks/native/self-install-contract.mjs <mana.exe du paquet>` : installation, mise à jour pendant l'exécution, rollback et désinstallation, dans un dossier temporaire.
4. Dans ce paquet (sans `.mana-hybrid`) :
   - les entrées invalides de `graph validate`, `graph query` et `tools search` donnent une raison exacte en une ligne ;
   - `graph map x` hors d'un espace indexé affiche `No Graph index for this workspace; run mana graph index from its root` ;
   - un refus générique se termine par `(unported variant, or stored data this version cannot read exactly; run mana doctor and report both)` ;
   - `mana help`, `mana help learn` et `mana learn --help` sortent sur stdout avec le code 0 ;
   - `mana` sans argument sort sur stderr avec le code 2.

## E. Contrôles hors du profil (une fois chacun, binaire release de C)

| Contrôle | Commande | Attendu |
|---|---|---|
| Tokenizer, comparaison ciblée avant/après | `node benchmarks/native/token-count-diff.mjs <mana.exe de 98fd5c3> <mana.exe candidat>` | 0 différence sur 140 textes. Le binaire `98fd5c3` est celui conservé de sa qualification, SHA-256 vérifiée contre son rapport. S'il est absent : NON EXÉCUTÉ, **sans** rebuild |
| Tokenizer contre gpt-tokenizer | `token-unicode-parity` | 0 écart |
| Inventaire de recherche (nécessite `rg`) | `search-inventory-parity` | 0 mismatch |
| Profilage du lancement Windows | `node benchmarks/native/launch-phases.mjs <mana.exe> 15` | Rapporte, par scénario, le temps mur médian et chaque phase (création du processus, chargement de l'image, pre-run, classification, dispatch, session, exécution, livraison, sortie). Compare au plancher d'un `git` direct |
| Recherche annotée, corpus de référence | `node benchmarks/retrieval-eval.mjs <mana.exe> benchmarks/retrieval/annotated-v1.json --revision=b2677d9 --out=…` | Complètes après relecture : ligne 21, passages 21, hybride 21, grep 21 sur 24 |
| Recherche annotée, corpus de réglage | `node benchmarks/retrieval-eval.mjs <mana.exe> benchmarks/retrieval/tuning-v1.json --out=…` | Ligne 9, passages 11, hybride 11, grep 14 sur 14 ; `find --sessions` 4/4 |
| Graph, différentiel contre R6 | `graph-impact-diff.mjs`, binaire `98fd5c3` contre candidat | `lost` 0, `newRefusals` 0, `divergent` 0 |
| Skills (référence) | `node benchmarks/skill-selection-v3.mjs` | 2 138 tokens nets sur 7 341 (29,12 %), 13/13 critiques |
| Skills, preuve de clôture R2 sur le produit natif | `node skill-closure-native.mjs <mana.exe> --out=…`, script de `2c97d2f` lancé depuis un worktree à ce SHA (il lit `dist/` et `references/`), binaire de `ec3a023` | PASS. Porte du corpus de sortie : rappel 10/10, 13/13, 29,12 %. Contrôles négatifs détectés. Composition : somme annoncée 5 615, réponse finale 6 365 tokens. Anciens contrôles publiés avec leurs limites (voir `CLOTURE_R0_R6_R2.md`) |

Tout écart est listé question par question ou position par position.

## F. Portabilité des scripts de test

1. `learn-contract.mjs` et `value-report-contract.mjs` n'utilisent plus `find` (parcours Node). Vérifie qu'ils passent sous Windows dans le profil C.
2. `value-report-contract` exécute `mana run -- ls -la`. Si `ls` n'existe pas sur le poste, l'échec est un **défaut de portabilité du script** : rapporte-le comme tel, pas comme une régression du produit, et n'installe rien.
3. Plus généralement, tout contrat qui échoue pour un outil Unix absent est rapporté comme défaut de portabilité, avec le nom de l'outil.

## G. Benchmark agent R3 : répétition à blanc et qualification Spring (zéro fournisseur)

1. Lance `node benchmarks/agent-dry-run.mjs <mana.exe> --out=<dossier temporaire>\dry-run.json`, avec JDK 21, Maven et Node du poste.
2. Attendu :

   | Tâche | Non corrigée | Référence | Mauvaise correction |
   |---|---|---|---|
   | Spring | FAIL | PASS | FAIL (`Math.abs`) |
   | SQL | FAIL | PASS | FAIL |
   | Angular | FAIL | PASS | FAIL |

3. La comptabilité native des défaillances injectées doit être PASS.
4. `node benchmarks/arm-profile.mjs C <dossier neuf> --mana=<mana.exe>` : un seul serveur `mana mcp`, rien d'écrit hors du dossier.

Voir `BENCH_AGENT_R3_ETALONNAGE.md` § 1. **L'étalonnage fournisseur (§ 2) n'est pas lancé.**

## H. Encodage Windows

Reprends tel quel le point E de `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` :
- sorties CP850, CP1252, UTF-8, BOM, octet invalide et lignes mêlées ;
- `mvn.cmd` « Accès refusé. », `dir` accentué, `git` accentué ;
- `MANA_OUTPUT_CODEPAGE=65001`.

ÉCART ATTENDU : l'oracle TypeScript corrompt encore l'OEM.

## I. Graph (valeurs absolues, contrôlées par le profil C)

Le contrat `graph-impact-rules` doit donner :
- 1 806 positions, **1 687** identiques sur 1 728 répondues, **41** refus, 0 divergence ;
- 347/347 obligations (les deux clés d'un littéral réaffecté à un paramètre d'union inline sont désormais obligatoires).

Valeurs à retrouver par ailleurs :
- historique 584/584 ;
- Mana Gate réel 256/256 ;
- Angular 197/197.

Les 7 refus historiques restants (assertions, tuples) restent des refus : jamais une réponse approchée.

## J. `mana self` sous Windows, Node 24 portable et Context Mode 2.2.11, MCP persistant

**Décision de Bilel :** Context Mode reste dans la campagne. Tu peux récupérer ponctuellement le paquet Context Mode 2.2.11 et un Node 24 portable dans un dossier isolé, en vérifiant leurs empreintes. Aucune installation globale, aucune modification du PATH.

Reprends les points G, I et J de `PROMPT_CODEX_QUALIF_CONSOLIDEE.md`, sans changement. Fais en plus :
- la mesure MCP persistante en release, dans les deux ordres de passage ;
- la comparaison avec la référence Linux : démarrage 11–13 ms, mémoire 20,6 Mio.

## Précisions de Bilel (11 décembre, après le dossier de clôture)

1. **Matrice R6 :** **23 lignes** sont à confirmer en tout ou partie sous Windows. Ce sont les 3 lignes mixtes (seule leur partie modifiée est à confirmer), les 13 lignes modifiées, les 6 nouvelles et la ligne de code Windows seul (décodage console). Rapporte un verdict par ligne. Une ligne non exécutée reste ouverte.
2. **`skills compose` :** contrôle **chaque réponse complète** telle que l'agent la reçoit, enveloppe, séparateurs et ligne de fin compris. Pour chaque appel, relève :
   - le budget demandé ;
   - la somme annoncée des parties (`tokens=` de la ligne de fin) ;
   - le coût exact de la réponse complète, mesuré par `mana internal token-count` sur toute la sortie.

   Distingue le budget des parties du coût total délivré. **Ne déclare jamais le budget respecté sur la seule somme des parties** : indique, pour chaque réponse, si son coût total dépasse le budget demandé. La preuve R2 (`2c97d2f`) donne les totaux agrégés (5 615 annoncés, 6 365 délivrés sur 36 cas sous Linux) ; le relevé par réponse est à produire dans ton rapport.

## Verdicts après la campagne

Bilel prononcera un verdict séparé pour R0, R6 et R2. Tout échec obligatoire, ou tout contrôle obligatoire non exécuté, reste ouvert. Le périmètre ne sera pas élargi pour le fermer. La fusion dans `main` reste soumise à un accord séparé de Bilel.

## Rapport attendu

- Écris `docs/r2c/QUALIF_WINDOWS_11DEC.md` sur une branche `codex/qualif-11dec` issue du SHA qualifié. Ajoute uniquement ce fichier.
- Pour chaque point, donne :
  - la commande exacte ;
  - le résultat observé ;
  - le résultat attendu ;
  - un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC, NON EXÉCUTÉ (avec la cause) ou DÉFAUT DE PORTABILITÉ.
- En tête, indique : l'état des Actions, les relevés du point B, le reçu de validation, les SHA-256 complètes du binaire release, du paquet, de Node et de Context Mode.
- Ne pousse le rapport que si le point A confirme que les Actions sont désactivées et si Bilel donne son accord.
