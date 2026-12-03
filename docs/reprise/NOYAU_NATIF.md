# Noyau natif et fonctionnement en lecture seule

## Alpha native distribuée

Le noyau est regroupé dans `native/`. Les paquets de plateforme contiennent une seule CLI `mana` et utilisent le serveur MCP du produit. Le routage Git en mémoire est qualifié pour l’installation. Le chemin avec compression et conservation des preuves poursuit sa qualification dans le laboratoire. [Installation, commandes et feuille de route](ALPHA_NATIVE.md) · [Matrice de parité](PARITE_ALPHA.md)

## Décision historique au jalon 903df4e

Poursuivre la qualification du chemin Git autonome en Rust. Sur Windows hébergé, la CLI Rust divise la médiane de Git status par 2,36 et celle de Git diff par 2,33 par rapport à la CLI TypeScript. Le MCP TypeScript déjà démarré reste plus rapide que la CLI Rust froide. Le prochain candidat à la migration est le chemin court Git. Le CLI et le serveur MCP distribués restent ceux de Mana Gate en TypeScript pendant cette qualification.

## Commandes complètes

Vingt répétitions par opération et par architecture sur chaque OS, avec rotation de l’ordre des variantes. Le dépôt synthétique contient des chemins irréguliers, un nom accentué, des répertoires Angular, un identifiant SQLSTATE et une valeur synthétique à expurger. Chaque appel effectue une seule commande Git. Le chronomètre inclut le retour de la représentation et de son enveloppe. Les vérifications de reconstruction, d’empreinte et de lecture croisée suivent la mesure. Les colonnes donnent p50 / p95 en millisecondes.

| Parcours | Windows status | Windows diff | Linux status | Linux diff |
|---|---:|---:|---:|---:|
| Git direct | 39 / 50 | 38 / 43 | 5 / 9 | 4 / 5 |
| CLI TypeScript | 219 / 229 | 217 / 235 | 114 / 129 | 120 / 125 |
| CLI Rust autonome | 93 / 108 | 93 / 107 | 66 / 70 | 66 / 69 |
| CLI Rust déléguant à Node avec un worker BPE natif | 259 / 295 | 261 / 271 | 153 / 157 | 157 / 163 |
| MCP TypeScript persistant | 53 / 61 | 52 / 58 | 12 / 30 | 12 / 15 |
| MCP TypeScript avec worker BPE natif persistant | 52 / 60 | 51 / 59 | 10 / 14 | 11 / 15 |
| Processus Rust persistant, protocole JSON de laboratoire | 31 / 36 | 29 / 35 | 4 / 5 | 4 / 5 |

Le protocole Rust persistant mesure un aller-retour JSON sur stdio. L’exposition des schémas, le routage et les permissions du MCP de production restent à qualifier. La connexion MCP TypeScript a pris 359 ms sur Windows et 215 ms sur Linux. Git exécuté par le processus Rust persistant évite aussi le lancement du processus par Node utilisé pour chronométrer le témoin Git direct.

Sur Windows, les médianes de sortie pour status sont de 281 tokens pour Git direct, 125 pour la CLI TypeScript et 124 pour Rust. Sur diff elles sont de 178, 147 et 147. Les poignées de preuve font varier le compte de quelques tokens. Sur Linux, la médiane CPU de l’arbre de processus pour status est de 120 ms pour TypeScript et 50 ms pour Rust. Le pic RSS médian passe de 64,2 à 70,0 Mio. GNU time mesure le plus grand pic individuel du groupe de processus. Les compteurs de ressources correspondants sont disponibles pour Linux. Ces essais comptent les textes avec o200k_base.

