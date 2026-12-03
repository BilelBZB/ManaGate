import type { CommandExecution, ExecutionSource, ManaResult, ParsedCommand } from "../../domain/types.js";
import { classifyCommand } from "../security/classifier.js";
import { runCommand, runPassthroughCommand } from "../process/runner.js";
import { ResultStore } from "../storage/store.js";
import { isMaven, prepareMaven } from "../../strategies/maven.js";
import { reduceGeneric } from "../../reducers/generic/reducer.js";
import { isLiquibase, reduceLiquibase } from "../../reducers/liquibase/reducer.js";
import { finalizeResult } from "../result/finalize.js";
import {storageDenied,UnpublishedExecution} from "../process/evidence-error.js";
import {commandRoute} from "./registry.js";
import {recordTime,timed} from "../metrics/profile.js";
import { reduceDeveloperTool } from "../../reducers/developer-tools.js";

export interface ExecuteOptions {
  readonly sessionId: string;
  readonly source: ExecutionSource;
  readonly store?: ResultStore;
  readonly timeoutMs?: number;
  readonly allowPassthrough?: boolean;
}

export interface ExecuteOutcome {
  readonly result?: ManaResult;
  readonly exitCode: number | null;
  readonly passthrough: boolean;
}

/**
 * Shared orchestration path used by the CLI and MCP adapters.
 * It deliberately keeps business logic out of the transport layers.
 */
export async function executeManaCommand(command: ParsedCommand, options: ExecuteOptions): Promise<ExecuteOutcome> {
  const store = options.store ?? new ResultStore();
  const securityClass = classifyCommand(command);

  const nativeMinimal=options.source==="cli"&&process.env.MANA_CONTEXT_MODE==="minimal"&&securityClass==="NORMAL"&&commandRoute(command).mode==="native";
  if ((securityClass === "INTERACTIVE" || securityClass === "STREAMING") && options.allowPassthrough) {
    const execution = await runPassthroughCommand(command, {
      sessionId: options.sessionId,
      source: options.source,
      store,
    });
    return { exitCode: execution.exitCode, passthrough: true };
  }

  let prepared = command;
  if (isMaven(prepared)) prepared = prepareMaven(prepared);

  const reports=isMaven(prepared)?await (await import("../../reducers/maven/reports.js")).reportFiles(prepared.cwd):undefined;
  const execution = await timed("capture",()=>runCommand(prepared, {
    sessionId: options.sessionId,
    source: options.source,
    preserveEnvironment:nativeMinimal,
    timeoutMs: options.timeoutMs ?? 30 * 60 * 1000,
    store,
  }));

  try{
    const result=await reduceExecution(execution,store,reports);
    return {result,exitCode:execution.exitCode,passthrough:false};
  }catch(error){
    if(storageDenied(error))throw new UnpublishedExecution(execution,error);
    throw error;
  }
}

/** Reduce completed redacted evidence without launching a process. */
export async function reduceExecution(execution:CommandExecution, store:ResultStore,reports?:Awaited<ReturnType<typeof import("../../reducers/maven/reports.js").reportFiles>>) {
  const prepared=execution;
  const reducerStarted = performance.now();
  const start=performance.now(),route=commandRoute(prepared);
  recordTime("classify",performance.now()-start);
  const tool=route.recognized?route.family:undefined;
  const baseReduced = isMaven(prepared)
    ? await (await import("../../reducers/maven/reducer.js")).reduceMaven(execution,reports)
    : isLiquibase(prepared) ? await reduceLiquibase(execution)
    : tool ? await reduceDeveloperTool(execution, tool,route) : await reduceGeneric(execution);
  recordTime("reduce",performance.now()-reducerStarted);
  const reduced: ManaResult = {
    ...baseReduced,
    observationVersion: 2,
    processStatus: execution.timedOut ? "timed_out" : execution.signal ? "signaled" : execution.exitCode !== null ? "exited" : "unknown",
    exitCode: execution.exitCode,
    timedOut: execution.timedOut,
    reducerMs: Math.round((performance.now() - reducerStarted) * 10) / 10,
  };
  return finalizeResult(reduced, store, undefined, execution);
}
