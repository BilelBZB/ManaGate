# Mana Gate et Context Mode en serveurs MCP persistants (Linux, préliminaire)

Banc : `benchmarks/native/mcp-persistent.mjs`, 20 répétitions, dans les deux ordres de passage (`--order=mana-first` et `--order=context-first`).

- **Mana Gate :** binaire release, tokenizer corrigé.
- **Context Mode :** 2.2.11, Node 24.24.0 portable, `--agent codex`.
- **Dépôt :** clone partagé du HEAD, avec deux fichiers modifiés, une ligne supprimée et un fichier non suivi.
- **Commandes :** uniquement celles que les deux serveurs acceptent. La liste d'autorisation MCP de Mana Gate n'a pas été élargie pour le banc.
- **Qualité :** taux de faits retrouvés dans le premier appel. Ces faits sont calculés par Git lui-même dans un format machine : chemins, identifiants de commit, branche.

## Démarrage, mémoire et CPU

| | Mana Gate | Context Mode |
|---|---|---|
| Démarrage à froid (lancement → initialize → tools/list) | 7–48 ms | 263–422 ms |
| Mémoire maximale du serveur | 20 Mio | 125 Mio |
| CPU du serveur sur l'ensemble du banc | 0,74–0,78 s | 0,88–0,95 s |

## Par commande

Format : premier appel en ms, puis appels suivants en p50 / p95 (ms), avec les tokens délivrés.

| Commande (tokens bruts) | Mana Gate | Context Mode |
|---|---|---|
| git status (148) | 15 ms ; 7,4 / 10,1 ; 170 t | 36–39 ms ; 11–12 / 14–18 ; 148 t |
| git diff (289) | 14–16 ms ; 7,4–8,9 / 8,6–12,7 ; 311 t, puis 63–65 t (référence) | 10–13 ms ; 10 / 12 ; 289 t |
| git show --stat (230) | 9–10 ms ; 6,7–6,8 / 8–10 ; 252 t, puis 66 t (référence) | 8–9 ms ; 7–8 / 8–10 ; 230 t |
| git log --oneline (881) | 10–11 ms ; 9–12 / 11–16 ; 904 t, puis environ 170 t | 9 ms ; 8–9 / 10–11 ; 881 t |
| rg pub fn (10 912) | 21 ms ; 21 / 23 ; **1 566 t (rappel 100 %)** avec l'inventaire (`0e9ffcb`) ; 9 954–10 066 t auparavant | 20–30 ms ; 18–21 / 23–32 ; 1 154–1 188 t (rappel 12–18 %) |

## Lecture

- **Démarrage et mémoire :** Mana Gate démarre 6 à 40 fois plus vite et occupe 6 fois moins de mémoire. Les appels suivants ont des latences comparables, à 1 à 4 ms près.
- **Appels répétés :** quand une sortie n'a pas changé depuis l'appel précédent, Mana Gate renvoie une référence (`unchanged=<id>`) au lieu du contenu, soit environ 65 tokens au lieu de 289 pour `git diff`. Context Mode renvoie à chaque fois la sortie entière.
- **Grosse recherche :** Context Mode indexe la sortie et n'en rend qu'un résumé (12 à 18 % des fichiers). Retrouver le reste avec `ctx_search` lui coûte 7 à 8 appels, soit 26 000 à 35 000 tokens au total. Mana Gate rend désormais un inventaire : tous les fichiers et numéros de ligne en 1 566 tokens, en un seul appel, le texte des lignes restant récupérable (`mana result grep|around|show`).
- **Petites sorties :** depuis `98fde14`, l'en-tête PASS n'a plus les champs redondants. Surcoût sur `git status` : 15 tokens au lieu de 22.
- **Avant la correction du tokenizer,** le serveur Mana Gate montait à 83 Mio et son premier `git diff` prenait 70 à 90 ms, à cause d'un fichier modifié contenant des accents. Voir `PERFORMANCE_LANCEMENT.md`.

## Mise à jour du 10 décembre au soir (candidat `429bb02`)

| | Mana Gate | Context Mode |
|---|---|---|
| Démarrage | 16 ms | 444 ms |
| Mémoire du serveur | 20 Mio | 121 Mio |
| `rg`, premier appel | 1 543 tokens, 100 % des fichiers | 30 tokens (sortie indexée), 0 % |
| Fichiers manquants | aucun | 9 recherches, 38 033 tokens au total |
| Texte des 449 lignes | 84 recherches (une par fichier), 100 %, 12 528 tokens au total | 9 recherches, 73,5 %, 38 033 tokens au total |
| Répétition inchangée (`git diff`, `git show`) | 36 et 34 tokens (condensat affiché sur 16 caractères) | 289 et 244 tokens |

Pour récupérer **tout** le texte, il faut compter environ la taille brute de la sortie, quel que soit l'outil. Le gain de l'inventaire est le plus net quand l'agent ne lit que certains fichiers. Un seul `mana result show` rend aussi l'ensemble en un appel.

## Mesure du 11 décembre 2026 (nuit) : Mana Gate seul, avant et après les lots de la nuit

Banc : `mcp-persistent.mjs`, dépôt cloné de `0939005`, avec deux fichiers modifiés, une ligne supprimée et un fichier non suivi. 20 répétitions, cache disque chaud. Context Mode n'est pas disponible dans ce bac à sable.

**Avant :** binaire release du 10 décembre au soir (`/home/claude/rel-target`, arbre de `1294a3f`). Rapport : `benchmarks/reports/mcp-persistent-linux-baseline-1294a3f.json`.

| | Passage 1 | Passage 2 |
|---|---|---|
| Démarrage à froid (lancement → initialize → tools/list) | 11,2 ms | 13,2 ms |
| Mémoire maximale du serveur | 20,6 Mio | 20,8 Mio |
| `git status` (128 t bruts) : premier appel ; p50 / p95 | 8,2 ms, 143 t ; 4,9 / 6,8 | 9,0 ms ; 5,5 / 7,8 |
| `git diff` inchangé, répété | 32 t (référence `unchanged=`) | 32 t |
| `rg pub fn` (11 408 t bruts) : premier appel ; p50 | 15,2 ms, 1 582 t, rappel 100 % ; 12,1 ms | 18,0 ms ; 14,3 ms |

Le premier passage après le redémarrage du bac à sable mesurait 800 ms au démarrage et 197 ms pour le premier `git status` : c'est le chargement à froid de l'exécutable de 50 Mio depuis le disque, pas un coût de Mana. Il n'est pas retenu.

**Après (`0939005`) : mesure release NON EXÉCUTÉE.** Il reste 14 Gio libres, et la règle impose 25 Gio avant tout build release. Le binaire de développement (mana-core en `opt-level=0`) ne sert qu'à vérifier les sorties, pas les temps. Sur ce binaire :
- tokens délivrés identiques, aux identifiants près (±8 tokens) ;
- rappel 100 % sur les 5 scénarios ;
- références `unchanged=` intactes.

**Effet attendu des lots de la nuit sur le MCP :** une seule lecture de fichier par livraison, la politique apprise (`learned/policy.json`). Absente, c'est un échec d'ouverture. Présente et active, elle déclenche une écriture d'audit, seulement quand elle change la décision.

La mesure release est demandée à Codex (point J du prompt `PROMPT_CODEX_QUALIF_NUIT_11DEC.md`). Aucune optimisation n'a été faite sans mesure release avant/après.
