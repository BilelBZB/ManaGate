# Prompt Codex — qualification Windows consolidée du candidat `429bb02`

Ce prompt remplace les versions préparées pour `e91046e` et `c8d496a`, qui n'ont pas été exécutées.

Une seule campagne couvre tout ce qui a changé depuis le candidat R6 `98fd5c3`. Pendant cette recette, aucun nouveau développement n'est ajouté au candidat.

---

Tu qualifies sous Windows le candidat **`429bb029cb1b4731a24bc99e537ed9761ab6453a`** de la branche `claude/r1-r5-prep`. Ce candidat descend du candidat R6 `98fd5c3`, qui reste figé : n'y touche pas.

## Règles

- **Git et GitHub :** aucun merge dans main, aucun push forcé, aucun workflow exécutable ni déclenché.
- **Fichiers :** aucune suppression, purge, `git clean` ni `reset --hard`, aucun nettoyage automatique, même pour libérer de l'espace. Travaille dans des dossiers temporaires neufs et ne les supprime pas.
- **Activation et stockage :** aucune activation réelle (MyPilot, MyERP, profils d'agents réels), aucune migration ni modification du magasin réel. V2 uniquement sur copies isolées.
- **Fournisseurs et protections :** aucun appel fournisseur payant, aucun contournement de protection, aucun affaiblissement de test.
- **Poste :** aucune installation globale, ni `setx`, ni modification du PATH utilisateur ou système, ni exclusion antivirus.
- **Paquets :** ne distribue pas le paquet debug. Préserve le remappage des chemins Rust et C/C++, les notices et les protections du paquet release.
- **Contrôle bloqué :** un contrôle bloqué (EPERM, antivirus, droits) est noté **NON EXÉCUTÉ** avec sa cause exacte. Il n'est jamais ni contourné ni compté comme réussi.

## A. GitHub Actions (lecture seule, avant tout)

1. Relis en lecture seule `gh api repos/BilelBZB/ManaGate/actions/permissions`. Attendu : `"enabled": false`.
2. Vérifie qu'aucun YAML exécutable n'existe dans `.github/workflows` au SHA qualifié.
3. Rapporte la réponse exacte. Si la lecture est impossible, note-le et ne pousse rien.

## B. Espace disque (avant chaque compilation)

1. Relève l'espace libre de C: avant **chaque** compilation. Dernier relevé : 30,41 Gio.
2. Sous 25 Gio, n'exécute pas le build release. Rapporte la valeur et passe aux étapes qui n'en ont pas besoin.
3. `validate.mjs` n'arrête la campagne que sous 10 Gio. **Notre règle de 25 Gio avant chaque compilation release reste impérative et prioritaire** : vérifie-la toi-même avant de lancer le profil `release`.
3. Relève l'espace libre en fin de recette.

## C. Validation AGENTS.md : une seule campagne

1. Sur l'arbre propre au SHA qualifié, avec l'environnement habituel (variables Zig), lance une seule fois :

   ```
   node scripts/validate.mjs release
   ```

2. Ce que couvre ce profil :
   - il exécute `full` puis le paquet, et `full` contient déjà toutes les étapes de `fast` (sources, TypeScript, Rust, tests Rust) ;
   - **ne lance donc pas `fast` ni `full` séparément** ;
   - il couvre aussi, entre autres : tests unitaires, fixtures, `cli-usage-parity`, `run-parity` (24 scénarios), `mcp-context-parity`, `metrics-parity` (dont le bras G), `session-state-parity`, `checkpoint-parity`, `native-only-refusal-contract`, `observe-error-parity`, `delivery-parity`, `deliver-parity`, la parité Graph et le paquet release.
3. Attendu : reçu `release` au statut `passed`. Rapporte le chemin du reçu, chaque étape et sa durée.
4. Confidentialité release : 0 chemin local dans le binaire et dans le paquet.
5. Relève l'empreinte SHA-256 du binaire release. **Toutes les étapes suivantes utilisent ce binaire**, sans autre build release.
6. Si le profil `release` est bloqué par l'espace disque, lance `node scripts/validate.mjs full --debug-only` et note le profil réellement obtenu.
7. **Arrêt au premier échec :** le profil `release` s'interrompt au premier contrôle en échec. Si un contrôle est bloqué par EPERM (par exemple une permission sur les symlinks) :
   - conserve son verdict tel quel (NON EXÉCUTÉ ou ÉCHEC, avec la cause) ;
   - poursuis uniquement les contrôles restants autorisés, un par un, avec les commandes du profil, sans relancer toute la campagne ;
   - n'affaiblis aucune assertion ;
   - indique dans le rapport quelles étapes ont été exécutées dans le profil et lesquelles l'ont été séparément.
8. **Ne relance pas un contrat déjà réussi dans la même campagne.**

## C bis. Paquet Rust autonome (`package-native.mjs`)

Le profil `release` assemble avec `alpha-package.mjs` le paquet **hybride** (il contient notamment les dépendances Node). Le véritable paquet autonome doit être qualifié en plus, **avec le même binaire release, sans recompilation** :

```
node scripts/package-native.mjs <mana.exe release> <dossier hors dépôt> --smoke
```

Le dossier de sortie ne doit pas exister : le script n'écrase ni ne supprime rien, et ne compile jamais.

Vérifie :
1. Extraction ou copie hors du dépôt.
2. `MANIFEST.json` : taille et SHA-256 de chaque fichier, recalculés et identiques.
3. Confidentialité : aucun chemin local dans le paquet.
4. Licences et notices présentes (`references/…`).
5. Smoke test de `--smoke`.
6. Parcours sans Node ni Python : PATH restreint, aucun `node.exe` ni `python.exe` atteignable, commandes principales exécutées depuis le paquet.

## D. Contrats hors du profil `full` (une fois chacun, binaire release)

| Contrat | Attendu |
|---|---|
| `run-parity --scenarios=64` (grosses recherches incluses ; la version à 24 scénarios est déjà dans `full`) | 0 mismatch |
| `repeats-contract`, `repeats-reuse-mcp-contract` (dont le `git add` dans la même seconde), `value-report-contract`, `self-install-contract`, `learn-contract` | PASS |
| **`token-unicode-parity`** | 62 162 textes non ASCII au SHA qualifié, 0 écart avec gpt-tokenizer. Lance-le sur le binaire release, puis sur le binaire debug s'il existe déjà, sans build supplémentaire ; sinon NON EXÉCUTÉ pour le debug, avec la raison |
| **`search-inventory-parity`** (nécessite `rg`) | 6 cas, 0 mismatch (détail ci-dessous) |
| **`delivery-digest-contract`** | 0 échec (détail ci-dessous) |

**`search-inventory-parity`, ce qui est vérifié :**
- totaux de rg (`matches`, `files`) ;
- numéros de ligne de chaque fichier, ou leur nombre dans la forme résumée ;
- récupération exacte de chaque ligne trouvée par `mana result grep` (au-delà de 200 correspondances, la troncature est signalée et le reste vient de `recall --lines`), identique en natif et en TypeScript ;
- `mana result show` complet ;
- appels et tokens nécessaires pour récupérer le texte des lignes.

**`delivery-digest-contract`, ce qui est vérifié :**
- le texte livré montre `sha256_16=` et jamais le SHA-256 complet, qui reste stocké ;
- le résultat est récupérable par son `result=<id>` ;
- une collision forcée sur les 16 premiers caractères n'est **pas** considérée comme un résultat inchangé ;
- avec le condensat exact, le résultat inchangé est bien reconnu (contrôle) ;
- natif et TypeScript donnent les mêmes verdicts ;
- jetons du marqueur : environ 58 avec le condensat complet, 34 avec le condensat court.

## E. Encodage Windows

**Ce qu'il faut savoir.**
- Les journaux de `mana run` sont du texte où les secrets sont masqués, aussi bien avant qu'après ce candidat. Ils ne sont pas les octets bruts de la commande.
- Une ligne UTF-8 valide reste identique octet pour octet. Une ligne non UTF-8 est décodée avec la page de code active.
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

## F. Graph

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

## G. Installation, mise à jour et rollback sous Windows (`mana self`)

Uniquement dans un dossier d'installation temporaire.
1. Installation, puis contrôle des empreintes.
2. Mise à jour pendant que l'ancien `mana.exe` est en cours d'exécution : l'exécutable verrouillé est renommé, puis rollback vers la version précédente, avec la configuration conservée.
3. Désinstallation réversible, avec les données préservées.
4. Si l'antivirus bloque ou met en quarantaine : le constater, sans rien désactiver.
5. PATH : l'indication est affichée, mais rien n'est écrit dans le registre ni par `setx`.

## H. Surcoût de lancement Windows : causes, puis comparaison ciblée du tokenizer

1. `launch-phases.mjs <mana.exe release> 15` : médiane de chaque phase et `outsideProcessMs`.
2. Lancement vide (`mana --version`) face à un petit exécutable témoin, pour isoler la part du chargement de l'image.
3. **Tokenizer, comparaison ciblée avant/après :**
   - même commande `mana run`, avec une sortie ASCII puis une sortie accentuée (par exemple `cmd /c echo accès refusé`), 15 fois chacune ;
   - à faire avec le binaire `98fd5c3` (ancien tokenizer, déjà présent) et avec le candidat ;
   - attendu sous Linux : l'écart accentué/ASCII passe d'environ 60 ms à moins de 8 ms ;
   - rapporte l'écart Windows et la phase `reducer`.
4. Écritures : phases `allocate`, `metadata`, `git-index`, `deliver`.
5. Antivirus : constater seulement.
6. `abcd.mjs --rust=<mana.exe> --hybrid=<checkout>` : temps par fixture de C et de B, `emptyLaunchMedianMs`. Fixtures attendues : C 94/94.
7. Conclusion : la répartition chiffrée du surcoût par cause. Aucune optimisation dans cette passe.

## I. Node 24 portable et Context Mode 2.2.11 (autorisés par Bilel)

1. **Dossier isolé :** rien dans le PATH, aucune installation globale.
2. **Node :** archive zip officielle `node-v24.x-win-x64.zip`, version ≥ 24.15, depuis nodejs.org. Vérifie sa SHA-256 contre `SHASUMS256.txt`.
3. **Context Mode :** `npm pack context-mode@2.2.11`. Contrôles attendus :
   - intégrité npm : `sha512-s7sDDhUbYIkDMHUcQkjiNYXUzXH5Lb7cm0UY4901qkTBTGI0Mqt/n2Oe1nhFNKNZQ5tfBMdkwLz23iHqmGwuJw==` ;
   - SHA-1 `cf4934a7f63d720b9f1a4c88cf6780354d16572f` ;
   - SHA-256 de l'archive : `f0a02f3f231e9066fba7c975b799d057fb7e088a75ea6c5f99ca41cce534902c` ;
   - `SHA256SUMS` du paquet vérifié sans erreur.
4. Rapporte les versions exactes, les URL et les empreintes.

## J. Mana Gate et Context Mode en MCP persistant

1. Commande, dans les deux ordres de passage :

   ```
   node benchmarks/native/mcp-persistent.mjs --rust=<mana.exe release> --runs=20 --order=mana-first|context-first --context-mode=<paquet extrait> --context-node=<node.exe portable> --context-agent=codex --out=<json>
   ```

2. Ce que mesure le script :
   - démarrage à froid, premier appel, appels suivants (p50 et p95) ;
   - CPU et mémoire du serveur, à part de ceux des processus enfants (enfants mesurés seulement sous Linux : `null` attendu sous Windows) ;
   - tokens délivrés ;
   - rappel des faits, y compris à travers les renvois `unchanged=` ;
   - récupération guidée des fichiers manquants ;
   - **récupération du texte des lignes** trouvées par `rg`, fichier par fichier, avec le rappel et les tokens cumulés.
3. Référence Linux, `BENCH_MCP_PERSISTANT_LINUX.md` :

   | | Mana Gate | Context Mode |
   |---|---|---|
   | Démarrage | environ 16 à 20 ms | environ 290 à 440 ms |
   | Mémoire du serveur | environ 20 Mio | environ 121 Mio |
   | Recherche `rg`, premier appel | 1 543 tokens, tous les fichiers | 30 tokens, aucun fichier |
   | Tous les fichiers | rien à récupérer | 9 recherches, 38 033 tokens au total |
   | Texte des 449 lignes | 100 %, 84 recherches, 12 528 tokens au total | 73,5 %, 38 033 tokens au total |
   | Répétition de `git diff` inchangé | 36 tokens | 289 tokens |

## Rapport attendu

- Écris le rapport dans `docs/r2c/QUALIF_WINDOWS_429BB02.md`, sur une branche `codex/qualif-r1-r5-429bb02` issue de `429bb02`. Ajoute uniquement ce fichier.
- Pour chaque point, donne : la commande exacte, le résultat observé, le résultat attendu, et un verdict parmi PASS, ÉCART ATTENDU, ÉCHEC ou NON EXÉCUTÉ (avec la cause).
- Ajoute en tête : l'état des Actions, l'espace disque à chaque relevé, le reçu de validation, les SHA-256 du binaire release, de Node et de Context Mode.
- Ne pousse le rapport que si le point A confirme que les Actions sont désactivées et si Bilel donne son accord.
