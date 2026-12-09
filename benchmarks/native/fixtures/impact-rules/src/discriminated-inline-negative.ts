export type R6Unsafe = { r6UnsafeTag: "a"; r6UnsafeText: string } | { r6UnsafeTag: "b"; r6UnsafeText: number };
export function r6UnsafeAlias(value: R6Unsafe) { const alias = value; return alias.r6UnsafeText; }
export function r6UnsafeMutation(value: R6Unsafe) { value = { r6UnsafeTag: "b", r6UnsafeText: 0 }; return value.r6UnsafeText; }
