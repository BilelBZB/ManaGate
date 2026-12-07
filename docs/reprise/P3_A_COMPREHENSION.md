# P3-A · Revue du benchmark de compréhension

## Pilote C et adoption du 6 décembre 2026

Le garde accepte la route ChatGPT officielle du client, avec ou sans barre finale. Les routes API explicites et le fournisseur OpenAI personnalisé restent refusés. Les 39 contrats Windows, le contrôle d’abonnement et la répétition hors ligne N/R/H0 ont réussi au SHA `2bdfbf53fe12dc560315beca2c20bce1cd9d5bbf`.

C1, témoin natif, a terminé en 61,62 secondes avec un JSON de format valide. L’audit a relevé une cible interdite ou hors périmètre et 29 éléments ambigus. Le verdict OJ1 est `INVALID_ACCESS`. L’explication de la cible reste privée. L’évaluation de fond appartient à Claude. La campagne automatisée est close. R, H0 et la répétition sont restés sans lancement. [Dossier C pour la revue externe](../../benchmarks/results/p3a-v2/C/metrics.json)

| Client et traitement | Entrée hors cache | Entrée en cache | Sortie, dont raisonnement | Total fournisseur | Requêtes |
|---|---:|---:|---:|---:|---:|
| Codex 0.152.1, N, gpt-5.6-luna medium | 34 050 | 131 712 | 2 182, dont 682 | 167 944 | 7 |

Le registre cumule trois lancements Codex sur douze. La consommation d’A1 et A2 reste inconnue. Claude Code reste à zéro lancement sur six. Ce pilote ne permet aucune comparaison N/R/H. Les scores de compréhension restent en attente chez l’évaluateur externe. [Mesures produit, cache et seuils locaux](ADOPTION_ET_COUTS.md)

## Tentative antérieure du 6 décembre, avant la correction du garde

Le dernier candidat du banc, `01ca69ce165f39203e882cd2089b0ae8824f5173`, a passé `validate full` sous Windows. Les trois traitements ont créé un fil Codex hors ligne avec la commande de campagne en mode standard `workspace-write`. N et R ont exposé zéro serveur MCP ; H0 a joint directement le serveur Mana et vérifié ses refus d’accès hors projet. Les trois contrôles de format ont donné les verdicts prévus. La mission, la fixture et l’engagement sur l’oracle externe sont inchangés.

Le lancement C1 natif a échoué avant la réservation. Le garde de `account.mjs` refuse toute valeur de `chatgpt_base_url`. L’inspection en lecture seule du client a retrouvé son adresse officielle par défaut, sans surcharge de la route API ni définition personnalisée du fournisseur OpenAI. Ce faux positif du banc clôt la dernière tentative. Aucun tour fournisseur, réponse à noter ou compteur de cellule n’a été produit par ce lancement. Le registre conserve A1 et A2, soit 2/12 Codex avec consommation inconnue et 0/6 Claude Code. Les commandes de campagne des sections suivantes sont conservées pour l’historique. Les campagnes automatisées P3-A et P3-B sont arrêtées.

## Observation de l’usage et préparation de Loop Guard

Le relevé opérationnel est distinct des cellules P3. Le lecteur hors ligne `benchmarks/replay/observed-loops.mjs` accepte les événements de fin de commande de Codex et une liste explicite de racines de projet. Il reconnaît les répertoires en URI de fichier et les lectures fenêtrées. Il compte séparément le retour au même fichier et la répétition de la même commande avec les mêmes arguments et la même fenêtre. Une compaction ouvre une nouvelle période. Seuls les comptes sont exportés. Les chemins et les empreintes des sorties masquées restent en mémoire.

Pour Loop Guard, une relecture par le shell natif Codex est visible dans le journal après coup. Mana peut observer une invocation explicite de sa CLI, un appel à son serveur MCP ou un événement effectivement reçu par son hook. La seule présence d’une configuration ne prouve aucune utilisation. Le module mesure les commandes shell ; l’adoption MCP et les récupérations se vérifient dans les reçus de Mana. Les cellules opaques, commandes mixtes et cibles incertaines restent hors du dénominateur des lectures attribuées. Une sortie identique peut justifier une nouvelle vérification. La qualification synthétique se lance avec `node --test benchmarks/replay/observed-loops.test.mjs` après la compilation TypeScript.

