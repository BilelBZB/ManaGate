export const r7Profiles = { "r7-one": { r7Pattern: "^a", r7Max: 1 }, "r7-two": { r7Pattern: "^b", r7Max: 2 } };
export const r7Routes: Record<string, readonly (keyof typeof r7Profiles)[]> = { "r7-one": ["r7-one"] };
export interface R7Input { r7Pattern: string }
export function r7ReadInput(i: R7Input) { return i.r7Pattern; }
export function r7Route(cmd: string) { for (const name of r7Routes[cmd]!) return r7Profiles[name].r7Pattern; return ""; }
export function r7AnyKey(k: any) { return r7Profiles[k].r7Max; }
declare const r7Key: string;
export const r7Indexed = { [r7Key]: { r7IndexedValue: 1 } };
export function r7ReadIndexed(k: any) { return r7Indexed[k].r7IndexedValue; }
