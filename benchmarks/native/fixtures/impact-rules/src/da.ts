export interface R { executable: string; args: string[]; nested: { inner: number }; }
export class Store { create(): number { return 1; } }
export type Made = ReturnType<Store["create"]>;
export function f(r: R): string {
  let executable = "", args: string[] = [], inner = 0, other = "";
  ({ executable, args } = r);
  ({ executable: other, nested: { inner } } = r);
  return executable + args.length + inner + other + r.executable + r.nested.inner;
}
export function g(s: Store): number { return s.create(); }
