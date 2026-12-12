# Mana Gate · Contrôles préalables Windows du 12 décembre 2026

**Clôture bloquée.** Les quatre créations de liens de fichiers ont échoué et C: dispose de moins de 25 Gio. La campagne consolidée sur `f32786d` reste **NON EXÉCUTÉE**. Aucune compilation, aucun lancement de profil, aucune réutilisation par le validateur et aucune nouvelle mesure de performance pendant ce contrôle.

La source retenue est `f32786d86027afecd8cfff9d968bdac210189f5b`, arbre `745c53535434431b11f970839d4cbd3c6037968d`. Le commit `c5f45aa39a74e3de9dd042e3ded33f25e56cf513` ajoute uniquement le [rapport initial](CORRECTIONS_WINDOWS_FINAL.md). La sonde a utilisé ce worktree propre et le même code de validation que la source retenue. Aucun changement fonctionnel.

## Verdicts sur les preuves disponibles

Ces conclusions restent des pré-qualifications jusqu’à relecture indépendante du diff et du rapport.

| Lot | Verdict | Preuve et portée |
|---|---|---|
| R0 | **FAIL historique, consolidation ouverte** | Profil release sur `e45f3ad` en échec, 95/98. Deux EPERM et une référence de script erronée. Correction vérifiée isolément sur `f32786d`, 4/4 tests du validateur et 48 vérifications de flux plus 3 cas cmd avec le binaire épinglé. |
| R6 | **Ouvert** | Integration et Checkpoint interrompus. Contrôle Maven du lien vers un rapport externe ignoré. Aucun de ces trois scénarios n’est qualifié. |
| R2 | **PASS sur le périmètre convenu** | 36/36 budgets de réponse complète, 10/10 sections, 13/13 faits, 2 138/7 341 tokens (29,12 %). Les anciens corpus restent hors de ce verdict. |
| Graph R2b | **PASS fonctionnel, 62 GAP** | 2 040 positions dont 84 refus communs, 1 894 réponses identiques sur 1 956, 62 refus supplémentaires, 370/370 obligations. 24 gains et un gain composite, zéro perte ou divergence. Aucune acceptation implicite des refus. |

## Liens de fichiers

Le 12 décembre à 19 h 06 UTC, le lanceur local de la recette a appelé `localEnvironment(root, work, true)` dans le même worktree, avec des temporaires neufs sous `.tmp-dist/local-validation/links-08Xxiz` sur C: (NTFS). Les enfants Node ordinaires et `node --test` ont utilisé Node v22.21.1, SHA-256 `471961cb355311c9a9dd8ba417eca8269ead32a2231653084112554cda52e8b3`, identique à celui du profil antérieur. Les quatre écritures témoins ont réussi. Les quatre appels à `symlink` ont renvoyé **EPERM, -4048**. Le code 0 de la sonde indique que la collecte s’est terminée.

| Contrat | Fichier source → lien demandé | Exécution métier dans les journaux antérieurs |
|---|---|---|
| Integration | `AGENTS.md` → `GEMINI.md` | **NON EXÉCUTÉ** pour le scénario lié. Arrêt dans `s2` à la ligne 55, série de 30 incomplète. |
| Checkpoint | `git.exe` → `no-node/git.exe` | **NON EXÉCUTÉ**. Arrêt ligne 41 avant les 40 scénarios. |
| Checkpoint | `a.txt` → `link.txt` | **NON EXÉCUTÉ**. Ligne 91 non atteinte dans la campagne. Sonde distincte effectuée ici. |
| Maven | `outside.xml` → `target/surefire-reports/TEST-link.xml` | **NON EXÉCUTÉ**. `unit.log` ligne 173, test 29 marqué `# SKIP`. 211 réussites sur 212. Le contrôle distinct de répertoire ne couvre pas ce cas. |

- **Processus** — Dans les deux contextes, `whoami` indique l’intégrité moyenne (`S-1-16-8192`), le groupe Administrateurs utilisé pour les refus uniquement et l’absence de `SeCreateSymbolicLinkPrivilege` dans la liste des privilèges du jeton.
- **Compte** — L’attribution permanente du droit au compte ou à ses groupes n’a pas été établie. Le jeton observé ne suffit pas à la déduire.
- **Politique** — La valeur `AllowDevelopmentWithoutDevLicense` est introuvable sous `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock` et `HKLM\SOFTWARE\Policies\Microsoft\Windows\Appx`. Ces deux lectures ne permettent pas d’attribuer l’échec à une stratégie précise. Aucune élévation, modification de droit, activation de mode développeur ou substitution de lien.

## Paquet de référence et traçabilité

Le seul produit vérifié ici provient du profil sur `e45f3ad11cadb24a0313ab873b3e4615424b5ee6`. Seuls `scripts/validate.mjs` et `scripts/validation-evidence.test.mjs` changent ensuite jusqu’à `f32786d`. **Aucun paquet issu d’une campagne finale sur ce dernier SHA.**

Relecture sans exécution du produit, 526/526 empreintes conformes à `preuves-finales.json`. Le reçu `work/.mana-validation/2026-12-12T15-23-41.433Z-22448/report.json` conserve le statut `failed` et le SHA-256 `d2ce204994a4710733a0629581f3bf58411ec26a52b8177bc6954db8e9b996bd`.

