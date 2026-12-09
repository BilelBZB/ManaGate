type R7Bag = Record<string, unknown>;
const r7IsBag = (v: unknown): v is R7Bag => !!v;
export interface R7Item { r7ItemId: string; r7ItemKids: string[] }
export function r7ReadItem(i: R7Item) { return i.r7ItemId + i.r7ItemKids; }
declare function r7Has(o: unknown, k: string): boolean;
export function r7Scan(data: unknown) {
  if (!r7IsBag(data)) return 0;
  const picked = r7Has(data, "x") ? data.r7ItemKids : data.r7Other;
  for (const [index, item] of data.r7ItemKids.entries()) { if (!r7IsBag(item)) { continue; } if (item.r7ItemId) return index; }
  return picked;
}
declare const r7Ambient: number;
export const r7AmbientRead = r7Ambient;
export function r7Overload(v: string): string;
export function r7Overload(v: string) { return v; }
