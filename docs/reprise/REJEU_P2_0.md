# Rejeu hors ligne des observations de développement

Le banc mesure le coût potentiel de restituer une suite de résultats déjà enregistrés. L'ordre des commandes et les tours suivants restent ceux du transcript. Il ne prédit ni les choix d'un agent exposé à une autre représentation, ni son taux de résolution, ni sa facture.

## Exécution locale

Utiliser Node 22.15+ avec les hooks de chargement synchrones et le modèle de permissions. Compiler la distribution TypeScript dans le worktree et réutiliser ses dépendances. Les seuls chemins de transcripts autorisés sont les entrées du manifeste local. Un répertoire autorise ses fichiers JSONL descendants. Les commentaires commencent par `#`. Les chemins relatifs sont résolus depuis le manifeste. Les liens, jonctions et chemins UNC sont écartés. Le banc ne découvre aucune session dans le profil utilisateur.

```powershell
node scripts/validate.mjs typescript
$list = (Resolve-Path ../ManaGate/.mana-replay/sources.txt).Path
node --permission --allow-fs-read=* --allow-fs-write=.mana-replay benchmarks/offline-replay.mjs $list
node benchmarks/rtk-offline-replay.mjs $list ../ManaGate/.tmp-dist/rtk-benchmark/bin/rtk.exe
node benchmarks/replay/preflight-startup.mjs ../ManaGate/.tmp-dist/rust-local/target/release/mana.exe
node --permission --allow-fs-read=* --allow-fs-write=.mana-replay benchmarks/replay-report.mjs $list <run-ID> <rtk-run-ID> <startup-ID>
```

Remplacer les trois identifiants par les noms imprimés par les étapes précédentes. Exécuter le témoin RTK uniquement avec l'autorisation du propriétaire, le binaire local préexistant 0.49.0 et les accès réseau bloqués au niveau de l'hôte. Le script de consolidation attend un témoin R qualifié. Le rapport Mana reste disponible indépendamment du témoin.

La validation ciblée utilise un répertoire neuf et des données inventées. Le profil de validation complet l'inclut.

```powershell
$fixture = Join-Path (Resolve-Path .tmp-dist).Path ('fixture-' + [guid]::NewGuid())
node --permission --allow-fs-read=* "--allow-fs-write=$fixture" benchmarks/replay/selftest.mjs $fixture
node scripts/validate.mjs full
```

## Corpus et isolation

Le lecteur JSONL de `src/core/metrics/transcript.ts` est commun aux compteurs Codex et au banc. Il fixe une borne de lecture en octets. La projection du banc réunit appels et sorties par identifiant, signale les troncatures, les appels sans retour, les compteurs incohérents et les historiques concurrents incompatibles. Les sorties de plusieurs outils regroupés dans un script restent opaques. Un appel de code avec un seul `exec_command` littéral et une enveloppe identifiable peut être rattaché à son résultat. L'AST TypeScript sert uniquement à lire des littéraux. Les statistiques distinguent sorties visibles, observations transformables et compteurs seuls. La projection textuelle exclut le contenu multimédia. Le lecteur prend en charge les formats rollout et exec de Codex.

La politique commune d'expurgation traite les valeurs décodées, y compris les enveloppes JSON imbriquées. Aucun prompt ne sert à orienter les réductions. L'identité des chemins de relecture est hachée après normalisation lexicale. Chaque session, scénario et variante utilise un stockage Mana isolé sous `.mana-replay/`. Les horloges logiques et identifiants d'observation sont stables. Une compaction vide les rappels connus et change la génération de présentation. Le passage entraîné utilise une nouvelle session et le livre d'arbitrage du passage froid correspondant. Le rejeu pur exige que le système de permissions Node interdise les enfants et les workers.

`report.json`, `summary.json`, `observations.jsonl` et le rapport Markdown ne contiennent que des agrégats ou des mesures numériques par observation. L'arborescence privée du banc contient aussi les preuves Mana expurgées nécessaires aux rappels et les métadonnées des moteurs. Elle peut encore contenir du code et des noms métier confidentiels. Seuls les scripts, les tests synthétiques et le présent protocole sont destinés à Git.

## Parcours comparés

| Variante | Traitement |
|---|---|
| N | Texte visible masqué et enveloppe observée. La représentation structurée des blocs textuels est sérialisée de façon commune à tous les bras. |
| R | Processus séparé `rtk pipe` en version 0.49.0. Filtre fixe lorsqu'un format texte est reconnu, autodétection sinon. Les formats machine explicitement identifiés restent intacts. Entrée standard exclusivement. Le coût concerne le filtre sans guide agent ni schéma. |
| M | Registre de Mana Minimal, guide de projet compté une fois par session, captures compatibles traitées par les reducers existants, autres sorties conservées. |
| H | Chemin de capture client de `reduceExecution`, représentation et arbitre de production. Une exposition du schéma MCP complet de référence est imputée à la session. Les retours et les rappels utilisent les contrats de lecture CLI. |
| Ablations | Même H sans candidat Codec, sans historique de livraison, ou avec la politique fixe P1. Retirer l'historique agit aussi sur les deltas et les références. Les différences marginales ne s'additionnent pas. |

