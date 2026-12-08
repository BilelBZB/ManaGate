# Stockage V2 — protocole proposé et recette sur copie

Le produit continue à utiliser V1 et son verrou PID. L'exemple V2 exige un marqueur de fixture synthétique et reste en dehors du lanceur Mana.

## Protocole proposé

1. **Négocier avant d'ouvrir.** Le contrôleur demande une capacité de stockage au binaire candidat. L'exemple exige `version=2`, `lock=os` et un identifiant de protocole exact. Un ancien binaire échoue à cette étape. Le contrôleur ne lui transmet aucun chemin V2.
2. **Isoler par format et par noms.** Le nouveau stockage utilise un répertoire et des noms de données propres, avec des verrous OS dont l'identité reste stable. Un ancien binaire lancé directement ignore la négociation. Ses écritures V1 doivent donc rester physiquement distinctes des données V2, même s'il reçoit l'adresse de l'espace V2. Un simple marqueur ne suffirait pas.
3. **Préparer et vérifier la copie.** Arrêter les écrivains du magasin V1 à convertir, capturer une sauvegarde et vérifier ses empreintes. Préparer V2 dans un répertoire de transit. La présence d'un transit seul laisse V1 actif. Valider le manifeste, les empreintes et les invariants avant de renommer le répertoire préparé. Pour le produit, le sélecteur et les données de l'époque active devront être publiés de façon atomique et durables selon les garanties du système de fichiers.
4. **Basculer tous les écrivains à la fois.** En production, la même version et le même protocole devront être imposés au CLI, aux hooks, au MCP, aux workers et à la TUI avant leur premier accès en écriture. La compatibilité avec des chemins arbitraires, les liens, les jonctions et le cas d'un binaire V1 lancé hors du contrôleur restent à qualifier sur l'ensemble des consommateurs.
5. **Revenir en arrière sur V1 conservé.** Fermer les écrivains V2, vérifier la sauvegarde V1, remettre le sélecteur sur V1 et conserver V2. Les données créées uniquement en V2 restent dans cet espace jusqu'à une opération de transfert qualifiée.

## Recette réalisée sous Windows

L'exemple `native/examples/l8_storage_v2_probe.rs` et `benchmarks/native/l8-storage-v2-copy-contract.mjs` créent un état V1 synthétique par la CLI TypeScript, puis travaillent sur une copie. Le contrat constate le refus du client historique à la négociation, le maintien de V1 après préparation seule, l'activation de V2 et une écriture native sous verrou OS. Un lancement historique direct dans la fixture crée ses propres chemins V1 et laisse les empreintes V2 intactes. Le retour à V1 conserve les deux copies et fait refuser la prochaine écriture V2.

Le contrat distinct `l8-os-lock-contract.mjs` a enregistré 960 incréments sur 960, un refus sous contention et la libération au décès du détenteur. L'ensemble constitue une recette de prototype. Aucune configuration globale, permission ou donnée du magasin réel n'a été modifiée. V2 ne s'active par défaut dans aucun binaire livré.

Le même contrat a été rejoué avec le vrai lanceur hybride extrait de l'alpha Windows `5ec5167300e039af0872cfaebb5c270c4d2b30eb`. Le binaire vérifié porte le SHA-256 `cb45a611027c62239c98406a7b2effe87e7f0935e0e0349b9a660c84fda1c191`. Résultat `PASS` dans `.mana-validation/r6-storage-v2-packaged-legacy.log`. Le contrat accepte ce chemin comme deuxième argument pour reproduire ce contrôle.

### Reprise après interruption sous Windows

Le contrat utilise un processus qui a écrit et synchronisé le manifeste et la copie V2, mais attend encore avant de terminer. L'orchestrateur arrête ce processus, vérifie que V1 reste active, puis tente de publier le transit avec un manifeste volontairement altéré. La publication est refusée. Avec les octets d'origine, un nouveau processus vérifie le manifeste et l'empreinte avant la publication. Le contrat rejoue ensuite le lancement direct de l'ancien binaire et le retour arrière, sans changement des fichiers V2 ni de l'état V1 conservé.

Reçu local `.tmp-dist/storage-v2-stage-process-kill.log`. Le test couvre un arrêt après la préparation complète. Le rétablissement après une coupure pendant l'écriture et la durabilité du renommage en cas de panne système restent à qualifier. Les consommateurs du produit utilisent toujours V1.
