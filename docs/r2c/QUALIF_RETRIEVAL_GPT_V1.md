# R2b — Qualification indépendante du retrieval : corpus GPT v1

Date de préparation : 11 décembre 2026. **Aucun résultat retrieval n'a été exécuté ni consulté pour écrire les questions de ce corpus. Aucun changement de moteur. Aucun lancement Codex.**

## Références figées

- Moteur et sources : `ec3a0230f2634d92ba9d3c133667c74aefcc6975`.
- Corpus : `benchmarks/retrieval/qualification-gpt-v1.json`.
- SHA-256 du corpus : `565d44e302ef0f4c91db86ba1e026d85baca90fe250811e4b76a9813a0473c29`.
- Le lot Graph `2b057e7` et le dossier R0/R6/R2 restent inchangés.
- Branche de préparation proposée : `gpt/r2b-retrieval-qualification-v1`. Pas de fusion dans main.

## Ce que contient le corpus

24 questions : 18 sur une preuve désignée, 6 entre preuves de quatre sessions synthétiques du même projet. 12 questions françaises et 12 anglaises ; 54 éléments obligatoires au total. Les quatre sources sont lues au commit figé, avec leurs blobs Git enregistrés. Elles ne sont utilisées ni par `annotated-v1` ni par `tuning-v1` à cette révision. Leurs domaines sont l'adoption, les protections MCP, le protocole d'étalonnage et le packaging natif.

L'annotateur est GPT, distinct de Claude qui a développé le moteur. Cette indépendance porte sur l'annotation et l'absence de réglage sur les résultats : ce n'est pas une annotation métier humaine ni une preuve de généralisation. Les questions demandent ce que dit la source à la révision retenue ; les documents ne constituent pas une nouvelle autorisation d'activation, de téléchargement ou d'appel fournisseur.

Chaque entrée `required` est un élément obligatoire et littéral du document ; tous doivent être retrouvés. `expect`, `required` et `evidenceSection` appartiennent exclusivement au correcteur. Les termes `terms` sont figés pour le bras grep et ne doivent jamais être enrichis avec les réponses attendues. Ce bras reçoit des littéraux proposés par l'annotateur : il est assisté par des termes, et ne mesure pas la capacité d'un agent à inventer sa propre requête. Les modes de recherche reçoivent uniquement `query`.

Limites explicites : ce corpus ne mesure pas les réponses absentes, la confidentialité ou l'isolation interprojets, la qualité d'un agent réel, ni les sorties de compilation volumineuses. Les contrats existants continuent de couvrir leurs périmètres respectifs. Le mode `find` de session courante est un témoin négatif : la session de recherche est vide. Un résultat vide correct ne doit pas compter comme régression de ce témoin. Les modes `find --sessions` et `--here` sont évalués sur les quatre sessions du même projet ; leur égalité ne prouve pas l'isolation d'un autre projet.

## Préflight avant toute mesure

Exécuter le vérificateur en lecture seule depuis un dépôt contenant le commit figé :

```sh
node benchmarks/verify-retrieval-qualification-gpt.mjs benchmarks/retrieval/qualification-gpt-v1.json <depot>
```

Il vérifie le SHA-256 du corpus, les 24 identifiants, les champs obligatoires, les 54 éléments attendus dans les octets sources, les blobs Git et l'absence de réutilisation des sources/questions des deux anciens corpus. Il calcule les SHA-256 et coordonnées des réponses sources, sans appeler le moteur. L'option `--structure-only` ne vérifie pas les sources : elle ne vaut jamais un préflight complet.

**Préparation GPT :** structure et syntaxe du vérificateur contrôlées localement. Les sources ont été lues par le connecteur GitHub au SHA épinglé. Le préflight Git complet et la première mesure retrieval restent à exécuter par Claude sur son dépôt. Aucun taux de réussite n'est annoncé avant cette mesure.

## Banc : reprendre l'existant, sans modifier le produit

Le schéma reprend `mana.retrieval-annotated.v2` et les modes de `benchmarks/retrieval-eval.mjs`. Cependant, le script de cette révision ne peut pas servir tel quel à une qualification non guidée :