La simulation fournit un projet vide aux moteurs. Elle conserve le flux combiné visible et le code de sortie disponible. Elle ne reconstitue ni la séparation stdout/stderr perdue dans un transcript ni les rapports Maven locaux. Les appels historiques Graph, Skills, Memory et Bridge restent des observations opaques. Les décisions ultérieures d'un agent, les vraies requêtes MCP et les données de son projet ne sont pas simulées.

Le témoin R dérive de `src/cmds/system/pipe_cmd.rs` (`resolve_filter`, `auto_detect_filter`, `run`), RTK `b1c0dc00649c50fbe8930f849c800d4d6ca12091`. Il vérifie la version et effectue une épreuve synthétique avant de transmettre les sorties masquées. Les arguments de l'exécutable sont des constantes. Le processus reçoit un environnement restreint, des emplacements privés pour les bases, un tee et un recall désactivés, et l'option de désactivation de télémétrie vérifiée dans `core/telemetry.rs`. Le script compare le contenu et les métadonnées des emplacements RTK documentés et des éventuelles bases configurées. Il retire le seul dossier temporaire RTK qu'il vient de créer. Cette vérification couvre les emplacements RTK connus sur l'hôte.

## Mesures et interprétation

- Les coûts unitaires utilisent le tokenizer local exact. L'enveloppe vaut le coût du texte encadré moins celui du corps. Les requêtes et réponses de rappel figurent séparément. Le compteur du ledger compte la charge utile attribuée ou non attribuée. Son addition au coût de livraison créerait un double compte.
- L'oracle est indépendant du choix du moteur. Il retient les lignes critiques de la source selon `isCriticalLine` et trois ancres non vides (début, milieu, fin). Les faits identiques dans une observation comptent une fois. Le score indique la présence littérale de ces faits. Il ne mesure pas leur importance métier ni la correction d'un développement.
- Le scénario sans rappel compte les faits visibles. Le scénario ciblé groupe les seules plages manquant à l'oracle, avec une borne de 200 lignes par requête. Le scénario complet récupère une fois par génération les résultats référencés selon la livraison effective et, pour les réductions signalées comme destructives, le RAW vérifié si nécessaire. Un rappel complet d'une référence ne garantit pas la restitution de tous les faits de l'oracle. Le tableau publie aussi ce déficit. Les scénarios réentraînent l'arbitre indépendamment.
- L'exposition cumulée multiplie les tokens par le nombre de frontières de requête observées avant la prochaine compaction. Les événements d'usage agrégés et les tours de secours peuvent sous-estimer ce nombre. Le prorata de cache d'une requête est appliqué aux observations retenues. Il s'agit d'une simulation. La part inconnue est conservée. Les compteurs fournisseur du transcript sont à part, par fichier logique. Ils n'établissent aucun gain fournisseur du rejeu.
- Les durées p50/p95 du moteur portent sur les réductions réellement appelées. Le RSS est celui du processus mesuré, le disque est le volume logique des preuves et rapports. Les durées varient avec le poste et sont consignées séparément des résultats déterministes. Les projections de démarrage Node et natif sont deux alternatives pour le même nombre de lancements candidats. Le temps avant SessionStart inclut déjà le bootstrap. Une absence d'événements de hook laisse sa fréquence réelle inconnue.
- Les familles métier sont des indices lexicaux. Un nom Java dans une commande composée ne démontre pas une lecture Java. Les lectures et recherches identifiées, ainsi que les relectures d'un chemin littéral identique, donnent une borne basse de l'exploration observable. Les gains pouvant en découler restent à qualifier.

## Périmètre du prochain lot Graph Java

Partir d'`extractFile`, `indexWorkspace`, `springRoute`, `repoMap` et `symbolImpact`. Le dernier résout actuellement des symboles TypeScript. La personnalisation et le PageRank sous budget de `repoMap` reprennent les principes de `RepoMap.get_ranked_tags` d'Aider déjà documentés dans la matrice. Une extension Java couvrirait les déclarations, imports et références de types, les contrôleurs Spring et leurs tests candidats, avec invalidation incrémentale. Marquer explicitement les relations inférées pour l'injection et les implémentations multiples. Qualifier sur un projet Java de banc avec une liste indépendante de fichiers nécessaires, précision/rappel à budget fixe et coût des lectures évitées. Le déploiement d'un LSP global et l'accès aux applications métier sont hors du périmètre.

La synthèse privée classe ce lot face à l'amélioration de la corrélation des sorties, la sélection par intention et le processus résident. La projection de temps et le gain de tokens sont deux unités distinctes.
