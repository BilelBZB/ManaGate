# Prompt Codex — qualification Windows consolidée du candidat `e91046e`

Validé par Bilel le 10 décembre 2026 (GO pour la qualification, autorisation Node 24 et Context Mode sur son poste).

---

Tu qualifies sous Windows le candidat **`e91046ef0052763e8206836ccafa314f1924a543`** de la branche `claude/r1-r5-prep`. Ce candidat descend directement du candidat R6 `98fd5c3`. Le candidat R6 reste figé : n'y touche pas.

## Règles

- **Git et GitHub :** aucun merge dans main, aucun push forcé, aucun workflow exécutable ni déclenché.
- **Fichiers :** aucune suppression, purge, `git clean` ni `reset --hard`, aucun nettoyage automatique, même pour libérer de l'espace. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- **Activation et stockage :** aucune activation réelle (MyPilot, MyERP, profils d'agents réels), aucune migration ni modification du magasin réel. V2 uniquement sur copies isolées.
- **Fournisseurs et protections :** aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- **Poste :** aucune installation globale, ni `setx`, ni modification du PATH utilisateur ou système, ni exclusion antivirus.
- **Paquets :** ne distribue pas le paquet debug. Préserve le remappage des chemins Rust et C/C++, les notices et les protections du paquet release.
- **Contrôle bloqué :** un contrôle bloqué (EPERM, antivirus, droits) est noté **NON EXÉCUTÉ** avec sa cause exacte. Il n'est jamais ni contourné ni compté comme réussi.

## A. GitHub Actions (lecture seule, avant tout)

1. Vérifie en lecture seule que les Actions sont désactivées pour `BilelBZB/ManaGate`, par exemple avec `gh api repos/BilelBZB/ManaGate/actions/permissions`. Attendu : `"enabled": false`.
2. Vérifie qu'aucun YAML exécutable n'existe dans `.github/workflows` au SHA qualifié.
3. Rapporte la réponse exacte. Si la lecture est impossible (droits, 403), note-le, ne pousse rien et continue la recette en local.

## B. Espace disque (avant chaque compilation)

1. Relève l'espace libre de C: avant **chaque** compilation : debug, release, binaire de comparaison s'il faut en reconstruire un.
2. Sous 25 Gio, n'exécute pas le build release. Rapporte la valeur et passe aux étapes qui n'en ont pas besoin.
3. Relève l'espace libre en fin de recette.

## C. Build et tests de base

1. Build release avec le script habituel (variables Zig incluses), puis build debug.
2. Résultats attendus :

   | Contrôle | Attendu |
   |---|---|
   | `cargo test --lib` | 0 échec (100 sous Linux) |
   | `npm test` | 211 réussis, 0 échec |
   | `run-parity` | 0 mismatch |
   | `cli-usage-parity` | 0 écart |
   | `mcp-context-parity` | 52 réussis, 0 échec |
   | `observe-error-parity`, `checkpoint-parity`, `session-state-parity`, `native-only-refusal-contract` | PASS |
   | `repeats-contract`, `repeats-reuse-mcp-contract` (18 contrôles, dont le `git add` dans la même seconde), `value-report-contract`, `self-install-contract`, `learn-contract` | PASS |

3. Le refus native-only s'affiche sur une seule ligne `Error: Invalid input: <chemin>: <message>`.
4. Confidentialité release : 0 chemin local dans le binaire et dans le paquet.
5. Relève l'empreinte SHA-256 du binaire release.

## D. Encodage Windows

**Ce qu'il faut savoir.**
- Les journaux `stdout.log` et `stderr.log` de `mana run` sont du texte expurgé (secrets masqués), aussi bien avant qu'après ce candidat. Ils ne sont pas les octets bruts de la commande.
- Avant `cf55d36`, un octet non UTF-8 y devenait U+FFFD. Désormais, une ligne non UTF-8 est décodée avec la page de code active. Une ligne UTF-8 valide reste octet pour octet identique.
- La capture `mana observe` conserve, elle, les octets bruts.

