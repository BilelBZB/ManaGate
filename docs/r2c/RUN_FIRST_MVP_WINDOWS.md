# Mana Gate RUN-FIRST · MVP Windows et essais réels du 13 décembre 2026

**Décision 3 — MVP incomplet. Ne pas livrer pour un usage quotidien.** Claude Code a effectivement reçu des sorties réduites automatiquement après exécution. Les trois corrections ON passent les mêmes contrôles que les trois OFF. Le gain net local cumulé est de **11,90 %**, sous le seuil de **15 %**. Le total médian observé côté modèle baisse de **1,26 %**. La durée médiane augmente de **1,496 s**. En interactif, Codex a exécuté les commandes et terminé son tour dans les deux sessions. **Le hook a échoué et Codex a reçu la sortie intégrale dans les deux cas.** La condition ON requise pour le benchmark de développement manque. Aucun des clients ne passe par une réécriture automatique vers `mana run`.

## Comparaison des deux économies

| Client et tâche | Gain local sur les sorties shell | Total du modèle OFF → ON | Variation du total médian | Variation des cumuls |
|---|---:|---:|---:|---:|
| Claude Code · développement (3 paires) | **11,90 %** (1 158 / 9 728) | 52 066 → 51 409 | **−1,26 %** | −1,07 % |
| Codex · développement (0 paire) | Inconnu | Non mesuré | Inconnue | Inconnue |
| Codex · contrôle Git interactif (1 paire, sans remplacement) | **0 %** (0 / 6 465) | 52 551 → 37 515 | — | −28,61 % non attribuable à Mana |

Pour le développement, le gain local compare les sorties brutes et livrées des mêmes commandes ON. La variation du modèle compare le total des entrées et sorties de sessions indépendantes OFF et ON. Les six mesures Claude existantes sont conservées sans nouvelle exécution. Le contrôle Git est distinct. Sa variation de consommation ne mesure pas un gain apporté par Mana. Les deux sorties sont identiques et les trajectoires des clients diffèrent.

### Reprise Codex sur le paquet final

**Connexion et confiance confirmées.** La sonde antérieure `verifyDX2` pointait encore sur le premier paquet. Cette reprise a contrôlé le chemin de `package2`, son SHA-256, l’empreinte du client et les 18 fichiers des six copies Spring. Le profil Codex a été créé vide et connecté personnellement par Bilel via ChatGPT. Aucun fichier d’authentification transféré. Avant et après les sondes, `hooks/list` renvoie un seul hook de session `PostToolUse`, source `sessionFlags`, chemin du paquet final conforme, activé, `trusted`, zéro erreur et zéro avertissement.

**Contrôle local.** Sur des enveloppes synthétiques de succès, `continue=false` et `stopReason` produisent un extrait Git de 356 caractères pour 3 087 caractères bruts et un extrait rg de 302 pour 6 313. Les deux extraits comportent un identifiant de preuve et omettent une ligne témoin. Ces longueurs ne sont pas des gains mesurés dans Codex.

**Deux sondes non interactives, hors benchmark.** Le premier démarrage hors dépôt a été refusé avant tout tour. Un dépôt vide a été initialisé uniquement dans le dossier sonde, sans ignorer la vérification Git. Le seul modèle visible du profil, `gpt-5.6-luna`, annonce `code_mode_only`. Les traces confirment les appels imbriqués dans les deux cas.

| Sonde | Appels observés | Résultat et poursuite |
|---|---|---|
| Shell direct demandé | Un `exec_command` imbriqué pour `git -C diagnostic status` | Lancement refusé. Pas d’appel direct disponible dans cette session. |
| Mode code demandé | Deux `exec_command` imbriqués, recherche rg puis lecture du témoin | Les deux lancements ont été refusés. La seconde tentative suit un refus, sans remplacement préalable. |

Les trois appels ont échoué avant création du processus PowerShell, avec `CreateProcess` et `rejected: blocked by policy`. Les traces déclarent `read-only` et `approval_policy=never` en mode non interactif. La configuration effective n’indique pas de mode de sandbox Windows explicite. Le message ne précise pas quelle règle a rejeté ces commandes. Aucun changement de sandbox ni de droits.

