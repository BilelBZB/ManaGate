# Audit fonctionnel et préparation R1–R5 (branche `claude/r1-r5-prep`)

Base : candidat R6 figé `98fd5c3`. Cette branche ne modifie pas le candidat. Les chiffres sont mesurés sous **Linux x64 de développement**, sur le binaire natif de `98fd5c3`. La qualification Windows reste celle de Codex.

Méthode : pour chaque jalon de `docs/ROADMAP.md`, on confronte le critère de sortie au code présent et aux contrats exécutables. Le code prime sur les anciennes cartes de conception.

## R1.1 — Instructions et qualification technique

| Critère de la roadmap | État dans le code | Preuve |
|---|---|---|
| Profil d'adoption optionnel construit sur `minimal-mcp` et `auto`, sans mécanisme concurrent | Présent : `activate --adoption`, profil `adoption` en TypeScript (`src/core/integration/activate.ts`) et en natif (`native/src/integration/activation.rs`) | `activation-native-contract` : 50 contrôles, 12 profils, 0 écart |
| Coût des schémas du profil `context` (≈ 109 tokens, à re-mesurer) | **109 tokens o200k** re-mesurés sur le binaire natif ; un seul outil, `mana_lookup` | `tools/list` du serveur MCP natif |
| Instruction de moins de 100 tokens | Indication d'adoption de 61 tokens ; guide minimal complet de 73 tokens | `countTokens` sur `adoptionHint` et `minimalGuide` |
| Cohérence entre instruction et outils pendant toute la connexion | Test qui échoue si le guide cite un outil absent de `tools/list` | `tests/adoption-profile.test.ts` (l. 37-40) ; parité natif/TypeScript du guide (`activation-native-contract`) |
| Claude au-delà de `standard` | `adoption` est accepté pour Claude (comme `standard` et `observe`) ; `minimal` reste refusé pour Claude | `activate.ts:259-260`, contrat d'activation |
| Activation et désactivation réversibles, restauration octet pour octet | Couvert par les contrats existants | `activation-native-contract`, `integration-parity` (0 écart) |
| Paquet autonome | MCP du profil `context` servi sans Node | `mcp-context-parity` : 4 profils, 52 cas, Node absent du PATH, 0 écart |

**Constat.** R1.1 est techniquement prêt, y compris dans le paquet Rust autonome. Ce qui manque relève des décisions réservées à Bilel, et non du code : les deux approbations normales Codex/Claude, puis le premier appel réussi réel dans chaque client. Aucune activation n'a été faite ici.

## Reste à auditer sur cette branche

R1.2 (`mana adoption report`, états distingués, source unique des reçus), R4a, R2, R2b, R3, R4b, R5, ainsi que la suite de l'analyse des refus Graph (hors du candidat figé).
