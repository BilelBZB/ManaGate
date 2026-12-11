# R2/R2b — évaluation de pertinence annotée (moteur Rust)

**Date :** 11 décembre 2026. **Plateforme :** Linux. **Appels fournisseur :** 0.

## Protocole

- **Questions** : `benchmarks/retrieval/annotated-v1.json`, 24 questions sur 6 sources réelles :
  - AGENTS.md, `docs/validation-locale.md`, `docs/reprise/WORKTREES_TMP.md` et `native/src/learn.rs` ;
  - deux journaux Maven de 68 Ko et 85 Ko.
- **Annotation** : réponses de référence (gold) écrites à partir du corpus **avant** tout passage d'un moteur. Le fichier est figé : SHA-256 `ae2e9aaf…4c50`, empreinte complète dans le rapport.
  - L'annotateur est Claude, et l'indépendance est donc partielle. Un second jeu, annoté par GPT ou par Bilel, servira de qualification.
  - Ce jeu-ci devient un corpus de régression dès qu'un réglage s'appuie sur lui.
- **Script** : `node benchmarks/retrieval-annotated.mjs <mana> --out=<rapport>`.
  - Chaque source est enregistrée par `mana observe -`.
  - Chaque question passe par quatre modes du binaire Rust.
- **Critère de réussite** : la réponse est retournée, soit un gold présent mot pour mot, soit (modes de recherche) un résultat qui couvre la ligne source du gold.
  - Le second critère existe parce que les extraits ligne marquent les termes trouvés `[terme]`, ce qui casse la comparaison exacte sans cacher la réponse.
  - Les deux critères sont publiés séparément.
- **Taille** : octets exacts retournés, sans estimation de tokens.

## Résultats (`benchmarks/reports/retrieval-annotated-linux.json`)

| Mode | Réponses trouvées | Mot pour mot | Octets totaux | Médiane octets | Médiane ms |
|---|---:|---:|---:|---:|---:|
| ligne (`context search`) | **22/24** | 11/24 | 35 003 | 1 680 | 11 |
| passage (`--passages`) | 21/24 | 21/24 | 55 800 | 2 824 | 14 |
| hybride (`--hybrid`) | 21/24 | 21/24 | 56 318 | 2 870 | 16 |
| grep (`result grep`, termes littéraux) | 20/24 | 20/24 | **10 375** | **256** | 10 |

## Lecture

- **Ligne** : il trouve le plus souvent la bonne ligne, mais l'extrait est tronqué. Une fois sur deux, la réponse complète demande un `recall --lines`.
  - Son succès sur q14 est un **hasard** : la question anglaise contient l'article « a », que le pliage des accents fait correspondre au « à » du document français.
- **Passage** : il donne la réponse complète en un appel, pour environ 60 % d'octets en plus que ligne.
- **Hybride** : il n'apporte rien de plus que passage sur ce jeu.
- **Grep** : c'est le moins cher, de loin, quand l'agent connaît le littéral. Il échoue :
  - quand la réponse est sur la ligne voisine (q21 : la méthode introuvable est sur la ligne suivant `cannot find symbol`) ;
  - quand le littéral tapé ne figure pas dans le texte.
- **Échecs communs aux quatre modes** :
  - q08, une question « pourquoi » : la cause est dans un bloc de code qui suit l'explication ;
  - q20, un ordre exprimé en code et non en prose.

  Ce sont des limites du lexical, qui n'ont pas été corrigées par un réglage sur ce jeu.
- **Graph** : la recherche Graph indexe des espaces de code et non des sorties enregistrées. Elle est hors périmètre ici et couverte par les contrats Graph.
- **Recherche par preuves de session** (`find_evidence`) : non évaluée par ce jeu. Elle porte sur le choix entre plusieurs résultats et non sur le contenu d'un seul.

## Préservation

- Skills : jeu figé `oj4-control-v3`, net 2 138 sur 7 341 = **29,12 %**, faits critiques **13/13**, aucune réponse complète forcée (`skill-selection-v3.mjs`).
- `skills-parity` natif : 0 écart.

## Suite proposée

1. Faire écrire un jeu de qualification par un autre annotateur.
2. Ensuite seulement, deux réglages candidats seront évalués sur ce jeu de régression et confirmés sur le jeu de qualification :
   - en mode passage, reprendre la ligne qui suit une ligne de diagnostic ;
   - en mode ligne, ignorer les mots vides d'une seule lettre.
