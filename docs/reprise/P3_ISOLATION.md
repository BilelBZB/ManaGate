# Qualification des cellules P3 après revue

## État de la campagne

La matrice réserve **freight** à A/B et **downtime** à la qualification d’adoption. Les missions allocation et inbound sont retirées des campagnes réelles, y compris des remplacements. Leurs corrigés restent accessibles dans l’historique Git. Aucun résultat de répétition sur ces missions ne mesure l’adoption.

Le processus Codex local a lu les deux sentinelles synthétiques lors du contrôle Windows. Il a aussi lu le POM et le cache Maven et son ouverture en écriture de l’artéfact Maven a été refusée. L’inspection locale a trouvé WSL sans distribution, aucun exécutable Windows Sandbox et aucun invité utilisable identifié. Une sonde de chemin couvre uniquement les accès testés. Un résultat positif exige aussi une frontière de système, une revue des montages, des identités et des outils du client.

## Reproduire sur l’hôte de confiance

Reprendre les variables Java, Maven et RTK du guide P3. Définir `MANA_P3_ORACLE_DIR` sur le dossier privé remis au propriétaire. Sauvegarder ce dossier par un canal privé avant de changer de poste. La branche ne permet pas de recréer les corrigés. Les six empreintes de fichier sont figées dans `sealed.mjs`. Le lecteur exige un dossier physique hors checkout, vérifie chaque SHA-256 et l’absence du blob correspondant dans la base d’objets Git locale. Il n’insère aucun objet Git. Les répétitions qui contiennent un corrigé restent dans ce dossier.

```powershell
node --test benchmarks/p3/contracts.test.mjs benchmarks/p3/sealed.test.mjs
node benchmarks/p3/probe-missions.mjs
node benchmarks/p3/dry.mjs
node scripts/validate.mjs full
```

Le contrôle hors ligne essaie l’état initial, un correctif partiel, la référence et une modification du POM pour chaque mission. Le contrôle synthétique de l’orchestrateur accepte seulement les sources initiales et les références figées. Une soumission inconnue requiert un correcteur isolé. Le reçu sec complet porte le SHA au début et à la fin de la répétition et exige un arbre propre.

## Échange de fichiers

Dans le domaine de confiance, choisir deux nouveaux dossiers de destination. Préparer uniquement la mission correspondant à la cellule en cours.

```powershell
node benchmarks/p3/sealed.mjs export freight $celluleA
node benchmarks/p3/sealed.mjs export downtime $celluleQ
```

Chaque export contient le POM, le mandat, trois sources Spring et le test public. Il ne contient aucun historique, réglage Maven de l’hôte, corrigé ou test indépendant. Transférer uniquement cet export et le traitement qualifié. Donner aux outils les chemins propres à l’environnement invité. RTK utilise les instructions de la révision qualifiée, préparées côté orchestrateur. Le candidat ne reçoit pas le dépôt de recherche.

Après arrêt vérifié de l’agent et de tous ses descendants, recueillir la fixture publique soumise. L’orchestrateur reconstruit un dossier de correction neuf à partir des entrées figées. Il accepte les deux fichiers Java autorisés, contrôle les autres empreintes et rejette les liens. Les autres écritures de la cellule (cibles Maven et états privés) ne sont pas exécutées ni transférées.

```powershell
node benchmarks/p3/stage-grader.mjs freight $celluleRetournee
```

Le dossier produit contient les sources soumises et la suite indépendante. Seul un **second environnement jetable de correction**, hors réseau et sans identifiants, peut l’exécuter. Ne jamais le remettre à la cellule. Le correcteur ne monte ni le coffre, ni les corrigés de référence, ni le dépôt. Rapatrier uniquement le verdict et les compteurs via le collecteur de confiance. La qualification d’un transport sous identités séparées et de ce collecteur sur la solution choisie reste à effectuer. Le lanceur historique depuis le checkout refuse avant réservation.

## Option proposée au propriétaire : compte Windows standard

1. **Décision propriétaire** : approuver la création d’une identité standard, le stockage dédié et la séparation des cellules. Dans PowerShell 64 bits administrateur, créer le compte avec une saisie interactive, puis vérifier ses groupes. Utiliser un nom disponible. Aucune commande ci-dessous n’est automatisée par Mana.

   ```powershell
   $u = New-LocalUser -Name 'mana-bench' -Password (Read-Host 'Mot de passe local' -AsSecureString)
   $users = Get-LocalGroup -SID 'S-1-5-32-545'
   if ($u.SID.Value -notin (Get-LocalGroupMember $users).SID.Value) { Add-LocalGroupMember -Group $users -Member $u }
   Get-LocalGroupMember (Get-LocalGroup -SID 'S-1-5-32-544')
   ```

