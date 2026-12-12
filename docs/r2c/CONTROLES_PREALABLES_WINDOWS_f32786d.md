# Mana Gate · Suivi unique de clôture Windows et proposition de pilote

**Mandat de Bilel : finir la recette du socle Rust et des corrections Graph déjà réunis, décider du pilote, puis utiliser Mana Gate.** Aucun développement supplémentaire hors défaut bloquant démontré. Ce fichier devient le suivi opérationnel unique ; les rapports et reçus antérieurs restent des preuves, pas des mandats concurrents.

## Référence de livraison et portée

| Élément | Référence retenue |
|---|---|
| Branche de travail unique | `codex/fix-qualif-windows-20261212` |
| Candidat source et validateur à qualifier | **`79cb937d9c4367a82b5e46ff01a77da87d8c8cdc`** |
| Base des corrections | `f32786d86027afecd8cfff9d968bdac210189f5b` |
| Rapport des corrections | `c5f45aa39a74e3de9dd042e3ded33f25e56cf513`, `docs/r2c/CORRECTIONS_WINDOWS_FINAL.md` |
| Sonde historique des prérequis | `8d88e3f441680acf2e5e26a55811bf187f687df2`, version antérieure de ce fichier |
| Hors livraison | Retrieval expérimental `472a200`, conservé et non promu |

Le commit `79cb937` ne change que `scripts/validate.mjs` : il ajoute la dérogation disque explicite de cette campagne. Le socle et Graph sont déjà réunis ; aucune réintégration des anciens candidats n'est demandée. Le présent changement est documentaire et ne déplace pas le candidat à qualifier vers une tête de branche arbitraire.

**Traçabilité de la coordination.** La session principale a vérifié la tête distante à `79cb937` et relu les deux rapports demandés ainsi que le diff de la dérogation. Elle n'a pas d'accès d'exécution à la session Windows : aucune sonde de liens, aucun relevé disque local et aucun test Windows n'ont été refaits par elle. L'état local propre, les 7/7 contrôles de seuil, le profil fast 12/12, les 129 tests Rust réussis avec un cas ignoré, le paquet 44/44, le smoke 9/9 et les flux Windows conformes sont les derniers résultats **communiqués par Codex**, pas des exécutions de la session principale.

La relecture indépendante de Claude est **réalisée selon son retour transmis par Bilel**, sans nouveau défaut bloquant signalé. Ne pas redemander cette revue. Ne pas additionner ses tests Linux aux tests Windows : plateformes et profils restent distincts.

## Suivi de clôture

| Lot | État réel | Preuve et SHA | Blocage | Prochaine action |
|---|---|---|---|---|
| R0 · consolidation | Ouvert ; ancien profil FAIL 95/98 ; profil final non établi | Rapport `c5f45aa`, profil exécuté à `e45f3ad` ; raccordement corrigé à `f32786d` ; fast communiqué sur `79cb937` | Scénarios de liens non exécutés et reçu final manquant | Reprendre la qualification consolidée sur `79cb937` après les quatre sondes réussies |
| R6 · socle Rust | Ouvert ; paquet autonome vérifié sur les parcours exécutés | `c5f45aa`, binaire et paquet épinglés ci-dessous ; compléments communiqués sur `79cb937` | Integration, Checkpoint et scénario Maven liés aux fichiers incomplets ; autres critères de clôture conservés | Exécuter tous les contrôles obligatoires, rendre le verdict par critère ; aucun SKIP obligatoire assimilé à PASS |
| R2 · skills | PASS sur le périmètre convenu ; pas de généralisation aux anciens corpus | `c5f45aa` : 36/36 plafonds complets, 10/10 sections, 13/13 faits, 2 138/7 341 tokens | Pas de nouveau défaut bloquant signalé | Conserver ces acquis et leur provenance dans le bilan final, sans nouvelle optimisation |
| Graph R2b · sous-lot | PASS fonctionnel ; 62 limites de couverture conservées | `c5f45aa` : 370/370 obligations, 24 gains, un gain composite, zéro perte | Les limites ne sont pas acceptées implicitement ; vérification finale du candidat commun | Verdict distinct sur le sous-lot, sans exiger la résolution de tous les refus pour finir les corrections engagées |
| Paquet et installation | Parcours sur fixtures vérifiés ; pas d'installation réelle | 44 entrées, smoke 9/9, installation, mise à jour et retour arrière dans `c5f45aa` | Pas encore de paquet attribué à une campagne consolidée finale réussie | Identifier SHA source, SHA-256 du binaire et manifeste du paquet réellement retenu |
| Pilote Claude / Codex | Proposition préparée ci-dessous, **non autorisée à l'exécution** | Guide existant `docs/adoption-claude-codex.md` | Verdict de livraison et accord distinct de Bilel | Essai limité sur un seul projet, puis arrêt et vérification du retour arrière |

