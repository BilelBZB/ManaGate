#!/usr/bin/env node
import { promises as fs } from "node:fs";
import process from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseGraph, queryGraph } from "../core/graph/validate.js";
import { parseCatalog, searchCatalog } from "../core/tools/catalog.js";
import { readLocalText } from "../core/tools/read-local.js";
import { executeManaCommand } from "../core/execution/execute.js";
import { analyzeCoverage, type CoverageProvider } from "../core/coverage/analyzer.js";
import { collectSessionStats } from "../core/metrics/stats.js";
import { aroundResult, boundedRaw, grepResult } from "../core/retrieval/read.js";
import { readResultPage } from "../core/retrieval/page.js";
import { classifyCommand } from "../core/security/classifier.js";
import { resolveSessionId } from "../core/state/session.js";
import { SessionStateStore } from "../core/state/store.js";
import { ResultStore } from "../core/storage/store.js";

function usage(): never {
  console.error(`Mana Gate

Usage:
  mana run -- <command> [args...]
  mana observe <capture.json>
  mana context pack <token-budget> <result-id...>
  mana result show <id|last>
  mana result page <id|last> <stdout|stderr> [byte-offset] [byte-budget]
  mana result grep <id|last> <pattern>
  mana result around <id|last> <pattern> [lines]
  mana debug raw <id|last> [max-lines]
  mana stats
  mana coverage <codex|claude> <jsonl-file-or-directory>
  mana state
  mana state goal <text|--clear>
  mana state checkpoint [files...]
  mana state resume
  mana skills search <terms>
  mana skills show <id>
  mana bridge import <mission.md|mission.json|delta.json>
  mana bridge export <id> <md|json> [version]
  mana bridge diff <id> <base-version> [target-version]
  mana bridge context <id> <query>
  mana bridge report <id> [result-id...]
  mana bridge verify <id> <report.json>
  mana session hook                  # JSON on stdin; prints a scoped session ID
  mana graph validate <graph.json>
  mana graph index
  mana graph search <query> [limit]
  mana graph query <graph.json> <query> [limit]
  mana tools search <query> [catalog.md] [limit]
`);
  process.exit(2);
}

