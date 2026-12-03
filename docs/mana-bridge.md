# Mana Bridge

ChatGPT Web peut préparer une mission et ses critères métier dans le format de [la mission d’exemple](bridge-example.md). Depuis la racine du projet, `mana bridge import mission.md` retourne son UUID, sa version et son empreinte. Pour exporter le contenu exact à transmettre, utiliser `mana bridge export <uuid> md` ou remplacer `md` par `json`. Sous Windows PowerShell 5, utiliser une redirection UTF-8 explicite pour les fichiers texte.

### Continuer une mission

1. Reprendre le même répertoire de projet. Dans PowerShell, définir `$env:MANA_MISSION_ID = '<uuid>'` avant les commandes Mana de Codex ou de Claude. Les deux agents accèdent alors à la même session du Mini-Ledger. Le checkpoint, les résultats et le graphe utilisent les mécanismes de stockage existants.
2. Préparer la nouvelle version à partir de l’export. Incrémenter `version` et ajouter `parent` avec l’empreinte de la version courante. Mettre à jour uniquement les instructions, décisions validées, contraintes et critères réellement modifiés. Importer le document. Le verrou du registre protège contre les écritures concurrentes et une base périmée provoque un conflit explicite.
3. Avec `mana bridge diff <uuid> 1`, la sortie standard contient le delta à transmettre à un agent qui possède déjà la version 1. La sortie d’erreur indique le nombre de tokens du JSON complet et du delta avec o200k_base. Une différence négative indique que le document complet est moins coûteux. Un agent qui reçoit le delta l’importe avec `mana bridge import delta.json`. L’import vérifie les empreintes des deux extrémités. Un destinataire neuf commence par importer la version 1.
4. Utiliser `mana bridge context <uuid> facture` pour retrouver des champs de mission et les nœuds correspondants de l’index. Utiliser `mana graph index` pour construire l’index. La réponse signale l’ancienneté du checkpoint lorsque les fichiers ou la révision Git ont changé.
5. Pour le retour vers l’analyse métier, `mana bridge report <uuid> <result-id>` associe la version de spécification au résultat local, au code de sortie, à l’état du timeout et à l’empreinte du fichier de métadonnées. Avec le même identifiant de mission, `mana result show <result-id>` permet de vérifier la preuve. L’évaluation des critères métier reste explicite. Une exécution réussie seule ne les valide pas.

Dans l’autre sens, `mana bridge export <uuid> json 1` restitue une ancienne spécification. Les branches du projet partagent la mission. Les workspaces distincts ont des espaces de stockage distincts. La copie volontaire d’un export crée un échange entre projets. Les secrets reconnus par Mana sont masqués avant stockage. Un terme métier confidentiel reste lisible par les destinataires d’un export. Sélectionner les informations destinées au lecteur avant le partage. Les rapports exportés contiennent des références locales, dont la vérification exige l’accès aux preuves du projet.

### Intégration directe à ChatGPT Web

Pour contrôler un rapport reçu, enregistrer son JSON puis exécuter `mana bridge verify <uuid> rapport.json`. La vérification recharge la version exacte de la spécification et recalcule les empreintes des métadonnées et des deux flux locaux expurgés. Une modification du rapport ou d’un flux fait échouer la commande. Après expiration des preuves, le rapport ne peut plus être vérifié localement.

### Connexion depuis le Web

L’échange de fichiers fonctionne avec la CLI locale. Pour un branchement direct, OpenAI documente la connexion d’un serveur MCP distant par HTTPS, ou d’un serveur privé via Secure MCP Tunnel. Le tunnel peut atteindre un serveur local stdio et établit une connexion sortante. Les permissions disponibles dépendent du forfait et du rôle dans le workspace. [Connexion dans ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) · [Connexion et test](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

La prochaine intégration prévoit un serveur dédié à la lecture des missions, avec identité utilisateur, autorisation par projet et projection des champs partageables. Exposer uniquement les opérations Bridge nécessaires. Le serveur historique comprend un outil d’exécution locale. Il n’est pas destiné à être exposé tel quel sur le Web. Valider d’abord la consultation d’une mission synthétique dans un workspace de test, puis les mises à jour conditionnelles de version. Ce chantier n’a activé aucun endpoint, tunnel ni connecteur dans le compte ChatGPT.
