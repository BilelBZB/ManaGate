# Prompt Codex — qualification Windows consolidée du candidat `c8d496a`

Ce prompt remplace la version préparée pour `e91046e`, qui n'a pas été exécutée.

Le candidat contient tout ce qui a changé depuis `e91046e` :
- correction du tokenizer ;
- en-têtes PASS courts ;
- inventaire des grosses recherches ;
- banc MCP persistant renforcé ;
- bras G (Context Mode) dans `mana benchmark`.

Une seule qualification complète suffit. Le gain du tokenizer s'isole par une comparaison ciblée avec le binaire `98fd5c3` déjà présent : aucune seconde qualification ni second build release.

---

Tu qualifies sous Windows le candidat **`c8d496a24b0fe8b39bf06be6f1454111db8518d0`** de la branche `claude/r1-r5-prep`. Ce candidat descend du candidat R6 `98fd5c3`, qui reste figé : n'y touche pas.

## Règles

- **Git et GitHub :** aucun merge dans main, aucun push forcé, aucun workflow exécutable ni déclenché.
- **Fichiers :** aucune suppression, purge, `git clean` ni `reset --hard`, aucun nettoyage automatique, même pour libérer de l'espace. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- **Activation et stockage :** aucune activation réelle (MyPilot, MyERP, profils d'agents réels), aucune migration ni modification du magasin réel. V2 uniquement sur copies isolées.
- **Fournisseurs et protections :** aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- **Poste :** aucune installation globale, ni `setx`, ni modification du PATH utilisateur ou système, ni exclusion antivirus.
- **Paquets :** ne distribue pas le paquet debug. Préserve le remappage des chemins Rust et C/C++, les notices et les protections du paquet release.
- **Contrôle bloqué :** un contrôle bloqué (EPERM, antivirus, droits) est noté **NON EXÉCUTÉ** avec sa cause exacte. Il n'est jamais ni contourné ni compté comme réussi.

## A. GitHub Actions (lecture seule, avant tout)

1. Relis en lecture seule `gh api repos/BilelBZB/ManaGate/actions/permissions`. Attendu : `"enabled": false`, comme au contrôle du 10 décembre.
2. Vérifie qu'aucun YAML exécutable n'existe dans `.github/workflows` au SHA qualifié.
3. Rapporte la réponse exacte. Si la lecture est impossible, note-le et ne pousse rien.

## B. Espace disque (avant chaque compilation)

1. Relève l'espace libre de C: avant **chaque** compilation. Dernier relevé : 30,41 Gio.
2. Sous 25 Gio, n'exécute pas le build release. Rapporte la valeur et passe aux étapes qui n'en ont pas besoin.
3. Relève l'espace libre en fin de recette.

## C. Build et tests de base

1. Build release avec le script habituel (variables Zig incluses), puis build debug.
2. Résultats attendus :

   | Contrôle | Attendu |
   |---|---|
   | `cargo test --lib` | 0 échec (106 sous Linux) |
   | `npm test` | 211 réussis, 0 échec |
   | `run-parity` (défaut, puis `--scenarios=64`) | 0 mismatch |
   | `cli-usage-parity` | 0 écart |
   | `mcp-context-parity` | 0 mismatch |
   | `metrics-parity` | 0 mismatch |
   | `observe-error-parity`, `checkpoint-parity`, `session-state-parity`, `native-only-refusal-contract` | PASS |
   | `repeats-contract`, `repeats-reuse-mcp-contract` (dont le `git add` dans la même seconde), `value-report-contract`, `self-install-contract`, `learn-contract` | PASS |
   | **`search-inventory-parity`** (nécessite `rg`) | 6 cas, natif et TypeScript identiques, chaque fichier présent |

3. Confidentialité release : 0 chemin local dans le binaire et dans le paquet.
4. Relève l'empreinte SHA-256 du binaire release.
5. Changements de format visibles et attendus :
   - un en-tête PASS s'écrit désormais `[KIND] process_status=PASS`, sans `exit_code=0 timed_out=false` ;
   - FAIL et UNKNOWN gardent leurs champs.

