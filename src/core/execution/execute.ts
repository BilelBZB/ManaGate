import type { ExecutionSource, ManaResult, ParsedCommand } from "../../domain/types.js";
import { classifyCommand } from "../security/classifier.js";
import { runCommand, runPassthroughCommand } from "../process/runner.js";
import { ResultStore } from "../storage/store.js";
import { isMaven, prepareMaven } from "../../strategies/maven.js";
import { reduceGeneric } from "../../reducers/generic/reducer.js";
import { isLiquibase, reduceLiquibase } from "../../reducers/liquibase/reducer.js";
import { finalizeResult } from "../result/finalize.js";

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

  const execution = await runCommand(prepared, {
    sessionId: options.sessionId,
    source: options.source,
    timeoutMs: options.timeoutMs ?? 30 * 60 * 1000,
    store,
  });

  const reducerStarted = performance.now();
  const baseReduced = isMaven(prepared)
    ? await (await import("../../reducers/maven/reducer.js")).reduceMaven(execution)
    : isLiquibase(prepared) ? await reduceLiquibase(execution) : await reduceGeneric(execution);
  const reduced = {
    ...baseReduced,
    reducerMs: Math.round((performance.now() - reducerStarted) * 10) / 10,
  };
  const result = await finalizeResult(reduced, store);
  return { result, exitCode: execution.exitCode, passthrough: false };
}
