# Performance : où va le temps d'un appel natif

Branche `claude/r1-r5-prep`. Outil : `benchmarks/native/launch-phases.mjs`, qui donne le temps mur médian et les phases internes `MANA_NATIVE_TRACE`.

## Mesures Linux (binaire release du HEAD, 2 cœurs, 15 exécutions)

| Scénario | Mur (ms) | Hors processus (ms) | Principales phases internes (ms) |
|---|---:|---:|---|
| `mana --version` | 3,3 | 3,2 | — |
| `git status` direct | 3,5 | — | — |
| `mana run git status` | 9,6 | 3,2 | `reducer-route` 2,6 ; `process-drained` 2,6 ; `deliver` 0,7 ; `reducer` 0,2 |
| `mana run git diff` | 15,6 | 3,3 | `deliver` 4,4 ; `process-drained` 3,6 ; `reducer-route` 2,6 ; `reducer` 1,0 |
| `mana run git log` | 9,7 | 3,1 | `process-drained` 2,3 ; `deliver` 1,4 ; `reducer-route` 2,7 |

Avant ce lot, la classification de sécurité compilait ses expressions régulières à chaque lancement : 2,1 ms, ramenées à 0,01 ms par un filtre de mots-clés à verdict identique (test d'équivalence). `mana run git status` passe ainsi de 12,0 à 9,6 ms.

Phase par phase :
- **`reducer-route` (2,6 ms).** C'est l'analyse de la politique de rédaction et la compilation de ses 11 règles de secrets (environ 3 ms au total, sans règle dominante). Ce coût fixe reste nécessaire pour masquer les secrets de la sortie.
- **`reducer` (moteur de réduction lui-même).** Il prend entre 0,1 et 1 ms.
- **`deliver`.** Tokenizer, livraison et état de session : jusqu'à 4,4 ms sur une sortie de diff.

## Lecture des chiffres Windows (recette de `98fd5c3`)

| Mesure | Linux | Windows |
|---|---:|---:|
| Surcoût de `mana run` face à git direct | environ 6 ms | environ 180 à 200 ms |
| Fixtures du bras C, 29 fixtures, au moins un lancement natif chacune | 343 ms, soit environ 12 ms par fixture | 4 391 ms, soit environ 151 ms par fixture |

Le moteur de réduction ne coûte qu'environ 1 ms. Les écarts Windows viennent donc presque entièrement du lancement et de l'environnement du processus, pas de la réduction : création du processus et chargement d'une image de 56 Mo (possiblement analysée par l'antivirus), et écriture d'environ six fichiers par exécution (`stdout.log`, `stderr.log`, `metadata.json`, `git-index.json`, `reduced.json`, état de session). Le bras B (hybride) réduit dans le même processus Node : ses 97 ms ne comprennent aucun lancement.

## Cause identifiée : un seul caractère accentué coûtait environ 60 ms par exécution

La comparaison MCP a mis en évidence un premier `git diff` anormalement lent (70 à 90 ms, contre 8 ms pour les suivants). Les marqueurs de phase isolent la cause : la phase `reducer` prenait 55 ms, entièrement dans le comptage des tokens.

- Le compteur exact rapide (table de fusions o200k triée, déjà embarquée) ne prenait en charge que le texte ASCII.
- Dès qu'une sortie contenait un caractère non ASCII, Mana construisait l'encodeur complet : désérialisation d'un dictionnaire de 32 Mo, environ 50 ms et 60 Mio de mémoire. Le CLI payait ce coût à chaque lancement, le serveur MCP une fois par session.
- Mesure sous Linux : `mana run -- printf "accès refusé\n"` prenait 64 à 71 ms, contre 5 à 8 ms pour une ligne ASCII.
- Sous Windows avec une console en français (« Accès refusé. », messages Maven traduits), cela touche presque chaque exécution. C'est une cause probable d'une partie des 151 ms de surcoût par fixture, à confirmer par Codex sur le binaire `e91046e`.

Correction (commit local, à qualifier) : `indexed::count_unicode`. La pré-tokenisation ECMAScript, déjà présente pour la parité avec gpt-tokenizer, est utilisée pour tout texte sans U+FEFF ni U+0085, avec les mêmes fusions exactes. L'encodeur complet ne sert plus que pour un morceau de plus de 128 octets.

| Contrôle | Résultat |
|---|---|
| Différentiel sur 61 994 textes non ASCII (fichiers du dépôt, lignes, chaînes aléatoires : accents, CJK, emoji, marques combinantes, arabe, espaces Unicode, ſ, signe Kelvin) | 0 écart avec gpt-tokenizer (référence TypeScript) |
| Ligne accentuée | 64–71 ms → 8–13 ms |
| Mémoire maximale du serveur MCP | 83 Mio → 20 Mio |
| `cargo test` | 103/103 |
| Parités | `run-parity`, `mcp-context-parity`, `observe-error-parity`, `checkpoint-parity`, `session-state-parity`, `cli-usage-parity`, contrats : PASS |

## À mesurer par Codex (qualification Windows regroupée)

1. `node benchmarks/native/launch-phases.mjs <mana.exe release> 15` : `outsideProcessMs` sépare la création et le chargement du processus des phases internes.
2. `mana --version` (lancement vide) face à un petit exécutable témoin : part du chargement d'image.
3. Phases `allocate`, `metadata`, `git-index` et `deliver` sous Windows : part des écritures.
4. Rien n'est modifié sur le poste (aucune exclusion antivirus). Si l'antivirus est en cause, on le constate seulement.
5. Même commande, une fois avec une sortie ASCII et une fois avec une sortie accentuée : sur `e91046e`, l'écart attendu est d'environ 50 ms, c'est-à-dire le coût de l'encodeur complet.

## Pistes une fois la mesure Windows faite

Les pistes retenues dépendront de ce que montre cette mesure :
- réduire le nombre de fichiers écrits par exécution (regroupement, écriture différée hors du chemin critique) ;
- réduire la taille de l'image (ressources chargées à la demande) ;
- un serveur persistant optionnel pour les agents qui enchaînent les appels (le serveur MCP l'est déjà).
