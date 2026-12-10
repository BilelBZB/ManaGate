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
| rg pub fn (10 889) | 22–29 ms ; 28–31 / 35 ; 9 977 t (rappel 100 %) | 26–29 ms ; 20–21 / 27–32 ; 1 154 t (rappel 12–14 %) |

## Lecture

- **Démarrage et mémoire :** Mana Gate démarre 6 à 40 fois plus vite et occupe 6 fois moins de mémoire. Les appels suivants ont des latences comparables, à 1 à 4 ms près.
- **Appels répétés :** quand une sortie n'a pas changé depuis l'appel précédent, Mana Gate renvoie une référence (`unchanged=<id>`) au lieu du contenu, soit environ 65 tokens au lieu de 289 pour `git diff`. Context Mode renvoie à chaque fois la sortie entière.
- **Petites sorties :** Mana Gate ajoute un en-tête d'environ 20 tokens sans rien réduire. Context Mode rend la sortie brute. C'est une piste pour dépasser Context Mode sur plus de commandes.
- **Grosse recherche :** Context Mode indexe la sortie et n'en rend qu'un résumé (1 154 tokens, 12 à 14 % des fichiers trouvés ; le reste est accessible par sa recherche). Mana Gate rend tout (environ 10 000 tokens). Regrouper les résultats par fichier côté Mana Gate est une piste mesurable avec ce banc.
- **Avant la correction du tokenizer,** le serveur Mana Gate montait à 83 Mio et son premier `git diff` prenait 70 à 90 ms, à cause d'un fichier modifié contenant des accents. Voir `PERFORMANCE_LANCEMENT.md`.
