# R2b retrieval — Évaluation GPT v3 : `472a200` face à `ec3a023`, deux modes

**Statut de campagne :** `measurements-completed`. Il n'y a eu aucune erreur technique, aucun
échec de relecture et aucun coût inconnu. Ce statut ne vaut ni qualification ni clôture de R2b,
et aucun seuil n'a été ajouté après lecture.

**Résumé (`find --sessions`, mode par défaut).** `472a200` complète 13 questions sur 18, contre 3
pour `ec3a023`, et retrouve 39 éléments sur 52, contre 24. Il n'y a aucune perte de réponse
complète. Il y a en revanche **des pertes d'éléments exacts sur deux questions** (`gptv3q31` et
`gptv3q35`), et le coût cumulé est en forte hausse (+83 %). Le mode hybride et les modes sur
source désignée sont identiques entre les deux binaires.

## 1. Références

| Élément | Valeur |
|---|---|
| Lot GPT | branche `gpt/r2b-retrieval-qualification-v3`, commit `b7bdc77271c513cb40e345ec959b62f8e8650242` (corpus, lanceur, autotest, protocole), publié avant la mesure |
| Branche de mesure | `claude/r2b-retrieval-qualif-gpt-v3`, partie de `b7bdc77` ; arbre propre ; aucun travail concurrent (la branche précédente `claude/r2b-find-sessions-fix4` était propre) |
| Corpus | `benchmarks/retrieval/qualification-gpt-v3.json`, sha256 `61343f7f6aa919557869cbf774b1397d50490e0ff97de0f29d187599e070df32`, sources à `ec3a023` ; 36 questions (18 FR, 18 EN ; 18 sur source désignée, 18 entre sessions) ; 99 éléments obligatoires |
| Candidat | `472a200aec453bead24ab1bdedadc1829814c966`, binaire Linux existant `/home/claude/dev/fix4/mana-final`, sha256 `904aba657607496be77f6294820df4d7266ed2938beb76c82e3630149724a1c1` |
| Référence | `ec3a0230f2634d92ba9d3c133667c74aefcc6975`, binaire Linux existant `/home/claude/dev/r2b-evidence/mana-ec3a023`, sha256 `fa7a53b28a34ca57e87e13b51b5373d1fa2d67a77b9d111938789f1ecf04d733` |
| Outils épinglés à `ab924a1` | adaptateur `dcafc50d…`, préflight `5b0ccc7c…`, autotest du banc `b08469b6…`, test du laboratoire `8c9e112e…` |
| Plateforme | Linux, Node `v22.23.5` ; aucun build, aucun clone, aucun fournisseur ; disque 6 415 Mio libres avant, 6 408 après |
| Commande | `node benchmarks/run-retrieval-gpt-v3.mjs --candidate=/home/claude/dev/fix4/mana-final --reference=/home/claude/dev/r2b-evidence/mana-ec3a023 --out=/home/claude/dev/receipts-gpt-v3-run1` (un seul passage) |

## 2. Contrôles préalables (lanceur)

Tous réussis, sortie 0 :
- vérification du corpus, des outils et des binaires ;
- autotest du lanceur (32 cas) ;
- préflight complet : 6 blobs, 99 éléments présents, catégories déclarées couvertes ;
- autotest du banc aveugle (15 cas) ;
- test de capture de l'identifiant stocké.

**Indépendance du corpus :** aucune source ni requête n'est commune avec les **quatre** corpus
antérieurs (`annotated-v1`, `tuning-v1`, GPT v1, GPT v2).

**Rapport de recouvrement lexical** (descriptif, pas un verdict) : 15 des 16 questions marquées
`bilingual` contiennent au moins une entrée de la table bilingue ; `gptv3q26` n'en contient aucune.

**Limites d'indépendance :** GPT a annoté le corpus sans résultat de recherche, mais connaissait
les échecs antérieurs (voir le protocole, section 2).

### Par mode

Format de chaque cellule : localisées · complètes au 1er appel → après relecture · éléments · appels · tokens 1er appel → cumulés. Erreurs techniques et de relecture : 0 dans toutes les cellules.

| Mode | ec3a023 défaut | 472a200 défaut | 472a200 hybride | ec3a023 hybride |
|---|---|---|---|---|
| `line` | 16 · 1→9/18 · 32/47 · 54 · 8 514→11 489 | 16 · 1→9/18 · 32/47 · 54 · 8 514→11 489 | 16 · 1→9/18 · 32/47 · 54 · 8 508→11 483 | 16 · 1→9/18 · 32/47 · 54 · 8 499→11 474 |
| `passage` | 17 · 12→15/18 · 42/47 · 53 · 17 564→23 022 | 17 · 12→15/18 · 42/47 · 53 · 17 564→23 022 | 17 · 12→15/18 · 42/47 · 53 · 17 558→23 016 | 17 · 12→15/18 · 42/47 · 53 · 17 549→23 007 |
| `hybrid` | 17 · 12→15/18 · 42/47 · 53 · 18 098→23 237 | 17 · 12→15/18 · 42/47 · 53 · 18 098→23 237 | 17 · 12→15/18 · 42/47 · 53 · 18 092→23 231 | 17 · 12→15/18 · 42/47 · 53 · 18 083→23 222 |
| `grep` | 18 · 17→17/18 · 46/47 · 36 · 1 849→4 523 | 18 · 17→17/18 · 46/47 · 36 · 1 849→4 523 | 18 · 17→17/18 · 46/47 · 36 · 1 849→4 523 | 18 · 17→17/18 · 46/47 · 36 · 1 849→4 523 |
| `find (session)` | 0 · 0→0/18 · 0/52 · 18 · 324→324 | 0 · 0→0/18 · 0/52 · 18 · 324→324 | 0 · 0→0/18 · 0/52 · 18 · 324→324 | 0 · 0→0/18 · 0/52 · 18 · 324→324 |
| `find --sessions` | 11 · 0→3/18 · 24/52 · 54 · 14 191→17 255 | 16 · 3→13/18 · 39/52 · 54 · 23 814→31 499 | 5 · 7→7/18 · 24/52 · 54 · 24 146→26 982 | 5 · 7→7/18 · 24/52 · 54 · 24 132→26 968 |
| `find --sessions --here` | 11 · 0→3/18 · 24/52 · 54 · 14 227→17 291 | 16 · 3→13/18 · 39/52 · 54 · 23 850→31 535 | 5 · 7→7/18 · 24/52 · 54 · 24 182→27 018 | 5 · 7→7/18 · 24/52 · 54 · 24 168→27 004 |

