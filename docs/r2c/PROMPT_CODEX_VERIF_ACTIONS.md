# Prompt Codex — vérification préalable, lecture seule

Lecture seule uniquement. Aucune compilation, aucun test, aucune campagne, aucun push, aucune modification du dépôt ni du poste.

1. **GitHub Actions.** Lis le réglage des Actions de `BilelBZB/ManaGate` sans rien changer, par exemple avec :
   ```
   gh api repos/BilelBZB/ManaGate/actions/permissions
   ```
   - Rapporte la réponse JSON exacte. Attendu : `"enabled": false`.
   - Si la lecture échoue (droits, 403, `gh` non connecté), rapporte l'erreur exacte, sans la contourner.
2. **Workflows.** Vérifie qu'aucun fichier `.yml` ou `.yaml` n'existe dans `.github/workflows` sur la branche distante `claude/r1-r5-prep` (SHA attendu `e91046e`), par exemple avec :
   ```
   git ls-tree -r origin/claude/r1-r5-prep -- .github
   ```
3. **Espace disque.** Relève l'espace libre de C:, en Gio. Le dernier relevé était de 27,96 Gio. Pour mémoire, un build release demande au moins 25 Gio. Ne nettoie rien.
4. **Rapport.** Envoie-le à Bilel en trois lignes : état des Actions (réponse exacte), workflows présents ou absents, espace libre.