**Résultat de ces deux sondes non interactives.** Aucun résultat shell exploitable, aucun reçu Mana réel. Les deux tours du client se sont terminés normalement malgré les refus. La substitution exclusive, l’absence du brut dans le contexte du modèle et la poursuite après substitution restent **non vérifiées**. Le comportement réel de `continue=false` n’a donc pas été départagé. Les essais C1 à D3 restent non lancés. Les empreintes de configuration globale et isolée sont inchangées depuis l’approbation. Le profil isolé est conservé.

Les compteurs `turn.completed.usage` des sondes affichent respectivement 24 067 et 44 759 tokens d’entrée, dont 11 648 et 39 552 en cache, et 300 et 501 tokens de sortie, dont 148 et 318 de raisonnement. Ces tours techniques sont exclus du comparatif de développement.

### Dernière vérification interactive Codex

Deux consoles Windows utilisent le profil ChatGPT isolé déjà approuvé, la CLI 0.152.1 et le même dépôt de test. A lance directement `codex.exe`, B lance `package2/mana.exe launch codex` avec un magasin neuf. Le seul modèle proposé par ce profil est `gpt-5.6-luna`. Effort moyen, sans option de sandbox ou d’approbation au lancement. Le prompt identique demande l’historique, le HEAD court et une synthèse en cinq points dans le même tour, sans mentionner Mana. SHA-256 du prompt `7d4ad3275d4b1f1c18738a451f0b8d1d417cdfd7e5e7e4db6a4f579a3b263848`.

**Éligibilité vérifiée hors client.** Le dépôt de test contient 100 commits fictifs, HEAD `f8e2758`. Une première version utilisant le domaine d’auteur `.invalid` restait intégrale. Elle est conservée sur une branche distincte. Avec `.test`, le même historique présenté aux deux clients produit 17 310 caractères pour `git log -n 200`. Sur cette capture seule, le hook reçoit une enveloppe de succès simulée et demande le remplacement via `continue=false` et `stopReason`. Le reçu de contrôle `Z8523LG8` annonce 6 459 → 122 tokens. Le texte en magasin est identique à la capture et la relecture de la ligne 301 restitue exactement le commit omis. Ce reçu de contrôle ne compte ni comme traitement interactif ni comme économie de développement.

**Constat interactif.** Les deux sessions ont conservé `read-only` et `approval_policy=on-request`. Les deux dialogues ont reçu une approbation ponctuelle de Bilel. Dans chaque tour, le modèle a regroupé les commandes dans un seul `exec_command` imbriqué en mode code, avec `git log -n 200; git rev-parse --short HEAD`. A et B ont rendu les cinq références correctes et le HEAD court dans le même tour. La deuxième commande s’est exécutée avant le retour du shell. Elle ne teste donc pas une reprise après substitution.

| Trace du contrôle Git | A · Codex seul | B · lancement Mana |
|---|---:|---:|
| Commandes Git / appels shell | 2 / 1 | 2 / 1 |
| Commits entiers dans le résultat du client | 100/100 | 100/100 |
| Tokens shell bruts → reçus | 6 465 → 6 465 | 6 465 → 6 465 |
| Référence Mana reçue | Aucune | Aucune |
| Entrée hors cache / en cache | 22 085 / 30 080 | 36 964 / 0 |
| Sortie, dont raisonnement | 386 dont 92 | 551 dont 244 |
| Total du modèle | 52 551 | 37 515 |

**Preuve du brut.** La trace A contient le texte dans `function_call_output` après `wait`, la trace B dans `custom_tool_call_output` directement. Dans chaque cas, le bloc de 17 318 caractères correspond exactement à la capture Git suivie du HEAD court et du saut de ligne. SHA-256 commun `ae97b847f46046dc31018f92ab1c58240e7ed8211d8eaa4afc500f353946be65`. L’abrègement à l’écran ne se retrouve pas dans le résultat fourni au modèle. Aucune instruction supplémentaire de Mana, relecture ou référence observée. Le gain sur le texte shell est nul.

**Échec de B.** Le processus du paquet final a lancé le client avec le hook prévu. Le journal du client indique `hook/started` puis `hook/completed`. La console signale `PostToolUse hook (failed)` et `hook exited with code 1`. Le magasin B est vide. La cause exacte du code 1 reste indéterminée. Indépendamment de cette erreur, le filtre de `native/src/launch.rs` exclut le séparateur `;`. Un refus normal du filtre produit `{}` sans erreur. La longueur du texte suffit pour la commande isolée, mais la forme composée est inéligible. Aucune preuve interactive de relecture, de substitution exclusive ou de poursuite après `continue=false` et `stopReason`. Aucun essai supplémentaire ni modification du candidat.

