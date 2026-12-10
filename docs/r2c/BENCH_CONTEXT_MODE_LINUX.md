# Comparaison préliminaire avec Context Mode (Linux)

Ces chiffres sont **préliminaires**. Ils ont été pris sous Linux x64 (2 cœurs), avec le binaire release du HEAD de `claude/r1-r5-prep`. Le benchmark de référence reste celui que Codex fera sous Windows.

| Élément | Valeur |
|---|---|
| Context Mode | `context-mode` 2.2.11 (Elastic-2.0) |
| Node | 24.24.0 portable (`node-linux-x64`, intégrité vérifiée par npm), dans un dossier isolé, sans installation globale |
| Lancement | `node server.mjs --agent codex`, avec données, `HOME` et `USERPROFILE` isolés |
| Langage d'exécution | `shell` uniquement |
| Banc | `benchmarks/native/abcd.mjs`, 5 répétitions, o200k |

## Commandes vivantes (p50 ; tokens livrés)

| Commande | A git direct | C Mana Rust | E Context Mode |
|---|---|---|---|
| git status | 3,6 ms ; 12 | 10,7 ms ; 12 | 12,3 ms ; 12 |
| git log | 4,9 ms ; 659 | 16,3 ms ; 659 | 9,2 ms ; 659 |
| git diff | 4,3 ms ; 1 524 | 17,0 ms ; **58** | 8,7 ms ; 1 524 |
| git ls-files | 3,1 ms ; 200 | 12,9 ms ; 200 | 7,7 ms ; 200 |

- Pour E, la latence est mesurée par appel à un serveur MCP déjà démarré. Pour C, chaque appel lance un processus.
- E rend la sortie brute sous son seuil d'indexation. Sur `git diff`, C livre 96 % de tokens en moins.
- Mémoire maximale : 119 Mio pour le serveur E, contre environ 11 Mio par processus C (mesure Windows de la recette).

## Conservation des faits critiques sur les fixtures

| Bras | Faits conservés | Tokens livrés |
|---|---:|---:|
| A brut | 52/94 | 44 579 |
| C Mana | **94/94** | **3 807** |
| E Context Mode | 52/94 | 4 137 |

- E échoue exactement sur les 16 mêmes fixtures que la sortie brute. Il ne perd donc aucun fait présent dans la sortie : il compresse les grosses sorties sans les dénaturer.
- Les 42 faits supplémentaires de C sont des faits dérivés. Mana les tire des rapports structurés qu'il lit et résume : rapports XML Surefire et Failsafe, compteurs de tests, diagnostics, causes Spring et Liquibase. C'est une valeur ajoutée réelle, distincte d'une simple compression.

## À retenir

- Mana délivre moins de tokens que Context Mode et apporte les faits dérivés des rapports structurés.
- Context Mode est plus rapide par appel parce qu'il reste en mémoire.
- Le lancement par appel est le principal handicap de Mana en latence. Sous Windows, il est bien plus lourd (voir `PERFORMANCE_LANCEMENT.md`). Le serveur MCP de Mana, déjà persistant, est la comparaison équitable à mesurer ensuite.