### Par langue

| Mode | Langue | ec3a023 défaut | 472a200 défaut | 472a200 hybride | ec3a023 hybride |
|---|---|---|---|---|---|
| `line` | fr | 8 · 0→7/9 · 19/22 · 27 · 4 797→6 336 | 8 · 0→7/9 · 19/22 · 27 · 4 798→6 337 | 8 · 0→7/9 · 19/22 · 27 · 4 794→6 333 | 8 · 0→7/9 · 19/22 · 27 · 4 791→6 330 |
| `line` | en | 8 · 1→2/9 · 13/25 · 27 · 3 717→5 153 | 8 · 1→2/9 · 13/25 · 27 · 3 716→5 152 | 8 · 1→2/9 · 13/25 · 27 · 3 714→5 150 | 8 · 1→2/9 · 13/25 · 27 · 3 708→5 144 |
| `passage` | fr | 9 · 7→9/9 · 22/22 · 27 · 10 074→13 187 | 9 · 7→9/9 · 22/22 · 27 · 10 075→13 188 | 9 · 7→9/9 · 22/22 · 27 · 10 071→13 184 | 9 · 7→9/9 · 22/22 · 27 · 10 068→13 181 |
| `passage` | en | 8 · 5→6/9 · 20/25 · 26 · 7 490→9 835 | 8 · 5→6/9 · 20/25 · 26 · 7 489→9 834 | 8 · 5→6/9 · 20/25 · 26 · 7 487→9 832 | 8 · 5→6/9 · 20/25 · 26 · 7 481→9 826 |
| `hybrid` | fr | 9 · 7→9/9 · 22/22 · 27 · 10 287→13 192 | 9 · 7→9/9 · 22/22 · 27 · 10 288→13 193 | 9 · 7→9/9 · 22/22 · 27 · 10 284→13 189 | 9 · 7→9/9 · 22/22 · 27 · 10 281→13 186 |
| `hybrid` | en | 8 · 5→6/9 · 20/25 · 26 · 7 811→10 045 | 8 · 5→6/9 · 20/25 · 26 · 7 810→10 044 | 8 · 5→6/9 · 20/25 · 26 · 7 808→10 042 | 8 · 5→6/9 · 20/25 · 26 · 7 802→10 036 |
| `grep` | fr | 9 · 8→8/9 · 21/22 · 18 · 918→2 268 | 9 · 8→8/9 · 21/22 · 18 · 918→2 268 | 9 · 8→8/9 · 21/22 · 18 · 918→2 268 | 9 · 8→8/9 · 21/22 · 18 · 918→2 268 |
| `grep` | en | 9 · 9→9/9 · 25/25 · 18 · 931→2 255 | 9 · 9→9/9 · 25/25 · 18 · 931→2 255 | 9 · 9→9/9 · 25/25 · 18 · 931→2 255 | 9 · 9→9/9 · 25/25 · 18 · 931→2 255 |
| `find --sessions` | fr | 7 · 0→1/9 · 13/26 · 27 · 7 186→8 875 | 8 · 2→7/9 · 19/26 · 27 · 11 786→15 961 | 3 · 5→5/9 · 17/26 · 27 · 11 964→13 453 | 3 · 5→5/9 · 17/26 · 27 · 11 953→13 442 |
| `find --sessions` | en | 4 · 0→2/9 · 11/26 · 27 · 7 005→8 380 | 8 · 1→6/9 · 20/26 · 27 · 12 028→15 538 | 2 · 2→2/9 · 7/26 · 27 · 12 182→13 529 | 2 · 2→2/9 · 7/26 · 27 · 12 179→13 526 |
| `find --sessions --here` | fr | 7 · 0→1/9 · 13/26 · 27 · 7 204→8 893 | 8 · 2→7/9 · 19/26 · 27 · 11 804→15 979 | 3 · 5→5/9 · 17/26 · 27 · 11 982→13 471 | 3 · 5→5/9 · 17/26 · 27 · 11 971→13 460 |
| `find --sessions --here` | en | 4 · 0→2/9 · 11/26 · 27 · 7 023→8 398 | 8 · 1→6/9 · 20/26 · 27 · 12 046→15 556 | 2 · 2→2/9 · 7/26 · 27 · 12 200→13 547 | 2 · 2→2/9 · 7/26 · 27 · 12 197→13 544 |

### Par catégorie (non exclusives, ne pas additionner)