## A. Prérequis Windows — seule intervention système potentielle

Dernier constat local communiqué : les quatre tentatives échouent encore avec `EPERM`. La sonde archivée à `8d88e3f` utilisait le contexte exact de recette, avec quatre écritures témoins réussies et un jeton d'intégrité moyenne sans privilège `SeCreateSymbolicLinkPrivilege` visible. Elle ne permet pas de déduire les droits permanents du compte ni la politique responsable.

| Contrat | Création effective à vérifier |
|---|---|
| Integration | `AGENTS.md` vers `GEMINI.md` |
| Checkpoint | `git.exe` vers `no-node/git.exe` |
| Checkpoint | `a.txt` vers `link.txt` |
| Maven | `outside.xml` vers `target/surefire-reports/TEST-link.xml` |

Codex vérifie de nouveau ces quatre créations **dans le processus et l'environnement qui exécuteront les contrats**, sans changer le poste. Si elles réussissent, il enchaîne le mandat autorisé sans demander un nouvel accord à chaque étape.

Si elles échouent, une seule demande d'intervention est regroupée : indiquer le refus observé, le réglage minimal proposé et la réussite des quatre mêmes sondes comme critère de résolution. L'activation du seul mode développeur peut être proposée si son absence est confirmée et si la politique du poste l'autorise ; elle n'est **ni supposée active ni autorisée par le présent document**. Aucun portail d'appareil, découverte réseau, élévation de la campagne ou attribution de droit supplémentaire par défaut. Si ce réglage est déjà actif, ne pas le recommander à nouveau : préciser la restriction encore observée.

Ne jamais remplacer les liens par des copies ou des jonctions pour satisfaire les assertions. Les autres contrôles indépendants réalisables restent autorisés, sans rejouer ceux déjà probants par habitude.

## B. Disque et reprise du profil

**La consigne actuelle de Bilel remplace le blocage historique à 25 Gio : 10 Go décimaux, soit `10_000_000_000` octets.** Le dernier relevé communiqué après la dérogation est 25,35 Go ; ce n'est pas un relevé en direct de la session principale. Au-dessus du seuil, poursuivre ; en dessous, prévenir Bilel avant une nouvelle compilation volumineuse. Bilel gère l'espace. Aucun nouvel audit de nettoyage, aucune suppression ou proposition automatique de purge.

Sur l'arbre propre épinglé à `79cb937`, après satisfaction des prérequis :

```text
node scripts/validate.mjs release --keep-going --windows-f32786d-10gb
```

L'option est nécessaire : sans elle, le seuil historique du validateur reste applicable. La dérogation est déjà commitée ; ne pas la réimplémenter. Elle est enregistrée dans le reçu avec sa référence source. Elle n'autorise aucun affaiblissement des autres contrôles.

Avant reprise, Codex compare HEAD local, référence distante et travail concurrent. Réutiliser les worktrees et caches compatibles, sans écraser les binaires de référence. Un nouveau commit purement documentaire ne doit pas être confondu avec une modification du produit ; rapporter le SHA réellement exécuté.

