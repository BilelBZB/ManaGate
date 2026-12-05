# Freight sous Windows et mission Node pour revue

## Résultat Maven

Avec Corretto 21.0.10, le JDK provisionné laisse lire le lanceur et la table de symboles. Sous le jeton du client, la résolution Java des chemins échoue et la fermeture de `ct.sym` lève `AccessDeniedException`. La copie physique hors profil conserve l’empreinte Mana de l’arborescence, calculée sur les noms, tailles et octets des fichiers, `663cc78f8a02068e9a7fc40f18239e38fbdb6dcacf5fd85a771a3ed1a095550b`. Elle occupe 343 539 177 octets logiques.

Avec cette copie, la JVM résout le lanceur et ferme `ct.sym`. Le précontrôle Windows atteint `P3_PUBLIC_freight` et l’assertion JUnit sur le projet initial. Le cache Maven compte 855 fichiers et conserve le SHA-256 `ef79e56fcee7b0c7ecf2a2b36bca339a6df0e0a888cc4e34291c36f79c2e2524`. L’ouverture en écriture du témoin échoue.

Pour reproduire, configurer dans le processus opérateur `MANA_P3_CELL_ROOT`, `MANA_P3_TAIL`, `JAVA_HOME`, `MANA_P3_MAVEN` et `MANA_P3_NODE` avec leurs chemins physiques hors profil. `MANA_P3_CODEX` désigne le client. `MANA_P3_PRIVATE_WORK` désigne un dossier de travail déjà protégé, distinct du coffre `MANA_P3_ORACLE_DIR`. Le banc vérifie un refus de lecture avant d’y déposer les références synthétiques. La configuration Maven et son dossier personnel sont propres à chaque essai. Les variables de compilation sont appliquées dans le processus enfant après le réglage de PATH par le client.

~~~powershell
node benchmarks/p3/owner-preflight.mjs --diagnose-javac
node benchmarks/p3/owner-preflight.mjs --grader-check
node scripts/validate.mjs fast
node benchmarks/p3/dry.mjs
~~~

## Correcteur et décision fournisseur

Sur l’installation provisionnée, le premier préfixe refusé par `Path.toRealPath()` est `C:\ManaGate-P3\tools`. Le fichier `ct.sym` reste directement lisible. Dans la copie sous `C:\ManaGate-Cells\tools\jdk`, la sonde vérifie le chemin physique de l’exécutable et de l’archive, puis monte et ferme celle-ci.

Le correcteur demande le profil Codex avec réseau désactivé, un seul espace de travail inscriptible et les outils de compilation en lecture seule. La sonde tente de lire et d’ouvrir en écriture un témoin dans un dossier frère, d’ouvrir en écriture un fichier de la chaîne de compilation et de joindre un serveur éphémère sur la boucle locale après un contrôle positif depuis l’hôte.

Sur le poste testé, le fichier frère est lisible et la connexion TCP locale aboutit. Les écritures témoins sont refusées. Ce résultat suffit à suspendre le pilote avant réservation. La connectivité Internet n’a pas été testée. Une erreur ou une preuve incomplète produit également `HARNESS_ERROR`. La sonde est répétée dans le dossier du correcteur avant toute exécution de soumission. Le contrôle a posteriori des journaux de l’agent reste expérimental. L’absence d’accès détecté ne prouve pas l’isolation.

## Mission de contrôle proposée à la revue

La mission publique `benchmarks/p3/fixtures/occupancy` demande de produire un rapport d’occupation de postes à partir de réservations révisées. Elle exerce la recherche de règles, la sélection de deux modules, la lecture de tests et la vérification d’un correctif. Elle utilise Node et sa bibliothèque standard. L’empreinte de la fixture est figée dans `benchmarks/p3/node-rehearsal.mjs`. Les empreintes des trois fichiers privés figurent dans `sealed.mjs`. Les fichiers eux-mêmes restent dans le coffre ou dans les espaces de répétition privés.

La commande `node benchmarks/p3/node-rehearsal.mjs` accepte uniquement les cas synthétiques prédéfinis sur un commit propre. Elle reconstruit un projet de correction neuf, vérifie le manifeste public et les deux fichiers modifiables, puis lance les tests publics et indépendants avec le Node provisionné. Le cache npm et le temporaire sont propres à chaque dossier. Aucun paquet npm n’est nécessaire. Les cinq cas couvrent la base en échec métier, le correctif partiel, la référence complète, la modification du test public et une modification inconnue. Les deux derniers sont refusés avant exécution du code proposé. Le reçu privé `node-dry-*.json` contient le SHA et les verdicts.

Revue attendue dans l’ordre ChatGPT puis Claude. Vérifier la représentativité de la mission, le périmètre des modifications, le scellement de l’oracle et les verdicts de la répétition. La mission reste absente de la matrice fournisseur. Le confinement du correcteur reste une condition préalable pour mesurer une soumission réelle, y compris en Node.

Pour les fichiers de test Node, le banc vérifie que le répertoire et les fichiers sont physiques et utilise `--preserve-symlinks` et `--preserve-symlinks-main`. Dans le dossier privé, le chargement ESM ordinaire tentait un `lstat` sur un répertoire parent inaccessible. Le reçu incomplet de ce premier essai est conservé. Les options de résolution n’accordent aucun droit supplémentaire.