| Catégorie | Mode | ec3a023 défaut | 472a200 défaut | 472a200 hybride | ec3a023 hybride |
|---|---|---|---|---|---|
| bilingual | `line` | 7 · 0→3/8 · 13/21 · 24 · 2 922→4 075 | 7 · 0→3/8 · 13/21 · 24 · 2 923→4 076 | 7 · 0→3/8 · 13/21 · 24 · 2 920→4 073 | 7 · 0→3/8 · 13/21 · 24 · 2 916→4 069 |
| bilingual | `passage` | 8 · 5→6/8 · 19/21 · 24 · 6 214→8 475 | 8 · 5→6/8 · 19/21 · 24 · 6 215→8 476 | 8 · 5→6/8 · 19/21 · 24 · 6 212→8 473 | 8 · 5→6/8 · 19/21 · 24 · 6 208→8 469 |
| bilingual | `hybrid` | 8 · 5→6/8 · 19/21 · 24 · 6 415→8 547 | 8 · 5→6/8 · 19/21 · 24 · 6 416→8 548 | 8 · 5→6/8 · 19/21 · 24 · 6 413→8 545 | 8 · 5→6/8 · 19/21 · 24 · 6 409→8 541 |
| bilingual | `grep` | 8 · 8→8/8 · 21/21 · 16 · 956→2 183 | 8 · 8→8/8 · 21/21 · 16 · 956→2 183 | 8 · 8→8/8 · 21/21 · 16 · 956→2 183 | 8 · 8→8/8 · 21/21 · 16 · 956→2 183 |
| bilingual | `find --sessions` | 4 · 0→0/8 · 9/23 · 24 · 6 332→7 732 | 7 · 1→6/8 · 16/23 · 24 · 11 013→14 465 | 1 · 3→3/8 · 10/23 · 24 · 10 716→11 894 | 1 · 3→3/8 · 10/23 · 24 · 10 705→11 883 |
| bilingual | `find --sessions --here` | 4 · 0→0/8 · 9/23 · 24 · 6 348→7 748 | 7 · 1→6/8 · 16/23 · 24 · 11 029→14 481 | 1 · 3→3/8 · 10/23 · 24 · 10 732→11 910 | 1 · 3→3/8 · 10/23 · 24 · 10 721→11 899 |
| ambiguous-expression | `line` | 4 · 0→2/5 · 6/12 · 15 · 2 683→3 531 | 4 · 0→2/5 · 6/12 · 15 · 2 683→3 531 | 4 · 0→2/5 · 6/12 · 15 · 2 682→3 530 | 4 · 0→2/5 · 6/12 · 15 · 2 679→3 527 |
| ambiguous-expression | `passage` | 5 · 3→4/5 · 11/12 · 15 · 5 170→6 621 | 5 · 3→4/5 · 11/12 · 15 · 5 170→6 621 | 5 · 3→4/5 · 11/12 · 15 · 5 169→6 620 | 5 · 3→4/5 · 11/12 · 15 · 5 166→6 617 |
| ambiguous-expression | `hybrid` | 5 · 3→4/5 · 11/12 · 15 · 5 383→6 705 | 5 · 3→4/5 · 11/12 · 15 · 5 383→6 705 | 5 · 3→4/5 · 11/12 · 15 · 5 382→6 704 | 5 · 3→4/5 · 11/12 · 15 · 5 379→6 701 |
| ambiguous-expression | `grep` | 5 · 5→5/5 · 12/12 · 10 · 558→1 242 | 5 · 5→5/5 · 12/12 · 10 · 558→1 242 | 5 · 5→5/5 · 12/12 · 10 · 558→1 242 | 5 · 5→5/5 · 12/12 · 10 · 558→1 242 |
| ambiguous-expression | `find --sessions` | 2 · 0→1/2 · 4/5 · 6 · 1 519→1 848 | 2 · 0→1/2 · 3/5 · 6 · 2 259→3 115 | 1 · 2→2/2 · 5/5 · 6 · 2 760→3 083 | 1 · 2→2/2 · 5/5 · 6 · 2 754→3 077 |
| ambiguous-expression | `find --sessions --here` | 2 · 0→1/2 · 4/5 · 6 · 1 523→1 852 | 2 · 0→1/2 · 3/5 · 6 · 2 263→3 119 | 1 · 2→2/2 · 5/5 · 6 · 2 764→3 087 | 1 · 2→2/2 · 5/5 · 6 · 2 758→3 081 |
| constraint-negation | `line` | 13 · 1→8/15 · 28/39 · 45 · 7 442→9 819 | 13 · 1→8/15 · 28/39 · 45 · 7 440→9 817 | 13 · 1→8/15 · 28/39 · 45 · 7 436→9 813 | 13 · 1→8/15 · 28/39 · 45 · 7 428→9 805 |
| constraint-negation | `passage` | 14 · 11→13/15 · 35/39 · 45 · 15 737→20 429 | 14 · 11→13/15 · 35/39 · 45 · 15 735→20 427 | 14 · 11→13/15 · 35/39 · 45 · 15 731→20 423 | 14 · 11→13/15 · 35/39 · 45 · 15 723→20 415 |
| constraint-negation | `hybrid` | 14 · 11→13/15 · 35/39 · 45 · 16 271→20 644 | 14 · 11→13/15 · 35/39 · 45 · 16 269→20 642 | 14 · 11→13/15 · 35/39 · 45 · 16 265→20 638 | 14 · 11→13/15 · 35/39 · 45 · 16 257→20 630 |
| constraint-negation | `grep` | 15 · 14→14/15 · 38/39 · 30 · 1 440→3 452 | 15 · 14→14/15 · 38/39 · 30 · 1 440→3 452 | 15 · 14→14/15 · 38/39 · 30 · 1 440→3 452 | 15 · 14→14/15 · 38/39 · 30 · 1 440→3 452 |
| constraint-negation | `find --sessions` | 5 · 0→2/10 · 12/29 · 30 · 8 020→9 723 | 10 · 3→8/10 · 26/29 · 30 · 13 343→17 408 | 2 · 3→3/10 · 10/29 · 30 · 13 174→14 710 | 2 · 3→3/10 · 10/29 · 30 · 13 165→14 701 |
| constraint-negation | `find --sessions --here` | 5 · 0→2/10 · 12/29 · 30 · 8 040→9 743 | 10 · 3→8/10 · 26/29 · 30 · 13 363→17 428 | 2 · 3→3/10 · 10/29 · 30 · 13 194→14 730 | 2 · 3→3/10 · 10/29 · 30 · 13 185→14 721 |
| multi-passage | `line` | 4 · 0→0/4 · 5/12 · 12 · 1 332→2 031 | 4 · 0→0/4 · 5/12 · 12 · 1 331→2 030 | 4 · 0→0/4 · 5/12 · 12 · 1 331→2 030 | 4 · 0→0/4 · 5/12 · 12 · 1 329→2 028 |
| multi-passage | `passage` | 4 · 1→2/4 · 10/12 · 11 · 2 345→3 207 | 4 · 1→2/4 · 10/12 · 11 · 2 344→3 206 | 4 · 1→2/4 · 10/12 · 11 · 2 344→3 206 | 4 · 1→2/4 · 10/12 · 11 · 2 342→3 204 |
| multi-passage | `hybrid` | 4 · 1→2/4 · 10/12 · 11 · 2 646→3 508 | 4 · 1→2/4 · 10/12 · 11 · 2 645→3 507 | 4 · 1→2/4 · 10/12 · 11 · 2 645→3 507 | 4 · 1→2/4 · 10/12 · 11 · 2 643→3 505 |
| multi-passage | `grep` | 4 · 4→4/4 · 12/12 · 8 · 552→1 319 | 4 · 4→4/4 · 12/12 · 8 · 552→1 319 | 4 · 4→4/4 · 12/12 · 8 · 552→1 319 | 4 · 4→4/4 · 12/12 · 8 · 552→1 319 |
| multi-passage | `find --sessions` | 4 · 0→0/8 · 8/24 · 24 · 6 200→7 474 | 6 · 1→4/8 · 13/24 · 24 · 11 154→14 638 | 2 · 2→2/8 · 10/24 · 24 · 10 743→12 013 | 2 · 2→2/8 · 10/24 · 24 · 10 751→12 021 |
| multi-passage | `find --sessions --here` | 4 · 0→0/8 · 8/24 · 24 · 6 216→7 490 | 6 · 1→4/8 · 13/24 · 24 · 11 170→14 654 | 2 · 2→2/8 · 10/24 · 24 · 10 759→12 029 | 2 · 2→2/8 · 10/24 · 24 · 10 767→12 037 |
| long-noisy-line | `line` | 3 · 0→2/3 · 7/8 · 9 · 880→1 385 | 3 · 0→2/3 · 7/8 · 9 · 882→1 387 | 3 · 0→2/3 · 7/8 · 9 · 880→1 385 | 3 · 0→2/3 · 7/8 · 9 · 879→1 384 |
| long-noisy-line | `passage` | 3 · 2→3/3 · 8/8 · 9 · 1 913→2 853 | 3 · 2→3/3 · 8/8 · 9 · 1 915→2 855 | 3 · 2→3/3 · 8/8 · 9 · 1 913→2 853 | 3 · 2→3/3 · 8/8 · 9 · 1 912→2 852 |
| long-noisy-line | `hybrid` | 3 · 2→3/3 · 8/8 · 9 · 1 913→2 853 | 3 · 2→3/3 · 8/8 · 9 · 1 915→2 855 | 3 · 2→3/3 · 8/8 · 9 · 1 913→2 853 | 3 · 2→3/3 · 8/8 · 9 · 1 912→2 852 |
| long-noisy-line | `grep` | 3 · 3→3/3 · 8/8 · 6 · 342→834 | 3 · 3→3/3 · 8/8 · 6 · 342→834 | 3 · 3→3/3 · 8/8 · 6 · 342→834 | 3 · 3→3/3 · 8/8 · 6 · 342→834 |
| long-noisy-line | `find --sessions` | 5 · 0→2/6 · 11/16 · 18 · 4 829→5 813 | 6 · 0→5/6 · 14/16 · 18 · 7 061→9 445 | 2 · 3→3/6 · 8/16 · 18 · 8 212→9 212 | 2 · 3→3/6 · 8/16 · 18 · 8 191→9 191 |
| long-noisy-line | `find --sessions --here` | 5 · 0→2/6 · 11/16 · 18 · 4 841→5 825 | 6 · 0→5/6 · 14/16 · 18 · 7 073→9 457 | 2 · 3→3/6 · 8/16 · 18 · 8 224→9 224 | 2 · 3→3/6 · 8/16 · 18 · 8 203→9 203 |

