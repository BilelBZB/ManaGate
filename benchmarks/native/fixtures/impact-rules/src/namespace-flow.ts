import * as r7Ns from "./namespace-flow-export.js";
const r7NsAlias = r7Ns;
const r7NsAgain = r7NsAlias;
export const r7FromAlias = r7NsAgain.r7NsValue;
type R7NsShape = typeof r7Ns;
export function r7FromShape(v: R7NsShape) { return v.r7NsValue + v.r7NsOther; }
export function r7FromQuery(w: typeof r7Ns) { return w.r7NsOther; }