**Sorties à rejouer.**
1. Synthétiques, produites par un petit script écrivant des octets fixes, dans un dossier temporaire :
   - ligne CP850 (« Accès refusé. » en OEM) ;
   - ligne CP1252 ;
   - UTF-8 valide avec accents et emoji ;
   - fichier mêlant des lignes UTF-8 et OEM ;
   - UTF-8 avec BOM ;
   - octets invalides dans aucune page (0x81 isolé, par exemple) ;
   - fin de fichier sans saut de ligne.
2. Réelles :
   - `mvn.cmd` dans le cas « Accès refusé. » de la recette précédente ;
   - `cmd /c dir` sur un dossier temporaire au nom accentué ;
   - `git status` et `git log` dans un dépôt temporaire contenant un fichier et un commit accentués ;
   - un message d'erreur Windows localisé.

**À vérifier pour chaque sortie.**
1. Relève `chcp` et la page OEM.
2. Garde les octets bruts produits par la commande, avec leur SHA-256, en dehors de Mana.
3. Pour `mana run` :
   - une ligne UTF-8 valide est identique octet pour octet dans la sortie stockée ;
   - une ligne OEM est lisible et correcte, sans U+FFFD ;
   - la sortie délivrée est cohérente avec la sortie stockée.
4. Pour `mana observe` : les octets capturés ont la même SHA-256 que les octets bruts.
5. `MANA_OUTPUT_CODEPAGE=65001` rétablit l'ancien comportement (UTF-8 seul).
6. Écart attendu et accepté : sur une sortie OEM, l'oracle TypeScript produit encore l'ancien texte corrompu. Rapporte-le comme ÉCART ATTENDU.

## E. Graph

1. Différentiel contre `98fd5c3` :
   - réutilise le binaire release `98fd5c3` de la recette R6 s'il est intact, sinon reconstruis-le en respectant le point B ;
   - produis un dump `MANA_IMPACT_DUMP` du corpus étendu avec chaque binaire, via `graph-impact-rules-contract.mjs --batch-diagnostic` ;
   - compare-les avec `graph-impact-diff.mjs <dump 98fd5c3> <dump e91046e>`.

   Attendu : `lost` 0, `newRefusals` 0, `divergent` 0. Tout `oracleChanged` est listé et expliqué.
2. Valeurs absolues attendues :

   | Corpus | Attendu |
   |---|---|
   | Étendu | 1 806 positions, 1 685 identiques, 43 refus, 0 divergent, 345/345 obligations |
   | Historique | 584/584 |
   | Corpus réel Mana Gate (même instantané que la recette R6), graines 11 / 42 / 99 / 5 | 69 / 58 / 65 / 64, soit **256/256** identiques, 0 refus, 0 divergent |
   | Angular, graines 11 / 7 / 99 | 59 / 60 / 78, 0 divergent |

3. Un refus n'est jamais transformé en réponse approximative. Les 9 refus synthétiques d'origine restent attendus.

## F. Causes du surcoût de lancement Windows (mesure, aucune optimisation)

1. `launch-phases.mjs <mana.exe release> 15` : médiane de chaque phase et `outsideProcessMs`.
2. Lancement vide (`mana --version`) face à un petit exécutable témoin, pour isoler la part du chargement de l'image.
3. **Tokenizer :** même commande `mana run`, une fois avec une sortie ASCII et une fois avec une sortie accentuée (par exemple `cmd /c echo accès refusé`), 15 fois chacune.
   - Sous Linux, sur `e91046e`, l'écart est de 60 ms : un seul caractère non ASCII fait construire l'encodeur complet de tokens.
   - Rapporte l'écart Windows et la part de la phase `reducer`.
   - Cette cause est corrigée dans un commit local non encore publié, qualifié lors d'une prochaine passe.
