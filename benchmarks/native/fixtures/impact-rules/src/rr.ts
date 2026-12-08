export interface D { changes: { title: string }; }
export interface Z { title: string; at: number; }
export function f(z: Z, ...args: Z[]): string {
  const c: D["changes"] = { title: "x" };
  const [first, ...rest] = [z];
  return c.title + z.title + args.length + rest.length + first.at;
}
