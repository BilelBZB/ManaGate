#!/usr/bin/env node
import { promises as fs } from "node:fs";
import process from "node:process";
import { executeManaCommand } from "../core/execution/execute.js";
import { analyzeCoverage, type CoverageProvider } from "../core/coverage/analyzer.js";
import { collectSessionStats } from "../core/metrics/stats.js";
import { aroundResult, boundedRaw, grepResult } from "../core/retrieval/read.js";
import { classifyCommand } from "../core/security/classifier.js";
import { resolveSessionId } from "../core/state/session.js";
import { SessionStateStore } from "../core/state/store.js";
import { ResultStore } from "../core/storage/store.js";

function usage(): never {
  console.error(`Mana Gate v0.1

Usage:
  mana run -- <command> [args...]
  mana result show <id|last>
  mana result grep <id|last> <pattern>
  mana result around <id|last> <pattern> [lines]
  mana debug raw <id|last> [max-lines]
  mana stats
  mana coverage <codex|claude> <jsonl-file-or-directory>
  mana state
  mana state goal <text|--clear>
`);
  process.exit(2);
}

async function main(): Promise<void> {
  const [subcommand, ...rest] = process.argv.slice(2);
  const cwd = process.cwd();
  const sessionId = await resolveSessionId(cwd);
  const store = new ResultStore();
  const stateStore = new SessionStateStore(store.getHome());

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
