export class Known { narrowValue = 1; }
export class Other { narrowValue = 2; }
export function viaInstance(x: unknown, other: Other) {
  if (x instanceof Known) return x.narrowValue + other.narrowValue;
  return 0;
}
export interface Shape { guardValue: number }
export interface Different { guardValue: string }
function isShape(v: unknown): v is Shape { return true; }
export function viaGuard(x: unknown, other: Different) {
  if (isShape(x)) return x.guardValue + other.guardValue;
  return other.guardValue;
}
export class Mutable { changingValue = 1; }
export class Alternate { changingValue = "b"; }
export function mutated(x: any) {
  if (x instanceof Mutable) { x = new Alternate(); return x.changingValue; }
  return 0;
}
export class IndexedGuard { guardedIndex = 42; }
export function readIndex(x: unknown) {
  if (x instanceof IndexedGuard) { return x["guardedIndex"]; }
  return 0;
}
// Do not carry the true-branch type into the false branch or across another guard.
export class FalseBranch { falseOnlyValue = 1; }
export function outside(x: any) {
  if (x instanceof FalseBranch) return 0;
  return x.falseOnlyValue;
}
export class NestedGuard { nestedOnlyValue = 1; }
export function nested(x: unknown, flag: boolean) {
  if (x instanceof NestedGuard) { if (flag) return x.nestedOnlyValue; }
  return 0;
}
