export enum R6Calc { r6First = 1, r6Next = r6First + 1, r6Shift = (r6Next << 2) | r6First }
export enum R6Other { r6First = 2, r6Next = r6First * 2 }
export const a = R6Calc.r6First + R6Calc.r6Next + R6Calc.r6Shift;
export const b = R6Other.r6First + R6Other.r6Next;
const r6First = 3;
export const c = r6First;
export type Member = R6Calc.r6First;
export interface Unrelated { r6First: string }
export function readOther(o: Unrelated) { return o.r6First; }
// Arbitrary computed initializers remain unsupported; they are not assumed to be constants.
function external(): number { return 1; }
export enum Dynamic { r6Dynamic = external() }
export const dynamic = Dynamic.r6Dynamic;
