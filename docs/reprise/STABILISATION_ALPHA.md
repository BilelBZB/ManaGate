# Stabilisation depuis le socle 61084e2

## Diagnostics et preuves

Maven émet trois faits distincts, par exemple `process_exit=0 build=PASS test_status=UNVERIFIED` si le processus termine normalement avec un marqueur de succès Maven et sans rapport frais. La preuve des tests dépend des rapports Surefire ou Failsafe attribuables à l’exécution. Les cas vides, ignorés, incohérents et partiels ont leur propre statut. Un rapport observé avant la commande puis inchangé est périmé, y compris si sa date est dans le futur. Le mode d’observation d’une sortie cliente ne dispose pas de cet instantané. Une exécution Maven simultanée dans le même répertoire de build peut toujours rendre ambiguë l’attribution d’un XML modifié.

Les identifiants de tous les tests en échec et les chaînes causales sont conservés. Les dix premiers échecs incluent une sélection de frames donnant la priorité au code hors framework. Le nombre de détails écartés est indiqué. L’index donne les chemins relatifs, la disponibilité et les empreintes des XML sources. Une projection JSON privée garde les cas de test, les messages expurgés et les piles détaillées. Elle reste consultable après écrasement du répertoire target par Maven. Les propriétés système et le contenu arbitraire des XML sont exclus de la projection. Un rapport dépassant 16 Mio, invalide ou illisible est signalé.

```powershell
mana result report <id>
mana result report <id> <numero> <offset-en-octets>
mana coverage result <id>
```

La commande de couverture recalcule les empreintes des flux et des projections disponibles et indique le contrôle de représentation pratiqué à la livraison. Un ancien résultat peut manquer de reçu. Le contrôle porte sur l’intégrité locale, indépendamment de ce qu’un agent se rappelle.

Quatre des six nouvelles fixtures d’audit échouaient avant correction. Les six passent après correction, y compris la cause PostgreSQL tardive après 48 frames Spring, les 25 tests en échec, les 52 diagnostics, l’absence de rapport frais, la sortie très courte et la cause SQL Liquibase. Les tests de cycle de vie couvrent aussi le rapport malformé, l’écrasement de l’original, l’altération de la projection conservée, le changement de génération, l’expiration et les livraisons concurrentes. Pour une sortie courte, la mesure du reducer inclut sa représentation canonique et peut dépasser la sortie native. Le choix du passthrough est exercé à la livraison.

Le test de disponibilité de ripgrep lance réellement `rg --version`. Sous Windows, un timeout demande la terminaison de l’arbre dont Mana a lancé le PID. Le test démarre un enfant et un petit-enfant à durée limitée et vérifie leur arrêt. Le test contrôlé passait aussi avec l’ancien comportement sur ce poste. Il valide le résultat observé dans cet environnement.

## Disque et reprise

Le seul volume local mesuré est C:. Le relevé initial donne 5 131 829 248 octets libres (4,78 Gio). Un relevé après les essais légers donne 5 121 601 536 octets (4,77 Gio). La place disponible varie aussi avec les autres processus du poste. Un seul worktree Mana Gate est conservé. Les caches de recherche, Maven, npm, les arbres des pilotes et les archives de reprise sont en place. Aucun nettoyage de ces données n’a été exécuté.

L’inventaire privé exclut les jonctions. Il relève environ 35,0 Gio pour le dossier temporaire global (16 entrées illisibles), 7,31 Gio pour le cache npm, 735 Mio pour le cache Maven et 493 Mio pour les artefacts locaux du dépôt. Les tailles imbriquées ne doivent pas être additionnées. Les trois copies de travail A/B/E contiennent chacune 78 235 842 octets de dépendances npm et 46 162 897 octets de dépendances Maven identiques aux graines conservées. Les six arbres ont été comparés sur chemins et empreintes des contenus. Leur somme logique est de 373 196 217 octets. Les preuves et le plan avec les chemins absolus sont conservés localement dans `.tmp-dist/alpha-cache-proofs.json` et `.tmp-dist/alpha-disk-plan.md`.

Les quinze cellules restant à exécuter pour compléter l’ancienne matrice Sol/Astra représenteraient à elles seules environ 1,74 Gio de copies sur la base de ces dépendances, avant rapports, traces et builds. Une cohorte entièrement nouvelle de dix-huit cellules demanderait au moins 2,09 Gio avec cette stratégie de copie. La campagne et la recette MyPilot/MyERP sont différées. La préparation sur un projet stock existant a reproduit les trois erreurs métier attendues, hors ligne et hors mesure fournisseur. Une nouvelle cellule revérifie l’état initial et les trois signatures avant tout appel payant. La réception des mêmes dépendances par le shell du client reste un contrôle distinct. Un refus client arrête l’essai et conserve sa trace privée.

## Vérification du jalon

`npm run check` couvre la génération déterministe du registre, le contrôle d’empreintes des fonctions de référence, la compilation stricte, les tests et les fixtures. `npm run upstream:verify` valide les snapshots utilisés. Les rapports de comparaison se trouvent dans `benchmarks/reports/alpha-*.json`. Les transcriptions locales et les archives de recherche restent hors livrables. Pour la suite, les écarts prioritaires sont la latence froide, les parseurs spécialisés de Git et les essais fournisseur appariés.

Pour identifier le SHA de cette livraison sur une copie de travail, utiliser `git log -1 --format=%H -- docs/reprise/STABILISATION_ALPHA.md`. Le workflow CI du SHA publié donne séparément les résultats Windows, Linux et macOS.

Au jalon suivant, 87 tests et 25 fixtures ont passé la vérification locale, dont le contrôle différentiel du compteur BPE sur le corpus RTK et des entrées ASCII et Unicode générées. L’espace libre relevé après la deuxième série est de 4 651 438 080 octets, soit 4,33 Gio. Les essais ont réutilisé les dépendances présentes et le worktree initial.

Le jalon des audits et filtres est publié au SHA `5c6257e` avec 86 tests et 25 fixtures. Le compteur exact est publié au SHA `298ba13` avec 87 tests et 25 fixtures. Les jobs Windows, Linux et macOS ont réussi pour ces deux commits. [CI des audits](https://github.com/BilelBZB/ManaGate/actions/runs/47100739601) · [CI du compteur](https://github.com/BilelBZB/ManaGate/actions/runs/47103720586)

Le parseur PostgreSQL ajoute deux fixtures de routage et un test de conservation des identifiants. Les preuves synthétiques du comparatif sont agrégées dans le dépôt. Les huit entrées n’utilisent ni données métier ni base de production.

Vérification finale du jalon PostgreSQL sur Windows : 88 tests réussis, 27 fixtures à 100 % de rappel sur les éléments exigés et 9 manifestes de snapshots vérifiés. À ce relevé, C: dispose de 4 687 740 928 octets libres (4,37 Gio). Le plan local de conservation et les caches restent en place.
