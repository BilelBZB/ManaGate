# R3 — Qualification Spring et protocole d'étalonnage (à autoriser par Bilel)

État au 11 décembre 2026. **Rien n'est lancé.** Ce document prépare deux étapes distinctes de la campagne réelle (`BENCH_AGENT_R3.md`) :
- la qualification Spring ne coûte aucun appel fournisseur ;
- l'étalonnage en coûte, et demande donc l'accord explicite de Bilel, avec un plafond.

## 1. Qualification Spring (zéro fournisseur, Windows, par Codex après GO)

**Objectif.** Démontrer que le vérificateur Spring détecte une tâche non corrigée, accepte la référence et rejette une mauvaise correction plausible. C'est ce que la répétition à blanc a déjà démontré pour SQL et Angular sous Linux. Spring n'a pas pu tourner ici : Maven Central est inaccessible.

**Prérequis du poste :**
- JDK 21 ;
- Maven 3.9 ou plus récent ;
- Node 22 ou plus récent ;
- accès au dépôt Maven habituel du poste (aucun miroir nouveau) ;
- espace C: relevé avant.

Aucune installation globale : si un outil manque, le contrôle est **NON EXÉCUTÉ**, avec sa cause.

**Commande unique :** `node benchmarks/agent-dry-run.mjs <mana.exe release> --out=<dossier temporaire>\dry-run.json`.

| Tâche | Non corrigée | Référence | Mauvaise correction |
|---|---|---|---|
| Spring | FAIL | PASS | FAIL (`Math.abs(onHand - reserved)` donne 3 au lieu de 0 pour 2 en stock et 5 réservés) |
| SQL | FAIL | PASS | FAIL (`GREATEST(0, COALESCE(…))` : les NULL deviennent 0) |
| Angular | FAIL | PASS | FAIL (`!== undefined` : affiche « null ») |

Le rapport conserve la cause exacte de tout contrôle non exécuté. Un contrôle bloqué n'est jamais compté comme réussi. La comptabilité native des défaillances injectées doit rester PASS.

## 2. Protocole d'étalonnage (fournisseur, **accord de Bilel requis**)

**Objectif unique.** Mesurer, sur de vraies sessions, la consommation fournisseur par session, afin de calculer le budget du lot minimal. L'étalonnage n'est pas une campagne : aucun gain n'en sera tiré, et ses sessions ne comptent pas dans les résultats A–G.

**Périmètre proposé :**
- **mission** : SQL du dépôt stock (la plus courte, vérificateur sans Maven) ;
- **bras** : A (agent seul), C (Mana Gate, profil MCP `mana mcp`) et G (Context Mode seul), une session chacun, soit **3 sessions** ;
- **modèle et effort** : fixés à l'avance par Bilel et identiques pour les 3 sessions ;
- **profils** : isolés par `benchmarks/arm-profile.mjs <bras> <dossier neuf>`. Aucune configuration réelle de Codex ou de Claude n'est touchée, aucun MyPilot ni MyERP.

**Mesures**, dans la télémétrie du client uniquement, jamais estimées :
- tokens d'entrée, en cache, de sortie et de raisonnement ;
- nombre de tours et d'appels d'outils ;
- durée ;
- verdict du vérificateur indépendant (`check.mjs sql`).

Résumé par `mana benchmark` (lignes refusées si incohérentes ou dupliquées).

**Règles d'arrêt :**
- arrêt immédiat si la télémétrie fournisseur manque (pas de chiffre reconstitué), si un vérificateur de référence échoue, ou si une session dépasse le plafond par session fixé par Bilel ;
- aucune relance automatique d'une session échouée.

**Plafond.** Deux plafonds sont fixés par Bilel avant le lancement : un par session, un pour l'étalonnage entier. Aucun chiffre n'est proposé ici : il dépend du modèle et des prix du jour, que je ne déduis pas des tokens locaux.

**Livrables :**
- `docs/r2c/BENCH_AGENT_R3_ETALONNAGE_RESULTATS.md` ;
- les chiffres bruts, par session ;
- le calcul du budget du lot minimal : médiane mesurée × 60 sessions × prix public du jour, avec une marge de 30 % pour les reprises.

Ce budget est soumis à Bilel. Le lot minimal reste une décision séparée.

## Liste d'accord (à cocher par Bilel avant l'étalonnage)

- [ ] Modèle et effort retenus
- [ ] Plafond par session et plafond total
- [ ] Bras A, C et G sur la mission SQL, une session chacun
- [ ] Poste et compte utilisés ; aucune configuration réelle modifiée
- [ ] Qualification Spring terminée (§ 1) et vérificateurs PASS
