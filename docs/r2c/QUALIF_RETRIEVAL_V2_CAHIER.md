# R2b retrieval — évaluation indépendante du candidat `abf10f3` : cahier et plan de mesure

**Statut du candidat :** correctif développé et testé sous Linux ; qualification indépendante en
attente ; une réponse connue reste incomplète (`gptq22`).

Le candidat est gelé : aucun troisième réglage sur les six questions GPT v1 avant cette
évaluation, et aucune correction du moteur pendant la première mesure.

| Élément | Valeur |
|---|---|
| Candidat moteur | `abf10f3` (branche `claude/r2b-find-sessions-fix2`, rapport `5008160`) |
| Binaire vérifié, réutilisé sans rebuild | Linux, sha256 `bdcf27c4b10afce0c817dd0c110184b20b9212833c4be8a3e6187274eb7e6544` |
| Référence initiale | `ec3a023`, sha256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` |
| Banc | `benchmarks/retrieval-qualification-gpt.mjs` (protocole aveugle de `cc1bbae`, option de mode ajoutée) |
| Préflight | `benchmarks/verify-retrieval-holdout.mjs` (générique, lecture seule) |

## 1. Pourquoi Claude n'écrit pas ce corpus

Claude a développé le moteur et les deux correctifs. Un corpus écrit par Claude ne serait pas
indépendant. Il doit donc être écrit par un autre annotateur (GPT ou un humain), puis figé et
publié avec son SHA-256 **avant** tout passage.

Claude ne lit ni les questions ni les réponses attendues avant la mesure : il vérifie l'empreinte
avec le préflight, puis lance le banc aveugle. GPT v1 et les tests synthétiques de Claude ne
peuvent pas servir de corpus.

## 2. Exigences pour l'annotateur

**Format :** `mana.retrieval-annotated.v2`, comme `benchmarks/retrieval/qualification-gpt-v1.json` :
- `revision` épinglée ;
- `sources` : `file`, `session` et `gitBlob` pour chacune ;
- `questions` : `id`, `source` (libellé ou `*` avec `expect`), `language`, `query`, `terms`,
  `required`, `evidenceSection` ;
- facultatifs : `categories` par question, et une liste `coverage` au niveau du corpus.

**Sources :**
- inédites : aucun fichier source commun avec `annotated-v1`, `tuning-v1` ou
  `qualification-gpt-v1`, et aucune requête reprise ;
- lues au SHA épinglé, en plusieurs sessions synthétiques du même projet ;
- des documents français et anglais, et du code.

**Couverture demandée :** au moins une question par catégorie, en déclarant `categories` et
`coverage`.

| Catégorie (`categories`) | Ce qu'elle éprouve |
|---|---|
| `bilingual` | Requête dans une langue, preuve dans l'autre. **Une part significative doit traverser la langue par un vocabulaire absent de `native/src/bilingual.rs`** : le corpus ne doit pas être construit uniquement à partir de la table. |
| `ambiguous-expression` | Expressions dont les mots isolés ont un autre sens (`entrée`, `sortie`, `point`, `clé`…), avec des preuves concurrentes du sens voisin. |
| `constraint-negation` | Questions dont la réponse dépend d'une négation ou d'une contrainte (`sans`, `jamais`, `sauf`, `only`, `not`…), avec une preuve concurrente qui l'ignore. |
| `multi-passage` | Réponse répartie sur plusieurs passages ou lignes éloignés d'une même preuve, ou sur deux preuves. |
| `long-noisy-line` | Longues lignes contenant beaucoup de termes de la question mais peu pertinentes, face à la bonne réponse. |
| `absent` (facultatif) | Question sans réponse dans le corpus ; elle ne peut être notée que si le format prévoit son évaluation. Sinon, la signaler comme non mesurée. |

**Règles :**
- `required` : éléments littéraux de la source, tous obligatoires ;
- `terms` : figés pour le bras grep ;
- les recherches ne reçoivent que `query` ;
- questions sur une source désignée **et** questions entre sessions (`*`), en français et en
  anglais ;
- aucun accès aux résultats du moteur pour écrire ou ajuster les questions.

**Gel :** commit du corpus sur une branche dédiée, SHA-256 du fichier publié dans le message de
commit ou dans un document. Aucune modification après publication.

Le préflight rapporte, sans en faire un verdict, les entrées de la table bilingue présentes dans
chaque requête (`glossaryOverlapReport`). Il replie les formes comme le moteur, ce qui peut créer
des faux positifs : `entre` et `entrée` donnent la même forme. Ce rapport sert à vérifier
l'exigence ci-dessus.

## 3. Plan de mesure (une seule première mesure, sans correction)

1. **Préflight :**
   `node benchmarks/verify-retrieval-holdout.mjs <corpus> . --sha256=<SHA publié>`.
   Un échec bloque la mesure : la mesure n'est pas lancée et le corpus n'est pas modifié par Claude.
2. **Mode par défaut :**
   `node benchmarks/retrieval-qualification-gpt.mjs <binaire abf10f3> <corpus> --out=<dossier>/default --retrieval-mode=default`.
3. **Mode hybride :** même commande avec `--retrieval-mode=hybrid` et un dossier distinct.
4. **Référence `ec3a023`, aux mêmes conditions et dans les deux modes :** elle mesure l'apport
   du candidat sur un corpus jamais vu. Elle ne conditionne pas le verdict.
5. **Non-régression GPT v1 :** rejeu des deux modes sur le candidat, présenté séparément. Ce n'est
   pas une qualification.

**Bornes inchangées :**
- première recherche identique au banc existant ;
- relecture des deux premiers hits valides, sur la plage ±1 ligne, plafonnée à 40 lignes ;
- grep : un seul `around` sur le premier terme figé ;
- aucune cible inventée.

Tous les appels sont comptés, utiles ou non, ainsi que leurs tokens o200k. Le champ `expanded`
fait partie du texte délivré et est rapporté par ligne de résultat.

**Variance des tokens, constatée sur GPT v1.** Les réponses entre sessions contiennent des noms de
session (avec l'empreinte aléatoire du projet de laboratoire) et des identifiants de résultat
aléatoires. Leur découpage en tokens varie d'un passage à l'autre :
- `find --sessions`, même binaire `abf10f3`, mêmes réponses : 5 752 puis 5 582 tokens cumulés
  (−3 %) ;
- 831 puis 791 tokens pour une même réponse de même longueur.

Les comparaisons de coût entre binaires doivent donc indiquer cette marge, ou être faites sur
plusieurs passages ; la complétude et la provenance n'en dépendent pas.

## 4. Publication attendue

- Par question et par mode, et séparément pour le mode par défaut et le mode hybride :
  - verdict technique de chaque appel ;
  - réponse localisée ;
  - réponse complète au premier appel et après relecture ;
  - éléments retrouvés sur attendus ;
  - provenance de chaque élément ;
  - `expanded` ;
  - appels, tokens au premier appel et cumulés.
- Les mêmes chiffres par catégorie et par langue, sans seuil ajouté après lecture.
- `gptq22` reste listée comme limite connue du candidat, sans retrait ni changement de protocole.
- Les critères de clôture restent ceux déjà convenus.
- Reçus : rapports, transcriptions, préflight, empreintes du binaire, du banc et du corpus.

## 5. Ressources

- Le binaire vérifié est réutilisé : aucun nouveau build, aucune copie complète, aucun
  nettoyage automatique. Environ 7 Gio libres dans l'environnement Linux.
- Zéro fournisseur, aucun lancement Codex sans GO, aucune fusion, aucune activation réelle.