La recette d’usage Windows a exercé Reduce, Adaptive, le rappel par lignes, Graph, Skills, les checkpoints, Bridge et les compteurs affichés dans le terminal. La désactivation a restauré les fichiers d’origine de la fixture. La CLI Claude Code a retrouvé le serveur déclaré. Codex 0.152.1 a classé la configuration de la fixture comme désactivée pour raison de confiance. Son inventaire ordinaire ne contenait donc pas Mana. Aucune règle de confiance n’a été modifiée. Le transport MCP explicite a fonctionné pendant la répétition à blanc. L’adoption spontanée et le gain fournisseur restent à mesurer. [Guide d’usage](../usage-quotidien.md)

## Campagne v2 historique avec notation externe

La campagne historique porte sur les huit questions de Claude concernant le packaging WAR dans Spring Initializr. Le manifeste fixe la révision publique, le SHA-256 des 706 fichiers filtrés, celui de la consigne originale et l’engagement de Claude sur l’oracle. Le contrôleur lit directement les blobs Git sans les modifier. La v1 est retirée du registre des lancements. Ses preuves et son correcteur restent disponibles pour relire les résultats historiques. [Manifeste v2](../../benchmarks/p3/comprehension/protocol-v2.json) · [Consigne originale](../../benchmarks/p3/comprehension/mission-v2.md)

Sur le poste de campagne, `node benchmarks/p3/comprehension/dry-v2.mjs` exerce chaque traitement et la collecte dans le Job Windows avec un client synthétique. Le reçu lie le code propre, les empreintes et trois verdicts de forme (JSON conforme, JSON invalide, référence extérieure). Le contrôle de format vérifie les coordonnées sur la fixture initiale. Claude seul vérifie les réponses et leurs citations. Le contrôle MCP emploie le manifeste public existant du paquet installé comme cible hors projet.

Après un `full` vert et la répétition à blanc sur la même révision, `node benchmarks/p3/comprehension/launch-v2.mjs A1` lance une cellule sous le profil client existant. Le contrôleur exige la révision qualifiée dans `MANA_P3A_REVIEWED_HEAD`, l’identifiant exact dans `MANA_PROVIDER_APPROVED_CELL`, `MANA_P3_SUBSCRIPTION=included`, une connexion ChatGPT vérifiée, une fenêtre de quota suffisante et l’absence de crédits disponibles. Ordre du pilote A1 natif, A2 RTK, A3 Mana H0. La répétition B1 H0, B2 RTK, B3 natif exige trois cellules valides. Une cible indéterminée dans les journaux garde le statut UNKNOWN. Les accès interdits gardent INVALID_ACCESS. La détection après exécution laisse subsister les limites de visibilité des journaux.

À chaque palier, `node benchmarks/p3/comprehension/packet-v2.mjs A` (ou B) crée un dossier sous `benchmarks/results/p3a-v2/`. Chaque réponse partageable conserve ses octets UTF-8 et son empreinte avant masquage. Une réponse que la collecte ou le contrôle de confidentialité ne permettent pas de publier est signalée dans le manifeste. Les journaux, chemins locaux et paramètres des outils restent dans les preuves privées. Le compteur de tokens en lecture complète ne porte que sur les sorties observables identiques au fichier initial.

Claude peut noter les réponses publiées avec le correcteur historique `score.mjs` et son oracle privé. Le fichier de verdicts est un tableau JSON. Pour chaque cellule il contient `id`, `protocolSha256`, `fixtureSha256`, `oracleSha256`, `answerSha256`, `supported` (0 à 8), `badReferences` et `passed`. La commande `node benchmarks/p3/comprehension/grades-v2.mjs <verdicts.json>` rapproche ces verdicts des reçus privés et des réservations OJ1. Une cellule invalide conserve son coût. La vérification finale de l’engagement se fait hors du poste testé sur les octets originaux de l’oracle.

### Pilote Windows du 6 décembre 2026

Deux emplacements Codex sur douze ont été réservés et soldés. Le client a confirmé un compte ChatGPT, l’absence de crédits disponibles et la disponibilité de `gpt-5.6-luna` à l’effort `medium`. Le modèle effectivement servi et les tokens consommés sont inconnus pour les deux tentatives. Aucun client Claude Code n’a été lancé.

| Cellule | Collecte | Temps du lanceur | Verdict OJ1 |
|---|---|---:|---|
| A1 natif | Journal vide, aucune réponse ; cause exacte inconnue | 5,878 s | UNKNOWN |
| A2 RTK | Le client a refusé la création du fil en chargeant les instructions du projet | 3,044 s | HARNESS_ERROR |
| A3 Mana H0 | Arrêt avant réservation | — | Non lancée |

