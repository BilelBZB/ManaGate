# Prompt Codex — qualification Windows consolidée de `claude/r1-r5-prep`

Ce prompt regroupe en une seule passe tout ce qui a changé depuis le candidat R6 qualifié (`98fd5c3`). Il évite de solliciter Codex après chaque correction. Bilel décide de son envoi.

---

Tu qualifies sous Windows la branche `claude/r1-r5-prep`, au SHA indiqué par Bilel au moment de l'envoi (HEAD au moment de la rédaction : `7102cf1`). Cette branche descend directement du candidat R6 `98fd5c3`. Ce candidat reste figé : n'y touche pas.

## Règles inchangées

- Aucun merge dans main, aucun push forcé, aucun GitHub Actions, aucun workflow exécutable.
- Aucune suppression, purge, `git clean` ni `reset --hard`. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- Aucune activation réelle (MyPilot, MyERP, profils d'agents réels), aucune migration ni modification du magasin réel. V2 uniquement sur copies isolées.
- Aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- Aucune modification du poste : pas d'installation globale, pas de `setx`, pas de modification du PATH utilisateur ou système.
- Ne distribue pas le paquet debug. Préserve le remappage des chemins Rust et C/C++, les notices et les protections du paquet release.
- Un contrôle bloqué (EPERM, antivirus, droits) est noté **NON EXÉCUTÉ** avec la cause exacte. Il n'est jamais ni contourné ni compté comme réussi.

## 0. Espace disque (avant tout build)

- Relève l'espace libre de C:. Il était à 27,96 Gio lors de la dernière recette.
- S'il est sous 25 Gio, n'exécute pas le build release. Rapporte la valeur et arrête-toi là pour cette étape.
- Relève de nouveau l'espace libre en fin de recette.

## 1. Build et tests de base

1. Build release avec le script habituel (variables Zig incluses), puis build debug pour les tests.
2. Résultats attendus :

   | Contrôle | Attendu |
   |---|---|
   | `cargo test --lib` | 0 échec (100 sous Linux, le nombre peut différer sous Windows à cause des tests conditionnels) |
   | `npm test` | 211 réussis, 0 échec |
   | `run-parity` | 0 mismatch |
   | `cli-usage-parity` | 0 écart |
   | `mcp-context-parity` | 52 réussis, 0 échec |
   | `observe-error-parity`, `checkpoint-parity`, `session-state-parity`, `native-only-refusal-contract` | PASS |

3. Note : le refus native-only s'affiche désormais sur une seule ligne `Error: Invalid input: <chemin>: <message>`, identique côté TypeScript et côté natif.
4. Confidentialité release : 0 occurrence de chemin local dans le binaire et le paquet release.

## 2. Encodage de la console Windows (`cf55d36`)

1. Rejoue le cas de la recette précédente : `mana run` sur `mvn.cmd` dans un dossier où Maven échoue avec « Accès refusé. ».
2. Attendu : la sortie stockée **et** la sortie délivrée contiennent « Accès refusé. » sans caractère corrompu.
3. Relève la page de code active (`chcp`) et la valeur de `GetOEMCP` si tu peux la lire sans rien modifier.
4. Vérifie que la surcharge `MANA_OUTPUT_CODEPAGE=65001` rétablit l'ancien comportement (UTF-8 seul).
5. Vérifie qu'une sortie UTF-8 valide (par exemple `git log` contenant des accents) reste octet pour octet identique.
6. Écart attendu et accepté : sur une sortie OEM non UTF-8, l'oracle TypeScript produit encore l'ancien texte corrompu, alors que le natif produit le texte correct. Rapporte cet écart comme attendu. Ce n'est pas une régression.

## 3. Empreinte de l'index Git et `mana reuse` (`d3eb604`)

1. Lance `repeats-reuse-mcp-contract.mjs <mana.exe>`. Attendu : 18 contrôles PASS, dont le `git add` effectué dans la même seconde.
2. Lance `repeats-contract.mjs <mana.exe>`. Attendu : PASS.
3. Vérifie que `results/<id>/git-index.json` est bien écrit, et qu'il est identique entre le natif et le TypeScript sur un même dépôt, y compris depuis un sous-dossier.
4. Vérifie qu'un `git status` seul (qui rafraîchit `.git/index`) ne change pas l'empreinte, alors qu'un `git add` la change.

## 4. Rapport de valeur, apprentissage et installation

1. `value-report-contract.mjs <mana.exe>` et `learn-contract.mjs <mana.exe>` : attendu PASS.
2. `self-install-contract.mjs <mana.exe>` : attendu PASS, dans un dossier d'installation temporaire uniquement.
3. Parties propres à Windows de `mana self`, uniquement dans ce dossier temporaire :
   - mise à jour pendant que l'ancien `mana.exe` est en cours d'exécution, avec renommage de l'exécutable verrouillé puis rollback ;
   - comportement si l'antivirus bloque ou met en quarantaine (note-le sans rien désactiver) ;
   - indication PATH affichée sans que rien ne soit écrit dans le registre ni par `setx`.

## 5. Graph

| Contrôle | Attendu |
|---|---|
| Corpus historique | 584/584 identiques, 0 divergent |
| Corpus étendu (`graph-impact-rules-contract --batch-diagnostic`) | 1 806 positions, 1 685 identiques, 43 refus, 0 divergent, 345/345 obligations |
| Graines Mana Gate 11 / 42 / 99 / 5 | 69 / 58 / 65 / 64 identiques, 0 refus, 0 divergent |
| Graines Angular 11 / 7 / 99 | 59 / 60 / 78 identiques, 0 divergent |

- Les 9 refus synthétiques d'origine restent des refus attendus (`AUDIT_R1_R5.md`).
- Un refus n'est jamais transformé en réponse approximative.

## 6. Performance de lancement (`ed0bc12`)

1. Lance `launch-phases.mjs <mana.exe> 15` sur le binaire release. Rapporte la médiane de chaque phase : `pre-package`, `pre-run`, `classify`, `reducer-route`, `process-drained`, `metadata`, `git-index`, `deliver`, et le temps total.
2. Mesure un lancement vide (`mana --version`) et `git status` direct, pour isoler le coût de création de processus.
3. Relance `abcd.mjs --rust=<mana.exe> --hybrid=<checkout>`. Rapporte le temps moyen par fixture de C et de B, le champ `emptyLaunchMedianMs` et la note du bras C.
4. Référence Linux : `mana run git status` en 9,6 ms, dont environ 3,2 ms hors processus. La recette précédente sous Windows donnait 4 391 ms pour C contre 97 ms pour B sur les fixtures. L'objectif est d'attribuer cet écart à des phases précises : lancement, antivirus, écriture des fichiers, ou autre.

## 7. Context Mode (bras E, optionnel)

1. Cette étape nécessite Node ≥ 24.15 portable et `context-mode` 2.2.11 dans un dossier isolé. Exécute-la seulement si Bilel confirme que son autorisation de récupération ponctuelle s'applique aussi à ce poste. Sinon, note-la NON EXÉCUTÉE.
2. Commande : `abcd.mjs --rust=<mana.exe> --context-mode=<dossier du paquet> --context-node=<node.exe portable> --context-agent=codex`.
3. Le banc s'arrête si Context Mode renvoie une erreur. Rapporte toute erreur telle quelle.
4. Référence Linux : `BENCH_CONTEXT_MODE_LINUX.md`.

## Rapport attendu

- Écris le rapport dans `docs/r2c/QUALIF_WINDOWS_R1_R5.md`, sur une branche `codex/qualif-r1-r5-<sha court>` issue du SHA qualifié. Ajoute seulement ce fichier.
- Pour chaque étape, donne : la commande exacte, le résultat observé, le résultat attendu, et un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC ou NON EXÉCUTÉ (avec la cause).
- Ajoute l'espace disque au début et à la fin, et l'empreinte SHA-256 du binaire release.
- Ne pousse le rapport qu'avec l'accord de Bilel.
