# Installation, mise à jour et désinstallation natives (`mana self`)

Branche `claude/r1-r5-prep`. Module `native/src/self_install.rs`, contrat `benchmarks/native/self-install-contract.mjs`.

## Parcours utilisateur visé (R4b : au plus 5 étapes manuelles)

1. Télécharger l'archive et lire la SHA-256 publiée de son `MANIFEST.json`.
2. Extraire l'archive.
3. `mana self install <dossier extrait> --sha256 <empreinte>`.
4. Ajouter `<racine>\bin` au `PATH` utilisateur (étape Windows, voir plus bas).
5. Dans chaque projet : `mana activate <client> [--adoption]`, puis `mana doctor`.

| Opération | Commande |
|---|---|
| Mise à jour | `mana self update <dossier extrait> --sha256 <empreinte>` |
| Retour arrière | `mana self rollback` |
| Désinstallation | `mana deactivate <client>` dans chaque projet, puis `mana self uninstall --yes` |
| État | `mana self status` |
| Contrôle d'un paquet sans l'installer | `mana self verify <dossier>` |

## Disposition

| Chemin | Rôle |
|---|---|
| `R/versions/<version>-<12 premiers caractères de la SHA-256 du manifeste>/` | Chaque paquet installé, copié entier puis revérifié |
| `R/bin/` | Paquet actif : lanceur et `references/`, comme le lanceur les cherche. Seul dossier à mettre dans le `PATH` |
| `R/install.json` | Version courante et précédente, historique, nettoyages différés. Écrit dans un fichier temporaire puis renommé |

Racine par défaut :
- Windows : `%LOCALAPPDATA%\Programs\ManaGate`, sans droits administrateur ;
- ailleurs : `$XDG_DATA_HOME/mana-gate` ou `~/.local/share/mana-gate`.

L'option `--root` remplace la racine par défaut.

## Garanties

- **Empreintes.** Le paquet est accepté seulement si `MANIFEST.json` en liste exactement les fichiers (aucun en trop, aucun manquant, aucun chemin absolu, avec `..` ou `\`, aucun lien), avec tailles et SHA-256 exactes, pour la plateforme et l'architecture de l'hôte.
- **Épinglage.** `--sha256` ancre le manifeste à la valeur publiée. Une mise à jour sans épinglage est refusée, sauf avec `--allow-unpinned`. Un paquet altéré ou mal épinglé est refusé sans rien changer dans `bin/`.
- **Données et configuration conservées.** Le module n'écrit que dans `R`. Le dossier Mana (sessions, preuves, index) et les configurations des clients ne sont jamais touchés. Le contrat le vérifie par empreinte du dossier Mana avant et après chaque opération.
- **Exécutable en cours d'utilisation.** `bin/` est mis à jour fichier par fichier. Un fichier qui ne peut pas être remplacé sur place est d'abord renommé à côté (`*.old-<pid>-<n>`), ce que Windows autorise pour une image en cours d'exécution, puis listé pour un nettoyage différé au prochain `mana self`. Sous Linux, le contrat fait faire la mise à jour par le lanceur installé lui-même.
- **Reprise et idempotence.** Une copie de version déjà présente et valide est réutilisée ; une copie endommagée est mise de côté, jamais réutilisée. Réinstaller la même version répond `unchanged`.
- **Réversibilité.** La version précédente reste dans `versions/`, et `rollback` la réactive avec les mêmes contrôles. La désinstallation demande `--yes`, renomme d'abord la racine (le lanceur peut tourner), la supprime, signale ce qui reste éventuellement et rappelle de désactiver les clients.

## Couvert sous Linux (ce lot)

- Tests unitaires : cycle complet ; paquets altérés, étrangers ou malformés ; mise de côté d'une cible non remplaçable.
- `self-install-contract` sur un vrai paquet de 44 fichiers : vérification, installation, lanceur installé fonctionnel sans Node, trois refus, mise à jour par le lanceur installé lui-même, `unchanged`, retour arrière, désinstallation, dossier Mana identique à l'octet près.

## Réservé à Codex (Windows)

1. Contrat `self-install-contract` sur le paquet Windows : renommage de `mana.exe` en cours d'exécution, puis nettoyage différé au lancement suivant.
2. Comportement avec un antivirus qui garde un fichier ouvert : le renommage à côté doit couvrir ce cas, sinon il faut rapporter l'erreur exacte.
3. Ajout au `PATH` utilisateur sans `setx`, qui tronque à 1 024 caractères. Clé `HKCU\Environment` en lecture-modification-écriture, avec diffusion de `WM_SETTINGCHANGE`, et retrait symétrique à la désinstallation. Ce sera une commande séparée et explicite, conçue avec Bilel. Rien n'est modifié sur le poste de Bilel sans son accord.
4. Chemins longs et racine contenant des espaces.
