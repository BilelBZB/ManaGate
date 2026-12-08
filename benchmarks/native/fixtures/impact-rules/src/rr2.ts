import type { Z } from "./rr.js";
export function g(z: Z, y: Z, t: [Z, Z]): number {
  const [a, b, c] = [z, y];
  const [d, ...e] = t;
  const [h] = [...[z]];
  return a.at + b.at + (c as any) + d.at + e[0].at + h.at;
}