## 3. Gains et pertes à périmètre identique

Source : `quality-differential.json`, produit par le lanceur GPT. La comparaison porte question
par question **et élément exact par élément** ; toutes les paires sont comparables (aucune erreur
technique).

**Mode par défaut, `472a200` contre `ec3a023` :**
- **Réponses complètes :** +20 gagnées, **0 perdue**. Ce sont 10 questions × (`--sessions`,
  `--here`) : `gptv3q19`, `q20`, `q21`, `q22`, `q23`, `q24`, `q26`, `q27`, `q29`, `q33`.
- **Éléments :** +40 gagnés, **−10 perdus**. Les pertes portent sur 5 éléments, chacun perdu dans
  les deux modes entre sessions :

| Question | Élément perdu | Avant → après | Cause observée (description, pas de correctif) |
|---|---|---|---|
| `gptv3q31` (fr, ambiguous-expression, long-noisy-line, bilingual) | « The Windows release binary measured 75.3 MiB, 68.1 MiB of which were the three serialized dictionaries. » | 1/2 → 0/2 | **Le texte est restitué mais balisé.** Le candidat affiche la même ligne (hit n° 5) avec `[serialized]` marqué, parce que `sérialisés` s'apparie par préfixe. Le banc ne retire les crochets qu'autour des mots tapés, et la comparaison littérale échoue. La référence montrait la même ligne sans ce marquage. Ce n'est pas une perte de contenu, mais le texte délivré à l'agent diffère de la source par ce balisage. |
| `gptv3q35` (fr, multi-passage, bilingual) | `[os.homedir(), "/build/home"]`, `[env.CARGO_HOME, "/build/cargo"]`, `[env.RUSTUP_HOME, "/build/rustup"]`, `[root, "/build/mana"]` | 4/5 → 0/5 | **Diversification.** Les lignes 34–35 de `local-validation-env.mjs` répètent des termes déjà couverts par le passage 12–18 du même fichier (`RUSTUP_HOME`, `cargo`). La sélection complémentaire leur préfère des passages d'autres preuves (`maven-map`, `architecture`) qui ajoutent des termes génériques (`Préparation`, `dépôt`). Elles sortent des 8 hits, alors que la référence les montrait en lignes isolées (hits 4 et 6). |