La réutilisation d'un résultat exige la validation du reçu, des dépendances, de la plateforme, des sources, des outils, des paramètres et des binaires par le validateur. Aucun reçu d'`e45f3ad` n'est rebaptisé reçu réussi de `79cb937`. Le profil fast ne remplace pas le profil final. Ne pas assouplir les conditions de `--reuse` pour éviter un contrôle obligatoire.

En fin de campagne : confirmer l'exécution des séries Integration et Checkpoint, du scénario Maven sans SKIP lié aux permissions, du paquet autonome et des contrôles obligatoires. Tout échec bloquant reste ouvert ; toute correction bloquante nécessite un commit identifié et ses contrôles ciblés. Aucune campagne longue répétée hors dépendance démontrée.

## C. Registre limité des décisions et réserves

| Classe | Élément | Traitement |
|---|---|---|
| Défaut bloquant démontré | Aucun nouveau défaut signalé depuis les corrections et la relecture | Ne modifier le produit que si un nouveau défaut bloquant est reproduit |
| Contrôle non exécuté | Liens de fichiers et validation consolidée finale | Les terminer ; aucun PASS de substitution |
| Limite connue | 62 refus Graph, recherche littérale dépendante des séparateurs Windows | Garder les limites visibles ; décision de portée avant pilote, pas acceptation implicite |
| Mesure / critère restant | Benchmark A/B/C/D non lancé ; pas d'économie fournisseur démontrée | Conserver son statut et tout critère obligatoire déjà convenu ; ne pas le déclarer réussi ni le retirer pour clôturer R6 |
| Amélioration ultérieure | Latence CLI (+247,32 / +275,23 ms observés), recherche expérimentale | Aucun nouveau chantier dans ce mandat |
| Relecture indépendante | Réalisée par Claude, retour transmis par Bilel | Acquis méthodologique ; pas de nouvelle demande de revue identique |

Les écarts OEM stricts documentés restent distincts des verdicts fonctionnels. Les tokens locaux et les rappels guidés ne prouvent pas des économies fournisseur ni le succès autonome d'un agent.

## D. Premier essai réel proposé — aucune activation maintenant

**Projet proposé : le dépôt de développement ManaGate lui-même**, dans un emplacement existant choisi par Codex hors des dossiers de fixtures et sans travail concurrent. Ni MyPilot, ni MyERP, ni production. Le chemin exact, le paquet final et les fichiers de configuration touchés sont inscrits dans ce suivi avant de demander l'accord de pilote. Ne pas créer un clone ou un worktree supplémentaire sans nécessité.

1. **Préparer et sauvegarder.** Identifier le paquet qualifié et son manifeste ; relever la version et les empreintes. Lister les fichiers réellement touchés par l'activation pour les deux clients, enregistrer leur présence ou absence initiale et conserver des copies avec empreintes. Préserver les données existantes ; utiliser un magasin pilote distinct. Aucun changement de PATH global ni de profil global non expressément autorisé.
2. **Demander une seule approbation de pilote.** Présenter projet, paquet, fichiers concernés, profils, tâche de lecture, contrôles et retour arrière. Cette préparation n'autorise pas l'activation, la confiance du client ni un appel fournisseur. Aucun budget API ou abonnement supplémentaire n'est engagé.
3. **Après accord seulement, démarrer successivement les deux clients sur le même projet.** Selon le guide déjà présent : `mana activate codex --adoption`, puis `mana activate claude --adoption`, en appelant le binaire du paquet identifié par son chemin réel. Respecter les approbations normales des clients. Aucun privilège de recette hérité pour l'usage des agents.
4. **Tâche bornée.** Une consultation en lecture seule du dépôt, un appel explicite à `mana_lookup` pour un skill et une vérification d'une preuve relue. Contrôler les reçus avec `mana doctor` et `mana adoption report --verify`. Distinguer « installé », « reconnu », « appelé » et « appel réussi » ; classer les appels imposés par ce test comme demandés, pas spontanés. Pas de modification métier, de Graph expérimental, d'apprentissage activé ni de nouvelle campagne comparative.
5. **Arrêter et vérifier.** Exécuter après accord `mana deactivate codex` et `mana deactivate claude` dans le même projet ; fermer/recharger les sessions clientes concernées, vérifier l'arrêt du serveur pilote et les empreintes des configurations restaurées. En cas de conflit, ne pas écraser une modification de l'utilisateur. Conserver les preuves et historiques. `mana self rollback` n'est pertinent que si une version précédente installée existe et a été identifiée ; sinon, utiliser le paquet précédent conservé sans supprimer les données.

