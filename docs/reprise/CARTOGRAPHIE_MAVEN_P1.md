# Maven et Liquibase — cartographie P1

Cartographie établie avant le portage du collecteur. Le processus qui lance Maven garde l’autorité sur l’état du processus. Chaque ligne décrit d’abord le chemin de 0270fa2 puis le chemin implémenté du lot. Le chemin TS sert d’oracle.

| Étape | Avant | Après le portage |
|---|---|---|
| Préparation | Node, `executeManaCommand` et `prepareMaven` | Node, mêmes fonctions et mêmes arguments |
| Inventaire initial | Node, `reportFiles` de `reducers/maven/reports.ts`, empreinte stat | Node, même inventaire pour comparer les fichiers et permettre le repli |
| Exécution | Node, `runCommand` dans `executeManaCommand` | Node, exactement le même lancement |
| Découverte après exécution | Node, `reportFiles` | Rust, `maven::collect` depuis le répertoire du projet. Les observations déjà capturées par le client ne parcourent pas le disque |
| Fraîcheur et utilisabilité | Node, `collectReports` | Rust, détection des fichiers liés et des mutations pendant lecture. Node rapproche la marque finale de la marque avant lancement et signale les rapports périmés |
| Projection XML | Node, `projectReport`, ou Rust sur demande, `maven::xml` | Le collecteur appelle la projection Rust dans le même processus pour chaque fichier |
| Expurgation | Politique TS de `value.ts` et politique Rust générée | Même politique, appliquée en Rust à la projection, puis validation commune avant archivage |
| Preuves et empreintes | Node, `collectReports` hache les octets XML et écrit la projection avec son index | Rust hache les octets du descripteur lu. Node écrit le même index et les mêmes JSON canoniques |
| Restitution | Node, `reduceMaven`, ou Rust `maven::from_bytes`, `liquibase::from_bytes` | Rendu natif existant en mode natif, repli TS sur les flux déjà capturés |
| Stockage, session, métriques, rappel | Node, `finalizeResult`, `SessionStateStore.deliver`, `ResultStore` | Mêmes contrats, même stockage |

Liquibase autonome n’émet pas de rapports Surefire ou Failsafe. Ses fixtures sollicitent le parseur des changesets et les diagnostics SQL. Les rapports Maven qui contiennent une cause Liquibase suivent le parcours Maven. Aucun accès à une base applicative.

Source consultée : RTK `b1c0dc00649c50fbe8930f849c800d4d6ca12091`, `src/cmds/jvm/mvn_cmd.rs`, `detect_phase` et les listes de frames de framework. Le lot conserve la machine de rendu existante dans `native/src/maven/lanes.rs`. Le collecteur de fichiers est spécifique aux preuves Mana.

### Activation locale

Dans PowerShell, `$env:MANA_RENDERER="native"` sélectionne le collecteur et le rendu installés pour `mana run -- mvn -o test` ou `mana run -- mvn -o verify`. `$env:MANA_RENDERER="ts"` sélectionne le chemin TypeScript. `mana coverage result last` vérifie les empreintes des flux et des rapports. `mana result report <id> <numéro>` lit une projection archivée. La commande de collecte est privée au binaire installé et lit le projet courant. Le serveur de rendu persistant accepte uniquement des observations.

### Qualification reproductible

`node scripts/validate.mjs full` compare les projections aux 14 cas Maven et aux deux cas Liquibase. `node scripts/validate.mjs release` extrait l’archive et passe un échec puis un succès avec avertissements par le lanceur distribué. `node benchmarks/maven-p1-paired.mjs <CLI-TS-de-référence-absolue> <binaire-installé-absolu>` vérifie le diagnostic métier et mesure cinq paires alternées sur le même projet Spring préparé hors ligne. Les deux passages de préparation sont exclus. `node benchmarks/stock-ratio.mjs <rtk.exe> --rounds 5` mesure séparément les flux Spring, Angular et SQL par le chemin historique de capture du client.

Après la première qualification, le p95 dépassait le témoin de 6,36 %. Le collecteur et le rendu Maven partagent désormais un processus Rust limité au répertoire de la commande et fermé à la fin de la réduction. Le canal générique du serveur MCP conserve son protocole sur données en mémoire. Les rapports Maven structurés certifiés passent directement à la restitution quand leur intégrité impose la représentation canonique.

### Résultats sur Windows x64

Les cinq paires Spring hors ligne ont retrouvé le défaut de `StockControllerTest` à chaque exécution. Le témoin a été recompilé depuis `0270fa2` et le candidat a été exécuté depuis l’archive extraite.

| Temps mural | Base | Collecte et rendu mutualisés | Variation |
|---|---:|---:|---:|
| p50 | 6790 ms | 6959 ms | +2.49 % |
| p95 | 7401 ms | 7413 ms | +0.16 % |

Avec cinq paires, le p95 correspond au maximum. Le rapprochement des processus ramène les deux quantiles dans la marge de 3 %. La collecte native reste activable par `MANA_RENDERER=native`. Le parcours installé a vérifié un seul lancement par commande, un échec SQL, un succès avec avertissements, les empreintes des rapports et les codes de sortie.

Le banc stock historique reçoit les flux de `mana observe`. Ses médianes de ratio Mana/témoin sont spring 0.1266, angular 1, sql 1. Le seuil Spring de 0,1257 correspond à 229.4 tokens sur ce témoin, pour 231 livrés. Le ratio de départ sur ce même poste était 0,1274. Le banc de capture client ne consulte pas les fichiers XML du chantier.

Une relecture des cinq résultats reproduit exactement les 231, 231, 234, 231 et 230 tokens débités. En remplaçant seulement l’identifiant du résultat par le témoin fixe `AAAAAAAA`, chaque texte coûte 227 tokens. Ce contrôle isole l’effet BPE de l’identifiant. Les mesures officielles gardent les identifiants réels pour permettre la récupération.
