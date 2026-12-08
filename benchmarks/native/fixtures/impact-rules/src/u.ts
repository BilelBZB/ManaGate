export type Sel = { kind: "full" } | { kind: "raw"; text?: string; ranges: number[] } | { kind: "search"; ranges: number[] };
export interface Other { text: string; kind: string; }
export function rec(a: string, sel?: Sel): void { void a; void sel; }
export function go(o: Other, s: Sel): string {
  rec("x", { kind: "full" });
  rec("y", { kind: "raw", text: "t", ranges: [] });
  if (s.kind === "raw") return s.text ?? "";
  return o.text + o.kind + s.kind;
}