| Objet contrôlé à nouveau | SHA-256 |
|---|---|
| `bin/mana.exe` et `native-package/mana.exe`, 57 357 312 octets chacun | `3c9ad9e5590c9b57bf62da39db9bca42c2a157456e8fa17549014a765a261a5b` |
| `native-package/MANIFEST.json`, tailles et empreintes des 44 entrées conformes | `1041ed1b49969cbbafb44e1d8e172fb163bc5727c4a4c408323f99b1861f3ff3` |
| Inventaire du dossier natif, manifeste compris, 45 fichiers, 58 018 839 octets | `3905fe95baf44434c37f3a9d4e8885ded3fe3639264eba074ba4eda06e7d0526` |

Les reçus d’origine indiquent 9/9 au smoke sans Node ni Python, 14/14 contrôles CLI, zéro occurrence des chemins recherchés en UTF-8 et UTF-16LE, 25 licences et sept notices avec provenance bpe-openai. Installation, mise à jour, retour arrière et désinstallation vérifiés sur fixture. Les exécutables, les journaux et les preuves détaillées restent locaux.

## Espace et proposition sans intervention

C: avait 25 947 971 584 octets libres au premier relevé. La sonde a relevé 25 934 344 192 octets à sa sortie. À 19 h 08 UTC, l’audit a relevé **25 926 877 184 octets (24,15 Gio)**, soit **916 668 416 octets manquants** pour atteindre 26 843 545 600 octets. L’espace varie et doit être revérifié avant chaque compilation release.

Proposition soumise à accord ciblé, sans suppression ni déplacement. Dans le dépôt canonique, sous `.tmp-dist/rust-local/target/debug/incremental/`, les neuf répertoires suivants contiennent des objets Rust, des données incrémentales et des fichiers de verrouillage. Les six fichiers `.rmeta` à liens physiques multiples sont exclus du gain.

| Sous-répertoire exact | Dernière écriture UTC | Octets à lien unique |
|---|---|---:|
| `mana_core-0bm99re375nbh` | 10 déc. | 230 327 378 |
| `mana_core-0hrpj4m8y5s1j` | 9 déc. | 224 114 683 |
| `mana_core-2vd6rfakqnt3m` | 9 déc. | 223 869 363 |
| `mana_core-2bmgzpgkwthkk` | 7 déc. | 158 093 340 |
| `mana_core-3sl6agh2f6inq` | 7 déc. | 158 014 814 |
| `mana_core-28wcoevqpdwxy` | 7 déc. | 155 031 970 |
| `mana_core-27p2dr79u53up` | 10 déc. | 146 413 391 |
| `mana_core-0g0b1gsjnkvng` | 10 déc. | 145 785 683 |
| `mana_core-0k1jsaw0fqfh1` | 7 déc. | 79 046 468 |

Gain logique potentiel de **1 520 697 090 octets (1,42 Gio)**, soit environ 25,56 Gio libres au relevé de l’audit. Le gain physique et la marge pendant le profil restent incertains. Une reconstruction debug peut reprendre cet espace et ralentir les prochains builds. Aucune sauvegarde indépendante de ces sorties n’est attestée. Avant toute intervention, vérifier les utilisateurs du cache partagé et la sauvegarde des travaux locaux. Si nécessaire, conserver une copie vérifiée hors volume. Les objets incrémentaux se régénèrent par compilation.

- Aucun fichier suivi dans ce périmètre. Les 22 worktrees sont conservés. Le dépôt canonique contient des modifications locales dans `AGENTS.md`, `docs/validation-locale.md` et `scripts/publish-private.mjs`. 30 commits des branches locales sont absents des références de suivi distantes observées, dont `db71d03` et `ab81aa3`. Aucun stash listé. Les travaux, sauvegardes, magasins, reçus et dépendances restent hors proposition.
- Aucun Cargo, rustc, rust-analyzer, Zig, Java ni Mana détecté lors du contrôle. Cinq processus Node actifs sans référence explicite au cache ou au validateur dans leurs commandes. Aucun `active.lock` du validateur. Ce relevé ponctuel ne garantit pas l’absence de handles ouverts. Aucun processus arrêté.
- Preuves locales de ce contrôle dans `.tmp-dist/w12/` du dépôt canonique, session de qualification du 12 décembre. `prereq-Rdcyeu/out` a pour SHA-256 `ac71db7ebbefb23da6f947d20fc3292cff992434f5f39d671bb436a5c743efbd` et `audit-u4PIi4/evidence.json` a pour SHA-256 `00af6b06679906867d1f8428bde6b9c13206f49a4f3af96ab5e8bf7dbe5328e4`. Conserver ces reçus, les sondes locales et leurs témoins pour la relecture.

## Réserves et reprise

La recherche reste littérale. Sur la fixture MCP, `native/src\lot B\café.rs:` donne deux lignes, `native/src/lot B/café.rs:` zéro. Sur `ec3a023`, dans les deux ordres, cinq recherches guidées ont retrouvé 481/481 lignes et 87/87 fichiers après un inventaire initial sans ligne complète. Les surcoûts CLI médians étaient de +247,32 ms pour status et +275,23 ms pour diff (repère indicatif de 100 ms). Les démarrages MCP à froid mesurés étaient de 208,1 et 213,2 ms pour Mana Gate, 520,1 et 484,5 ms pour Context Mode, dont la récupération restait partielle (378 et 350 lignes). **Benchmark non lancé** pour A/B/C/D. Aucune nouvelle mesure, aucun appel fournisseur.

La reprise exige les quatre créations effectives dans le processus de recette et au moins 25 Gio libres. Lancer alors le profil release du validateur corrigé sur un arbre propre à `f32786d`, avec de nouveaux reçus. Vérifier la fin des deux séries de parité et l’exécution des assertions Maven sans `SKIP`. Les preuves historiques gardent leurs SHA et le validateur conserve tous ses contrôles.
