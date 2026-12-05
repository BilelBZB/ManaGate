# P3-A · Revue du benchmark de compréhension

## Décision de lancement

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
