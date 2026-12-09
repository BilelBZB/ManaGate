# Préparation de la publication open source — document interne

**Statut : BLOQUÉ avant publication ; préparation technique uniquement.** Ne pas inclure ce document dans la distribution publique. La branche de sécurité ne certifie pas l'absence de secrets et ne doit pas être publiée en bloc.

## Procédure locale (lecture seule avant toute correction)

1. Identifier le dépôt canonique, le HEAD, les branches/tags distants, les worktrees et les travaux concurrents. Réutiliser les espaces existants. Vérifier C: et C:\tmp ; ne pas créer de clone ou build complet supplémentaire sans nécessité.
2. Examiner les refs distantes, les PR, releases, artefacts, LFS, fichiers ignorés et non suivis. Si nécessaire, récupérer les refs manquantes sans prune ni écriture forcée ; ne pas supposer qu'un clone contient tout.
3. Vérifier l'installation et la version de Git, Node.js 22+ et Gitleaks (interface git/dir, v8.19+). Exécuter depuis le dépôt local, avec toutes les refs pertinentes disponibles :

       node scripts/audit-publication.mjs

   Le script ne fait aucun push, ne lance aucun build, ne modifie aucun fichier et n'affiche pas les secrets. Il contrôle l'historique Git local avec Gitleaks, les fichiers ignorés mais encore suivis, le caractère superficiel/partiel du clone et les modifications locales. Son code retour 0 ne vaut pas autorisation de publier. Vérifier également la configuration et les exclusions du scanner, la couverture des fichiers binaires/archives, les données personnelles et les documents que le scanner ne sait pas reconnaître. Les faux positifs doivent être justifiés individuellement, jamais exclus en bloc.
4. Si des secrets réels sont découverts, les révoquer ou les renouveler via leur propriétaire ; ne les reproduire ni dans les rapports ni dans les commits. Externaliser les configurations privées. Ne pas supprimer de fichiers locaux ni réécrire les historiques sans autorisation ciblée.
5. Sélectionner un commit de livraison fonctionnel approuvé. Préparer un export dans un répertoire dédié, hors dépôt et hors données persistantes, à partir d'une liste positive de fichiers sources examinés. Ne copier ni .git, ni données locales, ni anciens rapports, ni discussions/PR privées, ni caches. Remplacer les données de démonstration par des données entièrement fictives et vérifier chaque capture d'écran, métadonnée et binaire. Les fichiers de configuration génériques et exemples neutralisés restent distribuables.
6. Choisir et valider la licence du code original, la compatibilité des dépendances et des composants repris, et les notices obligatoires. Ne pas retirer une attribution requise. Insérer la licence approuvée dans l'export, pas dans les historiques privés par défaut.
7. Avant toute installation/build dans l'export (qui pourrait créer des caches), exécuter :

       node scripts/audit-publication.mjs --snapshot <chemin-vers-export-revu>

   Le script refuse un répertoire Git, des liens, des fichiers privés reconnaissables et l'absence de licence ; il lance Gitleaks sur le dossier. Le scan est limité à ce dossier, avec une profondeur d'archives de 2 ; des inspections manuelles restent nécessaires. Conserver les rapports détaillés uniquement dans un espace privé autorisé.
8. Tester le code depuis une copie propre de l'export, hors PROD, avec des données synthétiques ; vérifier installation, build, tests et documentation. Contrôler à nouveau le contenu exact à distribuer après les tests et relever son empreinte. Préparer les informations publiques (README en anglais, règles de contribution, canal de signalement de sécurité) sans allégations de performances ou d'adoption non prouvées.
9. Conserver le dépôt de développement privé. Recommander un nouveau dépôt de distribution initialisé uniquement avec le contenu approuvé, sans historique privé, forks, tags, PR, releases ou pièces jointes historiques. Faire valider le nom, la licence, le contenu et la visibilité par le propriétaire avant tout envoi public. Ne jamais rendre public le dépôt privé source pour contourner cette étape.
10. Consigner le SHA de départ, le manifeste de l'export, les tests, les résultats du scan, les risques résiduels et le bilan de disque. Ne jamais supprimer worktree, base, sauvegarde ou cache sans validation de chemins précis.

## Contrôles restant bloquants

- La réécriture indépendante du moteur est gérée par un chantier distinct (PR de développement Rust #6 et branches de travail). Ne pas la remplacer, la fusionner ou la modifier dans cette branche de sécurité.
- Le propriétaire indique que l'objectif est une implémentation écrite indépendamment, non une redistribution des outils étudiés. Cet objectif n'est pas encore attesté sur le commit de distribution.
- La branche main examinée contient encore des snapshots amont sous references/upstream/, des notices, des scripts et des documents de provenance, ainsi que des composants natifs vendoriés. Vérifier le commit final, les fichiers intégrés, les licences des dépendances et les éventuelles portions dérivées. Exclure les snapshots et notes internes non nécessaires de l'export lorsque la réécriture le permet ; ne pas masquer la provenance réelle ni retirer de mentions juridiquement exigées.
- Contrôler les fixtures de redaction dans benchmarks/native/fixtures/redaction/ et les rapports de benchmarks : remplacer toute valeur réelle par des valeurs générées pour les tests ; conserver les tests de sécurité fonctionnels. Aucun allowlist global.
- La licence définitive et le modèle commercial restent à arbitrer par le propriétaire. Une licence interdisant copie ou usage n'est pas une licence open source. Ne pas promettre un projet open source tant que la licence et les droits ne sont pas validés.
- Respecter AGENTS.md : Actions désactivées, aucun workflow exécutable ni appel de fournisseur, validation locale exclusivement. La confirmation de désactivation fournie par le propriétaire ne constitue pas un contrôle indépendant des paramètres GitHub.
- Exécuter la qualification locale du moteur final retenu et mesurer les performances sans inventer de résultats. Maintenir les chantiers concurrents intacts.

## Présentation publique proposée (brouillon, à adapter après recette)

ManaGate is a local toolkit designed to reduce unnecessary context consumption in AI-assisted software development. Its goal is to preserve useful technical evidence while helping developers use their AI resources more efficiently. The public edition is being prepared; verified capabilities, installation steps, benchmarks and licensing will be documented for the release.

## État de la préparation

- Le .gitignore a été renforcé dans cette branche privée.
- Le script de précontrôle est vérifié sur 12 scénarios Git/dossier synthétiques, avec un simulateur de scanner ; Gitleaks réel et builds des applications non exécutés dans cette session.
- Aucun nettoyage historique, aucune suppression de fichier applicatif, aucune publication publique, aucun changement de licence. Aucun audit exhaustif de tous les commits, binaires ou données locales effectué.
- Ce document et le script ne rendent pas le projet automatiquement publiable.