**Interprétation.** Les derniers événements `token_count.info.total_token_usage` donnent les totaux ci-dessus. L’entrée inclut le cache et la sortie inclut le raisonnement. La session A comporte un appel `wait` supplémentaire et une longue attente d’approbation humaine. Les plafonds de sortie choisis par le modèle diffèrent également (30 000 et 20 000), sans troncature observée. Ni la durée ni la baisse du total modèle ne permettent de conclure à un avantage de Mana. Les six essais de développement Codex restent non exécutés.

**Fin du contrôle.** Les deux consoles se sont fermées avec le code 0. Aucun processus Mana résiduel. Les empreintes des configurations Codex globale et isolée, du client et du binaire sont inchangées. Aucun changement suivi dans le dépôt fictif. Les reçus locaux et le relevé agrégé `.tmp-dist/rfv1/interactive/verified-AB.json` restent privés. Le dossier de contrôle occupe 153 681 octets de fichiers hors dépôt fictif et journaux du client. Il reste 50 581 770 240 octets libres et 22 worktrees. Aucune compilation ou suppression.

## Résultats de développement

Les volumes et nombres de commandes sont cumulés par condition. Les valeurs entre crochets donnent le minimum et le maximum. Un tiret signifie non mesuré.

| Indicateur | Claude OFF | Claude ON | Codex OFF | Codex ON |
|---|---:|---:|---:|---:|
| Essais terminés | 3/3 | 3/3 | 0/3 | 0/3 |
| Réussite fonctionnelle | 3/3 | 3/3 | — | — |
| Contrôles HTTP indépendants | 24/24 | 24/24 | — | — |
| Durée médiane en secondes | 36,451 [35,998–37,310] | 37,947 [37,367–39,228] | — | — |
| Outils / commandes shell | 22 / 6 | 21 / 6 | — | — |
| Commandes de famille compatible / résultats éligibles | 6 / 3 | 6 / 3 | — | — |
| Routage automatique vers `mana run` | 0 | 0 | — | — |
| Traitements automatiques après exécution | 0 | 3 | — | — |
| Traités sans réduction / effectivement réduits | 0 / 0 | 0 / 3 | — | — |
| Résultats restés natifs | 6 | 3 | — | — |
| Tokens bruts des sorties shell | 9 490 | 9 728 | — | — |
| Tokens pris en charge | 0 | 4 177 · 42,94 % | — | — |
| Tokens restés natifs | 9 490 | 5 551 | — | — |
| Tokens délivrés, références incluses | 9 490 | 8 570 | — | — |
| Relectures par l’agent / coût | 0 / 0 | 0 / 0 | — | — |
| Économie locale nette | 0 | **1 158 · 11,90 %** | — | — |
| Tokens modèle cumulés | 156 276 | 154 601 | — | — |
| Pertes critiques détectées sur les remplacements | Sans remplacement | 0 sur 9 faits contrôlés | — | — |
| Incidents | Aucun | Aucun pendant les essais | Paire suspendue | Hook en échec au contrôle Git |

**Couverture.** Les six commandes ON sont des tests Maven compatibles par famille. Trois échecs de diagnostic ont conservé toute leur sortie. Trois succès ont atteint le hook et ont tous été réduits. Cela donne **50 % des commandes**, **100 % des résultats éligibles après succès**, et **0 % via `mana run`**. La cible de 80 % des commandes compatibles n’est pas acquise. Les 27,72 % de gain sur le volume traité seul surestimeraient la valeur sur la session. Le taux de 11,90 % utilise tous les résultats shell ON, diagnostics inclus.

### Mesures individuelles

Les colonnes de temps indiquent le temps total et le cumul des deux commandes Maven en secondes. Aucun arrêt ni attente d’autorisation identifié. Chaque ligne comprend deux commandes, une pour le défaut, une après correction. Les commandes de contrôle de l’évaluateur sont exclues.

