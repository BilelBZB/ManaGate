import type { CommandExecution, ManaResult, ResultStatus, ParsedCommand } from "../../domain/types.js";
import { countTokens } from "../../core/metrics/tokenizer.js";
import { readExecutionOutput } from "../../core/process/runner.js";
import { compactLiquibase } from "./compact.js";

/** Match only the standalone CLI, never guess Maven plugin or arbitrary logs. */
export function isLiquibase(command: ParsedCommand): boolean {
  const executable = command.executable.split(/[\\/]/).at(-1)?.toLowerCase();
  return executable === "liquibase" || executable === "liquibase.bat" || executable === "liquibase.cmd" || executable === "liquibase.exe";
}

/** Reports the process exit independently from the content of Liquibase messages. */
export async function reduceLiquibase(execution: CommandExecution,qualificationBinary?:string): Promise<ManaResult> {
  const { stdout, stderr } = await readExecutionOutput(execution);
  const status: ResultStatus = execution.timedOut || execution.exitCode === null ? "UNKNOWN"
    : execution.exitCode !== 0 ? "FAIL" : stdout.trim() || stderr.trim() ? "PASS" : "UNKNOWN";
  if(qualificationBinary || (process.env.MANA_RENDERER??process.env.MANA_MAVEN_RENDERER)==="native"){
    const {renderObservation}=await import("../native-render.js");
    const result=await renderObservation("liquibase-render",JSON.stringify({stdout,stderr,id:execution.id,exit:execution.exitCode,timedOut:execution.timedOut}),qualificationBinary,execution.source==="mcp").catch(error=>{if(qualificationBinary)throw error;return null;});
    if(result && result.status===status && typeof result.text==="string" && result.text.endsWith("result="+execution.id) && Number.isSafeInteger(result.rawTokens) && Number.isSafeInteger(result.sentTokens))return {resultId:execution.id,sessionId:execution.sessionId,kind:"LIQUIBASE",status,text:result.text,rawTokenEstimate:result.rawTokens,returnedTokenEstimate:result.sentTokens,lossy:result.lossy===true,retrievable:true};
    if(qualificationBinary)throw Error("Invalid native Liquibase observation");
  }
  const compact = compactLiquibase(stdout, stderr, status !== "PASS");
  const body = compact.retained.map(({line, text}) => `stdout:${line}: ${text}`).join("\n");
  const candidate = [`[MANA LIQUIBASE] status=${status} exit_code=${execution.exitCode ?? "unknown"}`,
    `omitted_stdout_lines=${compact.omitted} timed_out=${execution.timedOut}`,
    body, compact.stderr ? `stderr (complete):\n${compact.stderr}` : "", `result=${execution.id}`].filter(Boolean).join("\n");
  const rawText = [`[MANA LIQUIBASE] status=${status} exit_code=${execution.exitCode ?? "unknown"}`,
    `omitted_stdout_lines=0 timed_out=${execution.timedOut}`,
    stdout, stderr ? `stderr (complete):\n${stderr}` : "", `result=${execution.id}`].filter(Boolean).join("\n");
  const candidateTokens = await countTokens(candidate);
  const rawFramedTokens = await countTokens(rawText);
  const useReduced = compact.omitted > 0 && candidateTokens < rawFramedTokens;
  const text = useReduced ? candidate : rawText;
  return { resultId: execution.id, sessionId: execution.sessionId, kind: "LIQUIBASE", status, text,
    rawTokenEstimate: await countTokens(`${stdout}\n${stderr}`), returnedTokenEstimate: useReduced ? candidateTokens : rawFramedTokens,
    lossy: useReduced, retrievable: true };
}
