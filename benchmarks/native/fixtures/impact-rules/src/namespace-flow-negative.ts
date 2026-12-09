import * as r7NsBad from "./namespace-flow-bad.js";
let r7NsMutable = r7NsBad;
export function r7Swap() { r7NsMutable = r7NsBad; }
export const r7Through = r7NsMutable.r7NsBadValue;
export function r7Escaping(v: typeof r7NsBad) { return [v][0].r7NsBadValue; }
