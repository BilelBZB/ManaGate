export interface W { name: string; count: number; }
export function f(w: W, a: any, m: { [k: string]: number }): string {
  w["count"] = 2;
  w["count"]++;
  return w["name"] + w.name + a["name"] + m["name"];
}