async function main(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2);
  const cwd = process.cwd();
  if (subcommand === "bridge") {
    const {ManaBridge}=await import("../core/bridge/service.js");
    const {decodeTransfer,serializeMission}=await import("../core/bridge/mission.js");
    const bridge=new ManaBridge(cwd);
    const [operation,id,arg,version]=rest;
    if (!id) usage();
    if (operation === "import") console.log(JSON.stringify(await bridge.import(decodeTransfer(await readLocalText(id,256*1024)))));
    else if (operation === "export" && (arg==="md" || arg==="json")) {
      process.stdout.write(serializeMission(await bridge.revision(id,version===undefined?undefined:Number(version)),arg));
    } else if (operation === "diff" && arg) {
      const {payload,metrics}=await bridge.diff(id,Number(arg),version===undefined?undefined:Number(version));
      process.stdout.write(payload);
      console.error(JSON.stringify(metrics));
    } else if (operation === "context" && arg) console.log(JSON.stringify(await bridge.context(id,rest.slice(2).join(" "))));
    else if (operation === "report") console.log(JSON.stringify(await bridge.report(id,rest.slice(2))));
    else if (operation === "verify" && arg) console.log(JSON.stringify(await bridge.verify(id,JSON.parse(await readLocalText(arg,256*1024)))));
    else usage();
    return;
  }
  if (subcommand === "skills") {
    const {findSkills,readSkill} = await import("../core/tools/skills.js");
    if (rest[0] === "search") console.log(JSON.stringify(findSkills(rest.slice(1).join(" "))));
    else if (rest[0] === "show" && rest[1]) process.stdout.write(await readSkill(rest[1]));
    else usage();
    return;
  }
  if (subcommand === "session" && rest[0] === "hook") {
    let input = "";
    let bytes = 0;
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) {
      bytes += Buffer.byteLength(chunk as string);
      if (bytes > 64 * 1024) throw new Error("Hook input too large");
      input += chunk;
    }
    console.log(await resolveSessionId(cwd, undefined, undefined, input));
    return;
  }
  if (subcommand === "graph") {
    const [operation, file, query, limit] = rest;
    if (operation === "index" || operation === "search") {
      const { indexWorkspace, workspaceGraph } = await import("../core/graph/index.js");
      if (operation === "index") console.log(JSON.stringify(await indexWorkspace(cwd)));
      else if (file) console.log(JSON.stringify(queryGraph(await workspaceGraph(cwd),file,Number(query ?? 20))));
      else usage();
      return;
    }
    if (!file || (operation !== "validate" && operation !== "query")) usage();
    const graph = parseGraph(JSON.parse(await readLocalText(file)));
    if (operation === "validate") console.log(JSON.stringify({status:"VALID", nodes:graph.nodes.length, edges:graph.edges.length}));
    else {
      if (!query) usage();
      console.log(JSON.stringify(queryGraph(graph, query, limit === undefined ? 20 : Number(limit))));
    }
    return;
  }
  if (subcommand === "tools" && rest[0] === "search") {
    const [, query, catalogPath, limit] = rest;
    if (!query) usage();
    const defaultCatalog = fileURLToPath(new URL("../../references/upstream/snapshots/public-apis/README.md", import.meta.url));
    const file = path.resolve(catalogPath ?? process.env.MANA_API_CATALOG ?? defaultCatalog);
    const catalog = parseCatalog(await readLocalText(file));
    if (!catalog.entries.length) throw new Error("No API metadata parsed; check the catalog format and source");
    console.log(JSON.stringify(searchCatalog(catalog,query,limit === undefined ? 10 : Number(limit))));
    return;
  }
  const sessionId = await resolveSessionId(cwd);
  const store = new ResultStore();
  const stateStore = new SessionStateStore(store.getHome());
  if(subcommand==="context" && rest[0]==="pack") {
    const refs=rest.slice(2);
    if(refs.length<1 || refs.length>32) usage();
    const results=await Promise.all(refs.map(async ref=>{
      const id=await store.resolveResultId(sessionId,ref);
      const result=await store.readReduced(sessionId,id);
      if(!result || result.resultId!==id) throw new Error("Reduced observation unavailable: "+id);
      return result;
    }));
    const packed=await stateStore.pack(sessionId,results,Number(rest[1]));
    process.stdout.write(packed.text);
    console.error(JSON.stringify(packed.metrics));
    return;
  }

  if (subcommand === "observe" && rest.length===1) {
    const {observe}=await import("../core/execution/observe.js");
    const result=await observe(JSON.parse(await readLocalText(rest[0]!,16*1024*1024)),cwd,sessionId,store);
    console.log(result.text);
    process.exitCode=result.exitCode??1;
    return;
  }

  if (subcommand === "run") {
    const separator = rest.indexOf("--");
    const commandParts = separator >= 0 ? rest.slice(separator + 1) : rest;
    const executable = commandParts[0];
    if (!executable) usage();

    const command = { executable, args: commandParts.slice(1), cwd };
    const securityClass = classifyCommand(command);
    if (securityClass === "DESTRUCTIVE") {
      console.error("[MANA WARNING] destructive command: CLI execution is explicit and remains the user's responsibility.");
    }

    const outcome = await executeManaCommand(command, {
      sessionId,
      source: "cli",
      store,
      allowPassthrough: true,
    });
    if (outcome.result) console.log(outcome.result.text);
    if (outcome.passthrough) console.error("[MANA passthrough] interactive/streaming command was not reduced.");
    process.exitCode = outcome.exitCode ?? 1;
    return;
  }

  if (subcommand === "result") {
    const [operation, requested, pattern, linesArg] = rest;
    if (!operation || !requested) usage();
    if (operation === "page") {
      if (pattern !== "stdout" && pattern !== "stderr") usage();
      console.log(JSON.stringify(await readResultPage(sessionId, requested, pattern,
        Number(linesArg ?? 0), Number(rest[4] ?? 8192), store)));
      return;
    }
    const resultId = await store.resolveResultId(sessionId, requested);

    if (operation === "show") {
      const reduced = await store.readReduced(sessionId, resultId);
      if (reduced) {
        console.log(reduced.text);
        return;
      }
      const raw = await boundedRaw(sessionId, resultId, 500, store, "cli");
      console.log(raw.text);
      return;
    }

    if (operation === "grep") {
      if (!pattern) usage();
      console.log(await grepResult(sessionId, resultId, pattern, 200, store, "cli"));
      return;
    }

    if (operation === "around") {
      if (!pattern) usage();
      const radius = Math.min(Math.max(Number(linesArg ?? 20), 1), 100);
      console.log(await aroundResult(sessionId, resultId, pattern, radius, store, "cli"));
      return;
    }
    usage();
  }

  if (subcommand === "debug") {
    const [operation, requested, maxLinesArg] = rest;
    if (operation !== "raw" || !requested) usage();
    const resultId = await store.resolveResultId(sessionId, requested);
    const paths = store.paths(sessionId, resultId);
    const [stdout, stderr] = await Promise.all([
      fs.readFile(paths.stdout, "utf8"),
      fs.readFile(paths.stderr, "utf8"),
    ]);
    const raw = stderr ? `${stdout}${stdout && !stdout.endsWith("\n") ? "\n" : ""}${stderr}` : stdout;
    if (!maxLinesArg) {
      process.stdout.write(raw);
      return;
    }
    const limit = Math.max(1, Number(maxLinesArg));
    console.log(raw.split(/\r?\n/).slice(0, limit).join("\n"));
    return;
  }

  if (subcommand === "coverage") {
    const [providerArg, transcriptPath] = rest;
    if ((providerArg !== "codex" && providerArg !== "claude") || !transcriptPath) usage();
    const coverage = await analyzeCoverage(providerArg as CoverageProvider, transcriptPath);
    console.log([
      `[MANA COVERAGE] provider=${coverage.provider}`,
      `files=${coverage.transcriptFiles}`,
      `mana_calls=${coverage.manaCalls} direct_shell_calls=${coverage.directShellCalls}`,
      `total_command_tool_calls=${coverage.totalCommandCalls}`,
      `coverage=${coverage.coveragePercent}%`,
      "note=coverage counts tool calls, not individual shell subcommands inside &&/pipes",
    ].join("\n"));
    return;
  }

  if (subcommand === "stats") {
    const stats = await collectSessionStats(sessionId, store);
    console.log([
      `[MANA STATS] session=${stats.sessionId}`,
      `executions=${stats.executions} mcp=${stats.mcpExecutions} cli=${stats.cliExecutions}`,
      `raw_tokens=${stats.rawTokens} returned_tokens=${stats.returnedTokens}`,
      `saved_tokens=${stats.savedTokens} reduction=${stats.reductionPercent}%`,
      `avg_execution_ms=${stats.averageExecutionMs} avg_reducer_ms=${stats.averageReducerMs}`,
      `retrievals=${stats.retrievalCount} mcp_retrievals=${stats.mcpRetrievalCount} retrieval_rate=${stats.retrievalRatePercent}%`,
      "coverage=requires_agent_transcript_analysis",
    ].join("\n"));
    return;
  }

  if (subcommand === "state") {
    const [operation, ...args] = rest;
    if (operation === "checkpoint" || operation === "resume") {
      const result = operation === "checkpoint" ? await stateStore.checkpoint(sessionId,cwd,args) : await stateStore.resume(sessionId,cwd);
      console.log(JSON.stringify(result));
      return;
    }
    if (!operation) {
      console.log(JSON.stringify(await stateStore.read(sessionId), null, 2));
      return;
    }
    if (operation === "goal") {
      const clear = args[0] === "--clear";
      const goal = clear ? undefined : args.join(" ").trim();
      if (!clear && !goal) usage();
      console.log(JSON.stringify(await stateStore.setGoal(sessionId, goal), null, 2));
      return;
    }
    usage();
  }

  usage();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
