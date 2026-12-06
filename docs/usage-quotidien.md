# Utiliser Mana sur un projet

Depuis la racine du dépôt, vérifiez que `mana doctor` trouve les composants installés. Choisissez un profil pour le projet, puis ouvrez le client depuis cette même racine.

| Client | Activation | Vérification |
|---|---|---|
| Codex, commandes explicites | `mana activate codex --minimal` | Le bloc Mana apparaît dans les instructions du projet. |
| Codex avec MCP | `mana activate codex` | `codex mcp get mana` doit retrouver le serveur dans le projet. |
| Claude Code avec MCP et hooks | `mana activate claude` | `claude mcp get mana` doit retrouver le serveur. |

Pour changer de profil Codex, désactivez d’abord celui en cours. Les approbations et la confiance du client restent applicables. Si le client ignore la configuration locale, la CLI reste utilisable. Dans Codex, la réduction d’une commande shell passe par une invocation explicite.

## Cinq commandes pour travailler

| Besoin | Exemple |
|---|---|
| Réduire une sortie Git | `mana reduce -- git status` |
| Lancer une commande avec Adaptive et obtenir un identifiant de preuve | `mana run -- git diff --stat` |
| Trouver le code à lire | Exécutez `mana graph index` après un changement, puis `mana graph select "calcul de disponibilité" 500`. Vérifiez les passages cités avant de modifier le code. |
| Relire une preuve | `mana recall last --lines stdout 1 5`. Remplacez `last` par l’identifiant du résultat pour le retrouver plus tard. |
| Consulter les compteurs locaux de la session | `mana gain` |

Dans un terminal interactif, tapez **`mana`**, puis **`4`** pour *Token Analytics*. Comparez les tokens bruts, les tokens livrés et le coût des récupérations. Un gain net négatif indique que Mana a ajouté du contexte sur cette session. Les consommations fournisseur disponibles se consultent séparément dans *Benchmark Lab*. **`q`** ferme l’interface.

Pour un workflow spécialisé, essayez `mana skills search "java spring"`. Un checkpoint de reprise nécessite un dépôt ayant déjà un premier commit. Le passage de relais entre agents est décrit dans le [guide Bridge](mana-bridge.md).

## Désactiver

Dans le même dépôt, lancez `mana deactivate codex` ou `mana deactivate claude`, selon le client activé. Vérifiez le résultat avec `mana doctor`. Si une configuration a été modifiée entre-temps, consultez le conflit signalé avant de l’éditer.