1. Il consulte `completeFirst`, calculé à partir du corrigé, pour décider de relire. Il faut séparer une note diagnostique guidée d'une mesure sans accès au corrigé.
2. Pour certaines récupérations, il peut utiliser `expect` afin de retrouver l'identifiant de la source. Une recherche entre preuves ne doit utiliser que l'identifiant effectivement retourné, jamais celui du corrigé.
3. Le coût après relecture est mesuré, mais une relecture en erreur n'est pas conservée avec son propre verdict. Il faut distinguer échec technique, résultat incomplet et réponse conforme.

Avant le premier essai, préparer seulement un adaptateur de qualification, hors `native/` et `src/`. Ne pas adapter le moteur ou ses heuristiques. Le plan de lecture sans corrigé est figé comme suit :

- Première recherche identique au banc existant.
- Modes ligne/passages/hybride/find : après cette recherche, relire au plus les deux premiers résultats valides, sans consulter les réponses attendues. Pour chaque hit, relire la plage annoncée augmentée d'une ligne avant et après, plafonnée à 40 lignes. Garder l'ordre retourné. Si la plage dépasse le plafond, signaler la coupe.
- Grep : une seule relecture `around` sur le premier terme figé, avec deux lignes de contexte. Les termes viennent de la question, jamais des faits manquants.
- Si aucun hit/identifiant n'est disponible, ne pas inventer une cible. Pour une question à source désignée, l'identifiant initial est connu. Pour une recherche entre preuves, seule une cible retournée par l'outil est autorisée.
- Le correcteur évalue ensuite les lectures déjà réalisées ; il ne décide ni de la requête ni du nombre d'appels. Compter aussi les appels qui n'ajoutent aucune information.

Avant d'ouvrir les résultats, tester cet adaptateur avec des sorties synthétiques : réponse d'une mauvaise preuve, fait obligatoire absent, recherche vide, code non nul, réponse JSON invalide, relecture en erreur et coût incomplet. Les cas synthétiques ne doivent ni lancer les questions du holdout ni modifier les réponses attendues.

## Notation

Pour chaque question et chaque mode, publier séparément :
- verdict technique de chaque appel et code de sortie ;
- réponse localisée (coordonnée dans la bonne preuve) ;
- réponse complète au premier appel ;
- réponse complète après le plan borné de relecture ;
- éléments obligatoires retrouvés / attendus ;
- provenance correcte de chaque élément ;
- tokens réellement délivrés, d'abord et cumulés, nombre d'appels et temps cumulé.

La complétude exige tous les éléments `required` et la provenance attendue. Une coordonnée couvrant une réponse non affichée ne suffit pas. Ne pas reconstruire une réponse à partir de la source cachée. Une erreur de commande n'est jamais un succès, même si son message contient un fragment attendu. Une récupération guidée par les réponses peut être publiée en diagnostic séparé, jamais confondue avec cette mesure.

Conserver les scores par langue et par mode. Ne pas ajouter après coup un seuil pour rendre les résultats verts. Cette première campagne mesure un périmètre indépendant et ses défauts ; elle ne ferme pas, à elle seule, tout R2b. Les critères de clôture existants restent la référence.

## Conservation et suite finie

Conserver stdout/stderr, commandes, binaire et empreinte, commit moteur, commit du banc, corpus et manifeste. Zéro fournisseur, pas de Node/Python lancé par le produit, pas de build release si le disque ne le permet pas. Réutiliser un binaire vérifié du candidat ; ne créer ni clone complet ni target dupliqué. Aucun nettoyage automatique.

Après la première exécution, publier le rapport `docs/r2c/QUALIF_RETRIEVAL_GPT_V1_RESULTATS.md`, question par question, et les preuves. **Ne pas corriger le moteur dans le même lot.** Si un résultat motive un réglage, ce corpus devient ensuite une référence de non-régression ; une future qualification doit rester distincte.

## Message à transmettre à Claude

Prépare uniquement la qualification indépendante du retrieval avec le corpus GPT v1. Le produit reste ec3a023 et le lot Graph reste 2b057e7. Vérifie le corpus et ses sources, neutralise les aides du corrigé dans l'adaptateur comme indiqué ci-dessus, puis exécute une seule première mesure locale avec le binaire existant. Ne modifie ni le moteur, ni les questions, ni les faits attendus après résultat. Publie les résultats et les limites sans optimisation dans ce lot. Aucun appel Codex avant le GO de Bilel, aucun fournisseur, aucune fusion ni suppression.