4. Écritures : phases `allocate`, `metadata`, `git-index`, `deliver`.
5. Antivirus : constater seulement. Par exemple, comparer avec une copie du binaire dans un autre dossier temporaire, sans rien exclure.
6. `abcd.mjs --rust=<mana.exe> --hybrid=<checkout>` : temps par fixture de C et de B, `emptyLaunchMedianMs`, note du bras C. La recette précédente donnait 4 391 ms pour C contre 97 ms pour B.
7. Conclusion attendue : la répartition chiffrée du surcoût par cause. Aucune optimisation dans cette passe.

## G. Node 24 portable et Context Mode 2.2.11 (autorisés par Bilel)

1. **Dossier isolé :** un dossier temporaire dédié. Rien dans le PATH, aucune installation globale.
2. **Node :** archive zip officielle `node-v24.x-win-x64.zip`, version ≥ 24.15, depuis nodejs.org. Vérifie sa SHA-256 contre `SHASUMS256.txt` de la même version (et sa signature si l'outil est disponible).
3. **Context Mode :** `npm pack context-mode@2.2.11` dans le dossier isolé. Ce n'est pas une installation. Contrôles attendus (identiques à ceux de Linux) :
   - intégrité du registre npm : `sha512-s7sDDhUbYIkDMHUcQkjiNYXUzXH5Lb7cm0UY4901qkTBTGI0Mqt/n2Oe1nhFNKNZQ5tfBMdkwLz23iHqmGwuJw==` ;
   - SHA-1 `cf4934a7f63d720b9f1a4c88cf6780354d16572f` ;
   - SHA-256 de l'archive : `f0a02f3f231e9066fba7c975b799d057fb7e088a75ea6c5f99ca41cce534902c` ;
   - après extraction, `SHA256SUMS` du paquet vérifié sans erreur.
4. Rapporte les versions exactes, les URL et les empreintes.

## H. Mana Gate et Context Mode en MCP persistant

1. Le script `mcp-persistent.mjs` est fourni par Bilel avec ce prompt. Il n'est pas encore publié : les push sont suspendus tant que le point A n'est pas confirmé.
2. Vérifie son empreinte : SHA-256 `1d9dc0da448292e9550950bb86d6eeca5f1509e94280870985675b3664cec5d8`.
3. Place-le, non suivi, dans `benchmarks/native/` du checkout qualifié, pour qu'il trouve `node_modules`. Signale-le dans le rapport.
4. Commande, dans les deux ordres de passage :

   ```
   node benchmarks/native/mcp-persistent.mjs --rust=<mana.exe release> --runs=20 --order=mana-first|context-first --context-mode=<paquet extrait> --context-node=<node.exe portable> --context-agent=codex --out=<json>
   ```

5. Le script mesure, sur les mêmes commandes et un clone partagé du checkout (avec des modifications locales) :
   - démarrage à froid ;
   - premier appel puis appels suivants, en p50 et p95 ;
   - CPU et mémoire maximale de chaque serveur ;
   - tokens délivrés ;
   - qualité : faits recalculés par Git.

   Il s'arrête sur toute erreur d'outil.
6. Référence Linux : `BENCH_MCP_PERSISTANT_LINUX.md`. Sur `e91046e`, le serveur Mana Gate charge encore l'encodeur complet dès qu'une sortie contient un accent (environ 80 Mio sous Linux) : rapporte la mémoire telle quelle.

## Rapport attendu

- Écris le rapport dans `docs/r2c/QUALIF_WINDOWS_E91046E.md`, sur une branche `codex/qualif-r1-r5-e91046e` issue de `e91046e`. Ajoute uniquement ce fichier.
- Pour chaque point, donne : la commande exacte, le résultat observé, le résultat attendu, et un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC ou NON EXÉCUTÉ (avec la cause).
- Ajoute en tête : l'état des Actions (point A), l'espace disque à chaque relevé, les SHA-256 du binaire release, de Node, de Context Mode et du script `mcp-persistent.mjs`.
- Ne pousse le rapport que si le point A confirme que les Actions sont désactivées et si Bilel donne son accord.
