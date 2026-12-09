export class R7FlowA { r7FlowA = 1; r7FlowShared = 1; }
export class R7FlowB { r7FlowB = 1; r7FlowShared = "b"; }
export class R7FlowC { r7FlowOnlyC = 1; }
function r7Use(v: any): void {}
export function r7EarlyNegated(x: any) { if (!(x instanceof R7FlowA)) return 0; return x.r7FlowA; }
export function r7Logical(x: unknown) { return x instanceof R7FlowA && x.r7FlowA; }
export function r7Conditional(x: any) { return x instanceof R7FlowA ? x.r7FlowA : x.r7FlowB; }
export function r7Else(x: any) { if (x instanceof R7FlowC) { return 0; } else { return x.r7FlowOnlyC; } }
export function r7Sequence(x: any) { if (x instanceof R7FlowA) return 0; if (x instanceof R7FlowB) return x.r7FlowB; return 1; }
export function r7AliasReset(x: any) { let a = x; if (a instanceof R7FlowC) { a = new R7FlowB(); return a.r7FlowOnlyC; } return 0; }
export function r7CallInside(x: any) { if (x instanceof R7FlowA) { r7Use(x); return x.r7FlowShared; } return 0; }
export function r7ConstAlias(x: any) { const ok = x instanceof R7FlowB; if (ok) return x.r7FlowShared; return 0; }
export function r7Loop(x: any) { for (;;) { if (x instanceof R7FlowB) return x.r7FlowShared; } }
export function r7Closure(x: any) { if (x instanceof R7FlowB) { const f = () => x.r7FlowShared; return f; } return 0; }
export function r7Nested(x: any) { if (x instanceof R7FlowA) { if (x instanceof R7FlowB) return x.r7FlowShared; } return 0; }
export function r7TypeOf(x: any) { if (typeof x === "object") return x.r7FlowShared; return 0; }
export class R7FlowHolder {
  slot: any;
  read() { if (this.slot instanceof R7FlowA) { const f = () => this.slot.r7FlowShared; return f; } return 0; }
}
