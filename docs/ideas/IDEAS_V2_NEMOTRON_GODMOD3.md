# Mana Gate — registre d'idées V2 (exploration, non engagé)

**Date d'ouverture :** 9 décembre 2026  
**Branche d'exploration :** `idea_for_V2`  
**Référence de départ :** `main` à `5d341607aaddef0d1d6d9e173a1518c13c9e3825`  
**Statut :** idées à évaluer, aucun composant ajouté à l'exécution, aucune décision de diffusion

## Principes

- **Ne pas perturber V1/R6.** Les développements Rust-only, les qualifications Windows et les choix de stockage V1/V2 restent indépendants de ce registre. Pas de modification de la CLI, du MCP, des hooks, des fichiers Cargo ou de la configuration produit sur cette branche de documentation.
- Une fonctionnalité V2 n'est promue qu'après **problème observé, test reproductible, qualité au moins égale et coût complet mesuré**. Conserver les moteurs déterministes comme référence et solution de repli.
- Les modèles IA locaux doivent être **facultatifs**. Aucune API fournisseur, clé, téléchargement volumineux, GPU ou runtime externe obligatoire à l'installation standard de Mana Gate.
- Protection des données : aucun code client, document confidentiel, secret, historique sensible ou information personnelle envoyé vers l'API d'essai d'un fournisseur pour une recette non autorisée.
- Séparer **licence du dépôt**, **licence des poids**, **licence du moteur d'inférence**, **conditions des endpoints hébergés** et **droits de redistribution des dérivés/quantifications**. Ne jamais inférer les droits commerciaux d'un modèle à partir de la seule licence Apache-2.0 du dépôt.
- Aucun chiffre de gain de tokens ou de performance ne sera annoncé avant benchmark reproduit. Aucun benchmark fournisseur payant sans autorisation expresse.

## Idée V2-001 — NVIDIA Nemotron local

**Source à examiner :** https://github.com/NVIDIA-NeMo/Nemotron  
**Statut :** exploration future, **pas d'intégration R6/V1**.

### Cas d'usage retenus pour Mana Gate

1. **Agents et Skills** : aide facultative au classement de tâches, à la sélection des Skills/outils et à la récupération de contexte. Les permissions, preuves, garde-fous et décisions d'exécution restent sous contrôle des moteurs déterministes existants.
2. **Recherche sémantique et RAG locaux** : tester des embeddings et un reranker pour améliorer Retrieval, Graph/Memory et le classement des passages. Un modèle Embed ne remplace pas un modèle conversationnel ; comparer chaque fonction au moteur actuel.

**Exclusions à ce stade :** MyPilot, déploiement client réel, activation automatique d'un service NVIDIA, remplacement des protections, stockage de données métier dans un service cloud d'essai.

### Pistes techniques

- Évaluer séparément un modèle Nemotron **Embed** et **Rerank** adapté au matériel réellement disponible, puis seulement si utile un modèle génératif léger pour les agents.
- Modes possibles : `standard` (Rust, sans modèle), `local-search` (embedding/rerank optionnels), `local-agent` (raisonnement optionnel). Les intitulés sont des propositions UX, non des commandes implémentées.
- Vérifier téléchargement facultatif avec consentement, installation hors ligne depuis un paquet séparé, compatibilité CPU/GPU, VRAM/RAM, disque, mises à jour et désinstallation réversible sans perte d'index.
- Revoir le format d'index et sa version pour éviter de confondre embeddings produits par des modèles ou quantifications différents ; isoler les caches par projet et par modèle.
- Maintenir une politique « aucune sortie de modèle n'autorise à elle seule une commande, une lecture sensible ou un changement de permission ».

### Feuille de validation préalable

- [ ] Figer le modèle exact, sa révision, le hash des poids et la licence applicable à la version retenue ; vérifier commercialisation gratuite/payante, redistribution et quantification, notices, attribution et éventuelles obligations supplémentaires.
- [ ] Vérifier séparément le moteur d'inférence (par exemple runtime compatible à sélectionner), ses licences et ses propres dépendances, sans imposer NIM Trial à l'utilisateur final.
- [ ] Tester sur des données synthétiques/publiques et des corpus autorisés avec des métriques de rappel des informations critiques, pertinence Top-k, faux positifs, latence p50/p95, CPU/GPU, RAM/VRAM, disque et coût total des tokens.
- [ ] Comparer A : Mana actuel ; B : Mana + Embed ; C : Mana + Embed/Rerank ; D : éventuel assistant local. Mesurer aussi les appels évités ou induits et les coûts fixes de chargement.
- [ ] Produire une décision GO/NO-GO après revue sécurité, licences, performance, ressources et réversibilité.

**Point juridique :** le « Trial Access » des endpoints NVIDIA ne doit pas servir de fondement à une distribution client en production. L'auto-hébergement de poids correctement licenciés est une option différente, à valider modèle par modèle avant commercialisation.

## Idée V2-002 — Godmod3

**Statut :** idée proposée par Bilel, **définition technique à retrouver/compléter**.

Ne pas inventer ce que désigne « Godmod3 » : produit, module, dépôt, principe d'orchestration ou fonctionnalités ne sont pas suffisamment établis dans le contexte disponible. Retrouver la source exacte et le périmètre avant tout développement.

### Questions à instruire

- [ ] Qu'est-ce que Godmod3 précisément (référence, dépôt/lien, version, licence) ?
- [ ] Quel problème propre à Mana Gate résout-il : agents, orchestration, Skills, contexte, outils ou autre ?
- [ ] Quelles interfaces sont requises, et peut-il fonctionner sans Node/Python à l'exécution de Mana Gate ?
- [ ] Quel impact sur l'autonomie, la confidentialité, les permissions et la taille de l'installation ?
- [ ] Existe-t-il déjà une fonctionnalité équivalente dans R1–R5 ? Éviter les doublons.
- [ ] Quel benchmark et quelles conditions de retour arrière permettent de valider la valeur ajoutée ?

**Décision en attente :** ne rien intégrer avant d'avoir confirmé la nature exacte de Godmod3 et son intérêt démontré.

## Articulation avec la roadmap

- **V1/R6** : terminer Rust-only, qualification Windows, paquet autonome, intégrité des preuves, aucune régression.
- **R1/R2/R3/R4/R5** : mesurer adoption réelle, sélectionner les Skills, optimiser les moteurs et préparer une installation robuste. Ces chantiers ne sont pas remplacés par des modèles IA.
- **V2 stable (future)** : instruire Nemotron puis Godmod3, avec tests dans une branche dédiée et activation volontaire. Aucun engagement de calendrier ou de distribution n'est pris ici.

## Décisions et suivi

| Sujet | État | Déclencheur de développement |
| --- | --- | --- |
| Nemotron agents | À évaluer | Modèle/licence exacts, avantage observé sur tâches d'agents |
| Nemotron Embed/Rerank | À évaluer en priorité | Amélioration nette du retrieval à qualité >= référence |
| Godmod3 | À définir | Source et cas d'usage confirmés |
| Installation de modèles par défaut | **Non retenue** | Revue ressources, consentement et décision produit |
| API Trial en projet client | **Exclue** | Contrat commercial séparé, s'il devait être envisagé |

Ce document est un **registre d'hypothèses et d'options**. Il ne prouve ni disponibilité, ni qualification, ni conformité d'une future intégration.