**Mode hybride, `472a200` contre `ec3a023` :** 0 gain, 0 perte ; éléments identiques.

**Modes sur source désignée** (ligne, passages, hybride, grep) **et témoin `find` en session
courante :** identiques entre les deux binaires, question par question, dans les deux modes. Seuls
les tokens varient, de 0 à 15 par mode, à cause des identifiants aléatoires.

**Questions entre sessions encore incomplètes sur `472a200` (défaut) :**
- `gptv3q28` (1/3, localisée), `q30` (0/3, non localisée) et `q36` (3/4, localisée) :
  multi-passages ;
- `q31` (0/2, localisée) : balisage, voir ci-dessus ;
- `q35` (0/5, non localisée) : diversification, voir ci-dessus.

## 4. Provenance, appels et coûts

**Provenance**, sur l'ensemble des lignes de résultat et des éléments : aucun élément n'est
compté depuis une mauvaise preuve.

| Passage | Bonne preuve | Autre preuve seulement | Absent |
|---|---:|---:|---:|
| ec3a023 défaut | 210 | 0 | 134 |
| 472a200 défaut | 240 | 0 | 104 |
| 472a200 hybride | 210 | 0 | 134 |
| ec3a023 hybride | 210 | 0 | 134 |

**Appels et relectures :**
- 322 appels par passage, dont 196 relectures ;
- 0 relecture en échec et 0 plage coupée à 40 lignes ;
- 18 relectures non faites faute de hit : le témoin `find` en session courante, comme attendu.

**Coûts, `find --sessions` par défaut :**
- 31 499 tokens cumulés pour `472a200`, contre 17 255 pour `ec3a023` (**+83 %**) ;
- 23 814 contre 14 191 au premier appel (+68 %).

La hausse vient des passages, qui affichent désormais le texte de leurs lignes, alors que le banc
garde ses deux relectures. **Variance :** les identifiants aléatoires font varier les comptes
d'environ 3 % d'un passage à l'autre ; ce n'est pas un intervalle statistique.

**Mode hybride :** environ 27 000 tokens pour les deux binaires.

**Coûts inconnus :** aucun ; le coût est complet sur toutes les lignes.

## 5. État des cinq limites connues

| Limite (fiche `ab924a1`) | Constat sur GPT v3 |
|---|---|
| Coût en hausse | **Confirmée et plus forte** : +83 % de tokens cumulés contre `ec3a023` (+22 % contre `c98eaf3` sur GPT v2) |
| Réponses dans du code sans vocabulaire de la question | Non isolée par ce corpus. `q35` (code) échoue par diversification, pas par vocabulaire |
| Multi-passages éloignés | **Ouverte** : 4/8 complètes, 13/24 éléments (référence : 0/8, 8/24) ; `q28`, `q30`, `q35`, `q36` incomplètes |
| Écart anglais/français sans vocabulaire commun | Partiellement résolue sur ce corpus : `bilingual` 6/8 complètes contre 0/8 ; `q31` touchée par un effet de balisage |
| Mode hybride faible | **Confirmée** : 7/18, identique entre les deux binaires |

**Nouveaux constats**, documentés sans correctif :
- le balisage `[…]` d'un terme apparié par préfixe ou traduction modifie le texte littéral délivré
  (`q31`) ;
- la sélection complémentaire peut écarter des lignes pertinentes mais redondantes en termes
  (`q35`).

**Contrôles ciblés non validés par cette mesure sémantique :** la troncature à 160 caractères et
la relecture après un échec d'intégrité entre recherche et relecture. Ils restent dans la
checklist de qualification avec le statut **non exécutés** ; le produit n'a pas été modifié pour
ce lot.

**Non évalués :** réponses absentes, réponses à deux preuves distinctes, isolation interprojets,
agent réel, Windows, performances d'une release.

## 6. Verdict de mesure et recommandation

