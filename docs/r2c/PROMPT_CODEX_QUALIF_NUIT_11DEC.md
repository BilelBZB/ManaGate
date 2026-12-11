# Prompt Codex — qualification Windows unique du candidat de la nuit du 11 décembre

Ce prompt **remplace** `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` (candidat `429bb02`), qui n'a pas été exécuté. Une seule campagne couvre tout ce qui a changé depuis le candidat R6 `98fd5c3`, y compris tout le contenu de `429bb02`. Pendant la recette, aucun développement n'est ajouté au candidat.

**À ne lancer qu'après le GO explicite de Bilel.**

---

Tu qualifies sous Windows le candidat **`a84b90a15fccaef449aecfe44bd50ac9ced14735`** de la branche `claude/r1-r5-next`. Les commits suivants de la branche ne touchent que la documentation : qualifie ce SHA.
- Il descend de `429bb02`, puis du candidat R6 `98fd5c3`.
- `98fd5c3`, `429bb02`, `main` (`5d34160`) et `mana-hybrid-reference` (`987de55`) restent figés : n'y touche pas.

## Règles

- **Git et GitHub :** aucun merge dans main, aucun push forcé, aucun workflow exécutable ni déclenché.
- **Fichiers :** aucune suppression, purge, `git clean` ni `reset --hard`, aucun nettoyage automatique, même pour libérer de l'espace. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- **Activation et stockage :**
  - aucune activation réelle (Claude, Codex, MyPilot, MyERP, profils d'agents réels) ;
  - aucune migration ni modification du magasin réel ; V2 uniquement sur copies isolées.
- **Fournisseurs et protections :** aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- **Poste :** aucune installation globale, ni `setx`, ni modification du PATH utilisateur ou système, ni exclusion antivirus.
- **Paquets :** ne distribue pas le paquet debug. Préserve le remappage des chemins, les notices et les protections du paquet release.
- **Contrôle bloqué** (EPERM, antivirus, droits, réseau) : il est noté **NON EXÉCUTÉ** avec sa cause exacte. Il n'est jamais ni contourné ni compté comme réussi.

## A. GitHub Actions (lecture seule, avant tout)

1. Relis `gh api repos/BilelBZB/ManaGate/actions/permissions`. Attendu : `"enabled": false`.
2. Vérifie qu'aucun YAML exécutable n'existe dans `.github/workflows` au SHA qualifié.
3. Rapporte la réponse exacte. Si la lecture est impossible, note-le et ne pousse rien.

## B. Espace disque

- Relève l'espace libre de C: avant **chaque** compilation et en fin de recette.
- Sous 25 Gio, aucun build release : rapporte la valeur et passe aux étapes qui n'en ont pas besoin.

## C. Validation (une seule campagne)

1. Sur l'arbre propre au SHA qualifié, lance une seule fois `node scripts/validate.mjs release` (il contient `full`, qui contient `fast`).
2. **Nouveau :** l'étape `ts-freeze` du profil `sources` doit passer : aucun fichier de `src/` ne diffère de `1294a3f` (`scripts/verify-ts-freeze.mjs`).
3. **Nouveau :** les contrats qui construisent un paquet hybride écrivent le marqueur `.mana-hybrid`. Sans ce marqueur, le lanceur est natif seul, même si un `dist/` est présent. Attendu : tous les contrats du profil passent.
4. Attendu : reçu `release` au statut `passed`. Rapporte le chemin du reçu, chaque étape et sa durée. Rapporte aussi la SHA-256 complète du binaire release : **toutes les étapes suivantes utilisent ce binaire**, sans autre build release.
5. Si l'espace disque bloque `release`, lance `node scripts/validate.mjs full --debug-only` et note le profil obtenu.
6. Après un échec ou un EPERM : garde le verdict, poursuis un par un les contrôles restants autorisés, ne relance pas un contrat déjà réussi.

## D. Paquet Rust autonome

`node scripts/package-native.mjs <mana.exe release> <dossier hors dépôt neuf> --smoke`, puis vérifie :
- les empreintes du `MANIFEST.json` ;
- l'absence de chemin local dans le paquet ;
- les licences et notices présentes ;
- le smoke test ;
- un parcours **sans Node ni Python** atteignables.

**Nouveau, dans ce paquet** (aucun `.mana-hybrid`) :
- `mana graph validate <fichier absent>`, `mana graph validate <JSON invalide>`, `mana graph query <graphe invalide> x` et `mana tools search git` sans catalogue doivent donner une **raison exacte en une ligne**, et non « not available in the native-only package » ;
- `mana graph map x` hors d'un espace indexé doit afficher `No Graph index for this workspace; run mana graph index from its root` ;
- un refus natif générique doit se terminer par `(unported variant, or stored data this version cannot read exactly; run mana doctor and report both)`.

## E. Contrats hors du profil (une fois chacun, binaire release)

| Contrat | Attendu |
|---|---|
| `run-parity --scenarios=64` | 0 mismatch |
| `repeats-contract`, `repeats-reuse-mcp-contract`, `value-report-contract`, `self-install-contract` | PASS |
| **`learn-contract`** (v2) | PASS : contextes, promotion, application auditée dans `applied.jsonl`, `disable` sans audit, `status`, `reset` vers `retired/`, `enable` refusé après `reset` |
| `token-unicode-parity` | 0 écart avec gpt-tokenizer |
| `search-inventory-parity` (nécessite `rg`) | 0 mismatch |
| `delivery-digest-contract`, `hard-delivery-quality` | 0 échec |

## F. Corpus de qualité de la livraison

1. `node benchmarks/native/hard-delivery-quality.mjs <mana.exe> --corpus=<c> --json`, pour `c` = `regression`, `regression2` et `qualification`. Attendu :
   - aucun fait critique perdu ;
   - aucun diff à valeurs différentes replié ;
   - extrêmes numériques signés, décimaux, à exposant et à unité conservés avec leur ligne.
2. Le corpus `qualification` a servi au réglage du diff moyen. Il compte donc désormais comme corpus de régression : ne présente pas son résultat comme une qualification indépendante.

## G. Benchmark agent R3 : répétition à blanc complète (zéro fournisseur)

1. `node benchmarks/agent-dry-run.mjs <mana.exe release> --out=<json>` avec JDK 21, Maven et Node du poste, **dans un dossier temporaire**.
2. Attendu :

   | Tâche | Contrôle négatif | Contrôle positif | Mauvaise correction |
   |---|---|---|---|
   | SQL | FAIL | PASS | FAIL |
   | Angular | FAIL | PASS | FAIL |
   | Spring | FAIL | PASS | non défini |

   Spring n'a pas pu tourner sous Linux (Maven Central inaccessible). C'est l'objectif principal de ce point.
3. La comptabilité native des défaillances injectées doit être PASS :
   - une tâche non terminée compte comme un échec ;
   - une régression ou un fait critique perdu exclut l'essai de l'acceptation ;
   - les lignes incohérentes ou dupliquées sont refusées.
4. `node benchmarks/arm-profile.mjs C <dossier neuf> --mana=<mana.exe>` : vérifie le `config.toml` (un seul serveur `mana mcp`) et qu'aucun fichier hors du dossier n'est écrit. Pour le bras G, seulement si le paquet Context Mode 2.2.11 et Node 24 portable du point J sont présents : `arm-profile.mjs G … --context-mode=<dir> --context-node=<node.exe>`.

## H. Encodage Windows

Reprends tel quel le point E de `PROMPT_CODEX_QUALIF_CONSOLIDEE.md` :
- sorties CP850, CP1252, UTF-8, BOM, octet invalide et lignes mêlées ;
- `mvn.cmd` « Accès refusé. », `dir` accentué, `git` accentué ;
- octets bruts et SHA-256 ;
- `MANA_OUTPUT_CODEPAGE=65001`.

ÉCART ATTENDU : l'oracle TypeScript corrompt encore l'OEM.

## I. Graph

1. Différentiel `graph-impact-diff.mjs` du corpus étendu, binaire `98fd5c3` contre candidat. Attendu : `lost` 0, `newRefusals` 0, `divergent` 0.
2. Valeurs absolues :
   - étendu 1 806 positions, 1 685 identiques, 43 refus, 0 divergent, 345/345 obligations ;
   - historique 584/584 ;
   - Mana Gate réel 256/256 ;
   - Angular 197/197.
3. Les 9 refus synthétiques documentés (assertions, tuples, union par alias ou réaffectation) restent des refus : jamais une réponse approchée.

## J. `mana self` sous Windows, Node 24 portable et Context Mode 2.2.11, MCP persistant

Reprends les points G, I et J de `PROMPT_CODEX_QUALIF_CONSOLIDEE.md`, sans changement :
- installation, mise à jour pendant l'exécution, rollback et désinstallation dans un dossier temporaire ;
- archives Node et Context Mode vérifiées par empreintes ;
- `mcp-persistent.mjs` dans les deux ordres de passage.

Ajoute la recherche annotée : `node benchmarks/retrieval-annotated.mjs <mana.exe> --out=<json>`. Attendu, comme sous Linux :
- ligne 22/24, passages 21/24, hybride 21/24, grep 20/24 ;
- tout écart est listé question par question.

## K. Skills

`node benchmarks/skill-selection-v3.mjs` : net 2 138 sur 7 341 tokens (29,12 %), critiques 13/13, aucune réponse complète forcée. `skills-parity` : 201 cas, 0 écart.

## Rapport attendu

- Écris `docs/r2c/QUALIF_WINDOWS_NUIT_11DEC.md` sur une branche `codex/qualif-nuit-11dec`, issue du SHA qualifié. Ajoute uniquement ce fichier.
- Pour chaque point, donne :
  - la commande exacte ;
  - le résultat observé ;
  - le résultat attendu ;
  - un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC ou NON EXÉCUTÉ (avec la cause).
- En tête, indique : l'état des Actions, l'espace disque à chaque relevé, le reçu de validation, les SHA-256 complètes du binaire release, de Node et de Context Mode.
- Ne pousse le rapport que si le point A confirme que les Actions sont désactivées et si Bilel donne son accord.
