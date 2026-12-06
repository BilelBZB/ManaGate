# Utiliser Mana sur un projet

Depuis la racine du dépôt, vérifiez que `mana doctor` trouve les composants installés. Choisissez un profil pour le projet, puis ouvrez le client depuis cette même racine.

| Client | Activation | Vérification |
|---|---|---|
| Codex, commandes explicites | `mana activate codex --minimal` | Le bloc Mana apparaît dans les instructions du projet. |
| Codex avec MCP | `mana activate codex` | `codex mcp get mana` doit retrouver le serveur dans le projet. |
| Claude Code avec MCP et hooks | `mana activate claude` | `claude mcp get mana` doit retrouver le serveur. |

Pour changer de profil Codex, désactivez d’abord celui en cours. Les approbations et la confiance du client restent applicables. Si le client ignore la configuration locale, la CLI reste utilisable. Dans Codex, la réduction d’une commande shell passe par une invocation explicite.


Dans `mana doctor`, lisez `adoption.codex` ou `adoption.claude`. `installed` vérifie les fichiers gérés, `recognition` donne le verdict du client et `successfulMcpUse` indique si un appel MCP réussi de ce client a été observé dans ce projet. Si Codex affiche `project-untrusted`, ouvrez `codex` dans le projet, examinez la demande de confiance puis vérifiez `/mcp`. Si Claude affiche `approval-pending`, ouvrez `claude`, examinez la demande d’approbation du serveur de projet `mana` puis vérifiez `/mcp`. Ces choix restent entre vos mains.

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

Pour observer la rentabilité d’une commande sans ajouter de texte à sa sortie, utilisez `mana run --observe -- git status`. Pour les sorties Bash prises en charge par le hook Claude, désactivez d’abord le profil existant puis lancez `mana activate claude --observe`. Ce profil installe uniquement le hook de projet. Dans `mana gain`, `simulation` présente le potentiel avant rappels par famille. Le shell natif Codex reste hors de portée de ce hook.

### Approbation du projet de recette

1. Ouvrez `codex` à la racine du projet activé, examinez la demande de confiance, acceptez-la pour ce projet et vérifiez `/mcp`.
2. Ouvrez `claude` dans le même projet, examinez le serveur de projet `mana`, approuvez-le et vérifiez `/mcp`.
3. Dans une session habituelle de chaque client, demandez un appel à `mana_state`, puis consultez `mana doctor` dans le projet.

## Désactiver

Dans le même dépôt, lancez `mana deactivate codex` ou `mana deactivate claude`, selon le client activé. Vérifiez le résultat avec `mana doctor`. Si une configuration a été modifiée entre-temps, consultez le conflit signalé avant de l’éditer.