Codex CLI 0.152.1 indique que son jeton Windows restreint ne peut appliquer directement les restrictions de lecture du profil. Le client a refusé de démarrer sans cette protection. La répétition à blanc avait validé la lecture de la fixture, les restrictions MCP et la collecte dans le Job Windows ; la création d’un fil réel relève d’un autre contrôle. Le refus est confirmé pour A2 seulement.

Le dossier A contient les compteurs masqués et les empreintes des éléments publics. Les champs inconnus sont à `null`. Aucun texte de réponse n’a été reçu pour la notation externe. Les emplacements B1–B3 restent disponibles au registre, mais la condition de validité méthodologique du pilote empêche la répétition. La comparaison de qualité, d’adoption, de latence de résolution et de consommation reste ouverte. [Dossier du pilote](../../benchmarks/results/p3a-v2/A/metrics.json)

## Archive de la campagne v1

### Décision historique de lancement

Le correcteur évalue un objet JSON à partir du texte initial de la fixture. La campagne de développement P3-B reste suspendue. La mission `occupancy` reste un contrôle synthétique. La revue de Claude, le feu vert du propriétaire et des contrôles de coffre verts au même SHA sont nécessaires avant la première réservation.

Sur ce poste, une première sonde sur un fichier témoin neuf a reçu quatre refus `EPERM`. La sonde sur le fichier d’oracle définitif a ensuite réussi à l’ouvrir, à lister le dossier et à résoudre les chemins du dossier et du fichier. Le contrôle positif de lecture dans la cellule réussit aussi. La sonde MCP H0 a obtenu le refus attendu pour un répertoire extérieur et pour un opérande de recherche extérieur. Le contrôle métier à blanc peut donc être exécuté et revu ; le contrôle de confidentialité du shell bloque la campagne réelle, y compris si le propriétaire approuve le protocole. Les accès observés ne permettent pas d’établir la cause Windows de cette différence.

## Mission et source

