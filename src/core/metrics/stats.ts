import {SessionStateStore} from "../state/store.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { ResultStore } from "../storage/store.js";

export interface SessionStats {
  /** MCP command bodies, channel costs and recalls of MCP proofs, included in the session totals. */
  readonly mcpBudget: { observations: number; gross: number; overhead: number; runSchemaCost?: number };
  readonly engineDecisions?:Record<string,{observations:number;estimatedNet:number;explorations:number}>;
  /** First-observation counterfactual, before any future recalls. Never included in savedTokens. */
  readonly simulation:{observations:number;rawTokens:number;candidateTokens:number;grossPotential:number;
    byReducer:Record<string,{observations:number;raw:number;candidate:number}>};
  readonly hooks:Record<string,number>;
  readonly byReducer: Record<string,{observations:number;raw:number;delivered:number}>;
  readonly history?: {id:string;kind:string;mode:string;raw:number;delivered:number;decision?:import("../context/engine-cost.js").Decision}[];
  readonly sessionId: string;
  readonly executions: number;
  readonly mcpExecutions: number;
  readonly cliExecutions: number;
  readonly rawTokens: number;
  readonly returnedTokens: number;
  readonly headerTokens: number;
  readonly retrievalTokens: number;
  readonly schemaTokens: number;
  readonly contextTokens: number;
  readonly unmeasuredEvents: number;
  readonly savedTokens: number;
  readonly reductionPercent: number;
  readonly averageExecutionMs: number;
  readonly averageReducerMs: number;
  readonly reducedResults: number;
  readonly retrievalCount: number;
  readonly mcpRetrievalCount: number;
  readonly retrievalRatePercent: number;
}

