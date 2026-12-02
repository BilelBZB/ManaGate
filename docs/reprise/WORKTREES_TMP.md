# Politique de gestion des espaces temporaires Codex — Projet Bilel / SAAMP

**Version :** 1.0 — 7 novembre 2026  
**Périmètre :** développements réalisés avec Codex sur MyPilot, MyPortal, MyTrading, MyTradingApp, MyTradingApi, MyERP et autres projets SAAMP.  
**Statut :** règle de travail proposée, à intégrer aux instructions du projet et aux consignes Codex (`AGENTS.md`) après validation.

## 1. Objectif

Empêcher l'accumulation incontrôlée de worktrees, copies de dépôts, compilations, dépendances et bases locales, notamment dans `C:\tmp`, sans perdre de code, de données, d'historiques Git, de preuves de recette ni de configuration. La récupération d'espace n'est jamais prioritaire sur l'intégrité des travaux.

## 2. Règles applicables à chaque demande de développement

1. **Avant de commencer**, identifier le dépôt canonique, le worktree et la branche du chantier, les éventuelles sessions Codex concurrentes, les processus locaux et l'espace libre sur le volume de travail.
2. **Réutiliser un espace existant** lorsque cela n'interfère pas avec un autre travail. Ne créer un nouveau worktree que si l'isolation est nécessaire (branche, conflit de dépendances, recette ou tâche concurrente).
3. **Répertorier chaque nouvel espace** : chemin canonique, projet, chantier, branche/HEAD, date, responsable ou session, justification, données locales, état et condition de retrait. Éviter une copie complète du dépôt si un worktree Git suffit.
4. **Limiter les duplications** de `target`, `dist`, `.angular`, `node_modules`, caches et dépendances. Ne pas effectuer de build inutile ; utiliser les caches partagés confirmés lorsqu'ils sont compatibles.
5. **Séparer les données persistantes des builds** : PostgreSQL, dumps, sauvegardes, fichiers `.env`, secrets, rapports uniques et preuves de livraison ne doivent pas être placés dans des sorties de compilation nettoyables. Si l'existant déroge à cette règle, le préserver et le signaler ; ne pas le déplacer automatiquement.
6. **Surveiller l'espace disque** au début et à la fin d'un chantier, ainsi qu'avant une opération volumineuse. Seuils proposés pour C: : alerte sous **30 Gio libres** ; sous **10 Gio**, reporter tout build/copie non indispensable et diagnostiquer sans suppression automatique. Ces seuils sont des recommandations, non des paramètres déjà appliqués.
7. **À la clôture**, produire un bilan : worktrees créés/réutilisés, chemins, travaux publiés ou uniquement locaux, données à conserver, artefacts éventuellement nettoyables, taille occupée, espace libre et proposition de retrait.
8. **Ne jamais supprimer par défaut** un worktree, un répertoire `tmp`, `target`, `.local-backups`, `node_modules`, une base locale ou un stash. Un nom de dossier ou un `git status` propre ne prouve ni l'absence de données uniques ni la sauvegarde distante.

## 3. Conditions préalables à toute suppression

Une suppression exige **l'autorisation explicite de l'utilisateur pour les chemins exacts et la portée annoncée**, après :

- vérification du rattachement Git et de l'état de toutes les zones concernées (modifications suivies, fichiers non suivis, fichiers ignorés importants, branches locales, HEAD détachés, reflogs et stashes partagés) ;
- preuve de publication des commits utiles sur une référence distante durable **ou** sauvegarde indépendante vérifiée ; la simple présence d'un SHA ou d'un `origin/*` local ne suffit pas ;
- identification et préservation des bases de données, configurations, secrets, sauvegardes et preuves non reproductibles ; sauvegarde PostgreSQL cohérente si nécessaire ;
- vérification de l'inactivité des processus, services, jobs et sessions utilisant l'espace ;
- identification précise des fichiers visés, des liens/jonctions éventuels, du gain estimé et de la méthode de restauration ;
- plan de contrôle après suppression (fichiers conservés, état Git, espace libre réellement récupéré, erreurs et journal d'exécution).

**Opérations interdites sans autorisation ciblée :** suppression globale de `C:\tmp`, `git clean` destructif, `reset --hard`, retrait forcé d'un worktree, purge de volumes Docker/WSL, suppression de clusters PostgreSQL, de stashes ou de sauvegardes, nettoyage récursif d'un `target` non inspecté. Ne jamais arrêter des processus en bloc pour forcer un nettoyage.

## 4. Méthode de travail recommandée

### Ouverture du chantier

- Vérifier le worktree et les travaux concurrents ; sélectionner un espace disponible et réutilisable.
- Mesurer rapidement l'espace libre ; relever le chemin de tous les nouveaux répertoires.
- Justifier toute nouvelle copie ou installation volumineuse.

### Pendant le chantier

- Conserver les artefacts nécessaires aux tests et à la recette.
- Privilégier l'utilisation de caches cohérents ; éviter la multiplication de copies complètes.
- Ne jamais substituer un nettoyage à la résolution d'un manque d'espace sans analyse préalable.

### Clôture du chantier

- Consigner commits/PR/déploiements effectivement réalisés, sans assimiler un test réussi à une validation métier.
- Vérifier les travaux non publiés, y compris fichiers ignorés significatifs et stashes partagés.
- Classer les espaces : **Actif**, **À sécuriser**, **Candidat au nettoyage**, **Retirable après validation**.
- Présenter un plan de retrait précis ; attendre l'accord avant toute suppression.

## 5. Format minimal du compte rendu Codex

| Projet / chantier | Worktree ou répertoire | Branche / SHA | État Git et publication | Données locales protégées | Taille | Action proposée | Autorisation |
|---|---|---|---|---|---:|---|---|
| [À COMPLÉTER] | [À COMPLÉTER] | [À COMPLÉTER] | [À COMPLÉTER] | [À COMPLÉTER] | [À COMPLÉTER] | Conserver / sécuriser / nettoyer | En attente |

Ajouter : espace libre **avant/après**, gain réel mesuré (distinct du gain théorique), fichiers supprimés, fichiers conservés, contrôles et anomalies. Ne jamais annoncer une suppression, un push ou une sauvegarde sans preuve d'exécution.

## 6. Rappel issu du diagnostic de novembre 2026

Un diagnostic local transmis dans le projet a révélé une forte accumulation de worktrees et de compilations dans `C:\tmp`, ainsi que des données PostgreSQL et des travaux non confirmés sur GitHub. Il a notamment montré que certains dossiers `target` contenaient des bases ou des fichiers uniques. Ces observations sont **historiques** : les volumes, processus, branches et états de publication doivent être revérifiés au moment de chaque nouveau chantier.

**Règle de décision :** mieux vaut conserver provisoirement un espace douteux que perdre un développement, une base locale ou une preuve de livraison.
