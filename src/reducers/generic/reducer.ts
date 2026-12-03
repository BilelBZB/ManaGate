import type { CommandExecution, ManaResult, ResultStatus } from "../../domain/types.js";
import { countTokens } from "../../core/metrics/tokenizer.js";
import { readExecutionOutput } from "../../core/process/runner.js";

function statusOf(execution: CommandExecution): ResultStatus {
  if (execution.timedOut) return "UNKNOWN";
  if (execution.exitCode === 0) return "PASS";
  if (execution.exitCode === null) return "UNKNOWN";
  return "FAIL";
}

function normalizeLines(raw: string): string[] {
  const stripped = raw.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
  return stripped.replace(/\r(?!\n)/g, "\n").split(/\r?\n/);
}

function dedupeExact(lines: readonly string[]): string[] {
  const output: string[] = [];
  let previous: string | undefined;
  let count = 0;

  const flush = (): void => {
    if (previous === undefined) return;
    output.push(count > 1 ? `${previous} ×${count}` : previous);
  };

  for (const line of lines) {
    if (line === previous) {
      count += 1;
      continue;
    }
    flush();
    previous = line;
    count = 1;
  }
  flush();
  return output;
}

/**
 * Conservative generic reducer used only when no structured adapter exists.
 * Small outputs are returned nearly verbatim. Large outputs retain diagnostics,
 * a short head/tail context and an explicit retrieval handle.
 */
export async function reduceGeneric(execution: CommandExecution): Promise<ManaResult> {
  const { stdout, stderr } = await readExecutionOutput(execution);
  const raw = stderr ? `${stdout}${stdout && !stdout.endsWith("\n") ? "\n" : ""}${stderr}` : stdout;
  const rawTokens = await countTokens(raw);
  const status = statusOf(execution);
  const normalized = dedupeExact(normalizeLines(raw));

  let body: string;
  let lossy = false;
  if (rawTokens < 2_000) {
    body = normalized.join("\n").trimEnd();
  } else {
    lossy = true;
    const diagnostics = normalized.filter((line) => /\b(?:ERROR|ERREUR|FATAL|FAIL(?:ED|URE)?|ÉCHEC|ECHEC|Exception|WARN(?:ING)?|AVERTISSEMENT)\b/i.test(line));
    const selected: string[] = [];
    selected.push(...normalized.slice(0, 20));
    const seen=new Set(selected);
    for (const line of diagnostics) {
      if (!seen.has(line)) { selected.push(line); seen.add(line); }
    }
    for (const line of normalized.slice(-20)) {
      if (!selected.includes(line)) selected.push(line);
    }
    body = selected.join("\n").trimEnd();
  }

  const prefix = [
    "[MANA]",
    `status=${status}`,
    execution.timedOut ? "timed_out=true" : "",
  ].filter(Boolean).join("\n");
  const candidate = `${prefix}${body ? `\n${body}` : ""}\nresult=${execution.id}`;
  const candidateTokens = await countTokens(candidate);

  // On small outputs, reduction that saves less than 60% is not worth the extra abstraction.
  const text = rawTokens < 2_000 && candidateTokens >= rawTokens * 0.4
    ? `${prefix}${raw ? `\n${raw.trimEnd()}` : ""}\nresult=${execution.id}`
    : candidate;

  return {
    resultId: execution.id,
    sessionId: execution.sessionId,
    kind: "GENERIC",
    status,
    text,
    rawTokenEstimate: rawTokens,
    returnedTokenEstimate: await countTokens(text),
    lossy,
    retrievable: true,
  };
}
