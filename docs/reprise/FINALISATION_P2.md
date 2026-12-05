# Qualification locale des P2

Base Graph Java `168b734`, carte historique et pipelines opt-in conservés. Le contrôle synthétique Retrieval et Skills a été gelé dans `435e678`. Les mesures sont locales en o200k_base.

## P2.3a · Recherche de preuves

`mana context search ID --hybrid requête` ou `MANA_RETRIEVAL_MODE=hybrid` pour la recherche de preuves via lookup. La recherche inter-observations CLI respecte la même option. Un index FTS5 clairsemé de composants d’identifiants partage la base de la preuve, ses rowids, son verrou et sa rétention. Les rangs lexicaux et symboliques sont fusionnés avant la sélection de passages existante. Les recherches littérales, la correction lexicale et la vérification des empreintes restent disponibles. Un petit lexique technique français/anglais complète la segmentation camelCase, acronymes et snake_case. Le mode historique ligne reste le défaut.

| Historique, 50 questions | top 5 | top 10 | MRR@10 | tokens réponse locale | stdio, schema et appels |
|---|---:|---:|---:|---:|---:|
| Ligne | 34 | 37 | 0,573 | 19 496 | 17 792 |
| Passage | 45 | 46 | 0,764 | 34 986 | 29 836 |
| Automatique | 36 | 39 | 0,622 | 17 794 | 17 797 |
| Hybride | 45 | 46 | 0,701 | 38 935 | 31 411 |
| Context Mode | 49 | 49 | 0,845 | 68 374 | hors banc stdio |

Sur dix questions de contrôle avec source connue, passage et hybride retrouvent 10/10 au premier rang, ligne et automatique 4/10 au top 5. Hybride coûte 90 tokens de requêtes + 814 de réponses, passage 90 + 820. La lecture intégrale coûte 50 + 250 sur ces preuves très courtes. La ligne nécessite six rappels complets simulés (173 tokens). Le contrôle ne justifie aucune promotion. Les temps et le RSS sont dans le reçu local. Le choix automatique entre carte, méthode et fichier complet reste ouvert. Le benchmark Java précédent qualifie séparément ces parcours.

Reproduction après compilation : `node benchmarks/p2-retrieval-control.mjs`, puis `node --experimental-strip-types benchmarks/retrieval-heldout.mjs` avec `MANA_RESEARCH_ROOT` désignant le cache de recherche existant. Les principes FTS5 et de classement du projet Context Mode sont étudiés sous ELv2. Le code du candidat est indépendant. Aucun nouveau schéma MCP.

## P2.5 · Découverte locale des skills

`mana skills discover "<mission>"` examine un seul niveau sous `skills/` et `.agents/skills/` du projet. `MANA_SKILL_ROOTS` accepte un tableau JSON d'au plus quatre racines locales absolues choisies par l'opérateur. Le catalogue borne les entrées, la taille et la lecture du frontmatter. Les répertoires liés et les identifiants en double sont exclus. `mana skills open-local ID REVISION` exige le reçu récent, vérifie le fichier, masque les secrets et encadre le corps comme données. Aucune installation ni exécution. Le MCP accepte `mana_lookup` avec kind skill et le préfixe `discover:`, uniquement pour les métadonnées. Le profil de connexion demeure fixe.

ECC `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`, MIT, fournit `scripts/lib/context-retrieval.js` (`buildRetrievalIndex`, `searchRetrieval`), intégré à octets identiques sous extension CJS, avec la licence existante. Les champs pondérés, n-grammes, fusion des rangs et admission sont employés sur les champs validés par Mana. Le catalogue de référence à 328 entrées est une projection de banc en mémoire. Aucun corps Anthropic ajouté. Les dépendances déclarées restent des métadonnées.

