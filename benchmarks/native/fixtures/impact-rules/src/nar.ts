export class C { m: string = ""; }
export interface G { m: string; }
export function isG(x: unknown): x is G { return true; }
export function f(a: any, b: any, c: any, d: any): string {
  let out = "";
  if (a instanceof C) out += a.m;
  if (isG(b)) out += b.m;
  const e = c;
  if (e instanceof C) out += e.m;
  return out + d.m + c.m;
}
export class K { v: any; g(): string { if (this.v instanceof C) return this.v.m; return ""; } }
