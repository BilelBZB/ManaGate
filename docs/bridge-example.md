---
schema: mana.mission.v1
version: 1
---
# Mana Bridge

## Titre
> Rapprochement des factures de test

## Objectif
> Identifier la contrainte SQL qui bloque la fixture de migration.

## Décisions validées
- La clé de facture reste unique dans chaque établissement.

## Contraintes
- Utiliser uniquement les données synthétiques de la fixture.

## Critères d’acceptation
- La contrainte fautive et son SQLSTATE sont identifiés dans le rapport.

## Instructions
- Relire le diagnostic existant avant de relancer le test.