Sept sondes top-1 sont présentes dans `tests/lib/context-retrieval.test.js` à cette révision. Sur ces sept questions, Mana historique place 0/7 identifiants exacts au premier rang et le candidat 7/7. Le résultat historique communiqué 1/8 contre 8/8 porte sur un ensemble dont la huitième question n'est pas identifiée. Sur le nouveau contrôle, 7/7 sélections positives au premier rang, trois abstentions correctes, précision sur toute la liste 7/11. Coût agrégé des dix découvertes 969 tokens de réponse + 45 de requête ; les sept ouvertures explicites ajoutent 259 tokens. Le jeu réduit confirme le classement, pas une économie globale. Aucun changement de défaut. Reproduction : `node benchmarks/p2-skills.mjs <cache-bare-ecc>`.

## P2.3c · Coût du runtime Windows

`node benchmarks/p2-runtime.mjs <mana.exe>` alterne dix rendus natifs à froid avec le worker privé existant sur une même observation. Premier rendu worker 331,8 ms, puis p50/p95 0,54/0,63 ms pour neuf demandes, contre 406/426 ms à froid. Node vide 479/489 ms ; premier BPE 200,9 ms puis 0,12/0,48 ms ; ouverture, lecture et fermeture SQLite 1,53/1,86 ms ; verrou 4,97/7,76 ms. Une paire concurrente avec deux sections de 5 ms coûte 53 ms. RSS maximal du client 89 868 Kio, CPU utilisateur/système client 312/765 ms. La sonde vérifie le refus d'une demande simultanée, l'arrêt, le refus après arrêt et la récupération après une entrée invalide.

`node benchmarks/session-start-phases.mjs <sortie.json>` mesure dix launches CLI réelles. Au poste pendant cette série, SessionStart p50/p95 muraux 571/657 ms, dispatch 252/309 ms, corps 89/143 ms. Un processus Node déjà lancé exécute le corps à environ 20 ms de médiane. Ces chiffres dépendent de la charge. Ils portent sur un hook local simulé côté client. Le worker actuel rend les observations via les flux privés de son parent, sans canal partagé entre projets. Le surcoût mural des hooks persiste. Un daemon autonome introduirait un nouveau canal de permissions ; aucun gain marginal sur un transport interprocessus authentifié n'a été démontré face au worker existant. Décision de ce palier : conserver le worker ; prototype interclients différé. Aucune installation ni service résident ajouté.

## P2.3b · Rappels groupés explicites

`mana recall ID --ranges stdout 2,8-10,23` choisit des fenêtres disjointes sur un flux masqué. Une seule lecture authentifie les deux flux et un seul reçu passe par l’attribution P1. Une preuve sans empreinte, une ligne absente ou un dépassement (32 plages, 200 lignes, 16 Kio) échoue avant livraison. La commande accepte aussi stderr. Le profil MCP, l’arbitre, le RAW et la génération de session conservent leurs contrats.

E3, une paire locale sur la fixture figée : le ciblage CLI passe de 7 à 2 rappels, de 242 à 145 tokens de requêtes et réponses, et de 42,76 % à 43,82 % nets pour 20 faits sur 20. Sur MCP le ciblage existant restitue 20/20 avec 37,04 % nets. Sans rappel, 10/20 sur les deux surfaces. Rappel canonique complet : 20/20 dans les deux cas, économies nettes 8,77 % CLI et 3,07 % MCP, ou 9,25 % et 4,53 % selon le compteur historique. Le banc connaît les coordonnées grâce à un affichage antérieur. Aucune adoption par un agent mesurée. Reproduction : `node benchmarks/p2-e3.mjs`.

Le banc global `node --permission --allow-fs-read=* --allow-fs-write=.mana-replay benchmarks/p2-global.mjs <manifeste-autorisé>` compare les deux politiques de rappel à froid, à projections et oracles identiques. Les agrégats des traces restent privés. Le regroupement est sur demande. Les commandes historiques ne sont jamais lancées.

## P2.4 · Relais de mission explicite

`mana bridge record ID BASE_SHA evenement.json` ajoute une déclaration typée à la révision partagée. Exemple de fichier synthétique : `{"kind":"hypothesis","text":"Vérifier le compteur de rotation"}`. Un champ optionnel `result` épingle les empreintes des deux flux et des métadonnées d'une exécution rattachée à cette mission. `mana bridge handoff ID rotation` classe les entrées pertinentes et récentes dans le cadre non fiable existant de 600 tokens. La vérification porte sur les octets du reçu. Le statut de réussite métier reste à établir. Un autre projet reçoit uniquement une mission explicitement importée. Une preuve locale manquante ou modifiée est signalée. Les critères et décisions restent ceux explicitement déclarés.

