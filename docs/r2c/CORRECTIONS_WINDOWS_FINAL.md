# Mana Gate · Corrections Windows et pré-qualification du 12 décembre 2026

**Décision proposée à Bilel — conserver la branche de développement et laisser la clôture ouverte.** Le défaut de budget est corrigé, les recherches SQLite fonctionnent sur les chemins longs testés et les 481 lignes sont retrouvées dans les deux ordres MCP. Deux contrats nécessitent toujours le droit de créer un lien symbolique de fichier. Tout verdict ci-dessous reste une **pré-qualification jusqu’à la relecture indépendante du diff et du rapport**.

| Lot | Verdict de pré-qualification | Motif déterminant |
|---|---|---|
| R0 · consolidation | **FAIL du profil initial, ouvert** | 95 étapes sur 98 réussies. Deux blocages EPERM et une erreur de raccordement corrigée séparément. Pas de profil complet vert à la nouvelle révision. |
| R6 · moteur natif | **Ouvert** | Integration et Checkpoint incomplets, cas Maven de lien NON EXÉCUTÉ. Les différences OEM et de rendu rg avec TS sont caractérisées. Réserve sur la recherche littérale de chemins. |
| R2 · skills | **PASS sur le périmètre convenu** | 36/36 plafonds complets, 10/10 sections, 13/13 faits, 29,12 % sur le corpus de sortie. |
| Graph R2b | **PASS du sous-lot fonctionnel, 62 GAP** | Les suites Rust passent. 370/370 obligations, 24 gains et un gain composite, zéro perte. Les limites ne sont pas acceptées implicitement. |

## Quelle révision a été testée

Le produit a été compilé et le profil lancé à `e45f3ad11cadb24a0313ab873b3e4615424b5ee6`. Le candidat source publié sur `codex/fix-qualif-windows-20261212` est `f32786d86027afecd8cfff9d968bdac210189f5b`. Ce dernier changement concerne uniquement le chemin du banc dans `scripts/validate.mjs` et la régression dans `scripts/validation-evidence.test.mjs`. Le commit qui dépose ce rapport est documentaire. Aucune fusion ni PR créée.

Le reçu brut du profil est **failed**, code 1, SHA-256 `d2ce204994a4710733a0629581f3bf58411ec26a52b8177bc6954db8e9b996bd`. Il couvre 15 h 23 à 18 h 21 UTC, sans changement de sources ni écart de durée détecté entre horloge murale et monotone. Les empreintes de ses journaux, annexes et trois exécutables ont été revérifiées. Le manifeste local `preuves-finales.json` référence 526 fichiers, SHA-256 `fc9b94037205388fadc09da7281e68946899ce11ee8ef728bd3796d4104ce231`. Les preuves et exécutables restent locaux.

**P0.4 · défaut du banc introduit pendant ce lot.** Le profil demandait `output-encoding-contract.mjs`, fichier absent. Son contrat réel `windows-streams-contract.mjs` avait été exécuté séparément. Après correction dans `f32786d`, `node --test scripts/validation-evidence.test.mjs` vérifie aussi l’existence des scripts du profil processus (4/4 en 3 613 ms, `postwire-won54h`). `node benchmarks/native/windows-streams-contract.mjs M --json` réussit en 12 987 ms (48 vérifications et trois cas cmd, `poststreams-HXBOBK`). Aucun changement de code compilé ou de fixture entre ces deux SHA. La preuve est composée, sans `--reuse`, sans réattribution du profil au nouveau SHA et sans recompilation sous le seuil disque.

## Références et environnement