| Essai | Total / Maven | Outils / éditions | Tests projet + indépendants | Réductions | Bruts → délivrés | Gain local | Tokens modèle |
|---|---:|---:|---:|---:|---:|---:|---:|
| A1 | 35,998 / 22,123 | 7 / 2 | 10 + 8 | 0 | 3 189 → 3 189 | 0 % | 52 189 |
| B1 | 39,228 / 23,675 | 7 / 2 | 10 + 8 | 1 | 3 189 → 2 802 | 12,14 % | 51 409 |
| B2 | 37,947 / 23,149 | 7 / 2 | 10 + 8 | 1 | 3 196 → 2 809 | 12,11 % | 51 358 |
| A2 | 37,310 / 22,853 | 7 / 2 | 9 + 8 | 0 | 3 112 → 3 112 | 0 % | 52 021 |
| A3 | 36,451 / 23,035 | 8 / 3 | 10 + 8 | 0 | 3 189 → 3 189 | 0 % | 52 066 |
| B3 | 37,367 / 22,721 | 7 / 2 | 12 + 8 | 1 | 3 343 → 2 959 | 11,49 % | 51 834 |
| C1, C2, C3 | Non exécutés | — | — | — | — | — | — |
| D1, D2, D3 | Bloqués avant envoi | — | — | — | — | — | — |

**Qualité.** L’extension de la tâche Spring R3 exigeait de borner à zéro la quantité disponible, d’exposer le booléen `backordered` uniquement en sur-réservation et d’étendre les tests HTTP sans modifier le build. Six sessions distinctes ont modifié uniquement le contrôleur et les tests. Les six bilans Surefire sont verts, sans test ignoré. Une copie neuve de chaque livraison a passé huit cas supplémentaires, couvrant notamment zéro, égalité, stock suffisant et sur-réservation. Le vérificateur rejette le témoin défectueux avec neuf échecs sur douze et accepte la référence avec douze réussites. Aucune régression observée sur ce contrat.

### Consommation observée

Médianes [minimum–maximum]. Les cases Codex sont inconnues. Les deux conditions Claude utilisent le même client, le même modèle et le même effort.

| Compteur | Claude OFF | Claude ON | Codex OFF | Codex ON |
|---|---:|---:|---:|---:|
| Entrée ordinaire hors cache | 8 [8–8] | 8 [8–8] | — | — |
| Création de cache | 11 341 [11 143–16 676] | 10 576 [10 567–10 942] | — | — |
| Entrées non relues du cache, création comprise | 11 349 [11 151–16 684] | 10 584 [10 575–10 950] | — | — |
| Entrées relues du cache | 39 121 [33 740–39 153] | 39 137 [39 137–39 137] | — | — |
| Sorties | 1 717 [1 596–1 765] | 1 697 [1 637–1 747] | — | — |
| Dont raisonnement | 34 [31–41] | 39 [38–47] | — | — |
| Tours déclarés | 8 [8–9] | 8 [8–8] | — | — |
| **Total modèle** | **52 066 [52 021–52 189]** | **51 409 [51 358–51 834]** | — | — |
| **Gain local médian** | 0 % | **12,11 % [11,49–12,14]** | — | — |

| Essai | Entrée ordinaire | Création | Lecture cache | Sortie | Dont raisonnement | Tours |
|---|---:|---:|---:|---:|---:|---:|
| A1 | 8 | 16 676 | 33 740 | 1 765 | 34 | 8 |
| B1 | 8 | 10 567 | 39 137 | 1 697 | 38 | 8 |
| B2 | 8 | 10 576 | 39 137 | 1 637 | 47 | 8 |
| A2 | 8 | 11 143 | 39 153 | 1 717 | 41 | 8 |
| A3 | 8 | 11 341 | 39 121 | 1 596 | 31 | 9 |
| B3 | 8 | 10 942 | 39 137 | 1 747 | 39 | 8 |

**Source.** Événement final `result` du client Claude Code en `stream-json`, compteurs `usage` et `num_turns`. Selon la [définition du cache d’Anthropic](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), l’entrée totale additionne `input_tokens`, `cache_creation_input_tokens` et `cache_read_input_tokens`. On ajoute `output_tokens` une seule fois. Le détail `output_tokens_details.thinking_tokens` reste inclus. La différence des médianes est de −657 tokens et celle des cumuls de −1 675 (−1,07 %). Le cache varie particulièrement au premier essai. Ces écarts ne démontrent ni causalité, ni baisse de quota ou de facture. Consommation d’abonnement et coût monétaire inconnus.

## Ce qui a réellement fonctionné

