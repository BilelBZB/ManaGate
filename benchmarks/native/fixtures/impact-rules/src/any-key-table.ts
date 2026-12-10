export const r7Profiles = { "r7-one": { r7Pattern: "^a", r7Max: 1 }, "r7-two": { r7Pattern: "^b", r7Max: 2 } };
export const r7Routes: Record<string, readonly (keyof typeof r7Profiles)[]> = { "r7-one": ["r7-one"] };
export interface R7Input { r7Pattern: string }
export function r7ReadInput(i: R7Input) { return i.r7Pattern; }
export function r7Route(cmd: string) { for (const name of r7Routes[cmd]!) return r7Profiles[name].r7Pattern; return ""; }
export function r7AnyKey(k: any) { return r7Profiles[k].r7Max; }
declare const r7Key: string;
export const r7Indexed = { [r7Key]: { r7IndexedValue: 1 } };
export function r7ReadIndexed(k: any) { return r7Indexed[k].r7IndexedValue; }
export const r7Frozen = { r7FrozenKey: 1, "r7-frozen-quoted": { r7FrozenInner: 2 } } as const;
export const r7FrozenRead = r7Frozen.r7FrozenKey + r7Frozen["r7-frozen-quoted"].r7FrozenInner;
export function r7FrozenAny(k: any) { return r7Frozen[k].r7FrozenInner; }
