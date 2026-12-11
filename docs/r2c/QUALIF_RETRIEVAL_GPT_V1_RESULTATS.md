# R2b — Qualification indépendante du retrieval : résultats GPT v1, première mesure

Première et seule mesure de ce lot, le 11 décembre 2026. **Aucun changement de moteur, de
questions ni de réponses attendues.** Les éventuels correctifs seront décidés après lecture.

## Références

| Élément | Valeur |
|---|---|
| Moteur | `ec3a0230f2634d92ba9d3c133667c74aefcc6975` (inchangé) |
| Binaire | Linux, build vérifié de `ec3a023`, sha256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` (même binaire que la référence du différentiel Graph) |
| Corpus | `benchmarks/retrieval/qualification-gpt-v1.json`, sha256 `565d44e3…0473c29`, commit GPT `5af7f09` |
| Adaptateur | `benchmarks/retrieval-qualification-gpt.mjs`, commit `cc1bbae`, sha256 `bc269954…a37cf2` |
| Branche | `claude/r2b-retrieval-qualif-gpt-v1`, partie de `5af7f09` |
| Plateforme | Linux, zéro fournisseur, zéro appel Codex |
| Reçus | `docs/r2c/evidence/retrieval-gpt-v1-run1/` (rapport complet, transcriptions de chaque appel, préflight, autotest, `MANIFEST.sha256`) |

Les temps ne sont pas significatifs : le binaire de développement compile `mana-core` sans
optimisation. Ils figurent dans le rapport JSON mais ne sont pas commentés.

## 1. Préflight du corpus

`node benchmarks/verify-retrieval-qualification-gpt.mjs benchmarks/retrieval/qualification-gpt-v1.json .` : **PASS**.
- Empreinte du corpus conforme ; 24 questions (18 sur une source désignée, 6 entre sessions ; 12 FR, 12 EN) ; 54 éléments obligatoires.
- Les 4 blobs Git sont conformes au commit `ec3a023` :

| Source | Fichier | Blob | sha256 | Octets |
|---|---|---|---|---:|
| adoption | `docs/adoption-claude-codex.md` | `4d859cb` | `2ddca173…4929dd` | 6 268 |
| security | `docs/security.md` | `e6134b2` | `e787f7d7…f70c24` | 1 613 |
| calibration | `docs/r2c/BENCH_AGENT_R3_ETALONNAGE.md` | `4775b2c` | `61dcb93f…bdbb65` | 4 084 |
| package | `scripts/package-native.mjs` | `b14e595` | `decbf774…6e12` | 7 432 |

- Les 54 éléments sont présents dans les octets des sources. Deux apparaissent sur deux lignes
  (`gptq13` « une session chacun », lignes 36 et 65 ; `gptq16` « MANIFEST.json », lignes 12 et 72).
  La localisation accepte l'une ou l'autre.
- Aucune source ni requête commune avec `annotated-v1` ou `tuning-v1`.

## 2. Adaptateur sans corrigé

- **Phase de lecture aveugle :** chaque question est lue avec une vue figée restreinte à `id`,
  `source` (libellé ou `*`), `language`, `query`, `terms`. `required`, `expect` et
  `evidenceSection` ne sont ouverts qu'après l'écriture de toutes les transcriptions.
- **Premier appel :** identique à `benchmarks/retrieval-eval.mjs`.
- **Plan de relecture figé :** il s'applique toujours, sans dépendre de la complétude.
  - Modes de recherche : les deux premiers hits valides, dans l'ordre, plage annoncée ±1 ligne,
    plafond 40 lignes, coupe signalée.
  - Grep : un `result around <id> <premier terme figé> 2`.
- **Cibles des relectures :**
  - entre sessions, uniquement l'identifiant et la session retournés par le hit ;
  - pour une source désignée, l'identifiant initial connu ;
  - jamais l'identifiant du corrigé.
- **Verdicts :** `technical-failure` (code non nul ou JSON de réponse invalide), `incomplete`,
  `complete`. Les relectures en échec sont conservées avec leur propre verdict et n'apportent
  rien. La complétude exige chaque élément dans un texte affiché venant de la preuve attendue.
  Un coût de tokens incomplet vaut `null`, jamais 0.
- **Autotest synthétique** (`benchmarks/retrieval-qualification-gpt-selftest.mjs`) : 14 cas, avant la
  mesure, sans moteur ni donnée du holdout.
  - Garanties du plan : vue aveugle, aucun accès au corrigé (piège), plan indépendant du corrigé.
  - Erreurs techniques : code non nul (même avec le fait dans la sortie), JSON invalide, relecture en échec.
  - Contenu et preuve : réponse complète après relecture, mauvaise preuve, fait absent.
  - Cibles : recherche vide, hit entre sessions sans identifiant.
  - Bornes : grep `around`, coupe à 40 lignes, coût incomplet.

## 3. Résultats par mode

Complétude = tous les éléments obligatoires retrouvés, avec la bonne provenance.

| Mode | Questions | Échecs techniques | Localisées | Complètes au 1er appel | Complètes après relecture | Éléments | Appels | Tokens 1er → cumul |
|---|---:|---:|---:|---:|---:|---|---:|---|
| line | 18 | 0 | 16 | 5 | 9 | 31/42 | 50 | 8 032 → 9 936 |
| passage | 18 | 0 | 17 | 15 | 15 | 38/42 | 54 | 16 207 → 20 364 |
| hybrid | 18 | 0 | 17 | 15 | 15 | 38/42 | 54 | 16 179 → 20 474 |
| grep | 18 | 0 | 18 | 17 | 17 | 41/42 | 36 | 2 430 → 3 976 |
| find (session) | 6 | 0 | 0 | 0 | 0 | 0/12 | 6 | 108 → 108 |
| find --sessions | 6 | 0 | 0 | 0 | 0 | 0/12 | 18 | 4 397 → 5 308 |
| find --sessions --here | 6 | 0 | 0 | 0 | 0 | 0/12 | 18 | 4 409 → 5 320 |

### Par mode et langue de la question

| Mode | Langue | Questions | Localisées | Complètes 1er → après | Éléments | Tokens cumulés |
|---|---|---:|---:|---|---|---:|
| line | fr | 9 | 9 | 2 → 4 | 18/23 | 5 372 |
| passage | fr | 9 | 8 | 6 → 6 | 19/23 | 11 808 |
| hybrid | fr | 9 | 8 | 6 → 6 | 19/23 | 11 688 |
| grep | fr | 9 | 9 | 8 → 8 | 22/23 | 2 333 |
| line | en | 9 | 7 | 3 → 5 | 13/19 | 4 564 |
| passage | en | 9 | 9 | 9 → 9 | 19/19 | 8 556 |
| hybrid | en | 9 | 9 | 9 → 9 | 19/19 | 8 786 |
| grep | en | 9 | 9 | 9 → 9 | 19/19 | 1 643 |
| find (session) | en | 3 | 0 | 0 → 0 | 0/6 | 54 |
| find --sessions | en | 3 | 0 | 0 → 0 | 0/6 | 2 672 |
| find --sessions --here | en | 3 | 0 | 0 → 0 | 0/6 | 2 678 |
| find (session) | fr | 3 | 0 | 0 → 0 | 0/6 | 54 |
| find --sessions | fr | 3 | 0 | 0 → 0 | 0/6 | 2 636 |
| find --sessions --here | fr | 3 | 0 | 0 → 0 | 0/6 | 2 642 |

Contrôles techniques : 0 échec technique au premier appel, 0 relecture en échec, 0 plage coupée,
coût complet sur 236 textes délivrés (`internal token-count`). 7 relectures non faites faute de
hit : les 6 `find (session)` et `gptq14` en mode ligne.

## 4. Limites constatées

1. **Recherche entre sessions : 0/6 dans les trois modes `find`.**
   - Aucune réponse n'est localisée dans la bonne preuve.
   - Les premiers hits sont dominés par des mots vides marqués comme termes (`[a]`, `[la]`,
     `[que]`, `[run]`, `[sans]`) et viennent surtout de `package` et `calibration`, quelle que
     soit la preuve attendue.
   - `--sessions` et `--sessions --here` donnent les mêmes hits ici, puisque les quatre sessions
     sont du même projet. Cette égalité ne prouve pas l'isolation d'un autre projet.
   - C'est la limite principale de cette mesure.
2. **Témoin négatif `find (session)` :** 6/6 réponses vides. La session de recherche est vide,
   c'est donc le comportement attendu et non une régression.
3. **Mode ligne : 9/18 seulement.**
   - Les extraits d'une ligne coupent les éléments longs ou voisins, et la relecture ±1 ligne ne
     suffit pas toujours (`gptq01`, `02`, `05`, `06`, `11`, `14`, `15`, `16`, `17`).
   - `gptq02` (requête anglaise sur un texte français) n'est pas localisé ; `gptq14` ne renvoie aucun hit.
4. **Passages et hybride : 15/18, identiques.**
   - Questions incomplètes : `gptq01`, `gptq05` et `gptq17`. Pour `gptq17`, la bonne zone de
     `package-native.mjs` n'est pas localisée.
   - Les deux modes coûtent environ deux fois le mode ligne (20 364 et 20 474 tokens cumulés,
     contre 9 936).
5. **Grep : 17/18 au coût le plus bas (3 976 tokens cumulés).** Ce bras est **assisté par les
   termes figés** de l'annotateur : il ne mesure pas la capacité d'un agent à formuler sa requête
   et n'est pas directement comparable aux modes de recherche. Il manque seulement « jamais les
   transcriptions du client » (`gptq05`).
6. **Langue :** pour les questions sur une source désignée, les questions anglaises sont mieux
   servies en passages, hybride et grep (19/19 éléments) que les françaises (19/23, 19/23, 22/23).
   Le mode ligne est faible dans les deux langues (13/19 et 18/23). Plusieurs questions
   croisent les langues : requête anglaise sur document français, et inversement.
7. **Périmètre :** ce corpus ne mesure ni les réponses absentes, ni l'isolation interprojets,
   ni un agent réel, ni les sorties volumineuses (voir le protocole).
8. **Relecture :** le plan figé relit même quand le premier appel est déjà complet, car le
   lecteur ne peut pas le savoir sans le corrigé. Le coût cumulé inclut donc ces relectures,
   y compris celles qui n'ajoutent rien.

Aucune note guidée par le corrigé n'est publiée dans ce lot.

## 5. Résultats question par question

Colonnes :
- **Éléments :** retrouvés avec la bonne provenance au premier appel / après relecture.
- **Tokens :** tokens o200k réellement délivrés (stdout et stderr de chaque appel), premier appel puis cumul.
- **Remarques :** les éléments manquants, et ceux trouvés seulement dans une autre preuve.

### gptq01 — fr — adoption

> Dans le diagnostic d'adoption, que distinguent l'installation, la reconnaissance du client et l'utilisation MCP réussie ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 1 / 2 sur 3 | 3 | 643 → 718 | manque : « un appel MCP réussi de ce client a été observé dans ce projet » |
| passage | incomplete | oui | non → non | 2 / 2 sur 3 | 3 | 1075 → 1289 | manque : « un appel MCP réussi de ce client a été observé dans ce projet » |
| hybrid | incomplete | oui | non → non | 2 / 2 sur 3 | 3 | 1086 → 1270 | manque : « un appel MCP réussi de ce client a été observé dans ce projet » |
| grep | complete | oui | oui → oui | 3 / 3 sur 3 | 2 | 71 → 153 |  |

### gptq02 — en — adoption

> How should an active client profile be changed, and what happens when a managed file was edited in the meantime?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 550 → 634 | manque : « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1084 → 1237 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1084 → 1237 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 119 → 161 |  |

### gptq03 — fr — adoption

> Quel mode Claude observe la rentabilité sans modifier la sortie, et quel mécanisme utilise-t-il ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 665 → 858 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1448 → 1763 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1448 → 1763 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 27 → 190 |  |

### gptq04 — en — adoption

> The client reports that this workspace has no Graph index. What is the documented cause and recovery action?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | non → oui | 1 / 2 sur 2 | 3 | 584 → 787 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1202 → 1631 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1202 → 1631 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 212 → 327 |  |

### gptq05 — fr — adoption

> Après le premier appel du client, quelle vérification confirme la lecture du guide et quelles traces sont exclues du rapport ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 2 / 2 sur 3 | 3 | 654 → 753 | manque : « mana adoption report --verify » |
| passage | incomplete | oui | non → non | 2 / 2 sur 3 | 3 | 1077 → 1316 | manque : « mana adoption report --verify » |
| hybrid | incomplete | oui | non → non | 2 / 2 sur 3 | 3 | 1077 → 1316 | manque : « mana adoption report --verify » |
| grep | incomplete | oui | non → non | 2 / 2 sur 3 | 2 | 195 → 315 | manque : « jamais les transcriptions du client » |

### gptq06 — en — security

> Which four command classes does the security model refuse over MCP, and where must refused commands be handled?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 1 / 1 sur 2 | 3 | 531 → 626 | manque : « sends refused commands back to the coding agent's normal shell path » |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 562 → 705 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 562 → 705 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 38 → 113 |  |

### gptq07 — fr — security

> Pourquoi autoriser une commande Maven ne suffit-il pas à isoler un dépôt non fiable, et dans quel environnement l'exécuter ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | non → oui | 1 / 3 sur 3 | 2 | 80 → 155 |  |
| passage | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 634 → 832 |  |
| hybrid | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 597 → 797 |  |
| grep | complete | oui | oui → oui | 3 / 3 sur 3 | 2 | 125 → 200 |  |

### gptq08 — en — security

> How does streaming redaction protect credentials that are split between output chunks?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | non → oui | 2 / 3 sur 3 | 3 | 297 → 381 |  |
| passage | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 323 → 442 |  |
| hybrid | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 323 → 442 |  |
| grep | complete | oui | oui → oui | 3 / 3 sur 3 | 2 | 36 → 93 |  |

### gptq09 — fr — security

> La récupération RAW illimitée est-elle proposée à l'agent par MCP ou réservée à une autre interface ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | non → oui | 1 / 2 sur 2 | 3 | 486 → 555 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 625 → 793 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 625 → 793 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 195 → 236 |  |

### gptq10 — en — security

> Does redaction apply only to command output, or also to persisted arguments containing database credentials?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 248 → 333 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 490 → 609 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 490 → 609 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 17 → 90 |  |

### gptq11 — fr — calibration

> Quels plafonds faut-il définir avant l'étalonnage et que prévoit le protocole pour une session échouée ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 1 / 1 sur 2 | 3 | 620 → 732 | manque : « aucune relance automatique d'une session échouée » |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1205 → 1451 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1204 → 1434 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 85 → 164 |  |

### gptq12 — en — calibration

> Why must the plausible absolute-value fix fail the Spring verifier when reserved stock exceeds on-hand stock?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 484 → 638 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 965 → 1216 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 965 → 1216 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 171 → 232 |  |

### gptq13 — fr — calibration

> Sur quels bras et combien de sessions porte le petit étalonnage proposé, avant la campagne réelle ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 676 → 812 |  |
| passage | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 1202 → 1428 |  |
| hybrid | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 1201 → 1379 |  |
| grep | complete | oui | oui → oui | 3 / 3 sur 3 | 2 | 211 → 353 |  |

### gptq14 — en — calibration

> Where should calibration token measurements come from, and which token categories have to be collected?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 13 → 13 | manque : « dans la télémétrie du client uniquement, jamais estimées » ; « tokens d'entrée, en cache, de sortie et de raisonnement ». relecture non faite : no hit |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 232 → 487 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 232 → 487 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 140 → 234 |  |

### gptq15 — fr — package

> Le script de packaging natif compile-t-il le lanceur et peut-il réutiliser un dossier de sortie déjà présent ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 2 / 2 sur 3 | 2 | 67 → 129 | manque : « The output directory must not exist yet » |
| passage | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 1153 → 1479 |  |
| hybrid | complete | oui | oui → oui | 3 / 3 sur 3 | 3 | 1153 → 1479 |  |
| grep | complete | oui | oui → oui | 3 / 3 sur 3 | 2 | 242 → 287 |  |

### gptq16 — en — package

> What integrity metadata does the native package manifest contain, and does it cover the executable too?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 1 / 1 sur 2 | 3 | 567 → 702 | manque : « size and SHA-256 of every file, launcher included » |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1160 → 1431 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 1160 → 1431 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 53 → 171 |  |

### gptq17 — fr — package

> Quelles protections le smoke test utilise-t-il pour vérifier que le paquet fonctionne sans runtime Node ou Python ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | incomplete | oui | non → non | 1 / 1 sur 2 | 3 | 544 → 660 | manque : « or Python, and a deliberately invalid Node preload as an additional guard » |
| passage | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 1198 → 1457 | manque : « restricted PATH, no discoverable Node » ; « or Python, and a deliberately invalid Node preload as an additional guard » |
| hybrid | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 1198 → 1457 | manque : « restricted PATH, no discoverable Node » ; « or Python, and a deliberately invalid Node preload as an additional guard » |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 370 → 435 |  |

### gptq18 — en — package

> How does the documented hook behavior differ between invalid inputs and valid events that the product intentionally ignores?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| line | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 323 → 450 |  |
| passage | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 572 → 798 |  |
| hybrid | complete | oui | oui → oui | 2 / 2 sur 2 | 3 | 572 → 1028 |  |
| grep | complete | oui | oui → oui | 2 / 2 sur 2 | 2 | 123 → 222 |  |

### gptq19 — en — * (attendu : adoption)

> Find the saved guidance for changing an active client profile without overwriting user edits to managed files.

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 699 → 830 | manque : « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 701 → 832 | manque : « désactivez d'abord le profil en cours » ; « le conflit est signalé au lieu d'être écrasé » |

### gptq20 — fr — * (attendu : security)

> Retrouver la preuve qui explique la protection des clés privées coupées entre deux fragments de sortie.

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « retains overlap across chunks » ; « uses a private-key state machine ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 735 → 879 | manque : « retains overlap across chunks » ; « uses a private-key state machine » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 737 → 881 | manque : « retains overlap across chunks » ; « uses a private-key state machine » |

### gptq21 — en — * (attendu : calibration)

> Find the stop conditions for a calibration run when provider telemetry is unavailable or the reference verifier fails.

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « arrêt immédiat si la télémétrie fournisseur manque » ; « un vérificateur de référence échoue ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 755 → 977 | manque : « arrêt immédiat si la télémétrie fournisseur manque » ; « un vérificateur de référence échoue » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 757 → 979 | manque : « arrêt immédiat si la télémétrie fournisseur manque » ; « un vérificateur de référence échoue » |

### gptq22 — fr — * (attendu : package)

> Quelle preuve décrit une archive sans JavaScript d'exécution et confirme que l'ancien point d'entrée de la CLI n'est pas copié ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 713 → 819 | manque : « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 715 → 821 | manque : « without `dist/`, Node.js or Python » ; « No `dist/cli/index.js` is copied » |

### gptq23 — en — * (attendu : calibration)

> Find the rule separating calibration sessions from measured A–G campaign results and claimed gains.

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « aucun gain n'en sera tiré » ; « ses sessions ne comptent pas dans les résultats A–G ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 713 → 865 | manque : « aucun gain n'en sera tiré » ; « ses sessions ne comptent pas dans les résultats A–G » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 715 → 867 | manque : « aucun gain n'en sera tiré » ; « ses sessions ne comptent pas dans les résultats A–G » |

### gptq24 — fr — * (attendu : adoption)

> Après désactivation et retour à une ancienne version, que deviennent les preuves et qui décide de leur suppression ?

| Mode | Verdict | Localisée | Complète 1er → après | Éléments (1er / après) | Appels | Tokens 1er → cumul | Remarques |
|---|---|---|---|---|---:|---|---|
| find (session) | incomplete | non | non → non | 0 / 0 sur 2 | 1 | 18 → 18 | manque : « Les preuves et l'historique local sont conservés » ; « Leur suppression est une opération séparée, faite seulement à votre demande ». relecture non faite : no hit |
| find --sessions | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 782 → 938 | manque : « Les preuves et l'historique local sont conservés » ; « Leur suppression est une opération séparée, faite seulement à votre demande » |
| find --sessions --here | incomplete | non | non → non | 0 / 0 sur 2 | 3 | 784 → 940 | manque : « Les preuves et l'historique local sont conservés » ; « Leur suppression est une opération séparée, faite seulement à votre demande » |