/** Aggregates session metrics from immutable result metadata instead of a mutable counter file. */
export async function collectSessionStats(sessionId: string, store = new ResultStore(), includeHistory = false): Promise<SessionStats> {
  const resultsRoot = path.join(store.getHome(), "sessions", sessionId, "results");
  const entries = await fs.readdir(resultsRoot, { withFileTypes: true }).catch(() => []);
  let headerTokens = 0, retrievalTokens = 0, schemaTokens = 0, contextTokens = 0, unmeasuredEvents = 0;
  const byReducer:SessionStats["byReducer"]=Object.create(null);
  const history:NonNullable<SessionStats["history"]>=[];
  const mcpBudget: { observations: number; gross: number; overhead: number; runSchemaCost?: number } =
    { observations: 0, gross: 0, overhead: 0 };
  const mcpResults = new Set<string>();
  const engineDecisions:NonNullable<SessionStats["engineDecisions"]>=Object.create(null);
  let executions = 0;
  let mcpExecutions = 0;
  let cliExecutions = 0;
  let rawTokens = 0;
  let returnedTokens = 0;
  let durationMs = 0;
  let reducerMs = 0;
  const simulation:SessionStats["simulation"]={observations:0,rawTokens:0,candidateTokens:0,grossPotential:0,byReducer:Object.create(null)};
  let reducedResults = 0;
  let retrievalCount = 0;
  let mcpRetrievalCount = 0;

  for (const entry of entries.filter((item) => item.isDirectory())) {
    const paths = store.paths(sessionId, entry.name);
    let committed=false;
    let source: CommandExecution["source"] | undefined;
    try {
      const execution = JSON.parse(await fs.readFile(paths.metadata, "utf8")) as CommandExecution;
      committed=true;
      source=execution.source;
      executions += 1;
      durationMs += execution.durationMs ?? 0;
      if (execution.source === "mcp") {
        mcpExecutions += 1;
        mcpResults.add(entry.name);
      }
      if (execution.source === "cli") cliExecutions += 1;
    } catch {
      // Historical reduced-only rows still contribute local token measurements.
    }

    try {
      const result = JSON.parse(await fs.readFile(paths.reduced, "utf8")) as ManaResult & {nativeSchema?:number};
      if(result.nativeSchema===1 && !committed)continue;
      const delivered=result.delivery?.tokens ?? result.returnedTokenEstimate;
      if (!Number.isSafeInteger(delivered) || delivered < 0 ||
          !Number.isSafeInteger(result.rawTokenEstimate) || result.rawTokenEstimate < 0) {
        unmeasuredEvents++;
        continue;
      }
      if (source === "mcp") {
        mcpBudget.observations++;
        mcpBudget.gross += result.rawTokenEstimate - delivered;
      }
      const sample=result.simulation;
      if(sample && Number.isSafeInteger(sample.rawTokens) && sample.rawTokens>=0 && Number.isSafeInteger(sample.candidateTokens) && sample.candidateTokens>=0){
        simulation.observations++; simulation.rawTokens+=sample.rawTokens; simulation.candidateTokens+=sample.candidateTokens;
        simulation.grossPotential+=sample.rawTokens-sample.candidateTokens;
        const bucket=simulation.byReducer[result.kind]??={observations:0,raw:0,candidate:0};
        bucket.observations++; bucket.raw+=sample.rawTokens; bucket.candidate+=sample.candidateTokens;
      }
      const row=byReducer[result.kind]??={observations:0,raw:0,delivered:0};
      row.observations++; row.raw+=result.rawTokenEstimate; row.delivered+=delivered;
      if(includeHistory)history.push({id:entry.name,kind:result.kind,mode:result.delivery?.mode??"historic",decision:result.delivery?.engine,raw:result.rawTokenEstimate,delivered});
      const decision=result.delivery?.engine;
      if(decision){
        const row=engineDecisions[decision.group+"/"+decision.engine]??={observations:0,estimatedNet:0,explorations:0};
        row.observations++; row.estimatedNet+=decision.estimatedNet; row.explorations+=Number(decision.exploring);
      }
      rawTokens += result.rawTokenEstimate;
      returnedTokens += result.delivery?.tokens ?? result.returnedTokenEstimate;
      headerTokens += result.delivery?.headerTokens ?? 0;
      reducerMs += result.reducerMs ?? 0;
      reducedResults += 1;
    } catch {
      // Passthrough commands intentionally have no reduced result.
    }
  }


  try {
    const retrievalFile = path.join(store.getHome(), "sessions", sessionId, "retrievals.jsonl");
    const content = await fs.readFile(retrievalFile, "utf8");
    const lines = content.split(/\r?\n/).filter(Boolean);

    for (const line of lines) {
      try {
        const event = JSON.parse(line) as { source?: string; operation?: string; tokens?: number; resultId?: string; schemaIncludesRun?: boolean };
        const measured = typeof event.tokens === "number" && Number.isSafeInteger(event.tokens) && event.tokens >= 0;
        const tokens = measured ? event.tokens! : 0;
        if (!measured) unmeasuredEvents++;
        if (event.source === "mcp" || (event.resultId && mcpResults.has(event.resultId))) {
          mcpBudget.overhead += tokens;
        }
        if (event.source === "mcp" && event.operation === "schema" && event.schemaIncludesRun === true && tokens > 0) {
          mcpBudget.runSchemaCost = tokens;
        }
        if (event.operation === "schema") {schemaTokens += tokens; continue;}
        if (["state","pack","skill","catalog","graph","bridge"].includes(event.operation??"")) {contextTokens += tokens; continue;}
        retrievalCount++;
        retrievalTokens += tokens;
        if (event.source === "mcp") mcpRetrievalCount += 1;
      } catch {
        unmeasuredEvents++;
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") unmeasuredEvents++;
    retrievalCount = 0;
    mcpRetrievalCount = 0;
  }

  const savedTokens = rawTokens - returnedTokens - retrievalTokens - schemaTokens - contextTokens;
  return {
    sessionId,
    engineDecisions,mcpBudget,simulation,
    executions,
    mcpExecutions,
    cliExecutions,
    rawTokens,
    returnedTokens,
    hooks:await new SessionStateStore(store.getHome()).hookCounts(sessionId),byReducer,history:includeHistory?history:undefined,
    savedTokens, headerTokens, retrievalTokens, schemaTokens, contextTokens, unmeasuredEvents,
    reductionPercent: rawTokens > 0 ? Number(((savedTokens / rawTokens) * 100).toFixed(1)) : 0,
    averageExecutionMs: executions > 0 ? Math.round(durationMs / executions) : 0,
    averageReducerMs: reducedResults > 0 ? Math.round((reducerMs / reducedResults) * 10) / 10 : 0,
    reducedResults,
    retrievalCount,
    mcpRetrievalCount,
    retrievalRatePercent: reducedResults > 0 ? Number(((retrievalCount / reducedResults) * 100).toFixed(1)) : 0,
  };
}