Les exports JSON/Markdown et les deltas conservent les événements. Les anciennes missions gardent leur empreinte. Les événements sont bornés à 64 par mission. Les clients antérieurs à ce palier ne connaissent pas ce champ facultatif et pourront rejeter un export qui le contient. La fraîcheur du code et l'état de branche restent du ressort du checkpoint existant. Aucun stockage supplémentaire, hook permanent ou partage automatique introduit.

**Correctif de revue (Claude, branche `claude/p2-final-review`).** Le pack place désormais l'en-tête, l'objectif et **toutes** les contraintes en tête, sans filtrage par la requête, puis complète avec les entrées classées ; une entrée trop longue est sautée sans bloquer les suivantes. Si la partie obligatoire dépasse le budget, la commande échoue explicitement et renvoie vers `mana bridge export`. Avant correctif, les contraintes n'étaient jamais incluses et l'objectif, ajouté en dernier, disparaissait le premier sous budget serré. Le plancher passe de 128 à 192 tokens : le cadre (environ 31) et l'en-tête avec l'empreinte complète requise par `mana bridge record` (environ 100) dépassaient déjà 128, si bien qu'un budget de 128 rendait un pack **vide**. Les statuts deviennent `declared`, `evidence unchanged`, `evidence changed` et `evidence unavailable` : ils décrivent l'intégrité de la preuve, jamais la validation de l'affirmation.

`node benchmarks/p2-memory.mjs` : 34 événements synthétiques, reprise de 2/2 faits, 153 tokens de pack + 27 de requête contre 913 + 25 pour l'export complet ; après correctif, mission avec objectif et deux contraintes : 164 tokens de pack (partie obligatoire comprise) + 31 de requête contre 931 + 29 pour l'export complet de la même mission (IDs générés, BPE légèrement variable). Les contrôles couvrent isolation, redémarrage, conflit, preuve altérée ou indisponible, injection de délimiteur et transfert du delta. Aucun gain compté sur les quatre sessions de développement.

## P2.6 · Opportunité NDJSON et coût fixe

`node benchmarks/p2-ndjson.mjs` applique les encodeurs et décodeurs tabulaires existants à des lignes JSON canoniques. Le banc compte l’enveloppe, le séparateur et la dernière fin de ligne, vérifie le retour octet par octet et rejette les clés dupliquées et les fins de ligne mixtes. Sur 64 lignes synthétiques, LF passe de 1 280 à 687 tokens, CRLF de 1 344 à 688. Sur trois lignes, le coût de l’enveloppe absorbe le gain. L’option facultative du banc lit uniquement les preuves déjà masquées d’un répertoire qualifié sous `.mana-replay`, avec des résultats agrégés. Le parcours mesuré sur les sessions n’a donné aucun gain. Décision : conserver ce mécanisme dans le banc.

TOON `604e4999`, `packages/toon/src/encode/tabular.ts::extractTabularFields` reconnaît les clés communes même si leur ordre varie. Pour une preuve Mana, l’ordre original compte. Slimtoken `90c1fa43`, `src/slimtoken/tool_result_compress.py::_try_json` peut omettre des lignes après compactage. Le banc utilise uniquement le codec réversible existant. ACCO `28548757`, `src/acco/context_audit.py::context_audit_report` et `_digest` ont déjà un correspondant dans `mana doctor --context`. Ces lectures n’ont introduit aucun code amont supplémentaire. Le coût fixe des schémas est vérifié sur les trois profils. Aucun modèle, poids, catalogue externe, service ou nouvelle dépendance.

## P2.7 · Qualification et reproduction

