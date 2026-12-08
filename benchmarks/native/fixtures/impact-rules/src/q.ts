export interface S { calls: number; }
const stages: Record<string, { calls: number; ms: number }> = {};
const local: { [k: string]: S } = {};
export function rec(stage: string, s: S): number {
  const entry = stages[stage] ??= { calls: 0, ms: 0 };
  entry.calls++;
  let x: S | undefined;
  const y = x ??= s;
  return y.calls + s.calls + (local[stage] ??= { calls: 1 }).calls;
}