**Verdict, limité à ce périmètre** (recherche entre sessions, Linux, corpus GPT v3) :
- **Amélioration nette et non-régression partielle.**
- Aucune réponse complète n'est perdue, et 10 questions deviennent complètes.
- Mais **5 éléments exacts sont perdus sur 2 questions**, et le coût est en forte hausse.

**Recommandation motivée :**
1. **Conserver `472a200` comme candidat de la recherche entre sessions, sans changement de mode par
   défaut ni intégration à ce stade.**
   - Le gain de qualité est large et cohérent avec GPT v1 et GPT v2.
   - Les modes non concernés sont intacts.
   - Le contrôle de non-régression élément par élément n'est pas entièrement satisfait.
2. **Soumettre à décision, sans cycle automatique de réglage, les deux causes observées :**
   - le balisage d'un terme apparié par préfixe ou traduction (`q31`) ;
   - l'éviction par la diversification de lignes pertinentes mais redondantes (`q35`).

   Ce sont des effets généraux du mécanisme, pas des réglages propres au corpus. Corriger l'un ou
   l'autre ferait de GPT v3 un corpus de non-régression.
3. **Traiter le coût (+83 %) comme un critère de décision à part entière** avant tout changement
   par défaut : il dépend du choix d'afficher le texte des passages.
4. **Garder ouverts** Windows, l'évaluation sur agent réel et les deux contrôles ciblés non
   exécutés.

## 7. Résultats par question

Ordre des quatre valeurs : ec3a023 défaut / 472a200 défaut / 472a200 hybride / ec3a023 hybride. Légende : `L` localisée, `C1` complète au premier appel, `C` complète après relecture (✓ oui, · non). Éléments : retrouvés avec la bonne provenance.

#### gptv3q01 — fr — latency — constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 960 / 961 / 960 / 960 | 3 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 739 / 1 740 / 1 739 / 1 739 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 739 / 1 740 / 1 739 / 1 739 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 406 / 406 / 406 / 406 | 2 bonne preuve, 1 absent |

#### gptv3q02 — en — latency — ambiguous-expression, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 631 / 632 / 631 / 631 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 038 / 1 039 / 1 038 / 1 038 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 038 / 1 039 / 1 038 / 1 038 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 328 / 328 / 328 / 328 | 2 bonne preuve |

#### gptv3q03 — fr — latency — constraint-negation

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 874 / 875 / 874 / 874 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 894 / 1 895 / 1 894 / 1 894 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 894 / 1 895 / 1 894 / 1 894 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 226 / 226 / 226 / 226 | 2 bonne preuve |

#### gptv3q04 — en — architecture — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 441 / 442 / 442 / 441 | 2 bonne preuve, 1 absent |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 099 / 1 100 / 1 100 / 1 099 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 099 / 1 100 / 1 100 / 1 099 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 169 / 169 / 169 / 169 | 3 bonne preuve |

#### gptv3q05 — fr — architecture — constraint-negation

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 762 / 763 / 763 / 762 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 549 / 1 550 / 1 550 / 1 549 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 470 / 1 471 / 1 471 / 1 470 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 263 / 263 / 263 / 263 | 2 bonne preuve |

#### gptv3q06 — en — architecture — multi-passage, ambiguous-expression, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 530 / 531 / 531 / 530 | 3 absent |
| passage | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 045 / 1 046 / 1 046 / 1 045 | 2 bonne preuve, 1 absent |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 045 / 1 046 / 1 046 / 1 045 | 2 bonne preuve, 1 absent |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 316 / 316 / 316 / 316 | 3 bonne preuve |

#### gptv3q07 — fr — maven-map — constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 799 / 799 / 799 / 799 | 3 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 754 / 1 754 / 1 754 / 1 754 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 754 / 1 754 / 1 754 / 1 754 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 232 / 232 / 232 / 232 | 3 bonne preuve |

#### gptv3q08 — en — maven-map — multi-passage, constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 537 / 537 / 537 / 537 | 2 bonne preuve, 1 absent |
| passage | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 738 / 738 / 738 / 738 | 2 bonne preuve, 1 absent |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 738 / 738 / 738 / 738 | 2 bonne preuve, 1 absent |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 482 / 482 / 482 / 482 | 3 bonne preuve |

#### gptv3q09 — fr — maven-map — ambiguous-expression, constraint-negation

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 005 / 1 005 / 1 005 / 1 005 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 696 / 1 696 / 1 696 / 1 696 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 708 / 1 708 / 1 708 / 1 708 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 253 / 253 / 253 / 253 | 2 bonne preuve |

#### gptv3q10 — en — console — constraint-negation

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 635 / 635 / 634 / 633 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 459 / 1 459 / 1 458 / 1 457 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 344 / 1 344 / 1 343 / 1 342 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 181 / 181 / 181 / 181 | 2 bonne preuve |

#### gptv3q11 — fr — console — constraint-negation, ambiguous-expression, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 608 / 608 / 607 / 606 | 2 absent |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 671 / 1 671 / 1 670 / 1 669 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 336 / 1 336 / 1 335 / 1 334 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 179 / 179 / 179 / 179 | 2 bonne preuve |

#### gptv3q12 — en — console — constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 667 / 667 / 666 / 665 | 3 absent |
| passage | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 1 381 / 1 381 / 1 380 / 1 379 | 3 absent |
| hybrid | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 1 381 / 1 381 / 1 380 / 1 379 | 3 absent |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 84 / 84 / 84 / 84 | 3 bonne preuve |

#### gptv3q13 — fr — tokenizer-origin — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 313 / 313 / 312 / 312 | 3 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 716 / 716 / 715 / 715 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 716 / 716 / 715 / 715 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 337 / 337 / 337 / 337 | 3 bonne preuve |

