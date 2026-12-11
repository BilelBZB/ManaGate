# Adopter Mana Gate avec Claude Code et Codex

Ce guide part d'un paquet natif installé (`mana` dans le `PATH`, voir `docs/r2c/INSTALLATION_NATIVE.md` et `mana self`). Le paquet natif n'a besoin ni de Node ni d'un dossier `dist/`. Toutes les commandes citées ici sont servies par le binaire Rust.

Rien ne s'active tout seul. Chaque activation se fait projet par projet, depuis la racine du dépôt, et les approbations de Codex ou de Claude restent celles de leur interface.

## 1. Vérifier l'installation

```sh
mana self status     # version installée, emplacement, version précédente conservée pour le retour arrière
mana doctor          # moteur, SQLite, état de chaque client dans ce projet
```

Dans `mana doctor`, la section `adoption.<client>` sépare trois choses :
- `installed` : les fichiers gérés par Mana sont en place ;
- `recognition` : le verdict du client (par exemple `project-untrusted` ou `approval-pending`) ;
- `successfulMcpUse` : un appel MCP réussi de ce client a été observé dans ce projet.

## 2. Choisir un profil

| Besoin | Codex | Claude Code |
|---|---|---|
| Commandes explicites seulement, aucun serveur MCP | `mana activate codex --minimal` | — |
| Serveur MCP complet | `mana activate codex` | `mana activate claude` (MCP + hooks) |
| Adoption mesurée : guide court + profil MCP `context` (1 outil, `mana_lookup`, 109 tokens de schéma) | `mana activate codex --adoption` | `mana activate claude --adoption` |
| Observer la rentabilité sans rien changer à la sortie | — | `mana activate claude --observe` (hook seul) |

Pour changer de profil, désactivez d'abord le profil en cours (`mana deactivate <client>`). La désactivation restaure octet pour octet les fichiers que Mana avait modifiés. Si un fichier a changé entre-temps, le conflit est signalé au lieu d'être écrasé.

## 3. Approuver dans le client (action de l'utilisateur)

- **Codex** : ouvrez `codex` à la racine du projet. Acceptez la demande de confiance du projet si elle apparaît, puis vérifiez `/mcp`.
- **Claude Code** : ouvrez `claude` à la racine du projet. Approuvez le serveur de projet `mana`, puis vérifiez `/mcp`.

Mana ne contourne jamais ces approbations. Si le client refuse, la CLI `mana …` reste utilisable à la main.

## 4. Premier appel et vérification

Dans une session du client, à la racine du projet, demandez un appel à `mana_lookup`, de type `skill`, avec une requête de skill réelle du projet suivie du marqueur « Guide check » inscrit dans le guide installé. Puis, depuis un terminal :

```sh
mana adoption report --verify
```

Attendu pour chaque client activé :
- `recognition: recognized` ;
- au moins un appel réussi ;
- `guideConfirmed` positif : le client a su restituer le guide.

Le rapport ne lit que les reçus de Mana, jamais les transcriptions du client. Il distingue la découverte des schémas, les appels demandés, les appels déclarés spontanés et les réussites. Pour un appel d'origine inconnue dont vous connaissez la provenance :

```sh
mana adoption label <codex|claude> <id-de-l-appel> requested|spontaneous
```

## 5. Travailler avec Mana

| Besoin | Commande |
|---|---|
| Sortie Git, Maven, npm… réduite, avec preuve relisible | `mana run -- git diff --stat` |
| Relire une partie précise d'une preuve | `mana recall last --lines stdout 1 40`, `mana result grep last "ERROR"` |
| Chercher dans une longue sortie | `mana context search last --passages "cause de l'échec"` (réponse complète, plus d'octets) ou sans `--passages` (ligne seule, moins d'octets) |
| Trouver le code à lire | `mana graph index`, puis `mana graph select "calcul de disponibilité" 500` |
| Skill du projet | `mana skills search "spring tdd"`, `mana skills select <id> --multi --compact "<objectif>"` |
| Reprendre une mission | `mana state goal "<objectif>"`, `mana state checkpoint`, `mana state resume` |
| Relais entre agents | `mana bridge …` (voir `docs/mana-bridge.md`) |

Choix du mode de recherche, d'après l'évaluation annotée (`docs/r2c/RETRIEVAL_R2_EVALUATION.md`) :
- `result grep` est le moins cher quand on connaît le littéral ;
- `context search` (ligne) trouve le plus souvent la bonne ligne, à relire ensuite ;
- `--passages` donne la réponse entière en un appel.

## 6. Mesurer, sans conclure trop vite

```sh
mana gain                      # compteurs locaux de la session
mana value --days 7            # mesuré et estimé, séparés, sur plusieurs sessions
mana repeats                   # répétitions observées (consultatif)
mana learn                     # évaluation hors ligne des stratégies de livraison (consultatif)
mana learn status              # politique apprise : absente, active ou désactivée
```

- Les économies affichées sont des **tokens locaux** : elles ne disent rien de la facture du fournisseur.
- `mana learn promote` n'applique une politique que si l'évaluation l'a confirmée sur un corpus distinct. Chaque application est tracée dans `learned/applied.jsonl`.
- `mana learn disable` coupe l'application sans rien effacer. `mana learn reset` archive la politique dans `learned/retired/`.

## 7. Désactiver, revenir en arrière

```sh
mana deactivate codex          # ou claude
mana doctor                    # vérifie que les fichiers gérés ont disparu
mana self rollback             # revient à la version précédente du binaire
```

Les preuves et l'historique local sont conservés. Leur suppression est une opération séparée, faite seulement à votre demande.

## Erreurs fréquentes

| Message | Signification | Action |
|---|---|---|
| `No Graph index for this workspace; run mana graph index from its root` | Pas encore d'index Graph pour ce dépôt | `mana graph index` à la racine |
| `Graph index was built by another extractor; run mana graph index` | Index produit par une ancienne version hybride | Réindexer |
| `Cannot read the API catalog …` | Catalogue d'outils absent du paquet | Passer un fichier catalogue ou définir `MANA_API_CATALOG` |
| `Error: not available in the native-only package: … (unported variant, or stored data …)` | Variante non portée, ou données stockées que cette version ne sait pas lire exactement | Signaler la commande et la sortie de `mana doctor` |