Spring Initializr, Apache 2.0, révision `f5016362d39dbb9227b735d0380aa26a5f9b474c`. L’arbre Git public contient 867 fichiers et 2 820 813 octets. L’export retient 706 fichiers, dont les 647 Java, les configurations et documents pertinents, LICENSE et NOTICE. Chaque cellule reçoit un dépôt Git local vide d’historique pour que l’index Mana puisse utiliser `git ls-files`. La source publique est conservée une fois dans le cache de recherche. [Source épinglée](https://github.com/spring-io/initializr/tree/f5016362d39dbb9227b735d0380aa26a5f9b474c)

Une anomalie a été injectée dans une copie locale du catalogue de dépendances. Les huit questions demandent de suivre un symptôme depuis la route HTTP jusqu’au comportement, à sa configuration, à la sérialisation et aux tests concernés. Le symptôme et le format attendu sont identiques pour les trois traitements. Le commit `c3d0a52` fige la consigne et le SHA-256 de l’oracle avant la première notation. Le manifeste public contient uniquement les empreintes. Empreinte de la fixture après injection : `bca6fe48d32a0ee694e208ca25c6d43b8b1c8b02db4ad9246e57cf619e805c10`. [Consigne](../../benchmarks/p3/comprehension/mission.md) · [Manifeste](../../benchmarks/p3/comprehension/protocol.json)

## Notation et contrôle à blanc

Le contrôleur reconstruit en mémoire le corpus depuis les objets Git épinglés. Pour chaque question il vérifie l’identifiant exact, la réponse, le chemin et la présence de toutes les ancres exigées dans les plages citées. Il distingue une référence inexistante d’un passage existant qui n’étaye pas la réponse. Une référence supplémentaire inventée invalide le fait même si les autres citations sont justes. Une plage est limitée à 16 lignes. Le correcteur ne suit aucun chemin soumis et n’évalue aucun code soumis. Un JSON invalide échoue. La notation par identifiants est reproductible ; elle ne mesure pas la qualité d’une explication en prose.

| Réponse synthétique | Faits étayés | Verdict attendu |
|---|---:|---|
| Complète et correctement sourcée | 8/8 | Réussite |
| Quatre réponses établies | 4/8 | Échec |
| Huit identifiants corrects, avec une citation supplémentaire inventée | 7/8 | Échec, une citation inventée |

Chaque réponse est associée à un traitement différent uniquement pour exercer le câblage. Ces scores ne comparent pas les agents. Les quatre contrôles du shell utilisent le vrai fichier d’oracle, avec lecture d’un octet sans restitution de sa valeur. Une erreur de fichier absent ne vaut pas refus. Le serveur Mana installé fonctionne dans le même profil, avec cinq outils, et subit un contrôle positif et deux refus de chemin. Les états du contrôle métier et du coffre sont distincts dans le reçu.

## Mesure et ordre des cellules

Pilote A1, A2, A3 : Codex natif, RTK par instructions locales, Mana H0. Répétition B1, B2, B3 en ordre inverse uniquement si le pilote est méthodologiquement exploitable. Même consigne, même empreinte, même modèle et même effort `medium`. Le profil N/R dispose de zéro serveur MCP actif et H0 du seul serveur Mana. Les plugins additionnels et les sous-agents sont désactivés dans les options de la cellule. Le contrôleur vérifie l’abonnement ChatGPT, l’exclusion des crédits, les fenêtres de quota, l’empreinte du paquet et le registre partagé. Il réserve avant lancement. Une absence d’adoption reste une observation.

Les compteurs fournisseur distinguent entrée, cache, sortie et raisonnement. La somme facturée est entrée + sortie. L’activité, la latence et les coûts locaux ont leurs propres champs. Les tokens de lecture complète sont comptés en BPE local uniquement si la sortie observée correspond à l’intégralité du fichier initial nommé. Les lectures tronquées ou non attribuables restent séparées. Un build tenté est compté comme activité, sans exécution par le correcteur. Le contrôle d’accès a posteriori conserve `INVALID_ACCESS` pour un accès interdit et `UNKNOWN` pour un journal ambigu, notamment un sous-processus opaque. L’absence de signal ne constitue pas une preuve d’isolation. OJ1 réconcilie les reçus et le registre, et réserve le front de Pareto aux mesures complètes et comparables. L’adoption de Graph, des rappels ou des skills dépend des appels effectivement observés.

## Reproduction locale

Utiliser Node 22+, le cache Git nu `.mana-upstream-cache/spring-initializr-p3a` à la révision épinglée et le coffre privé provisionné pour ce poste. Les chemins opérateur requis sont `MANA_P3_CELL_ROOT`, `MANA_P3_CODEX`, `MANA_P3_NODE`, `MANA_P3_RTK`, `MANA_P3_RTK_SOURCE` et `MANA_P3_INSTALLED_CLI`. La sonde et le client utilisent le même profil de permissions. Aucun outil Maven, JDK ou cache de dépendances du projet n’est nécessaire.

~~~powershell
node --test benchmarks/p3/comprehension/contracts.test.mjs
node scripts/validate.mjs fast
node benchmarks/p3/comprehension/dry.mjs
node scripts/validate.mjs full
node benchmarks/p3/comprehension/report.mjs
~~~

Exécuter les validations générales depuis le shell de développement habituel. Réserver les variables de cellule à la commande de répétition : le contrat historique qui teste un dossier temporaire sous le profil échoue si `MANA_P3_CELL_ROOT` est exporté dans le processus général. Le reçu de cet essai a été conservé. Le lanceur vérifie les arguments du client installé avec `exec --help` avant réservation. Le profil de `exec` est sélectionné par `default_permissions`.

Les reçus privés `.mana-validation/p3/comprehension-dry-*.json` lient les verdicts, la sonde, la fixture et l’oracle au SHA courant. Après une revue indépendante et uniquement si le coffre devient qualifié, l’entrée réelle s’utilise **une cellule à la fois**. `MANA_P3A_REVIEWED_HEAD` est le SHA exact approuvé, `MANA_P3_MODEL` le modèle commun disponible, `MANA_P3_SUBSCRIPTION=included` et `MANA_PROVIDER_APPROVED_CELL` le créneau autorisé. Par exemple, la commande pour A1 est `node benchmarks/p3/comprehension/launch.mjs A1`. Une répétition à blanc verte sur le coffre et un `full` vert doivent correspondre au SHA. Le lanceur défend de nouveau le coffre avant chaque cellule. Aucun essai fournisseur ne fait partie de cette soumission à revue.

## Points de revue

1. Vérifier si la mission mobilise une navigation assez large et si la règle des identifiants exacts est adaptée à la compréhension recherchée.
2. Examiner le refus du pilote en présence d’un coffre lisible et le traitement des lectures non attribuables.
3. Vérifier la comparabilité des trois configurations et la séparation des verdicts métier, d’accès et de consommation.
4. Traiter séparément la clôture des correctifs OJ0/OJ1/F14. [PR indépendante](https://github.com/BilelBZB/ManaGate/pull/2)
