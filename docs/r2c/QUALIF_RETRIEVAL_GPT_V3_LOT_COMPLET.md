# Mana Gate — lot complet d’évaluation retrieval GPT v3

Préparé le 11 décembre 2026. **Aucune requête de ce corpus n’a été exécutée par GPT. Aucun changement de moteur. Aucun lancement Codex.**

## 1. Objet et références

Mesurer le candidat stabilisé de recherche entre sessions sur des questions inédites. Ce lot ne demande aucun correctif et ne modifie pas les dossiers R0/R6/R2 ou Graph.

| Élément | Référence |
|---|---|
| Candidat moteur | `472a200aec453bead24ab1bdedadc1829814c966` |
| Binaire candidat Linux existant | SHA-256 `904aba657607496be77f6294820df4d7266ed2938beb76c82e3630149724a1c1` |
| Référence moteur | `ec3a0230f2634d92ba9d3c133667c74aefcc6975` |
| Binaire référence Linux existant | SHA-256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` |
| Base des outils, adaptateur corrigé compris | `ab924a1198dabc75bd21d416fd88f6780a446d87` |
| Sources des questions | `ec3a0230f2634d92ba9d3c133667c74aefcc6975` |
| Corpus | `benchmarks/retrieval/qualification-gpt-v3.json` |
| SHA-256 du corpus | `61343f7f6aa919557869cbf774b1397d50490e0ff97de0f29d187599e070df32` |

Le corpus et les cinq fichiers du présent lot doivent être commités et publiés avant toute mesure. Le lanceur vérifie les empreintes des binaires et la correspondance des outils avec la base figée. Il refuse de tester une compilation nouvelle ou un outil modifié à sa place. Les sources `native/` et `src/` doivent être celles de la base, sans changement local ni nouveau commit moteur.

## 2. Corpus et indépendance

36 questions : 18 françaises, 18 anglaises ; 18 sur une preuve désignée et 18 entre sessions. Les 99 éléments obligatoires sont des extraits littéraux complets pour le point vérifié, pas des réponses reconstituées. Six fichiers sources, chacun dans une session synthétique du même projet :

| Source | Fichier |
|---|---|
| latency | `docs/r2c/PERFORMANCE_LANCEMENT.md` |
| architecture | `docs/reprise/ARCHITECTURE_V2.md` |
| maven-map | `docs/reprise/CARTOGRAPHIE_MAVEN_P1.md` |
| console | `native/src/console_text.rs` |
| tokenizer-origin | `native/vendor/bpe-openai/PROVENANCE.md` |
| toolchain | `scripts/local-validation-env.mjs` |

Les six contenus ont été lus par le connecteur GitHub puis reconstitués localement ; leurs blobs Git exacts concordent. Les 99 éléments ont été vérifiés dans ces octets, avec leurs lignes d’origine. Aucun fichier source n’est commun avec `annotated-v1`, `tuning-v1`, GPT v1 ou GPT v2. Le lanceur revérifie l’absence de source et de requête communes aux **quatre** corpus antérieurs ; le préflight existant vérifie les blobs, les éléments et les catégories.

L’annotation a été faite par GPT, distinct du développeur Claude, sans résultat de recherche sur ces questions. **GPT a vu les échecs antérieurs et proposé des pistes générales : ce n’est ni un audit tiers entièrement aveugle, ni une annotation métier humaine, ni une preuve statistique de généralisation.** L’indépendance porte sur les nouvelles sources/questions et le gel avant passage, pas sur une absence totale de connaissance du projet.

Les documents historiques font foi pour ce qui y est demandé. Leurs anciennes descriptions d’architecture ou de performances ne décrivent pas nécessairement le produit actuel. Ils ne donnent aucune autorisation d’activation, de téléchargement, d’accès ou d’appel fournisseur.

Les cas couvrent langues croisées, contraintes, expressions ambiguës, plusieurs passages et longs paragraphes concurrents. Le vocabulaire ne provient pas uniquement du glossaire. Le rapport de recouvrement lexical reste descriptif : il ne prouve pas qu’une traduction a été nécessaire ni utilisée.

Ne sont pas évalués par ce corpus : réponses absentes, réponse nécessitant deux preuves distinctes, isolation interprojets, succès d’un agent réel, Windows, performances d’une release. La session courante vide est un témoin négatif. `--here` et `--sessions` consultent ici les mêmes six sessions d’un seul projet ; leur égalité ne prouve pas l’isolation.

## 3. Exécution d’un seul lot

Réutiliser le dépôt, le target et les **binaires existants**, sans rebuild, clone, installation ni nettoyage. Partir d’une branche dédiée issue de la base des outils, contenant les cinq nouveaux fichiers commités. Vérifier l’état Git et les processus concurrents avant de changer de branche ; ne pas déplacer un travail en cours.

Commande depuis ce dépôt, avec les chemins réels des deux binaires :

```sh
node benchmarks/run-retrieval-gpt-v3.mjs \
  --candidate=/chemin/existant/mana-472a200 \
  --reference=/chemin/existant/mana-ec3a023 \
  --out=/dossier/neuf/receipts-retrieval-gpt-v3