#### gptv3q14 — en — tokenizer-origin — multi-passage

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 509 / 509 / 508 / 508 | 2 bonne preuve, 1 absent |
| passage | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 510 / 510 / 509 / 509 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 510 / 510 / 509 / 509 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 427 / 427 / 427 / 427 | 3 bonne preuve |

#### gptv3q15 — fr — tokenizer-origin — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 258 / 258 / 257 / 257 | 2 bonne preuve |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 997 / 997 / 996 / 996 | 2 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 997 / 997 / 996 / 996 | 2 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 2 / 2 / 2 / 2 | 2 / 2 / 2 / 2 | 206 / 206 / 206 / 206 | 2 bonne preuve |

#### gptv3q16 — en — toolchain — multi-passage, constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 1 / 1 / 1 / 1 | 3 / 3 / 3 / 3 | 455 / 453 / 454 / 453 | 1 bonne preuve, 2 absent |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 914 / 912 / 913 / 912 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 215 / 1 213 / 1 214 / 1 213 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 94 / 94 / 94 / 94 | 3 bonne preuve |

#### gptv3q17 — fr — toolchain — constraint-negation, ambiguous-expression, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 757 / 755 / 756 / 755 | 2 bonne preuve, 1 absent |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 171 / 1 169 / 1 170 / 1 169 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 578 / 1 576 / 1 577 / 1 576 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 166 / 166 / 166 / 166 | 3 bonne preuve |

#### gptv3q18 — en — toolchain — constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| line | ✓ ✓ ✓ ✓ | · · · · | · · · · | 2 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 748 / 746 / 747 / 746 | 2 bonne preuve, 1 absent |
| passage | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 651 / 1 649 / 1 650 / 1 649 | 3 bonne preuve |
| hybrid | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 675 / 1 673 / 1 674 / 1 673 | 3 bonne preuve |
| grep | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 2 / 2 / 2 / 2 | 174 / 174 / 174 / 174 | 3 bonne preuve |

#### gptv3q19 — fr — * → latency — multi-passage, constraint-negation

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent |
| find --sessions | ✓ ✓ · · | · ✓ · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 984 / 1 531 / 1 222 / 1 225 | 2 bonne preuve |
| find --sessions --here | ✓ ✓ · · | · ✓ · · | · ✓ · · | 1 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 986 / 1 533 / 1 224 / 1 227 | 2 bonne preuve |

#### gptv3q20 — en — * → latency — long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent |
| find --sessions | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 914 / 1 953 / 1 508 / 1 505 | 2 bonne preuve |
| find --sessions --here | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 916 / 1 955 / 1 510 / 1 507 | 2 bonne preuve |

#### gptv3q21 — fr — * → latency — long-noisy-line

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 934 / 1 501 / 1 470 / 1 471 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 936 / 1 503 / 1 472 / 1 473 | 3 bonne preuve |

#### gptv3q22 — en — * → architecture — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 989 / 1 496 / 1 364 / 1 368 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 991 / 1 498 / 1 366 / 1 370 | 3 bonne preuve |

#### gptv3q23 — fr — * → architecture — multi-passage

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent |
| find --sessions | ✓ ✓ ✓ ✓ | · · ✓ ✓ | · ✓ ✓ ✓ | 1 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 006 / 1 822 / 1 517 / 1 516 | 2 bonne preuve |
| find --sessions --here | ✓ ✓ ✓ ✓ | · · ✓ ✓ | · ✓ ✓ ✓ | 1 / 2 / 2 / 2 | 3 / 3 / 3 / 3 | 1 008 / 1 824 / 1 519 / 1 518 | 2 bonne preuve |

#### gptv3q24 — en — * → architecture — constraint-negation, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 1 019 / 1 559 / 1 483 / 1 479 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 2 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 1 021 / 1 561 / 1 485 / 1 481 | 3 bonne preuve |

#### gptv3q25 — fr — * → maven-map — ambiguous-expression, long-noisy-line

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ ✓ ✓ | · · ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 990 / 1 592 / 1 573 / 1 570 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ ✓ ✓ | · · ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 992 / 1 594 / 1 575 / 1 572 | 3 bonne preuve |

#### gptv3q26 — en — * → maven-map — multi-passage, constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent |
| find --sessions | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 844 / 1 899 / 1 442 / 1 446 | 2 bonne preuve |
| find --sessions --here | · ✓ · · | · · · · | · ✓ · · | 0 / 2 / 0 / 0 | 3 / 3 / 3 / 3 | 846 / 1 901 / 1 444 / 1 448 | 2 bonne preuve |

#### gptv3q27 — fr — * → maven-map — multi-passage

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 3 / 2 / 2 | 3 / 3 / 3 / 3 | 995 / 1 957 / 1 574 / 1 575 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ · · | · · · · | · ✓ · · | 1 / 3 / 2 / 2 | 3 / 3 / 3 / 3 | 997 / 1 959 / 1 576 / 1 577 | 3 bonne preuve |

#### gptv3q28 — en — * → console — multi-passage, constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | · ✓ · · | · · · · | · · · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 852 / 1 940 / 1 552 / 1 553 | 1 bonne preuve, 2 absent |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 0 / 1 / 0 / 0 | 3 / 3 / 3 / 3 | 854 / 1 942 / 1 554 / 1 555 | 1 bonne preuve, 2 absent |

#### gptv3q29 — fr — * → console — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | · ✓ · · | · ✓ · · | · ✓ · · | 0 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 1 001 / 2 066 / 1 452 / 1 449 | 3 bonne preuve |
| find --sessions --here | · ✓ · · | · ✓ · · | · ✓ · · | 0 / 3 / 0 / 0 | 3 / 3 / 3 / 3 | 1 003 / 2 068 / 1 454 / 1 451 | 3 bonne preuve |

