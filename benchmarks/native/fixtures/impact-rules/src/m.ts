export interface P { payload: string; }
export function h(p: P): string {
  const t = [{ type: "a", payload: { cwd: 1 } }, { type: "b", payload: 2 }].map(e => JSON.stringify(e)).join("\n");
  const one = ({ payload: 3 }).payload;
  return t + one + p.payload;
}
