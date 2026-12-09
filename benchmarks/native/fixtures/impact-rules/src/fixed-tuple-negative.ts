export interface R6TupleDynamicLeft { r6TupleDynamic: number }
export interface R6TupleDynamicRight { r6TupleDynamic: string }
export function dynamic(t: [R6TupleDynamicLeft, R6TupleDynamicRight], index: number) { return t[index].r6TupleDynamic; }
export interface R6TupleOptional { r6TupleOptional: number }
export function optional(t: [R6TupleOptional?]) { const [first] = t; return first?.r6TupleOptional; }
export interface R6TupleVariadic { r6TupleVariadic: number }
export function variadic(t: [number, ...R6TupleVariadic[]]) { const [first, ...rest] = t; return rest[0]?.r6TupleVariadic + first; }