**Réussite du pilote :** appels réels retrouvés pour chaque client, contenu relisible avec sa provenance, aucune modification hors du périmètre autorisé, désactivation et restauration vérifiées. Il ne s'agit ni d'une qualification de toute la roadmap ni d'une preuve d'économie de quota.

## Sources et preuves conservées

- [Rapport des corrections, version immuable c5f45aa](https://github.com/BilelBZB/ManaGate/blob/c5f45aa39a74e3de9dd042e3ded33f25e56cf513/docs/r2c/CORRECTIONS_WINDOWS_FINAL.md).
- [Sonde historique et inventaire, version immuable 8d88e3f de ce fichier](https://github.com/BilelBZB/ManaGate/blob/8d88e3f441680acf2e5e26a55811bf187f687df2/docs/r2c/CONTROLES_PREALABLES_WINDOWS_f32786d.md). Ses anciens seuils disque et propositions de nettoyage ne sont plus les consignes actives ; les constats et preuves restent inchangés à leur révision.
- Dérogation : commit `79cb937d9c4367a82b5e46ff01a77da87d8c8cdc`, seul `scripts/validate.mjs` modifié.
- Binaire de référence du profil sur `e45f3ad` : `3c9ad9e5590c9b57bf62da39db9bca42c2a157456e8fa17549014a765a261a5b` ; manifeste natif : `1041ed1b49969cbbafb44e1d8e172fb163bc5727c4a4c408323f99b1861f3ff3`. Le dernier retour Codex annonce la même empreinte après le profil fast ; il faut la relier aux nouveaux reçus, pas réattribuer rétroactivement le paquet.
- Preuves locales du profil : `.tmp-dist/w12/work/.mana-validation/2026-12-12T15-23-41.433Z-22448/report.json`, SHA-256 `d2ce204994a4710733a0629581f3bf58411ec26a52b8177bc6954db8e9b996bd`, toujours `failed`.
- Manifeste `preuves-finales.json` : 526 fichiers, SHA-256 `fc9b94037205388fadc09da7281e68946899ce11ee8ef728bd3796d4104ce231` ; contrôle historique 526/526 et paquet 44/44.
- Sondes locales : `.tmp-dist/w12/prereq-Rdcyeu/out` (`ac71db7ebbefb23da6f947d20fc3292cff992434f5f39d671bb436a5c743efbd`) et `.tmp-dist/w12/audit-u4PIi4/evidence.json` (`00af6b06679906867d1f8428bde6b9c13206f49a4f3af96ab5e8bf7dbe5328e4`). Aucune nouvelle inspection de nettoyage demandée.

**Publication documentaire :** absence de `.github/workflows` vérifiée dans l'arbre de `79cb937`. Le réglage Actions est déclaré désactivé dans les derniers contrôles locaux ; sa lecture directe n'est pas exposée par le connecteur de la session principale. La dérogation de publication précédemment accordée par Bilel en cas de lecture indisponible est utilisée, sans toucher aux réglages ni déclencher de workflow. Aucun accès d'exécution au poste Windows, aucune activation et aucune suppression ne résultent de cette mise à jour.
