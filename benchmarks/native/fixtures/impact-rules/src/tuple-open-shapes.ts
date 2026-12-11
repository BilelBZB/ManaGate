export interface R8Head { r8Head: number }
export interface R8Opt { r8Opt: string }
export interface R8Item { r8Item: boolean }
export interface R8Frozen { r8Frozen: number }
export interface R8Lone { r8Lone: number }
export interface R8Dyn { r8Dyn: number }
export interface R8Late { r8Late: string }
export function r8Optional(t: [R8Head, R8Opt?]) { const [head, opt] = t; return head.r8Head + (t[1]?.r8Opt ?? "") + (opt?.r8Opt ?? ""); }
export function r8Variadic(t: [R8Head, ...R8Item[]]) { return t[0].r8Head + Number(t[2].r8Item); }
export function r8Readonly(t: readonly [R8Frozen, R8Head]) { return t[0].r8Frozen + t[1].r8Head; }
export function r8OptionalLength(t: [R8Head, R8Opt?]) { return t.length; }
export function r8ReadonlyLength(t: readonly [R8Frozen]) { return t.length; }
export function r8VariadicLength(t: [R8Head, ...R8Item[]]) { return t.length; }
export function r8OnlyRest(t: [...R8Lone[]]) { return t[0].r8Lone; }
export function r8Named(t: [head: R8Head, item?: R8Item]) { return t[1]?.r8Item; }
export function r8Dynamic(t: [R8Head, ...R8Dyn[]], i: number) { return t[i].r8Dyn; }
export function r8EarlyRest(t: [R8Head, R8Late?]) { const [...all] = t; return all[1]?.r8Late; }
export function r8FixedLength(t: [R8Head, R8Frozen]) { const [first, ...others] = t; return t.length + others.length + first.r8Head; }
