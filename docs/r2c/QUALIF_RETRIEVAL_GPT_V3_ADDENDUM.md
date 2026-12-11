# Addendum GPT v3 — dossier de décision du candidat `472a200`

**Verdict retenu :** amélioration nette, non-régression partielle, candidat non promu.

Le candidat `472a200` est conservé, figé. Cet addendum ne modifie ni le moteur, ni le glossaire,
ni les corpus, ni les résultats officiels de `QUALIF_RETRIEVAL_GPT_V3_RESULTATS.md`. Il n'y a
pas de corpus GPT v4.

| Élément | Valeur |
|---|---|
| Binaire vérifié | `472a200`, Linux, sha256 `904aba657607496be77f6294820df4d7266ed2938beb76c82e3630149724a1c1`, existant, sans compilation |
| Données relues | transcriptions et rapports de `docs/r2c/evidence/retrieval-gpt-v3-run1/`, inchangés |
| Reçus | `docs/r2c/evidence/retrieval-gpt-v3-addendum/` (`MANIFEST.sha256`) |

## 1. Réserves confirmées

### `gptv3q31` : conformité littérale et contenu restitué, annotés séparément

Cette analyse relit les transcriptions existantes. Il n'y a ni nouvelle recherche, ni retrait
global des crochets, ni reconstitution d'information. Le détail est dans `q31-annotation.json`.

| Passage (`--sessions` et `--here`) | Élément « The Windows release binary measured 75.3 MiB, 68.1 MiB of which were the three serialized dictionaries. » | Élément « Mana counts tokens with `o200k_base` only » | Résultat officiel |
|---|---|---|---|
| `ec3a023` défaut | Hit n° 6. **Non littéral** dans le texte délivré, balisé `[Windows]`. Littéral après le retrait des crochets prévu par le banc, qui ne vise que les mots tapés | absent | 1/2 |
| `472a200` défaut | Hit n° 5. **Non littéral** dans le texte délivré, balisé `[Windows]` et `[serialized]`. Encore non littéral après le retrait prévu par le banc, car `serialized` n'est pas un mot tapé : il est apparié par préfixe à `sérialisés`. **Contenu effectivement restitué, avec balisage** | absent | 0/2 |
| `472a200` et `ec3a023` hybride | Hit n° 3. Littéral (passage) | Hit n° 3. Littéral | 2/2 |

**Constat :**
- **Contenu :** la phrase attendue est bien délivrée dans la bonne preuve par `472a200`. Ce n'est
  pas une perte de contenu.
- **Conformité littérale :** non satisfaite. Le texte délivré à l'agent porte un balisage sur un
  mot que l'agent n'a pas tapé.
- **Résultat officiel :** 0/2, conservé sans changement.
- **Statut :** réserve confirmée, de nature *restitution*. Elle n'est ni corrigée ni acceptée ici.

### `gptv3q35` : régression réelle

Les quatre éléments `[os.homedir(), "/build/home"]`, `[env.CARGO_HOME, "/build/cargo"]`,
`[env.RUSTUP_HOME, "/build/rustup"]` et `[root, "/build/mana"]` étaient délivrés par `ec3a023`
(hits n° 4 et 6, lignes 35 et 34). `472a200` les évince, par diversification de passages
(rapport GPT v3, section 3).

**Statut :** régression réelle, conservée telle quelle, ni acceptée ni corrigée.

## 2. Contrôles ciblés exécutés sur le binaire figé

Les fixtures sont isolées : `MANA_HOME`, projet et sessions synthétiques temporaires, avec un
environnement minimal. Script : `targeted-controls.mjs`. Résultats bruts :
`targeted-controls.json`. Les copies de travail sont conservées sous `/home/claude/dev/addendum-v3/run/`.

### A. Troncature à 160 caractères et récupération exacte : **PASS**

**Fixture :** une ligne ASCII de 208 caractères, suivie d'une ligne voisine qui partage les termes.
Elles forment le passage 9–10, ligne d'ancrage 10.

**Vérifications, toutes réussies :**
- `find --sessions` renvoie un hit de passage (`from` 9, `to` 10) ;
- la ligne longue y apparaît exactement comme ses 160 premiers caractères suivis de `...` ;
- `mana recall <résultat> --lines stdout 9 2`, dans la session du hit, rend la ligne source
  entière ;
- les 48 caractères omis sont retrouvés exactement.

**Non couvert :** les lignes contenant des caractères multi-octets. La coupe compte des caractères
Unicode, mais aucune fixture non ASCII n'a été exécutée.

### B. Intégrité qui échoue entre la recherche et la relecture : **PASS**

**Scénario exact :**
1. `find --sessions` renvoie le hit de la fixture (passage 9–10).
2. Le RAW stocké (`stdout.log` de cette preuve) est ensuite modifié sur disque : une ligne est
   ajoutée. Il s'agit d'une action sur le fichier de fixture, pas sur le moteur.
3. La relecture se fait sur la plage du hit.

**Résultats :**
- `mana recall` **refuse**, avec sortie 1 et le message `Error: RAW integrity mismatch for …` ;
- **rien n'est servi** : stdout vide, et le texte falsifié n'est pas délivré ;
- une nouvelle recherche immédiate ne renvoie plus aucun hit de la preuve altérée ;
- le fichier a ensuite été restauré dans la fixture.

## 3. Contrôles bloqués ou non exécutés

| Contrôle | Statut | Raison |
|---|---|---|
| Altération du RAW **à l'intérieur d'un même appel** `find --sessions`, entre le parcours de l'index et la lecture du texte du passage | **Non exécuté** | Ce cas ne se reproduit pas précisément sans point d'arrêt dans le moteur, et aucune modification applicative n'est autorisée. Le code relit le RAW avec la même vérification d'intégrité et, en cas d'échec, revient à l'extrait de la ligne d'ancrage. Cela relève d'une inspection, qui n'est **pas** comptée comme une exécution. |
| Troncature de lignes multi-octets | Non exécuté | Fixture ASCII seulement ; hors du scénario demandé |
| Windows, agent réel, réponses absentes, isolation interprojets sur corpus | Non exécutés | Hors de ce lot (voir le rapport GPT v3) |

## 4. Statut du candidat

- **`472a200` : conservé, figé, non promu.** Pas de changement de mode par défaut ni
  d'intégration.
- **Réserves confirmées :**
  - `gptv3q31` : conformité littérale non satisfaite, contenu restitué avec balisage ;
  - `gptv3q35` : régression réelle de 4 éléments ;
  - coût cumulé de +83 % sur GPT v3.
- **Contrôles ciblés :** troncature à 160 caractères PASS ; intégrité entre recherche et relecture
  PASS ; altération au sein d'un même appel non exécutée.
- **Toujours ouverts :** la décision sur les deux mécanismes en cause (balisage des
  appariements par préfixe ou traduction, éviction par diversification), Windows et l'évaluation
  sur agent réel.
- **Hors de ce statut :** les dossiers R0/R6/R2 et Graph, inchangés. Leur qualification Windows
  ne dépend pas de ces réserves.
