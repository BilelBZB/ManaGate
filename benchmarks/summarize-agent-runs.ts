import { promises as fs } from "node:fs";
import { pathToFileURL } from "node:url";

/** Condition used by the real-agent A/B benchmark. */
export type BenchmarkCondition = "baseline" | "mana";

/** One completed coding-agent run for a closed benchmark task. */
export interface AgentBenchmarkRun {
  readonly task: string;
  readonly condition: BenchmarkCondition;
  readonly success: boolean;
  readonly modelTurns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly wallMs: number;
  readonly retrievalRate?: number;
  readonly coverage?: number;
}

/** Median helper used instead of means because agent runs have large outliers. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export interface ConditionSummary {
  readonly runs: number;
  readonly successes: number;
  readonly successRate: number;
  readonly modelTurnsMedian: number;
  readonly inputTokensMedian: number;
  readonly outputTokensMedian: number;
  readonly wallMsMedian: number;
  readonly retrievalRateMedian?: number;
  readonly coverageMedian?: number;
}

export interface TaskSummary {
  readonly task: string;
  readonly baseline: ConditionSummary;
  readonly mana: ConditionSummary;
}

function summarizeCondition(runs: readonly AgentBenchmarkRun[]): ConditionSummary {
  const retrieval = runs.flatMap((run) => run.retrievalRate === undefined ? [] : [run.retrievalRate]);
  const coverage = runs.flatMap((run) => run.coverage === undefined ? [] : [run.coverage]);
  const successes = runs.filter((run) => run.success).length;
  return {
    runs: runs.length,
    successes,
    successRate: runs.length > 0 ? Number(((successes / runs.length) * 100).toFixed(1)) : 0,
    modelTurnsMedian: median(runs.map((run) => run.modelTurns)),
    inputTokensMedian: median(runs.map((run) => run.inputTokens)),
    outputTokensMedian: median(runs.map((run) => run.outputTokens)),
    wallMsMedian: median(runs.map((run) => run.wallMs)),
    retrievalRateMedian: retrieval.length > 0 ? median(retrieval) : undefined,
    coverageMedian: coverage.length > 0 ? median(coverage) : undefined,
  };
}

/**
 * Summarizes closed-task A/B runs and enforces the minimum repetition count.
 * At least three repetitions per task/condition are required before comparison.
 */
export function summarizeRuns(runs: readonly AgentBenchmarkRun[], minRepeats = 3): TaskSummary[] {
  const tasks = [...new Set(runs.map((run) => run.task))].sort();
  return tasks.map((task) => {
    const baselineRuns = runs.filter((run) => run.task === task && run.condition === "baseline");
    const manaRuns = runs.filter((run) => run.task === task && run.condition === "mana");
    if (baselineRuns.length < minRepeats || manaRuns.length < minRepeats) {
      throw new Error(
        `Task ${task} requires >=${minRepeats} runs per condition (baseline=${baselineRuns.length}, mana=${manaRuns.length}).`,
      );
    }
    return {
      task,
      baseline: summarizeCondition(baselineRuns),
      mana: summarizeCondition(manaRuns),
    };
  });
}

function parseRun(value: unknown, lineNumber: number): AgentBenchmarkRun {
  if (!value || typeof value !== "object") throw new Error(`Invalid benchmark row at line ${lineNumber}.`);
  const row = value as Record<string, unknown>;
  const condition = row.condition;
  if (condition !== "baseline" && condition !== "mana") {
    throw new Error(`Invalid condition at line ${lineNumber}: ${String(condition)}`);
  }
  const requiredNumbers = ["modelTurns", "inputTokens", "outputTokens", "wallMs"] as const;
  for (const field of requiredNumbers) {
    if (typeof row[field] !== "number" || !Number.isFinite(row[field]) || row[field] < 0) {
      throw new Error(`Invalid ${field} at line ${lineNumber}.`);
    }
  }
  if (typeof row.task !== "string" || !row.task.trim()) throw new Error(`Invalid task at line ${lineNumber}.`);
  if (typeof row.success !== "boolean") throw new Error(`Invalid success at line ${lineNumber}.`);

  return {
    task: row.task,
    condition,
    success: row.success,
    modelTurns: row.modelTurns as number,
    inputTokens: row.inputTokens as number,
    outputTokens: row.outputTokens as number,
    wallMs: row.wallMs as number,
    retrievalRate: typeof row.retrievalRate === "number" ? row.retrievalRate : undefined,
    coverage: typeof row.coverage === "number" ? row.coverage : undefined,
  };
}

/** Reads newline-delimited benchmark records. */
export async function readRuns(file: string): Promise<AgentBenchmarkRun[]> {
  const lines = (await fs.readFile(file, "utf8")).split(/\r?\n/).filter(Boolean);
  return lines.map((line, index) => parseRun(JSON.parse(line) as unknown, index + 1));
}

function deltaPercent(baseline: number, mana: number): string {
  if (baseline === 0) return "n/a";
  return `${(((mana - baseline) / baseline) * 100).toFixed(1)}%`;
}

function render(summary: TaskSummary): string {
  const b = summary.baseline;
  const m = summary.mana;
  return [
    `[TASK ${summary.task}]`,
    `success baseline=${b.successRate}% mana=${m.successRate}%`,
    `turns median baseline=${b.modelTurnsMedian} mana=${m.modelTurnsMedian} delta=${deltaPercent(b.modelTurnsMedian, m.modelTurnsMedian)}`,
    `input_tokens median baseline=${b.inputTokensMedian} mana=${m.inputTokensMedian} delta=${deltaPercent(b.inputTokensMedian, m.inputTokensMedian)}`,
    `output_tokens median baseline=${b.outputTokensMedian} mana=${m.outputTokensMedian} delta=${deltaPercent(b.outputTokensMedian, m.outputTokensMedian)}`,
    `wall_ms median baseline=${b.wallMsMedian} mana=${m.wallMsMedian} delta=${deltaPercent(b.wallMsMedian, m.wallMsMedian)}`,
    m.coverageMedian === undefined ? "coverage=n/a" : `coverage median=${m.coverageMedian}%`,
    m.retrievalRateMedian === undefined ? "retrieval_rate=n/a" : `retrieval_rate median=${m.retrievalRateMedian}%`,
  ].join("\n");
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: npm run bench:agent -- <runs.jsonl>");
    process.exitCode = 2;
    return;
  }
  const summaries = summarizeRuns(await readRuns(file));
  console.log(summaries.map(render).join("\n\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
