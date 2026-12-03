# Résultats de qualification de l’alpha native

Les paquets et le parcours de laboratoire sont vérifiés séparément. Le test d’installation extrait chaque archive dans un chemin contenant des espaces et lance la CLI depuis un autre projet. Git en mémoire doit fonctionner avec un démarrage Node rendu impossible. Un autre appel passe par TypeScript, écrit un seul marqueur, expurge sa sortie et rend le code 9. Les tests interrogent aussi le format Git explicite et vérifient l’absence de preuves en mode mémoire. [Installation et utilisation](ALPHA_NATIVE.md)

## Comparaison Git avec RTK v0.49.0

Chaque cellule indique la médiane, le p95 en millisecondes et le nombre médian de tokens rendus. Les 20 appels par commande et par bras alternent sur le même dépôt synthétique par système. Les bras froids démarrent un processus, avec cache du système déjà alimenté. Sous Linux, les trois processus froids reçoivent la même instrumentation. Le bras Rust persistant comprend l’enveloppe JSON de son protocole de laboratoire.

| Système et commande | Git natif | RTK | Rust CLI avec preuve | Rust persistant avec preuve |
|---|---:|---:|---:|---:|
| Linux · git status | 5.5 / 6.0 / 281 | 12.8 / 14.4 / 207 | 10.2 / 11.1 / 125 | 3.8 / 4.5 / 149 |
| Linux · git diff | 5.0 / 5.6 / 178 | 12.1 / 13.0 / 88 | 10.5 / 11.7 / 147 | 3.5 / 3.9 / 167 |
| Windows · git status | 34.5 / 38.5 / 281 | 82.6 / 93.8 / 207 | 55.9 / 62.0 / 125 | 35.4 / 40.6 / 149 |
| Windows · git diff | 33.5 / 39.4 / 178 | 78.3 / 84.5 / 88 | 56.0 / 64.5 / 147 | 34.8 / 40.7 / 167 |

Le contrôle Mana conserve les deux flux expurgés. Le banc vérifie leur empreinte, leur récupération native, la lecture par le lecteur TypeScript et la présence du diagnostic SQL dans le diff. RTK est lancé avec ses propres réglages. Le nombre de tokens dépend aussi du contenu gardé et de la valeur aléatoire du reçu. Cette cohorte mesure des sorties de commandes git. La consommation fournisseur d’une mission reste à mesurer. [Rapport, compteurs CPU et mémoire](../../benchmarks/reports/native-alpha-validation.json) · [Exécution de qualification](https://github.com/BilelBZB/ManaGate/actions/runs/47187687426)

## Coût du BPE et paramètres Cargo

Dans la comparaison isolée sur 48 fichiers ASCII, le profil retenu a donné 4,98 ms de médiane avec l’index de rangs et 49,61 ms en forçant l’encodeur complet. Le CPU médian mesuré sur l’arbre passe de 48,82 à 4,87 ms. Le pic mémoire médian observé passe de 71 620 à 20 052 Kio. Les deux modes comparent exactement les tokens et incluent le reçu réellement émis. Un diff vide en mode automatique a donné 2,74 ms et zéro preuve, contre 4,78 ms avec conservation explicite.

| Profil, opt-level 3 | Compilation s | Pic de compilation Mio | Binaire du laboratoire Mio | Git status p50 / p95 ms |
|---|---:|---:|---:|---:|
| 16 unités, LTO par défaut de Cargo | 71.9 | 725.7 | 36.68 | 5.13 / 6.32 |
| 1 unité, LTO false | 52.7 | 454.0 | 36.28 | 4.98 / 6.29 |
| 1 unité, LTO thin | 72.7 | 1090.4 | 36.28 | 5.08 / 6.05 |
| 1 unité, LTO full | 70.2 | 1088.3 | 36.14 | 5.11 / 6.20 |

La configuration retenue est opt-level 3, une unité de génération, strip activé, LTO false et panic unwind. Une compilation propre par profil a été chronométrée sur le même runner avec des cibles séparées et les dépendances déjà téléchargées. Le BPE explique ici davantage l’écart à froid que le LTO. La variante panic abort n’a pas été qualifiée pour la gestion des erreurs et des preuves. [Données du profilage](https://github.com/BilelBZB/ManaGate/actions/runs/47183357349)

## Contrats vérifiés

- Suite produit sur les trois systèmes et corpus de 28 fixtures. Les 99 tests historiques sont conservés et un test de bail de rétention porte le total à 100.
- Six captures concurrentes, corruption refusée, refus d’écriture, isolation entre sessions, quota de rétention nul pendant une écriture et récupération des deux flux après dépassement du budget. Le test des deux flux compte les exécutions du producteur indépendamment de la CLI. Le contrôle complémentaire à 64 Mio et à 64 Mio + 1 vérifie les empreintes des octets transmis, le rappel au plafond et l’absence de publication au-delà.
- Corps de 151 filtres, 307 décisions de routage, 302 comparaisons des flux protégés et 1 648 comptes BPE indépendants. Les tests incluent Unicode, octets invalides et caractères privés qui ressemblent à des marqueurs internes.
- Sur Linux et macOS Intel, annulation par signal et délais avec descendants. Sous Windows x64, délais et arrêt du Job Object avec descendant vivant, y compris après la sortie de son parent. L’annulation interactive Windows au clavier reste à qualifier séparément.
- PostgreSQL, recherche, lectures et outils JavaScript ont 17 cas supplémentaires sur observations. Les contrôles Git et recherche lancent aussi des exécutables réels, selon leur disponibilité sur chaque runner. Les 13 fixtures Maven gardent leur moteur TypeScript.

Les résultats natifs avec conservation des preuves décrivent le laboratoire. Le paquet installe le chemin Git mémoire et utilise le moteur TypeScript pour les commandes persistantes. Le MCP Rust, la migration Maven/Liquibase, les benchmarks fournisseur et l’interface Ratatui/Crossterm relèvent des étapes décrites dans la feuille de route.

## Poste de travail et conservation

Un seul worktree a été utilisé. Le volume C: indiquait 45,27 Gio libres avant les travaux et 44,74 Gio lors de la préparation de la livraison. Ces valeurs concernent tout le poste. Huit dossiers de rapports CI récupérés dans .tmp-dist totalisent 1 710 049 octets à ce point de mesure. Les dépendances Node et les sources de recherche existantes ont été réutilisées. Les builds Cargo, les preuves synthétiques volumineuses et les archives de distribution ont été produits sur les runners. Les caches Maven, les archives de recherche et C:\tmp ont été conservés.
