import assert from "node:assert/strict";
import test from "node:test";
import { median, summarizeRuns, type AgentBenchmarkRun } from "../benchmarks/summarize-agent-runs.js";

test("median handles odd and even samples", () => {
  assert.equal(median([7, 1, 3]), 3);
  assert.equal(median([1, 9, 3, 5]), 4);
});

test("agent benchmark compares task conditions using medians", () => {
  const runs: AgentBenchmarkRun[] = [];
  for (const value of [10, 11, 30]) {
    runs.push({ task: "T1", condition: "baseline", success: true, modelTurns: value, inputTokens: value * 100, outputTokens: 100, wallMs: value * 1_000 });
  }
  for (const value of [8, 9, 25]) {
    runs.push({ task: "T1", condition: "mana", success: true, modelTurns: value, inputTokens: value * 80, outputTokens: 80, wallMs: value * 900, retrievalRate: 10, coverage: 95 });
  }

  const [summary] = summarizeRuns(runs);
  assert.equal(summary?.baseline.modelTurnsMedian, 11);
  assert.equal(summary?.mana.modelTurnsMedian, 9);
  assert.equal(summary?.mana.coverageMedian, 95);
  assert.equal(summary?.mana.retrievalRateMedian, 10);
});

test("agent benchmark refuses under-repeated task conditions", () => {
  const runs: AgentBenchmarkRun[] = [
    { task: "T1", condition: "baseline", success: true, modelTurns: 1, inputTokens: 1, outputTokens: 1, wallMs: 1 },
    { task: "T1", condition: "mana", success: true, modelTurns: 1, inputTokens: 1, outputTokens: 1, wallMs: 1 },
  ];
  assert.throws(() => summarizeRuns(runs), /requires >=3 runs per condition/);
});
