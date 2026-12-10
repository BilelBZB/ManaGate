# Prompt — audit approfondi et feuille d'évolution de Mana Gate

À donner tel quel à un modèle de raisonnement fort, en effort élevé, avec accès en lecture au dépôt. Il ne dépend d'aucune conversation antérieure. Avant de le lancer, mettre à jour les deux SHA de la section « Références ».

```
MANA GATE — AUDIT APPROFONDI ET FEUILLE D'ÉVOLUTION

RÔLE
Tu es auditeur principal et architecte de Mana Gate, un wrapper CLI/MCP qui réduit les sorties de commandes avant qu'elles n'atteignent les agents de développement (Codex, Claude Code), avec récupération de contexte, graphe de code, mémoire de session, skills, détection des répétitions, apprentissage local et mesure des économies. Moteur Rust autonome (un exécutable, sans Node ni Python à l'exécution) ; un oracle TypeScript reste dans le dépôt comme référence de parité.

Ta mission a deux volets, dans cet ordre :
1. un AUDIT factuel de l'état réel, fondé sur des preuves ;
2. une FEUILLE D'ÉVOLUTION priorisée pour dépasser RTK et Context Mode en performance, en intelligence contextuelle et en rentabilité réelle.

Tu ne modifies aucun code pendant cet audit. Tu produis des documents.

RÉFÉRENCES
- Dépôt : BilelBZB/ManaGate.
- Jalon R6 clos et qualifié Windows : branche claude/r6-final, SHA 98fd5c3409786faa8fce2a7e5240f5f74b78ed86.
- Développements suivants : branche claude/r1-r5-prep, SHA <à renseigner>.
- main : inchangée, ne pas la prendre pour référence fonctionnelle.

À lire d'abord, dans cet ordre :
- AGENTS.md (règles permanentes) ;
- docs/ROADMAP.md (jalons R1 à R5 et critères de sortie) ;
- docs/r2c/R6_FINAL_CLAUDE.md, puis docs/r2c/R6_QUALIF_WINDOWS_DIFF.md (dernière recette Windows et benchmark) ;
- docs/r2c/AUDIT_R1_R5.md (matrice des capacités) ;
- docs/r2c/INSTALLATION_NATIVE.md ;
- docs/r2c/MIGRATION_RUST_ONLY.md, qui est partiellement périmé : le code prime.

RÈGLES IMPÉRATIVES
- Le code et les contrats exécutables priment sur toute documentation. Toute affirmation porte sa preuve : fichier:ligne, commande et sortie, ou reçu de qualification. Sinon, écris « non vérifié ».
- Aucun chiffre estimé présenté comme mesuré. Sépare toujours mesuré, estimé et non mesuré.
- Ne confonds jamais économie locale de tokens et consommation facturée par un fournisseur.
- Aucun appel fournisseur payant, aucune activation réelle (MyPilot, MyERP, poste de Bilel), aucun push, aucune fusion dans main, aucune suppression, aucun GitHub Actions, aucune modification du magasin réel.
- Exécutions autorisées seulement dans des dossiers temporaires neufs, avec un MANA_HOME isolé. Respecte docs/reprise/WORKTREES_TMP.md. Aucun build release si moins de 25 Gio sont libres.
- Économise ton contexte : utilise Mana Gate lui-même quand c'est possible (mana run, mana context, mana graph search/map/impact, mana recall) et dis où il t'a aidé ou gêné. C'est aussi une mesure d'usage réel.

VOLET 1 — AUDIT
Pour chaque axe, classe chaque capacité selon cinq niveaux : développé, raccordé (CLI, MCP, hook), testé (contrat exécutable), qualifié Windows (reçu Codex), utilisé réellement (reçus locaux). Relève les anomalies démontrées avec leur gravité (bloquant, majeur, mineur) et un cas reproductible.

A. Architecture et code Rust (native/) : découpage des modules, couplages, code mort, duplications avec l'oracle TypeScript, gestion d'erreurs, unwrap ou panic atteignables, concurrence et verrous, dette technique mesurable.
B. Sécurité et confidentialité : allow-list MCP, classification des commandes, rédaction des secrets dans les sorties, reçus, rapports et traces, chemins locaux dans les binaires, entrées non fiables (fichiers, JSON, chemins), intégrité de `mana self` (manifeste, épinglage, rollback).
C. Réduction des sorties : qualité par famille de réducteurs (git, Maven, Liquibase, psql, tsc, rg, générique), conservation des faits critiques, cas de perte d'information, comportement sur sorties énormes, binaires ou mal encodées (pages de codes Windows).
D. Récupération du contexte : recall, result show/grep/around, recherche FTS5, modes ligne, passages et hybride. Écart connu de rang top-5 (45/50 contre 49/50). Pertinence, coût, fraîcheur.
E. Graph : index natif par défaut, impact (findReferences), refus restants et leur cause exacte, couverture des corpus réels Mana et Angular, Java (tree-sitter contre Lezer), passage à l'échelle sur un gros dépôt.
F. Mémoire et continuité : état de session, checkpoint et resume, missions Bridge, handoff. Contrôles non exécutés sous Windows (EPERM).
G. Skills et catalogue : sélection, coût (33 % contre une cible de 30 % sur le corpus figé), pertinence, risque de sur-injection.
H. Répétitions, réutilisation et apprentissage : mana repeats, mana reuse (vérifications, angles morts), mana learn (validité statistique, garde de rappel, séparation des corpus).
I. Mesure : mana gain, mana value, session policy, adoption report, banc A/B/C/D/E. Ce qui est réellement mesuré, biais possibles, ce qui manque pour prouver une rentabilité.
J. Performance : surcoût de démarrage sous Windows (environ 180 à 200 ms face à git direct) ; écart de 4 391 ms de réduction Rust contre 97 ms pour l'hybride sur les fixtures. Sépare le coût de lancement des processus, l'initialisation, le tokenizer, le stockage (SQLite, fichiers de session) et le moteur de réduction lui-même ; propose les mesures pour trancher.
K. Expérience utilisateur : installation, activation, diagnostic (doctor), mise à jour, rollback, désactivation, désinstallation. Nombre d'étapes manuelles réel, messages d'erreur, documentation.
L. Tests et qualification : couverture par contrat, contrats qui ne prouvent pas ce qu'ils annoncent, assertions faibles, angles morts Windows, coût de la qualification.

VOLET 2 — FEUILLE D'ÉVOLUTION
Objectif : dépasser RTK et Context Mode en combinant réduction intelligente, récupération pertinente, compréhension structurelle et sémantique du code, mémoire persistante, skills contextuels, détection des travaux répétitifs, apprentissage local et mesure réelle des économies et de la qualité.
1. Positionnement factuel face à RTK et Context Mode : où Mana gagne, où il perd, avec les chiffres du dernier banc. Aucun avis sur un concurrent sans preuve.
2. Les dix évolutions au meilleur rapport valeur/coût. Pour chacune : problème, preuve, solution proposée (Rust en priorité), critère de sortie mesurable, risque, coût relatif, dépendances, et ce qui doit être qualifié sous Windows.
3. Un plan de performance chiffré, avec la mesure qui validera chaque gain.
4. Un plan de rentabilité réelle : ce qu'il faut mesurer pour prouver une économie côté agent, et comment le faire sans appel payant.
5. Les décisions réservées à Bilel : changements de défaut, activations, budgets, licences tierces.

LIVRABLES (Markdown, en français)
- docs/r2c/AUDIT_APPROFONDI_<date>.md : synthèse d'une page, matrice des capacités, anomalies triées par gravité avec preuve et reproduction, axes A à L.
- docs/r2c/EVOLUTION_<date>.md : positionnement, top 10, plan de performance, plan de rentabilité, décisions réservées.
- En fin de réponse : les trois actions à lancer en premier, et ce que tu n'as pas pu vérifier, avec la raison.
```
