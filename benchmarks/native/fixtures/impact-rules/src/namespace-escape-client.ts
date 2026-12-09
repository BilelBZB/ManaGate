import * as escaped from "./namespace-escape.js";
const alias = escaped;
export const fromAlias = alias.r6NsOpaque;
export const direct = escaped.r6NsOpaque;
export function typed(x: typeof escaped) { return x.r6NsOpaque; }