Résultats détaillés et exécution des deux plateformes. [Windows](../../benchmarks/reports/parcours-final-git-windows.json) · [Linux](../../benchmarks/reports/parcours-final-git-linux.json) · [CI du laboratoire](https://github.com/BilelBZB/ManaGate/actions/runs/47120386210)

## Contrôle RTK v0.49.0

Une seconde cohorte alterne RTK, Git et les architectures Mana sur le même corpus. Le laboratoire vérifie le SHA-256 du binaire de référence avant de l’utiliser. Les chiffres ci-dessous sont les médianes de 20 répétitions. La mesure des tokens inclut le texte effectivement retourné.

| Plateforme et commande | Git direct | RTK | CLI Mana TS | CLI Mana Rust | Tokens RTK / Rust |
|---|---:|---:|---:|---:|---:|
| Windows status | 40 ms | 94 ms | 217 ms | 94 ms | 207 / 125 |
| Windows diff | 38 ms | 91 ms | 222 ms | 94 ms | 88 / 147 |
| Linux status | 5 ms | 13 ms | 121 ms | 69 ms | 207 / 125 |
| Linux diff | 5 ms | 13 ms | 127 ms | 69 ms | 88 / 147 |

Le témoin RTK et Mana ont tous deux montré SQLSTATE 40001 sur le diff. RTK a également affiché la valeur synthétique placée à côté du diagnostic. Mana l’a expurgée et a conservé la preuve expurgée. La compression plus forte du diff RTK et son avance en latence Linux restent deux écarts à étudier en gardant cette protection.

Sous Windows, 12 échantillons par commande et par bras mesurent le processus parent toutes les 2 ms. Sur status, le CPU médian échantillonné vaut 62,5 ms pour Rust, 203,1 ms pour TypeScript et 15,6 ms pour RTK. Les pics médians de working set atteignent respectivement 66,7, 46,7 et 10,1 Mio. Sur diff, les valeurs sont 78,1, 234,4 et 31,3 ms de CPU, et 70,4, 47,1 et 10,1 Mio de working set. La résolution du compteur CPU et l’exclusion des descendants limitent la précision. [Contrôle Windows et ressources](../../benchmarks/reports/parcours-rtk-windows.json) · [Contrôle Linux](../../benchmarks/reports/parcours-rtk-linux.json) · [Exécution de référence](https://github.com/BilelBZB/ManaGate/actions/runs/47123516380)

## Composants qualifiés

| Mécanisme | Origine et adaptation | Preuve et limite |
|---|---|---|
| Registre et filtres | Profils RTK embarqués à c089965, parcours Git et registre étudiés sur v0.49.0 à b1c0dc0. Une seule table TypeScript exportée en CI alimente le prototype Rust. | 151 corps de filtres conformes aux sorties attendues. 302 comparaisons des flux protégés sur succès et échec. La résolution des noms et arguments est exercée hors shell. |
| Formatage Unicode | Adaptation du contrôle rapide par longueur en octets, puis découpe par caractères de Distill, révision 0f2dd0a. | Les 302 textes du corpus RTK ont le même nombre de tokens que l’encodeur o200k_base indépendant. Les marqueurs spéciaux sont du texte ordinaire. |
| Git, arbitrage et preuves | Exécution native explicite de Git, capture simultanée des deux flux, expurgation, SHA-256 par flux et empreinte composée selon le contrat TypeScript. Le coût inclut la référence. | Chaque sortie Git enregistrée est reconstruite. La CLI de laboratoire vérifie l’empreinte avant restitution. Le lecteur de pages TypeScript ouvre les preuves Rust du corpus. |
| Vieillissement | Révision SQZ 68cccfb, seuils de 10, 20 et 30 tours et extraction de signatures adaptés au rappel. L’âge est un argument explicite. | Chaque aperçu est produit à partir d’une preuve lue et vérifiée. Le diagnostic SQL du diff reste visible à 30 tours. L’âge et la présence sur disque ne prouvent pas qu’un agent connaît la preuve. |
| Expurgation | Règles partagées avec le moteur TypeScript, contrôle UTF-8 et traitement des secrets traversant les blocs. | 496 documents synthétiques comparés pour l’expurgation avec quatre contrôles supplémentaires de flux longs. Les champs démesurés ressemblant à des justificatifs d’accès sont expurgés de façon conservatrice. |
| Maven | Le reducer TypeScript reste responsable des résultats Surefire/Failsafe, des omissions et du statut des tests. | Les flux expurgés des 13 fixtures, soit 26 flux, sont égaux. Sur les mêmes assertions critical.yaml, TypeScript satisfait 13 fixtures sur 13 et le repli Rust vers les flux seuls en satisfait zéro. Les détails par fixture identifient les statuts, IDs et preuves XML manquants. |

Les deux tokenizers Rust sont épinglés dans le Cargo.lock de laboratoire. Dans la première comparaison du sélecteur, bpe-openai donnait 46 ms à froid pour 220 ms en TypeScript. Sur la révision enrichie du laboratoire, les médianes sur les mêmes 13 cas sont de 57 ms contre 279 ms. Le binaire de recherche Linux avec bpe-openai pèse 33,6 Mio et celui avec tiktoken-rs 6,3 Mio. La distribution multiplateforme devra intégrer les mises à jour des tables, le contrôle d’intégrité des binaires et le coût de maintenance. [Sélecteur initial](../../benchmarks/reports/parcours-native-replay.json) · [Sélecteur enrichi](../../benchmarks/reports/parcours-final-selector.json) · [Parité détaillée](../../benchmarks/reports/parcours-final-parity.json)

Le contrôle indépendant a aussi récupéré six preuves produites en concurrence, rejeté une copie altérée et restitué 700 000 octets en conservant stderr expurgé et le code 7. Neuf demandes de capture ont lancé exactement neuf processus. [Contrats de preuve et de quota](../../benchmarks/reports/parcours-final-contract.json) · [Comparaison Maven](../../benchmarks/reports/parcours-final-maven-parity.json) · [CI de vérification](https://github.com/BilelBZB/ManaGate/actions/runs/47122361915)

## Mesures sur le poste

Sur la série instrumentée de 40 processus CLI, le bootstrap Node médian coûte 34 ms. Les imports de la CLI et du module d’exécution coûtent respectivement 41 et 32 ms. La vie du processus Git jusqu’à la fermeture des flux représente 279 ms. Le tokenizer indexé totalise 54 ms, la réduction 34 ms, l’expurgation 1,5 ms, la classification 0,27 ms, les écritures instrumentées de métadonnées 7,6 ms, l’écriture du résultat réduit 6,2 ms, le verrouillage 2,3 ms et la sérialisation JSON 0,04 ms. Ces mesures sont imbriquées. Une seconde sonde sur 20 processus frais donne 2,7 ms pour charger les données des profils et 0,70 ms pour compiler volontairement les regex de tous les profils. Le chemin Git compile zéro profil TOML.

Les séries Windows locales successives ont aussi montré une régression apparente sur status, de 530 à 713 ms en médiane. Elles n’alternaient pas les versions dans chaque répétition. La cause de cet écart reste indéterminée. Les comparaisons d’architecture ci-dessus alternent les variantes sur un même runner. [Avant](../../benchmarks/reports/parcours-architecture-before.json) · [Après](../../benchmarks/reports/parcours-architecture-after.json) · [Profils](../../benchmarks/reports/parcours-registry-profile.json)

## Recette Codex

Le profil projet s’active avec `mana activate codex --minimal`. Le bloc géré contient 83 tokens o200k_base dans le projet synthétique. Le flag `--mcp` ajoute le profil MCP de contexte. `mana deactivate codex` retire le bloc en conservant les ajouts utilisateur extérieurs. Le client garde le contrôle du shell, des autorisations et du sandbox.

`mana reduce --memory -- git status` rend stdout et stderr expurgés sur leurs canaux d’origine avec le code du processus. `MANA_STORAGE=memory` active la même politique pour un processus. L’adaptateur mémoire utilise les flux et la contre-pression. Une écriture de stockage refusée avant le démarrage active ce parcours automatiquement pour `mana reduce`. Une perte de quota en cours de capture déclenche la restitution du préfixe confirmé puis du flux courant. Un refus lors de la publication des métadonnées restitue les deux flux capturés. Dans ces cas, l’agent reçoit le résultat directement. La politique mémoire désactive aussi le fichier de profiling hérité. Une commande finie conserve son délai de terminaison et les permissions appliquées par le client.

Sur trois contrôles Sol distincts, l’agent a correctement identifié la branche, le fichier modifié et la valeur métier. Les deux appels Mana ont abouti pour chaque contrôle. Le contrôle lecture seule a créé zéro preuve. En workspace-write, l’agent a également choisi le mode mémoire pour la consigne de consultation seule. Le contrôle exigeant de garder les deux preuves les a effectivement retrouvées dans le cache du projet. Les traces source sont conservées localement. Les rapports publiés contiennent les compteurs fournisseur, les résultats et les empreintes des traces. Ces contrôles fonctionnels ne mesurent pas une économie globale de mission. [Lecture seule](../../benchmarks/reports/parcours-sandbox-read-only.json) · [Workspace-write](../../benchmarks/reports/parcours-sandbox-workspace.json) · [Contrôle de persistance](../../benchmarks/reports/parcours-sandbox-retention.json)

## Portée de la migration

Pour le premier lot candidat, conserver le format des preuves, le lecteur de pages et une seule commande installée. Les seuils de sortie doivent permettre le retour aux flux expurgés en cas de perte du stockage. La promotion du chemin Git demande encore les tests de terminaison de l’arbre des processus, la rétention concurrente, la compatibilité des métadonnées avec tous les consommateurs, les sorties Git explicitement formatées et la qualification des paquets natifs. L’indexation Angular et le reducer Maven structuré conservent leur implémentation TypeScript.

Le laboratoire est volontairement hors du paquet npm. Le workflow manuel compile sur les runners disposant d’une toolchain et d’au moins 10 Gio libres. Les dépendances npm et les sources de recherche existantes sont réutilisées sur le poste. Le premier relevé disque indiquait 4,43 Gio libres et des relevés ultérieurs 46,1 puis 47,5 Gio. L’inventaire local couvre 126 emplacements et comporte 16 erreurs de lecture. Le plan nominatif reste dans le dossier local ignoré. Aucun cache, worktree ou jeu de preuves utilisateur n’a été supprimé.
