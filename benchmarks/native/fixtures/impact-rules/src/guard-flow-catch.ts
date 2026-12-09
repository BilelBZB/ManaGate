import { R7Failure } from "./guard-flow-error.js";
export class R7Other { r7OtherOnly = 2; r7LoopOnly = 3; }
const r7Local = (v: unknown): v is R7Other => true;
export function r7Catch(run: () => void, quiet: boolean) {
  try { run(); } catch (error) {
    if (quiet && error instanceof R7Other) return 0;
    if (error instanceof R7Failure) { const d = error.r7Cause; return d; }
    return error.r7OtherOnly;
  }
}
export function r7LoopRead(items: R7Other[]) { for (const item of items) { if (r7Local(item)) return item.r7LoopOnly; } return 0; }
export function r7Either(x: any) { if (x instanceof R7Other || x instanceof R7Failure) return x.r7OtherOnly; return 0; }
