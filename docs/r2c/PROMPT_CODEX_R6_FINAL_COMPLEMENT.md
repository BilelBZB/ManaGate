# Complément au prompt Codex R6 (validé par Bilel le 10 décembre)

À coller **après** le prompt de `docs/r2c/PROMPT_CODEX_R6_FINAL.md` lu au SHA candidat. Il ne change pas le candidat `98fd5c3409786faa8fce2a7e5240f5f74b78ed86`. Il remplace les deux points du prompt indiqués ci-dessous.

```
COMPLÉMENT AU MANDAT — validé par Bilel

Je valide la qualification Windows du candidat 98fd5c3409786faa8fce2a7e5240f5f74b78ed86.

A. Méthode
- Réutilise les reçus et les dumps de 8aea58f. Ne recompile pas le candidat précédent.
- Contrôles intermédiaires : banc Graph groupé (--batch-diagnostic). Qualification finale : contrats CLI exhaustifs, en particulier graph-impact-rules-contract en mode CLI ordinaire sur le corpus élargi et sur l'historique.

B. Remplace, à l'étape 2, « graph-impact-scope, composite, result et batch-boundary : seulement si leur verdict diffère »
- Exécute-les tous les quatre. Ils sont concernés par les modifications.
- Valeurs Linux sur 98fd5c3 :
  - graph-impact-scope-contract : 10 positions, 20 réponses, 0 refus, 0 écart ;
  - graph-impact-composite-contract : 57 positions, 44 obligations, 46 identiques, 11 refus, 0 divergence ;
  - graph-impact-result-contract : 13 cas, 0 écart ;
  - graph-impact-batch-boundary-contract : 10 contrôles, 0 écart.

C. Graph Corpora — aucune différence sémantique masquée
Le contrat v3 met de côté deux champs des réponses impact. Vérifie et rapporte :
- dans chaque réponse impact comparée, ces champs ont exactement les valeurs constantes suivantes, et rien d'autre :
  - natif : backend "oxc-lexical", scope "indexed project TypeScript sources, lexical bindings and explicit relative imports/exports" (native/src/graph_impact.rs, BACKEND/SCOPE) ;
  - oracle : backend "typescript-language-service", scope "indexed project sources, relative module resolution" (src/core/graph/impact.ts) ;
- references, total, omitted et tests restent comparés à l'identique. Toute différence de périmètre des références (fichier, ligne, colonne, écriture, nombre, tests) est un FAIL ;
- les 21 différences listées touchent seulement les 4 fichiers Java nommés, et le contrat les justifie par la ré-analyse Lezer (`to` ou `>>`) ;
- pour mesurer le pouvoir de détection, fais le test négatif sur une copie de travail locale non commitée : retire une entrée de graph-corpora-legitimate.json, constate le FAIL, puis restaure le fichier par `git checkout -- <fichier>`. N'écris ni ne commite aucune autre modification.
Si l'une de ces vérifications échoue : FAIL, avec le détail exact.

D. Release
Confirme l'autonomie du paquet release (PATH sans node ni python), la reproductibilité du build Zig (variables posées par le script, sans réglage manuel) et la confidentialité (zéro occurrence en UTF-8 et UTF-16LE).

E. Remplace la condition du benchmark à l'étape 6
- Si la release est qualifiée et qu'aucune régression n'est détectée, Bilel autorise explicitement le benchmark A/B/C/D/E hors ligne, même si les refus Graph connus et documentés subsistent.
- Cette autorisation concerne uniquement les mesures de performance. Ce n'est ni une acceptation définitive des refus, ni une validation de la clôture de R6 : écris-le tel quel dans le rapport.

Aucun appel fournisseur payant, aucune fusion dans main, aucune suppression, aucun push forcé, aucun GitHub Actions.
```
