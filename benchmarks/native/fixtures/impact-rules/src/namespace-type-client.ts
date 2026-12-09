import * as typeNs from "./namespace-type-query.js";
type NamespaceShape = typeof typeNs;
export function typedRead(value: NamespaceShape) { return value.r6NsTyped; }
export const directRead = typeNs.r6NsTyped;
