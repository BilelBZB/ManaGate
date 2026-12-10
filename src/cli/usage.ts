export const USAGE = `Mana Gate

Usage:
  mana run [--observe] -- <command> [args...]
  mana reduce [--memory] -- <command> [args...]
  mana reduce --shell <powershell|bash> -- <one pipeline argument>
  mana session policy
  mana observe <capture.json>
  mana context pack <token-budget> <result-id...>
  mana result show <id|last>
  mana result page <id|last> <stdout|stderr> [byte-offset] [byte-budget]
  mana result grep <id|last> <pattern> [pattern...]  (any of up to 20 literals, one call)
  mana result around <id|last> <pattern> [lines]
  mana debug raw <id|last> [max-lines]
  mana stats | gain
  mana repeats  (advisory; native CLI)
  mana reuse -- <command> [args...]  (advisory; native CLI)
  mana value [--days <n>] [--here]  (measured and estimated value across sessions; native CLI)
  mana learn [--holdout <0.1-0.9>] [--min <n>]  (offline strategy evaluation, advisory; native CLI)
  mana self <status|verify <dir>|install <dir>|update <dir> --sha256 <hex>|rollback|cleanup|uninstall --yes> [--root <dir>]  (native CLI)
  mana activate <codex|gemini> --minimal [--mcp]
  mana activate <codex|claude> --adoption
  mana adoption report [--verify]
  mana adoption label <codex|claude> <call-id> <requested|spontaneous>
  mana activate claude --observe
  mana activate <codex|claude|gemini> [--prompt-evidence] | deactivate <codex|claude|gemini>
  mana doctor [--context] | mcp
  mana hook <codex|claude|gemini>
  mana context search <id> [--passages|--hybrid] <query>
  mana context find <query>
  mana codec decode <file>
  mana benchmark <runs.jsonl>
  mana benchmark transcript <codex-rollout.jsonl>
  mana discover <codex|claude> <transcript>
  mana session [codex|claude transcript]
  mana result show <id> [first-last]  (one-based canonical lines)
  mana recall <id> [stdout|stderr [offset [bytes]] | --preview <stream> <age-in-turns> | --grep <pattern> | --lines <stream> <start> <count> | --ranges <stream> <ranges>]
  mana result report <id> [report-number [byte-offset]]
  mana result diagnostics <id> [offset]
  mana result delta <base> <target>
  mana result restore <base> <patch.json>
  mana coverage result <id>
  mana coverage <codex|claude> <jsonl-file-or-directory>
  mana state
  mana state goal <text|--clear>
  mana state checkpoint [files...]
  mana state resume
  mana skills search <terms>
  mana skills select <id> [--multi [--compact]] <goal>
  mana skills sections <id>
  mana skills show <id> [--section <line> <sha256>]
  mana skills discover <terms>
  mana skills open-local <id> <revision>
  mana bridge import <mission.md|mission.json|delta.json>
  mana bridge export <id> <md|json> [version]
  mana bridge diff <id> <base-version> [target-version]
  mana bridge context <id> <query>
  mana bridge record <id> <base-sha> <event.json>
  mana bridge handoff <id> <terms>
  mana bridge report <id> [result-id...]
  mana bridge verify <id> <report.json>
  mana session hook                  # JSON on stdin; prints a scoped session ID
  mana graph validate <graph.json>
  mana graph index
  mana graph map "<mission>" [token-budget]
  mana graph select "<mission>" [token-budget]
  mana graph impact <typescript-file> <line> <column>
  mana graph search <query> [limit]
  mana graph query <graph.json> <query> [limit]
  mana tools search <query> [catalog.md] [limit]
`;
