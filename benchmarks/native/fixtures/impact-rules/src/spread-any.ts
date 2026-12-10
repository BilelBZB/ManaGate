interface R6SaExec { r6SaSource: string; r6SaCode: number }
declare const r6SaBase: R6SaExec;
// `Partial` is a library type, unresolved under noLib: `any`, and so is the spread result.
declare const r6SaLoose: Partial<R6SaExec>;
export const r6SaRun = { ...r6SaBase, ...r6SaLoose };
export const r6SaRead = r6SaRun.r6SaSource;
export const r6SaDirect = r6SaBase.r6SaSource + r6SaBase.r6SaCode;
interface R6SaOptions { r6SaFold?: (fold: { r6SaBlock: number; r6SaMarker: string }) => void }
declare function r6SaDedup(options: R6SaOptions): void;
r6SaDedup({ r6SaFold: ({ r6SaBlock, r6SaMarker }) => { void r6SaBlock; void r6SaMarker; } });
r6SaDedup({ r6SaFold({ r6SaBlock }) { void r6SaBlock; } });
// Any index of `any` is `any`.
type R6SaParams = Parameters<typeof r6SaDedup>[0];
export function r6SaMeter(o: R6SaParams) { return o.r6SaFold; }