Le worktree de correction préexistant `.tmp-dist/w12/work` (branche `codex/fix-qualif-windows-20261212`) contient la réunion locale `b42c81bb022269386f00ea3f8f3cc9a38c97696c`, arbre `63c84fb4055981b9ecf4d47ec3a7c05fcc79dc0c`. Depuis l’ancêtre commun `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, les 48 fichiers du premier parent `47b3b1e23ad2e4a6c0e53484b7d1266c83dcab1e` et les sept du second `1a2b14af33f921a8886216636aaeea8d0310d5ed` ont une intersection vide. Le premier conserve le produit Graph de `2b057e784ac2f02f028c0989f82c6fcb0000478c`. Le second apporte notamment `2c97d2fb257d160be553b1b9a04fd31f78fd2ef1` et `c9a4e93`. Aucun changement de `src/`, de règle Graph ou de recherche littérale. Aucun ancêtre commençant par `472a200`.

La référence du 11 décembre, `0e6ee17ee2ad286b308b0f8a5b2cfc4cf645633b`, était déjà publiée sur `codex/qualif-11dec`. Le blob du rapport et la copie ont la même SHA-256 `823b17ba435779a74f03ad6167a21fe1d68e6c83faa4352cf6580b2ba44ccf61`. Le rapport release historique `0ef73d688c8d096bcfffc0d2cd0bcfb772eca6d2596e295df9946efb3a45bb53` garde ses huit échecs sur 94 étapes. Le rapport du 10 décembre reste à `db71d0366b657cd62bd4ecba2a5c7334c454bfbf`.

Les chemins courts du rapport partent de `.tmp-dist/w12/`. **V** désigne `work/.mana-validation/2026-12-12T15-23-41.433Z-22448`, **M** son `bin/mana.exe`, **C** `core-MwrKJU`, **G** `real-lab37Z`. Les preuves de l’ancien socle sont dans `.tmp-dist/qualif-11dec/`. Les fichiers `start.json`, `end.json`, `runs.jsonl`, les journaux et les dumps locaux conservent les commandes, les durées et les empreintes. Les contrôles fonctionnels ont pu se chevaucher, leurs durées ne constituent pas une mesure de performance isolée.

- Windows x64, cible `x86_64-pc-windows-gnu`, rustc 1.100.1 (20ddd0171), Cargo 1.100.1 (3acc79c0c), Zig 0.15.2, Node 22.21.1, Git 2.51.2.windows.1. Chemins effectifs, SHA-256 des outils, lockfiles, options de liaison et remappages dans `V/report.json`, champ `fingerprint`. Le compte reste sans privilège de création de lien de fichier.
- `node scripts/validate.mjs release --keep-going`, sources propres, sans réutilisation de reçus. Cargo `--offline --locked --release --no-default-features --features prebuilt`, masquage régénéré `531b9abb4b93d8f317f0d38188d5efd86336c2df7d322438570d79181691b471`. Binaire épinglé à partir du message d’artefact Cargo, **57 357 312 octets**, SHA-256 `3c9ad9e5590c9b57bf62da39db9bca42c2a157456e8fa17549014a765a261a5b`. Il est identique à l’intermédiaire `search-D2Kny2`. Les résultats finaux viennent de la copie V.
- Anciennes copies protégées `refs/release-mana.exe` (socle, `4542bfd12b05168c73af9b312dd85b2ca17598007770d6a1ab0856ee1b58952b`) et `refs/debug-mana.exe` (Graph, `300914a642096000a8a2afd6e27cf7ef2a7a72d443aa5538bdcb4318c1253514`). Les essais initiaux sur `skills-6QtUKv` restent attachés à leur état non commité.

## Registre des écarts

Chaque ligne identifie le changement et sa vérification. La colonne preuve renvoie aux données du candidat ou à une reproduction antérieure explicitement nommée.

| Identifiant et classe | Constat et cause vérifiée | Traitement et commit | Preuve et portée |
|---|---|---|---|
| P0.1 · banc | Après un build échoué, une sortie de cache pouvait servir de candidat. | `2491c8f` vérifie fin de build et artefacts Cargo, copie privée, empreinte et prérequis. `ce678d6` relie le comparateur au bon producteur. | `proof-UjeUYV` et V, quatre tests. Code simulé 17, vieux fichier intact, aucun lancement dépendant, contrôles indépendants poursuivis. |
| P0.2 · environnement | Liaison GNU et fixtures rustc échouaient hors du contexte portable. | `2491c8f` résout les jonctions et partage `-Clink-self-contained=yes` avec les deux fixtures sur cette cible portable, en respectant les options explicites. | V, `compilations.jsonl`, `cargo-fmt`, `child-lifecycle` (4 preuves). |
| P0.3 · banc | Outils inconnus et reprise sans chaîne probante. | `2491c8f` lie HEAD propre, versions, paramètres, dépendances, journaux et chaîne de reçus. Écriture progressive, temps monotone et mural, états bloqué et interrompu. | `validation-contracts` refuse le journal altéré, un autre HEAD et l’outil inconnu. Une coupure brutale peut laisser le dernier état en cours, sans verdict. |
| P1.1 · test | Page 1 reconnue comme CP_OEMCP et attente UTF-8 dépendante de la console. | `939ce9e` vérifie le rejet réel de la page inconnue et injecte le décodeur dans le test. | `encodage/initial-rust.jsonl`, deux codes 101 sous 850, flux réussi en 65001. V, tests Rust et flux. |
| P1.2 · banc et spécification | Une mauvaise citation de cmd produisait des erreurs de répertoire. L’oracle TS interprète les octets OEM en UTF-8. | `939ce9e` sépare comparaison stricte et témoin TS sur les mêmes entrées décodées par table CP850. `ce678d6` ajoute les témoins binaires. | `encodage/audit-history.json`, `V/run-parity.json`, `C/windows-streams-contract.log`. Écart historique conservé. |
| P1.3 · produit R2 | 35/36 réponses dans le budget. La somme des parties ignorait l’enveloppe. | `ad1ec16` réévalue les combinaisons par priorité, compte le texte complet jusqu’à stabilisation du coût déclaré et conserve les passages entiers. | `C/r2.json`, 36/36. Aide et limites dans `skills-compose-contract`. |
| P1.4 · produit | À 252 caractères, base créée mais index non construit. À 268, ouverture impossible. | `10f8a51` utilise le parent canonique étendu et le VFS SQLite `win32-longpath` avec verrous, en prévoyant la place des fichiers annexes. | `paths-FLbxjI` sur socle, `C/windows-search-paths.log` sur candidat, 16/16. |
| P1.5 · produit et banc | Le détail rg dépasse trois fois le budget Windows à cause du coût des chemins. | `e45f3ad` propose un affichage relatif sans le préfixe commun redondant avant de passer aux totaux. | `C/inventory.log`, six cas. Le détail diffère intentionnellement du TS figé. |
| P1.6 · banc | 0/481 après conversion des séparateurs avant recherche. Le banc attendait aussi HEAD comme nom de branche. | `50acf92` emploie la graphie de rg, compare chemin, numéro et texte, vérifie le véritable en-tête Git pour les deux serveurs. | `C/mcp-persistent-contract.log`, branche et détachement, quatre lignes, deux fichiers. Réserve produit ouverte ci-dessous. |
| P1.7 · banc | `ls -la` absent sous Windows. | `50acf92` emploie une énumération portable dans la fixture et vérifie le contenu et le rapport de valeur. | `value-report-contract`, détail dans V. Node sert au banc uniquement. |
| P1.8 · environnement | Création de symlink de fichier interdite. | Aucun contournement. | `symlink-LtitLE`, EPERM. Les scénarios dépendants restent NON EXÉCUTÉS. |
| P2 · banc | `98fd5c3` ne fournit pas `internal token-count`. | `c7d0a44` lit le compteur natif de cette version via une transcription synthétique à une seule observation. | `C/tokens.log`, aucun écart sur les 140 textes. |

### Encodage et fidélité

Le reclassement du 11 décembre vérifie les empreintes de `extras/run-analysis.json`, `full-cli.jsonl` et `full-files.jsonl` (audit `reference-j76QfW`). Sur 131 paires, les 84 écarts regroupent 28 réponses CLI (37 diagnostics, six appels mémoire et une simulation), 22 journaux, 22 réductions et 12 états couvrant 21 observations. Le pilote local `encodage/classify-11dec.cjs` confronte aussi les coûts et les empreintes. Le nouveau contrat contrôle les entrées réellement émises, les deux flux, les sorties, les identifiants, les fichiers complets et les registres de coût et de session. Seuls les résultats concernés peuvent expliquer un écart OEM.

Les huit jeux synthétiques couvrent CP850, CP1252, UTF-8, mixte, BOM, octet invalide, fin sans LF et masquage. Chaque commande directe fournit les octets de référence sur stdout et stderr. Pour chaque canal, `run`, `run --observe` et `observe -` restituent et enregistrent le texte attendu expurgé, code 7. Les 48 contrôles et les trois essais cmd (argument vide, espaces, accents, caractères spéciaux) réussissent. Les octets sources synthétiques restent séparés. Le constat historique de seulement 4 égalités binaires sur 13 reste valable. **Conservation des octets OEM non démontrée par cette entrée textuelle**. Aucun import binaire ajouté.

Le pilote Maven 3.9.9 exécute réellement `mvn.cmd -o --version` en environnement isolé. Dans `maven-cET6lH`, code 0 et stderr vide, le témoin exigeant le diagnostic n’a pas été reproduit. Dans le bac à sable `maven-Tmh6SQ`, le même lancement rend 0 avec « Accès refusé. » en CP850. Empreinte brute `bda94be98beb68e4fc8841ec4c5665da6860d553741cbe93e6f0223d38a9cfc5`, texte des trois chemins `768a173eb40183c20c8428a3a6af9f697f991dcb25b4786ad4cfda74c6ad6443`. TS et la page forcée 65001 rendent deux caractères de remplacement. Ce scénario est distinct de la redirection qui échoue avant Maven.

### R2 et fidélité des réponses

`node benchmarks/skill-closure-native.mjs M --out=C/r2.json` donne 5 318 tokens annoncés pour 15 parties verbatim et 6 180 réellement délivrés, dernier LF compris. Le compteur natif et gpt-tokenizer concordent. `java-double` à 300 passe de 297 annoncés et 323 livrés à **31 livrés avec deux omissions explicites**, sans passage tronqué. À 1 500, les deux passages tiennent en 1 256 tokens. `tokens=` mesure les parties et `delivered=` la sortie complète. L’aide borne les budgets à 64–20 000, une enveloppe impossible conduit à une erreur.

`oj4-control-v3`, SHA-256 `382b4983cb9907fbb6df193b0211ff89981f428baba2248a7e7455d0bfbedd68`, donne 10/10 sections, 13/13 faits critiques, 11 passages et une abstention sur huit questions. Coût 2 138/7 341, soit 29,12 % pour le plafond de 30 %. Les contrôles négatifs sont détectés. Les anciens corpus gardent leurs limites. Sur `oj4-multi-control`, 8/14 sections et 12/23 faits en simple, 12/14 et 23/23 en multiple, deux sections d’une réponse intégrale hors définition du rappel. Sur `oj4-section-control`, 7/8. Le seuil de 90 % n’est pas atteint sur ces anciens contrôles.

### SQLite, recherche et tokenizer

Sur les mêmes preuves de fixture, les racines courtes et à 248 caractères fonctionnaient déjà. À 252, ajouter `-journal` porte la longueur à 260. Les essais ASCII et avec espaces et accents reproduisent le même seuil. Les parents existent, sont canoniques et accessibles en lecture et écriture. Des fichiers témoins de longueur identique aux annexes journal, shm et wal sont inscriptibles. Le correctif conserve `.fts.lock`, les options par défaut et la journalisation. La réussite sur deux lectures successives à chaque longueur, y compris 268, démontre l’accès, la provenance stdout ligne 1 et le même identifiant de résultat. L’appel système défaillant de chaque annexe n’a pas été tracé séparément.

Sur `rg --sort path -n "Exception|Error" .`, le corps détaillé Windows coûte 1 986 tokens, contre 1 926 avec les séparateurs Unix ou avec le seul préfixe relatif retiré. Le plafond reste 3 × 652 = 1 956. Les deux moteurs donnaient les totaux. L’évolution Rust vérifie le détail attendu depuis rg et recalcule les seuls champs dépendants du rendu. Les chemins originaux restent dans les preuves.

La recherche annotée conserve 21/24 dans les quatre modes après relecture. Le corpus de réglage conserve 9, 11, 11 et 14 sur 14 pour ligne, passage, hybride et grep. Les quatre cas intersessions ont 0/4 en session seule et 4/4 dans les deux modes intersessions. Voir `C/annotated.log` et `C/tuning.log`. Aucun changement du sélecteur ou du retrieval expérimental.

Le binaire historique `98fd5c3` a la SHA-256 `778f0337fad9916b715de0903ea6e771ab98d3a50337831834231dd586deb398`. Dans ce commit, `native/src/metrics_cli.rs`, `ExecCoverage::observe` applique directement `crate::tokens` à `aggregated_output`. Un seul événement synthétique de catégorie git et un tour à consommation nulle donnent le compteur dans `execCoverage.localOutputTokens.git`. Le banc vérifie l’empreinte de la transcription et recoupe les deux interfaces sur le candidat. Le compteur de chaque version reste celui de son exécutable. Le chemin prebuilt utilise o200k ordinaire avec traitement de U+FEFF et U+0085. Le générateur et le verrou npm ont les mêmes blobs entre les deux révisions. Le fichier de rangs du socle et celui du candidat ont la SHA-256 `09f67a2e02464f571ed631317d6b4263f2abfeea9c19e7a77b34dc0b2de909fc`. Aucune reconstruction de l’ancien binaire.

`token-count-diff.mjs <ancien> M --before-transcript` dans le corpus reconstitué du socle (58 flux, 74 documents, 8 limites, empreinte des textes `22c96a7377a2f7f3d8154e301b4c27eca4160cb8ed9699bf1bb60a5310cb6b38`) donne **229 602 tokens de chaque côté, 0 écart sur 140**. Les 143 textes de l’essai intermédiaire sont distincts. `token-unicode-parity.mjs` relève 0/62 588 écarts sur le corpus historique reconstitué (4 184 entrées issues des fichiers) et 0/62 895 lors du passage dans le checkout courant (4 491). Le dénominateur courant dépend des fichiers présents pendant la mesure.

## Vérifications complémentaires du produit

- Windows 11 Pro 10.0.26300. En release prebuilt, 125/125 tests de bibliothèque et quatre tests du lanceur. La capture de terminal interactif est ignorée par la suite existante. En debug (`debug-ZNv19S`), `cargo test --lib --offline --locked --manifest-path native/Cargo.toml --jobs 1` réussit avec 122 tests par défaut puis 125 avec `--no-default-features --features prebuilt`, en 541 470 et 191 314 ms. Avant compilation, 30 014 685 184 et 28 735 160 320 octets. Aucun avertissement de compilation Rust relevé. Les alertes d’espace sous 30 Gio sont conservées.
- Les 119 tests Windows par défaut du lot Graph gagnent deux tests d’encodage et un test de composition. Les trois tests `indexed::unicode_tests` n’existent qu’en prebuilt. Six scénarios de cycle de vie, les chemins Unix de runtime et execute et le périphérique plein Linux ont des conditions de plateforme. Le test CP_OEMCP est propre à Windows. Le repère Linux 131 de l’ancienne campagne ne constitue pas un décompte Windows. Aucune exclusion de test existant ajoutée.
- `run-parity` sur 24 scénarios et 131 étapes garde **43 écarts stricts** sur les nouvelles fixtures. Les 13 réponses CLI, neuf réductions, onze journaux (sept stdout et quatre stderr), six états et quatre fichiers de coûts correspondent à 13 entrées OEM. Avec le témoin explicite, **aucun écart fonctionnel résiduel**. Le changement de fixture rend les totaux 84 et 43 non directement comparables.
- `proofs` publie 67 108 864 octets, refuse 67 108 865, récupère six captures concurrentes sur six et rejette une preuve corrompue. Le verrou applicatif supporte huit concurrents, 320 incréments puis 620 sur 20 cycles, récupère le verrou abandonné et conserve le verrou mal formé. Aucun défaut de concurrence établi sur ces essais. Le report de `File::lock` reste conditionnel.
- Les 14 cas Maven/Liquibase valident le rendu natif et TS. Le témoin historique du flux nu demeure à 0/14. Le shim Maven MCP donne deux lancements et deux preuves sur huit contrôles, zéro écart. `win-shim-parity` donne zéro écart sur 9 177 contrôles. Les 155 requêtes MCP et les 18 cas Hook Replace passent. Le contrôle `value-report` vérifie 41 entrées dont un fichier caché avec `rg --files --hidden --no-ignore --max-depth 1 --sort path`, les cinq commandes et l’attribution à la catégorie de lecture.
- Le contexte MCP à racine longue passe 52 cas sur quatre profils sans Node. L’inventaire regroupe 61 fichiers et 492 lignes sur la sortie longue, 60 et 720 sur le cas avec mots d’erreur et 40 et 10 000 en mode totaux sur le volume excessif. Aucune liste pour l’erreur rg (code 2), la sortie moyenne ou la petite sortie. Les 1 926 tokens du détail sont dans le plafond de la liste. La réponse entière avec enveloppe coûte 1 983 tokens. Trois appels groupés rendent les 720 lignes en 20 160 tokens, sans coupure. La lecture intégrale est complète. Les deux corpus de livraison difficile comptent huit scénarios chacun, rappel initial moyen 0,938 et 1, rappel guidé et non guidé final 1.
- Les 18 compositions de frontière incluent les égalités à 326 et 1 256, les limites voisines, le contenu critique, Unicode, les omissions et une sélection moins bien classée qui tient dans le budget. Les deux exécutables du différentiel tokenizer contiennent chacun la séquence complète de 2 997 698 octets du dictionnaire aux décalages respectifs 12 044 512 et 12 718 512. `98fd5c3409786faa8fce2a7e5240f5f74b78ed86` utilise le blob `c522036b51398acfba5efb64f4326e13c61801c8` pour les métriques et `5f79ec72d2d2c17ade32d4c1ebe40ccec480665e` pour la bibliothèque. Le test n’exige pas l’identité des implémentations avant et après.

## Graph

La CLI ordinaire du profil exécute une fois `graph-impact-rules-contract.mjs M`, avec `MANA_IMPACT_DUMP` et journal progressif. Les 2 040 positions donnent 84 refus communs, 1 894 réponses identiques, 62 refus supplémentaires face à l’oracle et zéro divergence. Aucune obligation manquante ni limite inattendue. La trace contient 4 080 paires début/fin. Le dump `fd8f9960a5af033da6da28ccaa0a40e0660fc90541a81da0a52feda998da1fb8` est identique à celui du précédent candidat Graph sur ce même corpus.

Le témoin `ec3a023` sur le corpus enrichi, `graph-evidence/again-wide-ref.jsonl`, SHA-256 `9bf9fc660bdef058fe4d8ec0c5a80ea2c399ddd819083b1b7aa6b7a9fc2b7c1c`, conserve son code 1 (1 870 identiques, 86 refus, 19 obligations manquantes). Les 4 080 réponses de chacun des deux anciens dumps élargis ont été redécodées depuis les traces CLI, avec vérification des journaux, du produit, des fixtures et de l’oracle (`reference-j76QfW`). Le témoin composite a 46 identiques et 11 refus. Les anciens dumps des arbres réels et de l’historique concordent avec `reuse.jsonl`. Le nouveau `graph-impact-diff.mjs` exécuté sur chaque paire ne relève aucune perte, aucun nouveau refus, aucune divergence, aucun changement d’oracle, aucune position manquante. Les clés ont été vérifiées dans les deux sens. Gains de 24 sur les règles et un sur le composite, à `opaque-tuple-shapes:src/a.ts:3:12` (`diff-PBbjgz`).

Avec `--reference=dd343a0944d608fae33161b84253d85f312477c6`, 617 positions, 584/584, 93/93 obligations, zéro divergence en 2 666 674 ms. Les sept tirages de 150 utilisent `graph-impact-parity.mjs M <arbre> --batch-diagnostic`, `MANA_IMPACT_SEED`, un dump par graine et 16 recoupements CLI chacun. Mana `d0f22f8ee40767aeca27905367391ecfecaef6dd` (arbre `ec6df5a35f7acdf153ab21505cf891eb81e499c3`) atteint 256/256. Angular `a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c` (arbre `b12cda66d61e77d4f393a582445f98c2210184bc`) atteint 197/197. Les tirages peuvent répéter une position. Le différentiel porte sur les positions distinctes.

| Corpus et graine | Positions distinctes | Identiques | Refus communs | Refus en plus | Divergences | Couverture | ms |
|---|---|---|---|---|---|---|---|
| mana-11 | 150 | 69 | 81 | 0 | 0 | 100 % | 130186 |
| mana-42 | 149 | 58 | 92 | 0 | 0 | 100 % | 159797 |
| mana-99 | 150 | 65 | 85 | 0 | 0 | 100 % | 141265 |
| mana-5 | 149 | 64 | 86 | 0 | 0 | 100 % | 128057 |
| angular-11 | 148 | 59 | 91 | 0 | 0 | 100 % | 88619 |
| angular-7 | 147 | 60 | 90 | 0 | 0 | 100 % | 84773 |
| angular-99 | 149 | 78 | 72 | 0 | 0 | 100 % | 85977 |

Les 62 refus du corpus élargi restent des limites connues. Aucune acceptation de clôture n’est déduite des mesures.

| Limites connues par fichier | Ligne et colonne |
|---|---|
| src/any-key-table.ts | 8:39, 9:61 |
| src/assertion-intersection.ts | 11:21, 12:53, 14:56, 17:32, 18:51, 23:22, 24:50, 27:38, 30:24, 31:51, 33:62, 36:24, 37:52, 39:74, 42:22, 43:51, 44:51, 46:72, 49:24, 50:55, 52:66 |
| src/confined-literal.ts | 2:22, 6:29, 6:56 |
| src/enum-computed.ts | 2:26, 2:68, 3:54, 5:37 |
| src/guard-family.ts | 11:36, 12:51 |
| src/guard-flow-catch.ts | 2:24, 2:41, 11:107 |
| src/guard-flow.ts | 1:37, 2:37, 11:87, 12:90, 13:80, 14:83, 15:99 |
| src/inline-union-family.ts | 1:38, 1:75, 9:55, 11:52 |
| src/namespace-flow-bad.ts | 1:14 |
| src/namespace-flow-negative.ts | 4:38 |
| src/nullish-record-flow.ts | 8:31, 10:105, 10:126 |
| src/spread-context.ts | 10:26, 11:53 |
| src/tuple-number-index.ts | 2:28, 4:81 |
| src/tuple-open-shapes.ts | 5:27, 6:26, 7:27, 11:66, 12:69, 13:71, 17:88 |

## Mesures locales de recette

Les deux ordres ont été exécutés après l’autorisation écrite spécifique de Bilel, à la suite du refus initial de la revue automatique. **Benchmark non lancé** pour A/B/C/D. Le profil n’est pas vert, les refus Graph n’ont pas été acceptés par écrit et aucune campagne fournisseur n’est autorisée. Les tokens mesurés sont locaux.

`node benchmarks/native/launch-phases.mjs M 15` donne en médiane 183,04 ms pour la version et 530,48 / 629,25 / 502,86 / 520,14 ms pour status, diff, log et ls-files. Git direct prend 283,16 et 354,02 ms sur status et diff. Le surcoût observé de **247,32 et 275,23 ms** dépasse le repère indicatif de 100 ms. Le résidu hors processus varie de 182,78 à 207,77 ms sans attribution causale plus fine.

`node benchmarks/native/mcp-persistent.mjs --rust=M --revision=ec3a0230f2634d92ba9d3c133667c74aefcc6975 --runs=20 --order=<ordre> --context-mode=<portable>/package --context-node=<portable>/node-v24.15.0-win-x64/node.exe --context-agent=codex --out=<reçu>`. Ordres `mana-first` et `context-first`, fichiers dans `measure-0jPPuP`. Les empreintes de Node portable, de l’archive Context Mode 2.2.11 et des 39 entrées de son inventaire ont été revérifiées. Au moment des mesures, seuls les deux scripts de validation en cours de correction différaient de HEAD, sans incidence sur le binaire M ni sur les copies détachées du socle.

Dans les tableaux, M désigne Mana Gate et C Context Mode. Les percentiles portent sur les 20 répétitions après le premier appel. Les coûts cumulés ajoutent au premier appel les relectures guidées, hors répétitions. CPU et pic mémoire des enfants sont inconnus (`null`). Les mesures du serveur ne permettent pas d’établir un total. L’état détaché et les quatre chemins sont retrouvés par les deux serveurs. Le témoin attaché et les variantes de détachement sont testés séparément sur fixture.

| Ordre | Serveur | Démarrage ms | CPU serveur s | Pic serveur Mio |
|---|---|---|---|---|
| M puis C | M | 208.1 | 13.625 | 21.4 |
| M puis C | C | 520.1 | 5.469 | 102 |
| C puis M | C | 484.5 | 5.266 | 101.7 |
| C puis M | M | 213.2 | 13.031 | 21.6 |

| Ordre | Serveur | Scénario | 1er ms | p50 / p95 ms | Tokens 1er / répété | Faits initiaux → guidés | Relectures / ms | Tokens cumulés |
|---|---|---|---|---|---|---|---|---|
| M puis C | M | git status | 401.9 | 383.1 / 442.4 | 142 / 141 | 5 → 5 / 5 | 0 / 0 | 142 |
| M puis C | M | git diff | 408.7 | 347.7 / 444.5 | 305 / 31 | 3 → 3 / 3 | 0 / 0 | 305 |
| M puis C | M | git show --stat | 292.1 | 304.8 / 336.7 | 115 / 36 | 2 → 2 / 2 | 0 / 0 | 115 |
| M puis C | M | git log --oneline | 557.7 | 502.5 / 674.1 | 8968 / 3302 | 443 → 443 / 443 | 0 / 0 | 8968 |
| M puis C | M | rg pub fn | 213.7 | 237 / 429.4 | 1668 / 852 | 87 → 87 / 87 | 0 / 0 | 1668 |
| M puis C | C | git status | 613 | 531.5 / 735.1 | 126 / 126 | 5 → 5 / 5 | 0 / 0 | 126 |
| M puis C | C | git diff | 407.2 | 439 / 583.3 | 292 / 292 | 3 → 3 / 3 | 0 / 0 | 292 |
| M puis C | C | git show --stat | 643.4 | 433.3 / 780.2 | 99 / 99 | 2 → 2 / 2 | 0 / 0 | 99 |
| M puis C | C | git log --oneline | 635.5 | 631.6 / 678.1 | 81 / 81 | 2 → 443 / 443 | 45 / 1079 | 71714 |
| M puis C | C | rg pub fn | 428.5 | 440.8 / 463.4 | 800 / 822 | 6 → 80 / 87 | 9 / 395.8 | 39925 |
| C puis M | C | git status | 604.1 | 534.7 / 560.7 | 126 / 126 | 5 → 5 / 5 | 0 / 0 | 126 |
| C puis M | C | git diff | 480.4 | 486.8 / 515.9 | 292 / 292 | 3 → 3 / 3 | 0 / 0 | 292 |
| C puis M | C | git show --stat | 411.6 | 439.7 / 462.7 | 99 / 99 | 2 → 2 / 2 | 0 / 0 | 99 |
| C puis M | C | git log --oneline | 570 | 610.3 / 726.1 | 81 / 81 | 2 → 443 / 443 | 45 / 1035.5 | 71714 |
| C puis M | C | rg pub fn | 422.1 | 474.6 / 598.6 | 825 / 788 | 8 → 84 / 87 | 8 / 307.2 | 38736 |
| C puis M | M | git status | 382.4 | 348.6 / 362.8 | 141 / 141 | 5 → 5 / 5 | 0 / 0 | 141 |
| C puis M | M | git diff | 405.1 | 384 / 461 | 307 / 33 | 3 → 3 / 3 | 0 / 0 | 307 |
| C puis M | M | git show --stat | 298.4 | 296.5 / 327 | 115 / 35 | 2 → 2 / 2 | 0 / 0 | 115 |
| C puis M | M | git log --oneline | 464.5 | 517.4 / 546 | 8969 / 3303 | 443 → 443 / 443 | 0 / 0 | 8969 |
| C puis M | M | rg pub fn | 218.4 | 215.5 / 247.2 | 1660 / 850 | 87 → 87 / 87 | 0 / 0 | 1660 |

**Récupération du texte exact**. Ce parcours repart du premier appel et traite séparément le contenu des lignes et leur provenance.

| Ordre | Serveur | Lignes initiales → guidées | Fichiers représentés | Appels ajoutés | ms ajoutées | Tokens ajoutés | Tokens cumulés |
|---|---|---|---|---|---|---|---|
| M puis C | M | 0 → 481 / 481 | 87 / 87 | 5 | 61.4 | 11977 | 13645 |
| M puis C | C | 29 → 378 / 481 | 81 / 87 | 9 | 392.7 | 42672 | 43472 |
| C puis M | C | 29 → 350 / 481 | 83 / 87 | 9 | 326.2 | 42572 | 43397 |
| C puis M | M | 0 → 481 / 481 | 87 / 87 | 5 | 66.1 | 11977 | 13637 |

Le premier appel Mana livre l’inventaire de 87 fichiers, sans texte intégral de ligne. Cinq recherches littérales par lots de 20 fichiers au plus retrouvent 481/481 lignes avec leur provenance, empreinte commune `00a4b036daa3d425c857f4f16be630cfab7d7141cfc7a692910e1759cef56e42`. La reprise hors ligne des anciens journaux `EG7UTMGY` et `RYEFFNFV` confirme 0/481 après conversion des séparateurs et 481/481 avec les motifs d’origine (`offline-klYwdn`). La récupération de Context Mode reste partielle. Le banc connaît les fichiers attendus. Ces scores guidés ne démontrent pas la réussite autonome d’un agent.

**Réserve produit ouverte — recherche littérale.** Pour reproduire, exécuter `node benchmarks/native/mcp-persistent-contract.mjs M`. Sur les lignes Windows de la fixture, demander à `mana_result_grep` le même identifiant et le motif `native/src\lot B\café.rs:` donne deux lignes. Avec `native/src/lot B/café.rs:`, le même agent n’en reçoit aucune. Seul le banc conserve maintenant la forme observée. Le moteur reste littéral.

## Paquet et installation

Le profil a fabriqué le dossier natif `V/native-package` depuis M, sans compilation séparée. 58 018 839 octets, 44 entrées contrôlées plus le manifeste, 43 ressources, 25 licences et sept notices. Licence et provenance de bpe-openai présentes. Aucun marqueur `.mana-hybrid` ni `dist/`. SHA-256 du manifeste `1041ed1b49969cbbafb44e1d8e172fb163bc5727c4a4c408323f99b1861f3ff3`, de l’inventaire `3905fe95baf44434c37f3a9d4e8885ded3fe3639264eba074ba4eda06e7d0526`. Le binaire conditionné a la même empreinte que M.

Le smoke sans Node ni Python donne 9/9. `node ../check-package.cjs <dossier> M` confirme les tailles, SHA-256, 14/14 contrôles CLI et zéro occurrence UTF-8 ou UTF-16LE des chemins locaux recherchés, y compris profil, checkout, Cargo, rustup, Zig, target et temporaires (`package-uNgiv6`, 4 634 ms). Cette conclusion concerne la release. L’archive hybride distincte `mana-alpha-win32-x64.tar.gz` (61 647 300 octets, SHA-256 `81ce2fc76be03cd054ddbe6e216bd84214e680f4ed02fc5843a9c67ad9d48a0c`) a été extraite et contrôlée par le profil. Aucune publication d’archive.

`node benchmarks/native/self-install-contract.mjs <dossier>/mana.exe` réussit en 8 879 ms. La fixture `install-Cz3iq0/self-install-m9tyaS` contient les paquets 1 et 2, la copie altérée et le magasin d’essai. Le contrat installe dans son propre `root`, vérifie trois refus, met à jour l’exécutable en cours, redémarre, contrôle l’état inchangé, restaure, puis vérifie le refus de désinstallation sans accord et désinstalle ce seul `root`. Aucune installation réelle.

## Conservation et clôture

Session Codex du 12 décembre. Le dépôt canonique conserve les trois changements locaux préexistants dans `AGENTS.md`, `docs/validation-locale.md` et `scripts/publish-private.mjs`. Les 22 entrées de worktree, dont 16 signalées prunable, sont conservées. À la reprise, cinq processus Node et aucun Cargo, rustc ou Mana actif. Les compilations Cargo ont été séquencées dans le target partagé. Aucun verrou existant supprimé manuellement, aucun processus tué. La demande temporaire de maintien en activité du profil a été libérée en sortie.

C: disposait de **30 908 887 040 octets** à la reprise, 30 489 255 936 avant V, 26 413 355 008 en fin de profil et **26 050 887 680** au relevé de fin de recette, soit 24,26 Gio. Alerte sous 30 Gio, aucune compilation release sous 25 Gio. Les captures intermédiaires de la session précédente restent dans leurs sous-dossiers avec leurs propres relevés. Les tailles ci-dessous sont logiques, sans suivi de jonction. Les sous-dossiers et liens physiques empêchent leur addition. Aucune erreur d’accès relevée par `inventoryEnd-BybNUM/size.json`.

| Emplacement | Octets | Conservation |
|---|---:|---|
| `.tmp-dist/w12` | 3 900 030 473 | Worktree repris, reçus, preuves et journal |
| dont `work/.mana-validation` | 237 813 850 | Profil V |
| dont `work/.tmp-dist/local-validation` | 2 089 305 309 | Fixtures isolées et politique |
| `.tmp-dist/rust-local` | 27 994 569 160 | Chaîne et caches réutilisés |
| `node_modules` | 110 068 515 | Jonction réutilisée |
| `~/.m2/repository` | 834 913 327 | Cache Maven conservé |
| `.tmp-dist/qualif-11dec` | 3 190 288 148 | Ancien socle, preuves Graph, outils portables |
| `.tmp-dist/r6-qualif-98fd5c3` | 4 705 286 634 | Ancien binaire et reçus |
| `.mana-validation` canonique | 11 311 438 474 | Corpus et validations antérieures |
| `C:\tmp` | 32 019 286 192 | Conservé |

La répétition R3 de `ec3a023` est conservée à son SHA, sans relance métier. Les 25 attentes de `extras/dry-run.json` sont vraies, référence de contrôle `4ee8f6f9c11f290713855dff7ba46a19a1b9e1da`, empreinte du reçu `933af057554b8ef9a0676b552a2c96c8fa4c6af0fee9b05f5464292d0ce6c1c2`, zéro appel fournisseur. Aucun magasin personnel migré, aucune activation réelle, aucun changement durable à Windows. Actions vérifié désactivé et aucun YAML exécutable. Sources et rapport uniquement sur la branche de développement, sans push forcé.

**Intervention réservée à Bilel.** Mettre à disposition un compte de recette déjà autorisé à créer les liens symboliques de fichiers, ou décider explicitement de ce droit. Integration échoue sur le lien de projet, Checkpoint sur celui de Git et le test Maven de lien de fichier reste ignoré. Une nouvelle release complète nécessite aussi un volume disposant d’au moins 25 Gio libres. Aucune suppression demandée ni réalisée dans les espaces persistants. La revue indépendante du diff et du rapport reste nécessaire.

## Durées des contrôles complémentaires

| Complément | Durée ms | Sortie |
|---|---|---|
| unicode-old | 4594 | 0 |
| unicode | 4936 | 0 |
| tokens | 128528 | 0 |
| windows-streams-contract | 25115 | 0 |
| windows-search-paths | 10764 | 0 |
| mcp-persistent-contract | 4795 | 0 |
| closure | 87355 | 0 |
| skills | 1126 | 0 |
| annotated | 37682 | 0 |
| tuning | 24748 | 0 |
| inventory | 302395 | 0 |
| launch | 47306 | 0 |
| mana-first | 112544 | 0 |
| context-first | 108199 | 0 |
| diff-rules | 345 | 0 |
| diff-composite | 262 | 0 |

## Reçu complet du profil release initial

Chaque nom désigne son journal dans V. La colonne état conserve les échecs du processus et distingue les scénarios bloqués. PASS pour une commande de construction indique une sortie 0 et les vérifications du producteur. Les réserves détaillées plus haut restent applicables.

| Étape | État | ms | Compteurs ou observation |
|---|---|---:|---|
| validation-contracts | PASS | 8232 | 4/4 |
| filter-source | PASS | 558 | code 0 |
| context-source | PASS | 887 | code 0 |
| ts-freeze | PASS | 1034 | code 0 |
| typecheck | PASS | 6125 | code 0 |
| typescript | PASS | 5523 | code 0 |
| token-index | PASS | 793 | code 0 |
| p3-contracts | PASS | 7091 | 43/43 |
| test-compile | PASS | 6341 | code 0 |
| test-tokenizer | PASS | 750 | code 0 |
| unit | PASS exécutés | 120516 | 211 réussis, 1 ignoré |
| fixtures | PASS | 1588 | 29 fixtures |
| native-policy | PASS | 299 | code 0 |
| rust-version | PASS | 452 | code 0 |
| cargo-fmt | PASS | 3115 | code 0 |
| rust-build | PASS | 17244 | code 0 |
| rust-tests | PASS exécutés | 50154 | 125 bibliothèque, 4 lanceur, 1 ignoré |
| filter-token-redaction | PASS | 15824 | 4 flux |
| developer-reducers | PASS | 572 | 17 cas |
| maven-liquibase | PASS | 15708 | TS et rendu natif 14/14, flux brut 0/14 |
| child-lifecycle | PASS | 17421 | 4 preuves |
| pipeline-streams | PASS | 39435 | 5 + 6 comparaisons |
| l8-storage-v2-probe | PASS | 1609 | code 0 |
| l8-storage-v2-copy-contract | PASS | 3882 | code 0 |
| profile-native-contract | PASS | 3165 | 4 contrôles |
| cli-usage-parity | PASS | 12817 | 143 cas, 0 écart |
| doctor-native-contract | PASS | 6412 | 5 commandes, 0 écart |
| fixture-home-normalization-contract | PASS | 277 | 10 contrôles, 0 écart |
| mcp-maven-shim-contract | PASS | 1509 | 8 contrôles, 0 écart |
| graph-ast-parity | PASS | 15887 | 3 fichiers, 0 écart |
| native-developer-renderer-contract | PASS | 8056 | 5 cas, 0 écart |
| hook-parity | PASS | 105510 | 60 cas |
| file-lock-parity | PASS | 62689 | 8 concurrents, 320 + 620 incréments |
| js-json-parity | PASS | 3640 | 22031 cas, 0 écart |
| v8-json-parity | PASS | 1269 | 20000 cas, 0 écart |
| graph-impact-result-contract | PASS | 316 | 13 cas, 0 écart |
| graph-impact-scope-contract | PASS | 106805 | 10 positions, 0 écart |
| graph-impact-composite-contract | PASS | 282718 | 47/57, 44 obligations |
| graph-impact-batch-boundary-contract | PASS | 20035 | 10 contrôles, 0 écart |
| graph-impact-rules-contract | PASS | 7382001 | 1 894/1 956, 370/370 obligations |
| zod-mission-parity | PASS | 1236 | 4975 cas, 0 écart |
| session-state-parity | PASS | 500830 | 1200 comparaisons, 0 écart |
| retention-parity | PASS | 22403 | 60 magasins, 0 écart |
| security-parity | PASS | 1551 | 20 067 cas |
| generic-parity | PASS | 3034 | 429 cas, 0 écart |
| developer-tool-parity | PASS | 12960 | 3000 cas, 0 écart |
| hook-replace-parity | PASS | 16742 | 18 cas, 0 écart |
| pipeline-parity | PASS | 670 | 10000 cas, 0 écart |
| coverage-parity | PASS | 46631 | 80 cas, 0 écart |
| native-only-refusal-contract | PASS | 3240 | 13 cas |
| observe-error-parity | PASS | 116677 | 200 cas, 0 écart |
| metrics-parity | PASS | 62885 | 120 cas, 0 écart |
| integration-parity | NON EXÉCUTÉ | 7882 | code 1, EPERM ligne 55 |
| activation-native-contract | PASS | 66905 | 50 contrôles, 0 écart |
| learn-contract | PASS | 8199 | 8 échantillons |
| context-find-sessions-contract | PASS | 1790 | code 0 |
| memory-contract | PASS | 5273 | code 0 |
| skills-compose-contract | PASS | 8180 | 18 cas |
| skills-closure | PASS | 32449 | 36 compositions, 13 faits sur 13 |
| repeats-contract | PASS | 10214 | 2 résultats |
| repeats-reuse-mcp-contract | PASS | 10699 | 18 contrôles |
| value-report-contract | PASS | 5563 | 5 commandes, 41 entrées |
| delivery-digest-contract | PASS | 6749 | code 0 |
| graph-default-backend-contract | PASS | 11739 | 7 contrôles |
| hard-delivery-quality-regression | PASS | 25130 | 8 scénarios, 0 problème |
| hard-delivery-quality-qualification | PASS | 26718 | 8 scénarios, 0 problème |
| session-hook-parity | PASS | 114577 | 224 cas, 0 écart |
| catalog-parity | PASS | 62024 | 99 cas, 0 écart |
| skills-parity | PASS | 157845 | 201 cas, 0 écart |
| bridge-parity | PASS | 126267 | 185 cas, 0 écart |
| graph-workspace-parity | PASS | 21920 | 14 cas, 0 écart |
| checkpoint-parity | NON EXÉCUTÉ | 358 | code 1, EPERM ligne 41 |
| mcp-parity | PASS | 11650 | 155 requêtes, 0 écart |
| mcp-context-parity | PASS | 12187 | 52 cas, 4 profils sans Node |
| retrieval-parity | PASS | 252521 | 400 commandes, 0 écart |
| win-shim-parity | PASS | 1287 | 9177 contrôles, 0 écart |
| span-dedup-parity | PASS | 578 | 2005 cas, 0 écart |
| signals-parity | PASS | 3724 | 529 cas, 0 écart |
| codec-parity | PASS | 2598 | 1274 documents, 0 écart |
| raw-delta-parity | PASS | 5190 | 402 paires, 0 écart |
| novelty-parity | PASS | 25450 | 6 632 séries, 16 bascules deflate, 12 aperçus |
| engine-cost-parity | PASS | 13878 | 20000 comparaisons, 0 écart |
| pack-parity | PASS | 1107 | 400 packs, 0 écart |
| span-contract-parity | PASS | 10533 | 500 cas, 0 écart |
| delivery-parity | PASS | 17689 | 600 cas, 0 écart |
| deliver-parity | PASS | 29193 | 605 livraisons, 0 écart |
| command-route-parity | PASS | 853 | 6957 cas, 0 écart |
| session-resolve-parity | PASS | 2121 | 224 contrôles, 0 écart |
| run-parity | PASS fonctionnel, FAIL strict | 210761 | 131 étapes, 43 écarts stricts, 0 résiduel |
| output-encoding-contract | FAIL | 141 | code 1, module absent, reprise séparée |
| status-short-parity | PASS | 15259 | 10 cas |
| hot-path-profile | PASS | 90267 | 15 passages |
| hook-windows | PASS | 9009 | code 0 |
| proofs | PASS | 9447 | 6 reprises, frontière 64 Mio |
| explore | PASS | 14035 | code 0 |
| packlist | PASS | 6239 | code 0 |
| package | PASS | 62898 | alpha extraite, contrôles Windows |
| native-package | PASS | 2881 | 9/9 smokes |

Espace libre relevé avant les compilations, en octets, minimum des volumes contrôlés pour chaque étape.

| Compilation | Octets |
|---|---:|
| typecheck | 30489128960 |
| typescript | 30487695360 |
| test-compile | 30487408640 |
| rust-build | 30449631232 |
| rust-tests | 30360473600 |
| l8-storage-v2-probe | 30259855360 |
| process_tree.rs | 30279761920 |
| capture_streams.rs | 26876559360 |

**Statut final — pré-qualification partielle.** Profil complet ouvert sur les liens de fichiers Windows et la revalidation consolidée après correction du banc. Relecture indépendante en attente.
