export interface R7Left { r7TupleLeft: number }
export interface R7Right { r7TupleRight: string }
export function r7AtNumber(t: [R7Left, R7Right], i: number) { return t[i].r7TupleLeft; }
export function r7AtZero(t: [R7Left, R7Right]) { return t[0].r7TupleLeft + t[1].r7TupleRight.length; }
export function r7AtLiteral(t: [R7Left, R7Right], j: 0 | 1) { return t[j].r7TupleRight; }