## D. Encodage Windows

**Ce qu'il faut savoir.**
- Les journaux `stdout.log` et `stderr.log` de `mana run` sont du texte où les secrets sont masqués, aussi bien avant qu'après ce candidat. Ils ne sont pas les octets bruts de la commande.
- Une ligne UTF-8 valide reste identique octet pour octet. Une ligne non UTF-8 est décodée avec la page de code active (avant `cf55d36`, elle devenait U+FFFD).
- `mana observe` conserve les octets bruts.

**Sorties à rejouer.**
1. Synthétiques, produites par un petit script dans un dossier temporaire :
   - ligne CP850 (« Accès refusé. » en OEM) ;
   - ligne CP1252 ;
   - UTF-8 avec accents et emoji ;
   - mélange de lignes UTF-8 et OEM ;
   - UTF-8 avec BOM ;
   - octet invalide isolé (0x81) ;
   - fin de fichier sans saut de ligne.
2. Réelles :
   - `mvn.cmd` dans le cas « Accès refusé. » ;
   - `cmd /c dir` sur un dossier temporaire au nom accentué ;
   - `git status` et `git log` dans un dépôt temporaire contenant un fichier et un commit accentués ;
   - un message d'erreur Windows localisé.

**À vérifier pour chaque sortie.**
1. `chcp` et la page OEM.
2. Les octets bruts de la commande, avec leur SHA-256, gardés en dehors de Mana.
3. Pour `mana run` :
   - une ligne UTF-8 valide est identique octet pour octet ;
   - une ligne OEM est correcte, sans U+FFFD ;
   - la sortie délivrée est cohérente avec la sortie stockée.
4. Pour `mana observe` : les octets capturés ont la même SHA-256 que les octets bruts.
5. `MANA_OUTPUT_CODEPAGE=65001` rétablit l'ancien comportement.
6. **ÉCART ATTENDU :** l'oracle TypeScript corrompt encore la sortie OEM.

## E. Graph

Graph n'a pas changé depuis `e91046e`.

