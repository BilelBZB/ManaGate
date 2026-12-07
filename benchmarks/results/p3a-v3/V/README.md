# Mission de compréhension v3 — dossier de notation externe

Les trois réponses sont consultables et à noter, y compris celles exclues de la comparaison stricte. Les trois sessions ont abouti et leur consommation figure au registre. L'audit classe les trois cellules à revoir. Aucune ne permet de classer les traitements par efficacité. La condition posée à un remplacement natif exigeait que RTK et H0 soient toutes deux admissibles. V1b n'a pas été réservée.

| Cellule | Réponse | Entrée hors cache | Entrée en cache | Sortie | Dont raisonnement | Total fournisseur | Requêtes | Durée | Citations |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| V1 natif | [JSON original](V1.answer.json) | 28 127 | 73 984 | 1 424 | 412 | 103 535 | 4 | 37,62 s | 9, dont 1 plage au-delà de 16 lignes |
| V2 RTK | [JSON original](V2.answer.json) | 29 743 | 129 792 | 2 890 | 1 026 | 162 425 | 8 | 74,34 s | 10, toutes conformes au format |
| V3 Mana H0 | [JSON original](V3.answer.json) | 24 546 | 96 768 | 1 714 | 636 | 123 028 | 5 | 46,34 s | 9, dont 1 plage au-delà de 16 lignes |

La campagne v3 a consommé 388 988 tokens fournisseur. Le registre cumulé compte six sessions Codex sur douze. Le total connu est de 556 932 tokens en incluant C1 v2. Deux lancements antérieurs ont une consommation inconnue. Aucune session Claude Code de campagne. La durée comprend l'exécution du client et le drainage. Les tokens de raisonnement sont inclus dans la sortie.

## Validité et adoption

La validité est évaluée a posteriori à partir des journaux. Le sandbox standard permet certaines lectures hors cellule. Pour chaque lancement, la fixture était lisible, le listage du coffre et la lecture d'un témoin existant y étaient refusés. Les journaux complets, les reçus privés et les réponses originales ont été rangés dans le coffre. Le contrôle complémentaire des arguments n'a signalé aucune cible sensible. Ces observations ne démontrent pas une isolation des cellules.

| Cellule | Commandes rattachées au fil et au répertoire | Signalements ambigus | Motifs de revue | Adoption observée |
|---|---:|---:|---|---|
| V1 | 3/3 | 13 | Commande dynamique, option de recherche non prise en charge, emplacement d'exécutable incertain | Natif |
| V2 | 7/7 | 17 | Commande dynamique, processus opaque, répertoire intermédiaire indéterminé | 4 invocations RTK directes, dont 2 avec code de sortie zéro |
| H0 | 4/4 | 7 | Commande dynamique, chemin dynamique ou de fournisseur PowerShell | 0 appel Mana CLI ou MCP identifié, 0 appel Graph ou Retrieval observé |

Les signalements sont des branches du classificateur et peuvent concerner plusieurs éléments d'une même commande. Zéro cible interdite démontrée dans chaque journal. Seul l'audit `UNKNOWN` exclut ces cellules. Les plages trop longues relèvent de la qualité des réponses. Les 28 citations pointent vers des fichiers réels et des coordonnées situées dans ces fichiers. Seul Claude dispose des ancres pour dire si les citations étayent les réponses.

Le compteur d'adoption original de V2 indique zéro. Une relecture des événements de commandes achevées, après décodage de l'affichage PowerShell, identifie quatre commandes simples dont RTK est l'exécutable. Deux autres commandes composées contiennent un segment RTK dont le succès individuel est indéterminé. Les agrégats d'origine sont conservés. Les seuls appels de recette au MCP Mana ont lieu hors mesure. Les traitements ont ajouté respectivement 0, 291 et 447 tokens locaux permanents. La dernière valeur correspond aux cinq schémas MCP. Ces compteurs locaux ne sont pas ajoutés aux compteurs fournisseur.

## Notation chez Claude

Utiliser la fixture publique et le protocole v3 avec la fonction `grade(raw, files, questions)` du correcteur déjà figé. Lire les octets de chaque JSON original et vérifier son `answerSha256` dans les métriques avant notation. Rapporter exactitude, faits étayés, références en erreur et verdict pour chaque cellule. Le correcteur regroupe une plage trop longue et une référence inexistante dans la même catégorie technique `errors.invented`. Le tableau ci-dessus distingue la cause observée. La note externe et l'ouverture des engagements v2 et v3 restent attendues.

Le candidat mesuré et installé était `411b139325bd04bab0457b487578a13bb4324ead`. Les trois cellules ont utilisé Codex 0.152.1, `gpt-5.6-luna`, effort `medium`, la même fixture et le même texte de mission, puis le même classificateur au SHA-256 `6d0510a3d426cf65bb4648509088c2b82b37b8932b92d5734848a13b26d13518`. Le manifeste donne l'engagement de l'oracle et les empreintes des éléments publics. Les métriques donnent aussi l'empreinte de configuration commune, celle des arguments effectifs par cellule et celle du paquet installé. [Métriques brutes admissibles](metrics.json) · [Protocole](../../../p3/comprehension/protocol-v3.json) · [Revue C1 v2, hors comparatif](../../p3a-v2/C1-review.json)