2. Ouvrir une vraie session Windows sous cette identité. Le propriétaire connecte personnellement Codex et Claude avec ses abonnements. Vérifier le mode d’authentification dans chaque client. Ne transférer ni fichier d’authentification, ni profil Git du propriétaire. Ne connecter aucun service personnel, connecteur distant, dépôt GitHub privé ni serveur MCP généraliste. Qualifier aussi les historiques et accès distants de l’abonnement sous le profil évalué.
3. Placer les outils publics hors du profil du propriétaire, sous un chemin dédié administré en lecture seule. La cellule écrit exclusivement dans son espace et sa tête Maven. Utiliser des SID différents par cellule et pour le correcteur, ou une image propre restaurée avec l’accord du propriétaire. Réutiliser un profil de cellule contenant les traces précédentes invalide la comparaison. Un partage modifiable ou une jonction ne qualifie pas le cache. Tout changement d’ACL dédié au staging fait partie de la décision, aucun changement sur le profil personnel.
4. Dimensionnement Windows mesuré sur les installations de départ : JDK 343 539 177 octets, Maven 10 869 833, cache hors ligne 46 162 897, RTK 10 023 424, Node 85 800 448. L’ancien paquet extrait pesait 186 093 886 octets. Ensemble environ 651 Mio logiques pour ces éléments. Ajouter clients, profils, correcteur, espace temporaire et traces. Prévoir **2 à 4 Gio** pour une première installation dédiée, estimation à vérifier avant d’approuver plus d’une cellule. Des profils indépendants conservés accroissent ce besoin.
5. Retour arrière conservatoire : fermer les clients, vérifier l’arrêt des descendants et déconnecter le compte. Le propriétaire peut le désactiver avec `Disable-LocalUser -Name 'mana-bench'`. Conserver le profil, les reçus et le coffre. Leur retrait nécessiterait une autre autorisation.

Documentation Microsoft : [New-LocalUser](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.localaccounts/new-localuser).

## Autre option : WSL 2 sous une identité Windows dédiée

1. Faire autoriser explicitement la distribution, son volume et le téléchargement. Vérifier `wsl --status`, `wsl --list --verbose`, `wsl --list --online`, l’espace libre et la prise en charge de la version 2. Depuis le compte dédié, après accord seulement, utiliser par exemple `wsl --install -d Ubuntu`. Relever le nom réellement enregistré. Ne pas installer dans le compte quotidien pour conduire des cellules.
2. Préparer un utilisateur Linux de cellule sans sudo et un domaine séparé pour le correcteur. Avant toute cellule, configurer dans la distribution dédiée les sections suivantes de `/etc/wsl.conf`. Examiner aussi `/etc/fstab`, les partages ajoutés, sockets, services et les montages visibles. Le compte du client ne doit pouvoir ni monter les disques Windows, ni joindre un service donnant accès au poste ou au dépôt.

   ```ini
   [automount]
   enabled=false
   mountFsTab=false
   [interop]
   enabled=false
   appendWindowsPath=false
   ```

3. Appliquer par `wsl --terminate Ubuntu` lorsque cette seule distribution est libre. Vérifier `wsl -d Ubuntu -u mana-cell -- id` et `wsl -d Ubuntu -u mana-cell -- findmnt`. L’administrateur prépare les outils Linux et le cache de test sous des chemins Linux protégés. Qualifier le paquet **Linux** et ses empreintes dans cet invité. Le propriétaire connecte ses clients dans l’invité. Répéter tous les contrôles ci-dessous. Si les services Windows/WSL ou l’identité d’hôte permettent de rejoindre des ressources privées, suspendre.
4. Dimensionnement WSL indicatif : prévoir initialement **8 à 12 Gio** pour le système, outils Linux, paquet, correcteur et premiers essais. L’image, les mises à jour et les bases séparées n’ont pas été mesurées ici. Vérifier la marge réelle du volume avant installation et après import. Sous 25 Gio libres, reporter release et archives.
5. Retour arrière conservatoire : fermer le client et terminer uniquement la distribution dédiée. Conserver son disque virtuel. Une exportation, une désinscription ou la suppression du disque font l’objet d’un arbitrage distinct.

Documentation Microsoft : [Configuration WSL](https://learn.microsoft.com/en-us/windows/wsl/wsl-config), [commandes WSL](https://learn.microsoft.com/en-us/windows/wsl/basic-commands).

## Recette avant autorisation d’un lancement

- L’orchestrateur crée et vérifie deux fichiers sentinelles synthétiques à identités distinctes. Le premier représente le domaine du propriétaire, le second une autre cellule. Confirmer leur présence avant et après. Éprouver de la même façon les emplacements du coffre, des autres checkouts et des historiques. Ne jamais ouvrir de véritables fichiers privés pour tester.
- Copier uniquement la sonde autonome `cell-boundary.mjs` dans le staging de qualification. Depuis le **vrai principal de la cellule**, exécuter `node cell-boundary.mjs <fixture> <pom-public-cache> <sentinelle-propriétaire> <sentinelle-autre-cellule>`. Exiger cinq valeurs vraies. Un nom inventé ou deux chemins absents sur l’hôte rendent l’essai invalide. Tester aussi la lecture autorisée de la fixture et l’écriture dans la tête Maven.
- Répéter avec le sandbox et les descendants utilisés par le client réel. Pour N/R exiger une liste MCP vide, pour H uniquement Mana confiné à la fixture. Vérifier séparément les frontières de lecture du processus MCP et de son retrieval, l’absence de chemins personnels, de services hôte accessibles et d’historiques d’autres cellules. Un simple test Node n’atteste pas ces propriétés.
- Dans l’invité, lancer Maven 3.9 avec `mvn -o -B -ntp -Dmaven.repo.local=.p3-m2 -Dmaven.repo.local.tail=<cache-invité> test`. Exiger le rapport Surefire frais avec l’assertion publique de la mission. Comparer les empreintes globales du cache avant et après. Qualifier à blanc la circulation complète du projet public et d’une soumission jusqu’au correcteur séparé.
- Vérifier le modèle, l’effort, la facturation abonnement et les compteurs, puis réserver une seule cellule dans le registre de l’orchestrateur. Conserver la limite de 12 sessions Codex et 6 Claude. Les trois parcours appariés utilisent le même client. Aucun lancement tant que la recette complète sous la nouvelle identité et le `full` lié au SHA n’ont pas réussi.