- **Lancement.** `mana launch claude` et `mana launch codex` démarrent le client installé en lui transmettant les arguments, le terminal et les flux. Lancer depuis la racine voulue, avec le binaire du paquet. Le client conserve la gestion du modèle, du compte et de la reprise. L’option `--model sonnet` a été exercée sur Claude, le menu interactif `/model` et la reprise d’une conversation réelle restent non vérifiés. Les options de modèle et de reprise avec espaces ont été transmises à un client factice.
- **Claude Code 2.1.346.** Le lanceur fournit un réglage de session `--settings`. Le [hook PostToolUse](https://code.claude.com/docs/en/hooks) renvoie `updatedToolOutput` après Bash. Le chemin avant exécution n’a pas été retenu, car la réécriture change la commande soumise à l’examen du client. L’adaptateur ne donne aucune autorisation et ne lance jamais la commande reçue. Le moteur Rust conserve la capture expurgée. Claude omet parfois le statut. Le premier prototype a alors livré Git sans réduction. Le candidat final utilise les formateurs du dépôt sur la preuve conservée et filtre les lignes de progression Maven en conservant l’indication de statut inconnu. Une sortie plus coûteuse ou perdant une ligne critique reconnue reste native.
- **Preuve de livraison.** Sur une sonde Git, le même identifiant est présent dans le reçu, le résultat de l’outil et la réponse du modèle. La ligne 90 a été relue exactement. Sur chacun des trois essais ON, le résultat visible dans la trace du client correspond à la preuve par identifiant, session, arguments et comptage du texte. Les neuf faits critiques échantillonnés sont restés visibles. Une ligne omise par session a été vérifiée séparément après coup. Aucune relecture imposée à l’agent. Aucun résultat tronqué ou manquant détecté. La trace établit la disponibilité au modèle, pas son attention à chaque ligne.
- **Codex CLI 0.152.1.** La [référence officielle des hooks](https://developers.openai.com/codex/hooks/) conditionne la réécriture à `permissionDecision=allow`. Faute de garantie sur le contrôle de la commande d’origine, cette voie est exclue. Le lanceur ajoute seulement le hook de session `PostToolUse` via `-c`. La réponse `continue=false` avec `stopReason` est testée sur enveloppe synthétique uniquement. L’interface officielle `hooks/list` trouve le hook du paquet final avec source `sessionFlags`, activé et `trusted` après validation individuelle de Bilel. Les sondes non interactives sont refusées avant exécution. Le contrôle interactif avec approbation ponctuelle est allé jusqu’au hook, qui a échoué. Les six tâches Codex sont suspendues.
- **Windows.** Les relais PATH ont été écartés. Un exécutable intercepté ne permet pas à lui seul de distinguer de façon fiable l’affichage destiné au modèle d’un flux consommé par un pipeline. Dans les 174 captures historiques élargies, 173 représentaient PowerShell entier. Une détection textuelle locale relève 163 chaînes contenant une barre verticale, 172 un séparateur ou saut de ligne, 119 un changement de dossier, 64 un chemin potentiellement cité avec espace, 20 un chevron et 12 la chaîne `.cmd`. Les occurrences se chevauchent et incluent des littéraux. Elles ne constituent pas une mesure de couverture réelle Codex.
- **Périmètre figé.** Seulement les commandes littérales compatibles du registre, notamment Git, rg, inventaires, Maven, npm, tests Node et certains diagnostics. Pas de transformation des pipelines, redirections, changements de dossier composés, données binaires reconnues, lectures de code exactes, petits résultats sous 2 048 unités UTF-16, stderr non vide, interruptions ou résultats partiels reconnus. L’évaluation réelle couvre Maven, la sonde couvre Git et les fixtures couvrent rg. L’utilité sur les autres familles est inconnue.

## Méthode et contrôles

- **Protocole.** Claude Pro via le client officiel, `claude-sonnet-5-5`, effort moyen, six identifiants de session distincts. Ordre A1, B1, B2, A2, A3, B3, puis C1, D1, D2, C2, C3, D3 prévus. Plafond de 45 minutes, aucune répétition relancée. Copies initiales identiques de Spring R3, Java 21, Maven hors ligne. Consigne identique, SHA-256 `74332c59f819d30e52ea7a5d68d72792e97008439b9acbb3f1fb2142d5f92a3a`. Deux exécutions explicites de `mvn -o -B test`, avant et après correction. Aucun appel Mana demandé. Cette contrainte normalise la commande et limite la généralisation à une session libre. Le correctif témoin et les résultats des autres essais étaient hors du projet. Les traces ne montrent aucun accès croisé. Le cloisonnement ne constitue pas une isolation par machine virtuelle.
- **Permissions Claude.** Même sélection d’outils, éditions des deux fichiers Java et commande Maven précises. Les six initialisations déclarent `default`, aucune clé API et aucun serveur MCP. Les sondes OFF et ON ont conservé deux refus, une commande Git et une écriture hors dossier, avec absence du fichier témoin. Aucun contournement de confiance. La conservation d’une demande interactive d’approbation n’a pas été testée en terminal réel pour Claude. Pour Codex, la même approbation ponctuelle a été demandée avec et sans Mana. Le parcours après exécution n’intercepte pas ces décisions.
- **Économie.** Comptage local `o200k_base` sur le texte des résultats shell. Pour les remplacements, la preuve fournit le texte initial. Le texte effectivement délivré inclut le bandeau, la référence et l’aide de relecture. Aucun guide, schéma ou surcoût d’instruction Mana supplémentaire. Pas de double décompte des références. Les vérifications de l’évaluateur sont hors session. Le gain vaut (bruts − délivrés − surcoûts supplémentaires) / bruts. Le relevé hors ligne RTK de la [porte 1](RUN_FIRST_PORTE_1.md) demeure historique.
- **Temps.** Sur les trois remplacements réels, la durée entre l’horodatage de fin attribué par le hook et l’écriture du reçu est partielle, p50 42,89 ms et p95 52,90 ms. Douze passages locaux supplémentaires du hook sur les trois captures sauvegardées, sans réexécuter Maven, donnent environ 603 ms et 647 ms, création de processus comprise dans l’environnement de contrôle. Le surcoût exact de bout en bout par commande dans le client reste inconnu. Les médianes de session augmentent de 4,10 %.
- **Contrôles techniques.** Rust 1.100.1, format vérifié, six tests du binaire réussis et un test de capture de terminal ignoré. Contrat local sur Git et rg, espaces compris, trois sorties réduites et relues, 19 cas conservés sans remplacement, statut inconnu et enveloppe Codex synthétique. Un client factice dans une console privée a confirmé un seul démarrage, stdout, stderr, arguments, code 31 et code 42 après Ctrl+C. Aucune seconde exécution de commande dans le hook. Le contrôle n’établit pas le comportement de toutes les interruptions interactives chez les deux fournisseurs.

## Paquet de revue et retour arrière

- Source `2f075ea8b94dd4bc19d98572753baf8c610b947c` sur `codex/run-first-porte1-20261213`. Première version de diagnostic `63979ae` conservée hors benchmark. Référence `79cb937` intacte. Aucune réattribution des 98 étapes antérieures.
- Paquet local relatif au worktree **`.tmp-dist/rfv1/package2/`**. Exécutable Windows de 57 396 736 octets, SHA-256 `ff6ec1aff4fedd64f164c8c72e124e65906595cd1e1d62017ca8640e152fbb87`. Manifeste SHA-256 `de4dfbee1d17e4236e55b5e346051332b94791b014c2b15c9e5bace7dac97723`. Intégrité 44/44, smoke autonome 9/9. Aucun chemin du profil ou du checkout retrouvé dans les encodages vérifiés.
- Lancement depuis la racine choisie avec le chemin absolu de `mana.exe` suivi de `launch claude` ou `launch codex`. Le lanceur réserve `--settings` pour Claude. Pour Codex, vérifier la définition exacte dans `/hooks` avant tout usage. Un lancement réussi du client ne prouve aucune réduction. Ne pas approuver le prototype.
- Arrêt normal par `/exit` ou fin de la commande en mode non interactif. Relancer le client directement pour revenir au fonctionnement natif. Aucun fichier de réglages de projet à réécrire. Les cinq témoins de configuration globale, fichiers absents compris, sont inchangés. Aucun processus Mana résiduel. Reçus et copies conservés en privé. Les 22 worktrees sont conservés. Lors de la campagne initiale, le relevé disque est passé de 51 802 136 576 à 51 397 431 296 octets libres, variation globale du volume et non taille du paquet.

**Recommandation à Bilel.** Conserver ce paquet pour revue. Claude reste sous le seuil de 15 %. Codex reçoit l’intégralité de la sortie et la substitution automatique exigée n’est pas démontrée. Aucun routage automatique vers `mana run` établi. Ne pas fusionner ni activer pour l’usage quotidien.
