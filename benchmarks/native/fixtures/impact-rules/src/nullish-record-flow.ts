export interface R7Slot { r7SlotCount: number; r7SlotName: string }
const r7Slots: { [key: string]: R7Slot } = {};
export const r7SlotsAlias = r7Slots;
export function r7SlotInit(key: string, n: number) { return (r7Slots[key] ??= {r7SlotCount: n, r7SlotName: String(n), r7SlotExtra: 1}).r7SlotCount; }
export interface R7Partial { r7PartialCount: number; r7PartialName: string }
const r7Partials: { [key: string]: R7Partial } = {};
export function r7PartialInit(key: string) { return (r7Partials[key] ??= {r7PartialCount: 0} as R7Partial).r7PartialCount; }
export interface R7Narrowed { r7NarrowedCount: number }
const r7Narrows: { [key: string]: R7Narrowed } = {};
export function r7NarrowedInit(key: string) { if (r7Narrows[key]) return 0; return (r7Narrows[key] ??= {r7NarrowedCount: 1}).r7NarrowedCount; }
