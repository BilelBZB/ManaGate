# R2c — étapes 0 et 1 : profil du chemin chaud et hook Claude natif

Branche : `claude/r2c-native-hot-path`, base `897b37d` (`codex/adoption-consolidee`). Préparée par Claude, à reprendre par Codex après R0.

## Étape 0 — profil (Linux, sandbox Claude, 15 exécutions, p50)

| Mesure | p50 (ms) |
|---|---|
| Node, démarrage à vide | 24,1 |
| Node, chargement du CLI Mana (`--help`) | 52,8 |
| `git status` brut | 2,6 |
| `git status`, lanceur, route native | 8,6 |
| `git status`, route Node | 114 |
| `git status -s`, lanceur délégué à Node | 71,1 |
| hook Claude, sortie courte, lanceur | 2,8 |
| hook Claude, sortie courte, Node | 79,7 |

Conclusion sur Linux : le coût par commande vient du démarrage de Node et du chargement des modules (≈ 50 ms), pas du traitement (quelques ms). Migrer des algorithmes dans un processus Node ne gagnerait presque rien. **À refaire sur Windows** avant toute autre décision :

```
npm run build
node benchmarks/native/hot-path-profile.mjs <chemin\mana.exe> 15
```

## Étape 1 (premier lot) — `mana hook claude` sans Node pour les sorties courtes

Claude Code appelle `mana hook claude` après chaque commande Bash. Pour une sortie de moins de 2048 unités UTF-16, le hook TypeScript ne fait qu'incrémenter `hookCounts["claude.short-output"]` dans `state.json` et répondre `{}`. `native/src/hook_fast.rs` fait désormais exactement cela dans le lanceur, ainsi que le cas « autre espace de travail » (réponse `{}`, aucune écriture).

Règle de sécurité : le natif n'agit que s'il peut prouver un résultat identique octet pour octet ; dans tous les autres cas il **délègue** au hook TypeScript avec les mêmes octets d'entrée. Délégation notamment si :
- `MANA_PROFILE_FILE`, `MANA_MISSION_ID` ou `MANA_SESSION_ID` est défini ;
- l'événement n'est pas `PostToolUse`/`Bash`, ou ne respecte pas strictement les schémas zod ;
- la sortie fait 2048 unités UTF-16 ou plus ;
- le registre de session n'existe pas encore (premier événement), le verrou est pris, ou le `state.json` n'est pas exactement sous la forme canonique écrite par `writeStored` (contrôle par re-rendu) ;
- risque de divergence de chaînes JS/Rust (caractères de contrôle, BOM, chemin non ASCII sous Windows).

Conséquence connue : les deux premiers événements d'une session passent par Node (le premier `state.json` est écrit par `emptyState` dans un autre ordre de champs, le second le remet en ordre canonique).

## Deuxième lot — deux autres issues sans Node

Le lanceur traite aussi, à l'identique :
- `claude.unsupported-shape` : la réponse ou l'entrée de l'outil ne respecte pas les schémas zod stricts ;
- `claude.nonempty-stderr` : sortie longue, ligne de commande simple (sans pipeline) et stderr non vide.

Les sorties longues propres (réduction réelle) et les pipelines restent traités par TypeScript.

## Correctif — nombres que JavaScript réécrit

La sonde Windows de Codex a trouvé un registre valide contenant `"revision": 0.0` : le natif recopiait le littéral, TypeScript écrit `0`. Désormais, le natif ne met à jour le registre que si **chaque** nombre du fichier est écrit exactement comme `JSON.stringify` l'écrirait (entiers et décimaux simples entre 1e-6 et 1e21, sans exposant, sans `-0`, sans zéro inutile). Sinon il délègue. Le contrat ajoute `0.0`, `1e2` et `-0` (délégués, puis réécrits par TypeScript).

## Lot 4 — `git status -s` / `--short` par la route native

Le format court n'est jamais compacté, ni par `compactGitStatus` (TypeScript) ni par `status_body` (Rust) : les deux livrent la sortie brute. La route native accepte désormais `status -s` et `status --short` (seuls ; `-sb`, `--porcelain`, `-z` et les chemins restent délégués). Contrat `benchmarks/native/status-short-parity.mjs` : 10 cas (dépôt vide, non suivis, propre, modifié/renommé/supprimé, chemin contenant des mots critiques, 300 fichiers), sortie et statut identiques au CLI TypeScript, lanceur sans `node` dans le PATH.

Linux, p50 : 6,9 ms par la route native contre 58,5 ms par Node (brut : 2,3 ms).

**Limite connue :** le premier appel de la route native dans un espace de travail, puis un appel par heure, lance `dist/cli/native-context.js` (Node) pour obtenir le pointeur de session (`project::scope`). Candidat naturel pour le lot suivant.

## Contrat de parité

`benchmarks/native/hook-parity.mjs <lanceur>` (ajouté au profil `processes`, donc à `full`) :
- 12 cas natifs exécutés **sans `node` dans le PATH** (une délégation échouerait au lieu de passer en silence) ; après chaque cas, les deux répertoires Mana (natif et TypeScript) doivent être identiques octet pour octet ;
- 18 cas de délégation (dont les nombres `0.0`, `1e2`, `-0`, `1.50`, `5E-1`, `0.0000001`, `1e21`, entier au-delà de 2^53), qui doivent se terminer avec le même statut que TypeScript ;
- mesure p50 du cas courant : **3,1 ms en natif contre 76,2 ms via Node** (Linux).

## Validation locale (Linux)

- `validate fast` : vert.
- `validate integration` (dont `processes`, `hook-parity`, `hot-path-profile`, `maven`, `proofs`, `explore`) : vert.
- `validate full` : 206/208 unitaires ; 1 échec `maven-integration.test` (`launches.txt` absent) **indépendant de ce lot** (aucun fichier TypeScript modifié ; le test utilise un `mvnw` factice et l'environnement de la sandbox fournit un Maven système). À confirmer sur l'hôte Windows.

## À faire par Codex

1. Rejouer `hot-path-profile` et `validate full` sur Windows, publier les chiffres.
2. Vérifier sur Windows la dérivation de session (minuscules, `path.resolve`), le verrou (`create_new` contre `wx`) et `rename` remplaçant.
3. Ensuite seulement, décider des lots suivants (route `reduce` pour d'autres commandes, cas `session-start-ignored`, autres clients), selon le profil Windows.

## Traçage des phases (`MANA_NATIVE_TRACE=1`)

Pour expliquer les temps Windows (hook Rust à 173,7 ms en debug alors qu'il travaille moins d'une milliseconde sous Linux), le lanceur peut écrire sur stderr une ligne `{"manaNativeTrace":{"path":…,"phases":[[nom,µs],…],"total":µs}}`. Sans la variable, rien n'est enregistré ni affiché : sorties et fichiers inchangés.

`node benchmarks/native/hot-path-profile.mjs <lanceur> 15 --trace` ajoute à chaque ligne du lanceur :
- `outside` : temps mur moins le total interne, soit la création du processus, le chargement et la sortie vus par l'appelant ;
- `inside` et les phases : `stdin`, `parse`, `workspace`, `lock`, `write`, `unlock`, `output` pour le hook ; `scope`, `capture`, `output` pour `reduce`.

Linux (release) : hook court, 2,5 ms au total, dont 2,0 ms hors processus et 0,5 ms à l'intérieur (écriture du registre ≈ 0,35 ms) ; `git status` natif, 7 ms, dont 4,9 ms de capture contre 2,3 ms pour la commande brute.
