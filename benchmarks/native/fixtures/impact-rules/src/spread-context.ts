interface R6SpreadEnv { r6SpreadPath: string }
export interface R6SpreadTarget { r6SpreadEnv?: R6SpreadEnv; r6SpreadName: string }
export function r6Spread(flag: boolean): R6SpreadTarget {
  return { r6SpreadName: "n", ...(flag ? { r6SpreadEnv: { r6SpreadPath: "p" } } : {}) };
}
export const r6SpreadRead = (t: R6SpreadTarget) => t.r6SpreadEnv?.r6SpreadPath;
export const r6SpreadAny: any = {};
r6SpreadAny.slot = { ...(r6SpreadAny.on ? { r6SpreadLoose: { r6SpreadDeep: 1 } } : {}) };
// An array spread is not modelled: its element keys stay refused.
interface R6SpreadItem { r6SpreadItemPath: string }
export const r6SpreadArray: R6SpreadItem[] = [...[{ r6SpreadItemPath: "q" }]];
