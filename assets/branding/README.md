# Mana Gate — identité visuelle

Assets graphiques destinés au dépôt ManaGate. Ce dossier ne modifie aucun comportement du produit.

## Logo

L'identité retenue est une larme de mana aux reflets d'huile d'olive : vert olive, or, ambre et reflets irisés.

| Fichier | Usage |
| --- | --- |
| `logo-primary-light.png` | Logo principal, rendu original 1254 × 1254 |
| `logo-dark.png` | Variante sur fond sombre |
| `logo-droplet.png` | Symbole seul |
| `logo-horizontal.png` | Signature horizontale |
| `logo-monochrome.png` | Variante simplifiée issue de la planche |
| `logo-monocolor-olive.png` | Déclinaison à une seule couleur, alpha transparent |
| `logo-app-icon.png` | Tuile d'application originale recadrée |
| `app-icon-256.png` | Icône raster carrée |
| `favicon-32.png`, `favicon.ico` | Déclinaisons favicon |
| `palette.json` | Proposition de palette graphique |
| `reference/brand-board.png` | Planche d'identité originale |
| `reference/terminal-concept.png` | Maquette de référence TUI |

Les variantes raster sont recadrées depuis la planche générée ; elles ne constituent pas des originaux vectoriels. Le logo principal et les deux images de référence sont conservés sans modification.

## Terminal

- `terminal/logo-truecolor.ansi` : illustration en demi-blocs, couleurs ANSI 24 bits, 15 colonnes et 10 lignes hors signature.
- `terminal/logo-compact.ansi` : version compacte pour un bandeau de terminal.
- `terminal/logo-cells.json` : cellules RVB supérieures et inférieures ; données pour une future adaptation Ratatui.
- `terminal/logo-cell-preview.png` : aperçu de ces cellules sur fond sombre.
- `terminal/logo-ascii.txt` : repli ASCII sans couleur.

L'affichage natif Ratatui n'est pas implémenté dans ce lot. Lors de l'intégration UX, utiliser les styles de cellule et les couleurs de Ratatui plutôt que d'injecter des séquences ANSI brutes dans son tampon. Prévoir un repli pour les terminaux étroits, sans Unicode ou sans couleur, et respecter NO_COLOR. Les sorties JSON, MCP et non interactives doivent rester sans décoration.

La maquette `reference/terminal-concept.png` est une intention visuelle avec des données d'exemple fictives, pas une capture de l'application actuelle. Aucun compteur de mana, quota, moteur ou statut fictif ne doit devenir une métrique produit. L'interface réelle doit lire les mesures de Mana existantes. L'intégration du thème reste différée jusqu'au chantier UX.

## Périmètre et publication

Images générées dans la conversation ChatGPT du projet Mana Gate, puis variantes recadrées et formats de terminal dérivés pour ce lot.

Ne publier que `assets/branding/`. Aucun changement de code, de configuration, de dépendance, de workflow ou d'archive de distribution. Respecter les règles de publication de `AGENTS.md` : dépôt privé, Actions désactivé et absence de workflows exécutables. Ne pas modifier le worktree P2.0b en cours.

`SHA256SUMS` permet de vérifier tous les fichiers de ce dossier.