1. Différentiel contre `98fd5c3` :
   - produis un dump `MANA_IMPACT_DUMP` du corpus étendu avec le binaire `98fd5c3` de la recette R6 (s'il est intact ; sinon point B avant de le reconstruire) et avec le candidat ;
   - compare-les avec `graph-impact-diff.mjs`.

   Attendu : `lost` 0, `newRefusals` 0, `divergent` 0. Tout `oracleChanged` est listé et expliqué.
2. Valeurs absolues attendues :

   | Corpus | Attendu |
   |---|---|
   | Étendu | 1 806 positions, 1 685 identiques, 43 refus, 0 divergent, 345/345 obligations |
   | Historique | 584/584 |
   | Corpus réel Mana Gate (même instantané que la recette R6), graines 11 / 42 / 99 / 5 | 69 / 58 / 65 / 64, soit **256/256** identiques, 0 refus, 0 divergent |
   | Angular, graines 11 / 7 / 99 | 59 / 60 / 78, 0 divergent |

3. Un refus n'est jamais transformé en réponse approximative.

## F. Surcoût de lancement Windows : causes, puis comparaison ciblée du tokenizer

1. `launch-phases.mjs <mana.exe release> 15` : médiane de chaque phase et `outsideProcessMs`.
2. Lancement vide (`mana --version`) face à un petit exécutable témoin, pour isoler la part du chargement de l'image.
3. **Tokenizer, comparaison ciblée avant/après.**
   - même commande `mana run`, avec une sortie ASCII puis une sortie accentuée (par exemple `cmd /c echo accès refusé`), 15 fois chacune ;
   - à faire avec le binaire `98fd5c3` (ancien tokenizer, déjà présent) et avec le candidat ;
   - attendu sous Linux : l'écart accentué/ASCII passe d'environ 60 ms à moins de 8 ms ;
   - rapporte l'écart Windows et la phase `reducer`.
4. Écritures : phases `allocate`, `metadata`, `git-index`, `deliver`.
5. Antivirus : constater seulement, par exemple avec une copie du binaire dans un autre dossier temporaire, sans rien exclure.
6. `abcd.mjs --rust=<mana.exe> --hybrid=<checkout>` : temps par fixture de C et de B, `emptyLaunchMedianMs`. Fixtures attendues : C 94/94, environ 3 758 tokens délivrés.
7. Conclusion : la répartition chiffrée du surcoût par cause. Aucune optimisation dans cette passe.

## G. Node 24 portable et Context Mode 2.2.11 (autorisés par Bilel)

1. **Dossier isolé :** un dossier temporaire dédié. Rien dans le PATH, aucune installation globale.
2. **Node :** archive zip officielle `node-v24.x-win-x64.zip`, version ≥ 24.15, depuis nodejs.org. Vérifie sa SHA-256 contre `SHASUMS256.txt` de la même version.
3. **Context Mode :** `npm pack context-mode@2.2.11` dans le dossier isolé (ce n'est pas une installation). Contrôles attendus :
   - intégrité npm : `sha512-s7sDDhUbYIkDMHUcQkjiNYXUzXH5Lb7cm0UY4901qkTBTGI0Mqt/n2Oe1nhFNKNZQ5tfBMdkwLz23iHqmGwuJw==` ;
   - SHA-1 `cf4934a7f63d720b9f1a4c88cf6780354d16572f` ;
   - SHA-256 de l'archive : `f0a02f3f231e9066fba7c975b799d057fb7e088a75ea6c5f99ca41cce534902c` ;
   - `SHA256SUMS` du paquet vérifié sans erreur.
4. Rapporte les versions exactes, les URL et les empreintes.

## H. Mana Gate et Context Mode en MCP persistant

1. Le script est désormais dans le dépôt : `benchmarks/native/mcp-persistent.mjs` (format `mana.mcp-persistent.v2`). Plus besoin de fichier remis à part.
2. Commande, dans les deux ordres de passage :

   ```
   node benchmarks/native/mcp-persistent.mjs --rust=<mana.exe release> --runs=20 --order=mana-first|context-first --context-mode=<paquet extrait> --context-node=<node.exe portable> --context-agent=codex --out=<json>
   ```

3. Ce que fait le script :
   - les commandes de référence doivent réussir et produire des faits, sinon il s'arrête ;
   - les renvois à un résultat précédent sont notés sur le contenu de ce résultat ;
   - les faits manqués sont récupérés avec l'outil de recherche du serveur, et le coût cumulé est compté ;
   - la mémoire du serveur est mesurée à part de celle des processus enfants (enfants non mesurés hors Linux : rapporte `null`) ;
   - l'environnement est minimal et isolé.
4. Référence Linux, `BENCH_MCP_PERSISTANT_LINUX.md` :

   | | Mana Gate | Context Mode |
   |---|---|---|
   | Démarrage | environ 20 ms | environ 290 ms |
   | Mémoire du serveur | environ 22 Mio | environ 120 Mio |
   | Recherche `rg` | 1 566 tokens, 100 % des fichiers en un appel | 1 165 tokens, 18 % ; environ 27 000 tokens et 8 appels pour tout récupérer |

## Rapport attendu

- Écris le rapport dans `docs/r2c/QUALIF_WINDOWS_C8D496A.md`, sur une branche `codex/qualif-r1-r5-c8d496a` issue de `c8d496a`. Ajoute uniquement ce fichier.
- Pour chaque point, donne : la commande exacte, le résultat observé, le résultat attendu, et un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC ou NON EXÉCUTÉ (avec la cause).
- Ajoute en tête : l'état des Actions, l'espace disque à chaque relevé, les SHA-256 du binaire release, de Node et de Context Mode.
- Ne pousse le rapport que si le point A confirme que les Actions sont désactivées et si Bilel donne son accord.