Le rejeu P2.0b conserve l’ordre et les générations, mesure les enveloppes et tient un registre froid séparé par traitement. Le contrôle `node --permission --allow-fs-read=* benchmarks/p2-reconcile.mjs <run-courant> <run-mana-apparié> <run-rtk-apparié>` vérifie les deux flux masqués de chaque unité, la sélection du filtre RTK et le total des passages avant de réutiliser le témoin stdin RTK 0.49.0. Les listes, chemins sources et agrégats privés restent hors Git. Les latences du rejeu en processus et celles d’un processus RTK par filtre ont des périmètres différents. La mémoire rapportée est le RSS échantillonné du banc. Le cumul par tours avant compaction est une simulation locale.

La comparaison inclut Minimal, Adaptive de référence, Adaptive avec rappels groupés, le canonique sans accès RAW intégral et les ablations de Codec, historique et arbitre. Les coûts des parcours Skills, Graph ou Bridge ne deviennent des gains sur une session que si celle-ci les utilise. Les tests de mécanismes se font sur données synthétiques. Le guide minimal coûte 83 tokens. En mesurant les trois listes MCP via stdio on retrouve 113 tokens pour context, 389 pour developer et 500 pour full. Écart de coût permanent face à main : 0 token par profil et 0 instruction ajoutée. Aucune promotion de défaut. P2.1 reste opt-in, carte historique et moteur Maven hybride conservés.

### Arbitrages de sources et reste à faire

| Source et périmètre | Décision de ce chantier | Preuve ou limite |
|---|---|---|
| ECC MIT `4adeee67` | Classement embarqué. Mémoire sur le ledger Mana existant. | Source et licence livrées, sondes ECC et contrôle d’abstention. |
| Context Mode ELv2, Serena GPL, Aider, Graphify, Distill, Headroom | Expérimentation lexicale indépendante, conservation de la carte et des ancres antérieures. | Banc 50 questions, contrôle synthétique et qualification Java P2.2. Choix automatique carte / méthode / fichier encore ouvert. |
| RTK v0.49.0 | Témoin apparié, aucun exécutable requis pour Mana. | Entrées masquées et routes rapprochées par unité. |
| SQZ, Context Compress, OpenHands | Réutilisation du contrat P1 (arbitre, génération et reçus) et des budgets Mana. | Groupement explicite et tests d’intégrité. Aucune nouvelle politique de similarité ou de condensation. |
| Anthropic Skills et Claude Plugins | Métadonnées de catalogue, aucun nouveau contenu copié. | Corps ouvert sur sélection explicite, doublons exclus. |
| MCP Compressor et SDK MCP | Profils existants conservés, recherche via lookup existant. | Mesure réelle tools/list et coût permanent. Pas de nouveau schéma. |
| TOON, Slimtoken, ACCO | Banc réversible et audit du coût fixe. | Opportunité NDJSON mesurée puis écartée. Les lectures amont sont indiquées au palier P2.6. Aucun nouveau port de ces sources. |
| LLMLingua, public-apis | Hors candidature pour ces mesures. | Aucun poids, catalogue ou service ajouté. |
| Codex, Claude Code, Gemini CLI | Contrats d’intégration antérieurs conservés. | Aucun appel fournisseur. Adoption et bénéfice fournisseur nécessitent une campagne P3 autorisée. |

Le produit conserve une installation et une CLI. Le parcours TypeScript prend en charge les nouveaux sélecteurs et accède au ledger et au codec partagés. Le worker natif Rust existant assure ses rendus qualifiés. Aucun daemon supplémentaire, aucune migration de stockage. La cartographie et les licences des intégrations historiques figurent dans `MOTEURS_ET_PREUVES.md` et `GRAPH_JAVA_P2_2.md`. Les sources seulement étudiées n’ont pas été intégrées comme dépendances.

Avant P3, figer une mission et son vérificateur indépendant, le budget et les variantes, distinguer l’adoption réelle des choix guidés par l’oracle et mesurer séparément l’usage fournisseur. Parmi les écarts P2, la recherche multi-source sur les questions manquées et les faits neutres absents du rappel ciblé justifient un nouveau contrôle. Le bénéfice d’un canal résident interclients et l’orientation automatique des lectures restent à établir. Pour revenir sur un palier, utiliser `git revert <sha>` en ordre inverse des dépendances sur une branche de revue. Les données existantes sont conservées.