```

Le lanceur enchaîne :

1. Vérification du corpus publié, des quatre corpus antérieurs, des outils corrigés et des binaires.
2. Autotest du lanceur (32 cas synthétiques sans Mana), préflight complet, autotest aveugle et contrôle synthétique de capture de l’identifiant stocké. Ce dernier réutilise le binaire candidat et ne lance aucune question du holdout.
3. Référence en mode par défaut, candidat en mode par défaut, candidat en mode hybride, référence en mode hybride : un seul passage par condition, chaque fois dans un laboratoire isolé.
4. Rapports par mode, langue et catégorie, différentiel question **et élément** par élément, synthèse et manifeste SHA-256 des reçus. Les répertoires de travail restent conservés.

Une erreur sur un passage est enregistrée ; les passages indépendants continuent. Une incohérence d’empreinte ou de corpus bloque la campagne : ne pas la contourner. Un coût manquant reste inconnu, jamais zéro. Une campagne terminée avec erreurs techniques est nommée comme telle, pas confondue avec une campagne sans erreur.

Le répertoire de sortie doit être neuf. Le lanceur n’écrase pas une campagne précédente, ne supprime rien et ne reprend pas une campagne partielle automatiquement. Ne pas tout relancer après un résultat décevant.

## 4. Protocole inchangé

L’adaptateur est celui du complément corrigé : l’identifiant vient du résultat effectivement créé, jamais d’un exemple `result=...` dans un document.

Le moteur ne reçoit que la requête ; les termes de grep restent ceux de l’annotateur et ce bras est présenté comme assisté. `required`, `expect` et `evidenceSection` appartiennent au correcteur et ne pilotent jamais les recherches ni les relectures.

Les bornes ne changent pas : deux premiers hits valides relus à ±1 ligne, plafond de 40 lignes ; un seul `around` pour grep ; aucune cible inventée. Le moteur peut renvoyer ses passages et `expanded` comme d’habitude. Tous les textes délivrés sont comptés, y compris les métadonnées et les relectures inutiles.

Le mode par défaut et le mode hybride sont explicites, sans hériter de `MANA_RETRIEVAL_MODE`. Le classement, le nombre de hits, le nombre d’appels, les questions, les réponses attendues et la notation ne sont pas modifiés pendant ce lot.

## 5. Lecture des résultats et fin de lot

Publier `docs/r2c/QUALIF_RETRIEVAL_GPT_V3_RESULTATS.md` avec les reçus :
- verdict technique de chaque appel et éventuelle relecture ;
- localisation dans la bonne preuve, complétude initiale et finale, éléments obligatoires et provenance ;
- gains **et pertes de chaque élément exact**, même lorsque le nombre total est inchangé ;
- nombres d’appels, tokens initiaux et cumulés, par langue et catégorie ;
- état des cinq limites connues, sans les effacer sur la seule base d’une amélioration moyenne ;
- versions et empreintes exactes.

Le lanceur distingue réparation d’un échec technique et gain de qualité. Il ne prononce aucun verdict de clôture R2b et n’invente aucun seuil après lecture. Les critères engagés de la roadmap restent applicables. Une décision de changement par défaut, d’intégration ou de diffusion reste séparée.

Les identifiants variables font varier les tokens. L’ordre de grandeur de 3 % observé précédemment n’est pas un intervalle statistique ni une borne garantie ; conserver les chiffres bruts et ne pas attribuer causalement un petit écart ponctuel. Les durées de binaires de développement ne mesurent pas la performance de la release.

**Aucun correctif moteur à la suite immédiate du score.** Le livrable est d’abord le rapport complet, avec un verdict de mesure limité à ce périmètre et une recommandation motivée. Ne pas transformer automatiquement ce corpus en réglage puis réclamer un quatrième corpus. Si une anomalie critique est révélée, la décrire et conserver le candidat pour décision.

Les contrôles ciblés déjà identifiés (texte coupé après 160 caractères, échec d’intégrité entre recherche et relecture) ne sont pas réputés validés par cette mesure sémantique. Les conserver dans la checklist de qualification, avec leur statut réel ; ne pas modifier le produit pour ce lot.

## 6. Autorisations et ressources

Ce lot peut s’exécuter de bout en bout sans nouvel accord entre préflight, mesures et rapport. Il n’autorise pas Codex, une campagne fournisseur, une activation réelle, une fusion dans `main`, une modification des candidats figés ou une suppression. Respecter la dérogation Actions déjà accordée par Bilel, vérifier l’absence de workflows exécutables avant les push et suspendre si les Actions sont effectivement constatées actives.

Conserver `ec3a023`, `2b057e7`, `472a200`, les dossiers de clôture et tous les reçus précédents. Relever le disque avant/après ; aucun build avec l’espace faible annoncé. Le lanceur réserve seulement un minimum de place pour les reçus ; son seuil de 512 Mio n’autorise jamais une compilation.

Préparation GPT : 32 tests synthétiques du lanceur réussis et syntaxe JavaScript vérifiée ; six sources exactes et 99 éléments vérifiés. **Le préflight dans le dépôt complet et les quatre mesures Mana restent à exécuter.**
