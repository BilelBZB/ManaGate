import { R6Calc as C, R6Other } from './enum-calc.js';
export const reads = C.r6First + C.r6Next + R6Other.r6First;
export type Selected = C.r6Next;
