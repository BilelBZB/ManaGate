# Qualification locale des P2

Base Graph Java `168b734`, carte historique et pipelines opt-in conservés. Le contrôle synthétique Retrieval et Skills a été gelé dans `435e678`. Les mesures sont locales en o200k_base.

## P2.3a · Recherche de preuves

`mana context search ID --hybrid requête` ou `MANA_RETRIEVAL_MODE=hybrid` pour la recherche de preuves via lookup. La recherche inter-observations CLI respecte la même option. Un index FTS5 clairsemé de composants d’identifiants partage la base de la preuve, ses rowids, son verrou et sa rétention. Les rangs lexicaux et symboliques sont fusionnés avant la sélection de passages existante. Les recherches littérales, la correction lexicale et la vérification des empreintes restent disponibles. Un petit lexique technique français/anglais complète la segmentation camelCase, acronymes et snake_case. Le mode historique ligne reste le défaut.

| Historique, 50 questions | top 5 | top 10 | MRR@10 | tokens réponse locale | stdio, schema et appels |
|---|---:|---:|---:|---:|---:|
| Ligne | 34 | 37 | 0,573 | 19 496 | 17 792 |
| Passage | 45 | 46 | 0,764 | 34 986 | 29 836 |
| Automatique | 36 | 39 | 0,622 | 17 794 | 17 797 |
| Hybride | 45 | 46 | 0,701 | 38 935 | 31 411 |
| Context Mode | 49 | 49 | 0,845 | 68 374 | hors banc stdio |

Sur dix questions de contrôle avec source connue, passage et hybride retrouvent 10/10 au premier rang, ligne et automatique 4/10 au top 5. Hybride coûte 90 tokens de requêtes + 814 de réponses, passage 90 + 820. La lecture intégrale coûte 50 + 250 sur ces preuves très courtes. La ligne nécessite six rappels complets simulés (173 tokens). Le contrôle ne justifie aucune promotion. Les temps et le RSS sont dans le reçu local. Le choix automatique entre carte, méthode et fichier complet reste ouvert. Le benchmark Java précédent qualifie séparément ces parcours.

Reproduction après compilation : `node benchmarks/p2-retrieval-control.mjs`, puis `node --experimental-strip-types benchmarks/retrieval-heldout.mjs` avec `MANA_RESEARCH_ROOT` désignant le cache de recherche existant. Les principes FTS5 et de classement du projet Context Mode sont étudiés sous ELv2. Le code du candidat est indépendant. Aucun nouveau schéma MCP.
