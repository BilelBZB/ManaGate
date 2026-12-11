export class Ledger { amountCheck = 1; labelCheck = "a"; }
function assertTextAmount(v: unknown): asserts v is { amountCheck: string; labelCheck: string } {}
export function statementForm(x: unknown) {
  if (x instanceof Ledger) { assertTextAmount(x); return x.amountCheck; }
  return 0;
}
export function sequenceForm(y: any) {
  if (y instanceof Ledger) { return (assertTextAmount(y), y.amountCheck); }
  return 0;
}
export class Same { sameKind = 1; }
function assertSameKind(v: unknown): asserts v is { sameKind: number } {}
export function sameKind(x: unknown) {
  if (x instanceof Same) { assertSameKind(x); return x.sameKind; }
  return 0;
}
export class Frozen { readonly frozenKind = 1; }
function assertFrozen(v: unknown): asserts v is { frozenKind: string } {}
export function frozen(x: unknown) {
  if (x instanceof Frozen) { assertFrozen(x); return x.frozenKind; }
  return 0;
}
export class Early { earlyKind = 1; }
function assertEarly(v: unknown): asserts v is { earlyKind: string } {}
export function early(x: unknown) {
  assertEarly(x);
  if (x instanceof Early) { return x.earlyKind; }
  return 0;
}
export class Branchy { branchKind = 1; }
function assertBranch(v: unknown): asserts v is { branchKind: string } {}
export function branchy(x: unknown, c: boolean) {
  if (x instanceof Branchy) { return c ? (assertBranch(x), x.branchKind) : 0; }
  return 0;
}
export class Closure { closureKind = 1; }
function assertClosure(v: unknown): asserts v is { closureKind: string } {}
export function closure(x: unknown) {
  if (x instanceof Closure) { return (() => { assertClosure(x); return x.closureKind; })(); }
  return 0;
}
export class Twice { twiceKind = 1; }
function assertTwiceA(v: unknown): asserts v is { twiceKind: string } {}
function assertTwiceB(v: unknown): asserts v is { twiceKind: boolean } {}
export function twice(x: unknown) {
  if (x instanceof Twice) { assertTwiceA(x); assertTwiceB(x); return x.twiceKind; }
  return 0;
}
export class Generic { genericKind = 1; }
function assertGeneric<T>(v: unknown): asserts v is { genericKind: string } {}
export function generic(x: unknown) {
  if (x instanceof Generic) { assertGeneric<number>(x); return x.genericKind; }
  return 0;
}
