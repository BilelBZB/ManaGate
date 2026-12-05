# OpenJarvis et qualification P3 sous Windows

Base Mana `861d2b0ede86d5ca375558d96ea600d9e1492fcb`. Le lot concerne le banc local et la confidentialité des erreurs de masquage. Les agents conservent leurs instructions, les cinq schémas MCP et leurs politiques de sélection.

## Provenance et périmètre distribué

La révision OpenJarvis est `bffb8bbc1cfc7496887df7485c36c2f089e22411`, sous Apache-2.0. Les 15 blobs sont conservés à l’identique dans `references/upstream/snapshots/openjarvis/`. Le manifeste donne leur chemin, taille, identifiant de blob Git et SHA-256. Le test OJ0 recalcule les trois valeurs hors ligne. L’archive npm simulée inclut uniquement la licence de ce répertoire. [Révision amont](https://github.com/open-jarvis/OpenJarvis/tree/bffb8bbc1cfc7496887df7485c36c2f089e22411) · [Manifeste](../../references/upstream/research.lock.json)

| Fichiers OpenJarvis | Usage dans Mana |
|---|---|
| `gate/benchmark_gate.py`, `gate/regression.py` | Adaptation JS de la comparaison dans `benchmarkGate`. Mana contrôle la référence stable, la dernière acceptation, l’identité de l’évaluateur et chaque invariant critique. |
| `optimize/optimizer.py`, `openjarvis-learning/src/optimize/engine.rs` | Les deux implémentations de `compute_pareto_frontier` existent au SHA épinglé. Mana adapte la dominance multicritère pour les paires et écarte les mesures inconnues du classement. |
| `gate/cold_start.py`, `plan/risk_tier.py`, `evals/core/types.py`, `evals/core/splits.py` | Références de recherche. Le registre, les missions scellées et les états de Mana gardent leur propre contrat. |
| Six fichiers de tests Python et tests intégrés au fichier Rust | Corpus de référence archivé. Les cas transposés en JavaScript couvrent le progrès, la régression, l’absence d’évaluation, les ex æquo et les candidats dominés. Les suites natives OpenJarvis n’ont pas été exécutées. |

## Qualification des mesures

`node benchmarks/p3/report.mjs` rapproche les reçus privés du registre partagé et sépare les clients. La clé commune comprend mission, empreinte de fixture, client/version, modèle/effort observés, configuration, produit, vérificateur et répétition. Le traitement a sa propre version. Une réservation compte même si son reçu final manque. Un compteur inconnu apparaît sous la forme `null`. Les compteurs de cache et de raisonnement sont des sous-ensembles. Une consommation partielle disponible dans un journal interrompu constitue une borne basse.

Les états sont `OK`, `FAIL`, `TIMEOUT`, `HARNESS_ERROR`, `UNKNOWN` et `INVALID_ACCESS`. L’adoption et la réussite des tests indépendants sont deux champs distincts. La porte refuse la séquence 0,60 → 0,80 → 0,70 au dernier pas. La frontière de Pareto demande des candidats comparables avec qualité suffisante et coûts connus. Aucune décision ne reconfigure le produit.

Le compteur distingue les appels aux cinq outils MCP, les succès observés, les commandes réitérées après erreur et les répétitions à code de sortie nul. Un `mana recall --ranges` est un rappel groupé. Les opérations opaques gardent une attribution inconnue. Le banc ne mesure aucune adoption pour une cellule qui n’a pas démarré.

## Masquage F14

Avant correction, un masque TypeScript qui levait une exception contenant le texte d’entrée pouvait le restituer dans son diagnostic. Le défaut a été reproduit sur les parcours en flux et en mémoire. Un lecteur Rust défaillant pouvait également exposer le contenu de son erreur. Les erreurs remontées ont maintenant un message fixe. Rust conserve la catégorie d’erreur IO. Quand la capture TypeScript échoue, elle draine l’enfant sans rejouer la commande ni publier ses métadonnées. Les tests injectent un secret synthétique, vérifient les fichiers partiels, le rappel RAW et canonique, le refus d’export Bridge et le repli de stockage. La portée de cette preuve est celle des points de défaillance injectés.

## Pilote sous le compte habituel

Le chemin expérimental s’appelle par `node benchmarks/p3/real.mjs --post-access A1`. Il conserve l’autorisation unitaire, le registre avant lancement, le contrôle d’abonnement, le cache Maven et les reçus à blanc et `full` au HEAD propre. Il exige l’assertion publique de départ avant la réservation. Un Job Windows borne le client et ses descendants. La collecte vérifie la proposition après leur arrêt, puis reconstruit le dossier du correcteur à partir des entrées publiques et des deux fichiers autorisés.

L’audit examine les événements du client. Une cible externe identifiée invalide la cellule. Un script opaque, un outil non classé, une lecture interne MCP invisible, un journal incomplet ou des coordonnées non vérifiables imposent une revue. Le Job établit le drainage des processus. Il ne fournit pas un journal système de toutes leurs lectures. **La détection a posteriori n’empêche pas un accès.** Seules les cellules suffisamment observables et non invalidées entrent dans la comparaison.

### Préparation de la mission freight

| Contrôle Windows | Résultat observé |
|---|---|
| Maven 3.9.16 hors ligne, fixture publique sur le compte habituel | Le test atteint l’assertion `P3_PUBLIC_freight` et échoue pour la règle métier prévue. |
| Maven dans le sandbox Codex, JDK 21 | L’ouverture du témoin Maven en écriture est refusée et l’empreinte du cache reste identique. Javac échoue pendant la fermeture des ressources du compilateur avant Surefire. |
| Autres vérifications | Un autre JDK 21, un JDK 23 ciblant Java 21, un cache en chemin court, le profil de travail natif et la préparation de 63 JAR du classpath public dans le dépôt propre à l’essai n’ont pas qualifié l’assertion dans le sandbox. |
| Coût de diagnostic | Une copie partagée de 855 fichiers Maven, 46 162 897 octets. L’essai distinct avec 63 JAR a ajouté 36 646 048 octets. Les essais sont conservés. |

Le relevé initial était de 28,60 Gio libres. La commande de précontrôle `node benchmarks/p3/owner-preflight.mjs` rend 2 si l’assertion manque et expose les empreintes avant/après. Le témoin hors sandbox sert uniquement au diagnostic du banc.

L’entrée réelle A1 s’est arrêtée avant réservation. Le reçu privé `preflight-A1-2f0ff69f-862f-4159-9411-7f6251f0b818.json` indique `readOnly=true`, `unchanged=true`, `business=false` et `javac-resource-close`. Le SHA-256 du cache est identique avant et après, `ef79e56fcee7b0c7ecf2a2b36bca339a6df0e0a888cc4e34291c36f79c2e2524`. La reprise du pilote dépend d’une compilation de la fixture qui atteigne l’assertion publique sous les permissions normales du client.

| Client | N / R / H0 | Sessions de cette campagne | Entrée, cache, sortie, raisonnement | Vérification métier, latence, adoption |
|---|---|---:|---|---|
| Codex | Aucun lancement | 0 / 12 | Aucune consommation de cellule | Non mesurés |
| Claude Code | Aucun lancement | 0 / 6 | Aucune consommation de cellule | Non mesurés |

La connexion ChatGPT de Codex et la connexion Pro de Claude Code ont été observées. Les métadonnées de connexion Claude disponibles n’établissent pas l’exclusion des crédits supplémentaires. La porte OJ1 refuse la promotion en l’absence d’évaluation. Aucun gain fournisseur ne peut être calculé. [Facturation des crédits Claude](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)

## Reproduction et retour arrière

### Diagnostic Maven du pilote Windows

La tentative ultérieure avec le JDK hors profil atteint l’assertion publique. Le point bloquant du pilote est désormais le confinement du correcteur. [Qualification Maven et mission Node pour revue](P3_JDK_ET_REVUE_NODE.md)

La reproduction hors fournisseur utilise la fixture publique `freight`, Maven hors ligne et le même profil Codex que le pilote. Les quatre exécutions ci-dessous échouent pendant la fermeture des ressources de javac, avant Surefire.

| Essai | Résultat observé |
|---|---|
| Environnement historique | Maven sort avec le code 1 avant l’assertion publique. |
| `TEMP`, `TMP`, `MAVEN_OPTS` et `JAVA_TOOL_OPTIONS` dirigés vers `.tmp` dans la cellule | La JVM crée son fichier temporaire au bon endroit. La compilation échoue toujours. |
| Même environnement avec `-Dmaven.compiler.fork=false` | Même échec avec le compilateur dans le processus Maven. |
| Seul `.tmp` est inscriptible, projet placé sous `.tmp/work` | Le témoin à côté de `.tmp` refuse l’ouverture en écriture. Même échec Maven. |

Le banc utilise désormais un répertoire temporaire physique par cellule et par correcteur. Il remplace les options JVM héritées et exclut le contenu temporaire des modifications soumises. Le profil de permissions reste identique.

`node benchmarks/p3/owner-preflight.mjs --diagnose-javac` rejoue le contrôle Maven, puis teste deux archives dans ce même sandbox, un JAR synthétique créé par Java et un JAR Spring lu dans le cache. Avec Corretto 21.0.10, la lecture ZIP et le montage réussissent pour les deux. La résolution du chemin physique et la fermeture du système de fichiers ZIP lèvent chacune `AccessDeniedException`. Le code du JDK appelle `Path.toRealPath()` pendant la fermeture et examine les composants du chemin sous Windows. L’identité du premier composant refusé reste inconnue. [ZipFileSystemProvider du JDK 21](https://github.com/openjdk/jdk21u/blob/master/src/jdk.zipfs/share/classes/jdk/nio/zipfs/ZipFileSystemProvider.java)

Les trois essais gardent les 855 fichiers du cache en lecture seule et la même empreinte SHA-256 avant et après. Le précontrôle reste rouge tant que Maven n’atteint pas l’assertion publique avec ce profil. Les sessions fournisseur consommées pour ces essais sont au nombre de zéro.

### Qualifications précédentes

Sur `bc172c13d9925007848347f937c183b1479f92d1`, le reçu Windows `2026-12-05T20-49-28.776Z-31008` donne 21 contrôles réussis. Les 25 contrats P3 et les 29 fixtures passent. La suite Node générale compte 199 tests réussis et un ignoré (privilège de lien symbolique). Le noyau Rust compte 19 tests réussis et un ignoré (capture de terminal interactif).

La répétition `dry-1796504064281.json` couvre les cinq cas prescrits sur ce même SHA. Le correcteur accepte H0 sans adoption et refuse le correctif H1 incomplet. Les coûts locaux permanents mesurés sont 0 token pour N, 291 pour les instructions R, 500 pour les schémas H0, 535 pour H1 et 500 pour H2. L’indication conditionnelle H2 coûte 20 tokens dans ce cas. Le delta d’instructions et de schémas introduit par OJ1 est nul. Ces mesures proviennent d’un agent factice.

Les sources OJ0 sont au commit `5c0fc8f`. Les tests ciblés s’exécutent après la compilation TypeScript par `node --test benchmarks/p3/qualification.test.mjs benchmarks/p3/f14.test.mjs`. Le contrôle d’ensemble utilise `node scripts/validate.mjs full` avec la toolchain locale. Les reçus horodatés sont conservés sous `.mana-validation/`. Les comptes, tâches et travaux Windows d’isolation restent indépendants de ce protocole.

Pour revenir sur le lot, créer des commits `git revert` sur la branche en ordre inverse de `git log 861d2b0..HEAD`. Les décisions sur OJ2 à OJ7 sont reportées.
