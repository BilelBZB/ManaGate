# Mana Bridge

~~~yaml
schema: mana.mission.v1
version: 1
spec:
  title: Rapprochement des factures de test
  objective: Identifier la contrainte SQL qui bloque la fixture de migration.
  decisions:
    - La clé de facture reste unique dans chaque établissement.
  constraints:
    - Utiliser uniquement les données synthétiques de la fixture.
  acceptance:
    - La contrainte fautive et son SQLSTATE sont identifiés dans le rapport.
  instructions:
    - Relire le diagnostic existant avant de relancer le test.
~~~