#### gptv3q30 — en — * → console — multi-passage

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 879 / 1 640 / 1 584 / 1 590 | 3 absent |
| find --sessions --here | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 3 / 3 / 3 / 3 | 881 / 1 642 / 1 586 / 1 592 | 3 absent |

#### gptv3q31 — fr — * → tokenizer-origin — ambiguous-expression, long-noisy-line, bilingual

| Mode | L | C1 | C | Éléments /2 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 2 absent |
| find --sessions | ✓ ✓ · · | · · ✓ ✓ | · · ✓ ✓ | 1 / 0 / 2 / 2 | 3 / 3 / 3 / 3 | 858 / 1 523 / 1 510 / 1 507 | 2 absent |
| find --sessions --here | ✓ ✓ · · | · · ✓ ✓ | · · ✓ ✓ | 1 / 0 / 2 / 2 | 3 / 3 / 3 / 3 | 860 / 1 525 / 1 512 / 1 509 | 2 absent |

#### gptv3q32 — en — * → tokenizer-origin — constraint-negation, long-noisy-line

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ ✓ ✓ | · · ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 098 / 1 317 / 1 668 / 1 659 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ ✓ ✓ | · · ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 100 / 1 319 / 1 670 / 1 661 | 3 bonne preuve |

#### gptv3q33 — fr — * → tokenizer-origin — constraint-negation, bilingual

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | · ✓ · · | · · ✓ ✓ | · ✓ ✓ ✓ | 0 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 151 / 1 866 / 1 599 / 1 596 | 3 bonne preuve |
| find --sessions --here | · ✓ · · | · · ✓ ✓ | · ✓ ✓ ✓ | 0 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 1 153 / 1 868 / 1 601 / 1 598 | 3 bonne preuve |

#### gptv3q34 — en — * → toolchain — constraint-negation

| Mode | L | C1 | C | Éléments /3 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 3 absent |
| find --sessions | ✓ ✓ ✓ ✓ | · ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 827 / 1 988 / 1 342 / 1 343 | 3 bonne preuve |
| find --sessions --here | ✓ ✓ ✓ ✓ | · ✓ ✓ ✓ | ✓ ✓ ✓ ✓ | 3 / 3 / 3 / 3 | 3 / 3 / 3 / 3 | 829 / 1 990 / 1 344 / 1 345 | 3 bonne preuve |

#### gptv3q35 — fr — * → toolchain — multi-passage, bilingual

| Mode | L | C1 | C | Éléments /5 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 5 absent |
| find --sessions | ✓ · ✓ ✓ | · · ✓ ✓ | · · ✓ ✓ | 4 / 0 / 5 / 5 | 3 / 3 / 3 / 3 | 956 / 2 103 / 1 536 / 1 533 | 5 absent |
| find --sessions --here | ✓ · ✓ ✓ | · · ✓ ✓ | · · ✓ ✓ | 4 / 0 / 5 / 5 | 3 / 3 / 3 / 3 | 958 / 2 105 / 1 538 / 1 535 | 5 absent |

#### gptv3q36 — en — * → toolchain — multi-passage, constraint-negation

| Mode | L | C1 | C | Éléments /4 | Appels | Tokens cumulés | Provenance (472a200 défaut) |
|---|---|---|---|---|---|---|---|
| find (session) | · · · · | · · · · | · · · · | 0 / 0 / 0 / 0 | 1 / 1 / 1 / 1 | 18 / 18 / 18 / 18 | 4 absent |
| find --sessions | · ✓ · · | · · · · | · · · · | 1 / 3 / 1 / 1 | 3 / 3 / 3 / 3 | 958 / 1 746 / 1 586 / 1 583 | 3 bonne preuve, 1 absent |
| find --sessions --here | · ✓ · · | · · · · | · · · · | 1 / 3 / 1 / 1 | 3 / 3 / 3 / 3 | 960 / 1 748 / 1 588 / 1 585 | 3 bonne preuve, 1 absent |

## 8. Manifeste et preuves

**Reçus dans le dépôt :** `docs/r2c/evidence/retrieval-gpt-v3-run1/`.
- Contenu :
  - `batch-receipt.json` : étapes, empreintes, statuts, résumés par mode, langue et catégorie ;
  - `SYNTHESE.md` ;
  - `quality-differential.json` ;
  - les journaux de chaque étape ;
  - pour chaque passage, `report.json` et `transcripts.json`.
- `LAUNCHER-MANIFEST.sha256` est le manifeste produit par le lanceur : 27 fichiers, revérifiés
  après copie, 27 OK.
- `REPO-MANIFEST.sha256` couvre tous les fichiers copiés.
- Empreintes des rapports :

| Passage | Empreinte du rapport |
|---|---|
| référence par défaut | `5b4520f8459e0b31…` |
| candidat par défaut | `52f18d370fd67730…` |
| candidat hybride | `fbc8d7ce70ddd071…` |
| référence hybride | `ce1f83abfdad0ae8…` |

**Copie de travail complète :** `/home/claude/dev/receipts-gpt-v3-run1`, avec les laboratoires
(`scratch`) conservés.

**Préservés :** `ec3a023`, dossier R0/R6/R2, candidat Graph `2b057e7`, `472a200` (figé) et tous
les reçus antérieurs. Aucun appel Codex ni fournisseur, aucune activation réelle, aucune fusion,
aucune suppression, aucun changement moteur.
