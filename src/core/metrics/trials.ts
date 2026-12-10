import { z } from "zod";
const nonnegative = z.number().int().nonnegative();
const trial = z.object({
  task: z.string().min(1),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  gate: z.string().min(1),
  model: z.string().min(1),
  effort: z.string().min(1),
  arm: z.enum(["A", "B", "C", "D", "E", "F", "G"]), // G: Context Mode (docs/r2c/BENCH_AGENT_R3.md)
  repeat: z.number().int().positive(),
  success: z.boolean(),
  regressions: nonnegative,
  criticalLost: nonnegative,
  input: nonnegative,
  cached: nonnegative.nullable(),
  output: nonnegative,
  reasoning: nonnegative.nullable(),
  turns: nonnegative,
  tools: nonnegative,
  retrieval: nonnegative.nullable(),
  wallMs: nonnegative,
  peakContext: nonnegative.nullable(),
  cpuMs: nonnegative.nullable(),
  peakRssBytes: nonnegative.nullable(),
  diskBytes: nonnegative.nullable(),
});
const median = (values: number[]) => {
  const v = [...values].sort((a, b) => a - b),
    mid = Math.floor(v.length / 2);
  return (v[mid]! + v[(v.length - 1) >> 1]!) / 2;
};
/** Compare only matched task, model, effort, acceptance gate, revision and repetition. */
export function summarizeTrials(input: unknown[]) {
  type Trial = z.infer<typeof trial>;
  const accepted=(r:Trial)=>r.success && r.regressions===0 && r.criticalLost===0;
  const perSuccess=(runs:Trial[])=>{const n=runs.filter(accepted).length;return n?runs.reduce((sum,r)=>sum+r.input+r.output,0)/n:null;};
  const groups = new Map<string, Map<string, z.infer<typeof trial>>>();
  for (const item of input) {
    const r = trial.parse(item);
    if ((r.cached ?? 0) > r.input || (r.reasoning ?? 0) > r.output)
      throw Error("Invalid provider token subsets");
    const key = JSON.stringify([r.task, r.revision, r.gate, r.model, r.effort]);
    const rows = groups.get(key) ?? new Map<string,Trial>();
    const id = r.arm + "-" + r.repeat;
    if (rows.has(id)) throw Error("Duplicate trial " + id);
    rows.set(id, r);
    groups.set(key, rows);
  }
  return [...groups].map(([key, rows]) => ({
    group: JSON.parse(key),
    arms: ["A", "B", "C", "D", "E", "F", "G"].map((arm) => {
      const current = [...rows.values()].filter((r) => r.arm === arm);
      const pairs = current.filter((r) => rows.has("A-" + r.repeat));
      const savings = pairs.flatMap((r) => {
        const a = rows.get("A-" + r.repeat)!;
        const total = a.input + a.output;
        return total ? [100 * (1 - (r.input + r.output) / total)] : [];
      });
      const cost=perSuccess(pairs),baseCost=perSuccess(pairs.map(r=>rows.get("A-"+r.repeat)!));
      return {
        arm,
        tokensPerAcceptedTask:pairs.length>=3?cost:null,
        pairedGainPerAcceptedTaskPercent:pairs.length>=3 && baseCost && cost!==null ? 100*(1-cost/baseCost):null,
        runs: current.length,
        pairs: pairs.length,
        successes: current.filter((r) => r.success).length,
        regressions: current.reduce((n, r) => n + r.regressions, 0),
        criticalLost: current.reduce((n, r) => n + r.criticalLost, 0),
        medianPairedTokenSavingPercent:
          savings.length >= 3 ? median(savings) : null,
        medianWallMs: current.length
          ? median(current.map((r) => r.wallMs))
          : null,
        measurements: current,
      };
    }),
  }));
}
