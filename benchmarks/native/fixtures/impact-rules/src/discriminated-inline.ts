export type R6Inline = { r6InlineTag: "a"; r6InlineShared: number; r6InlineOnly?: string } | { r6InlineTag: "b"; r6InlineShared: string; r6InlineRanges: number[] } | { r6InlineTag: "c"; r6InlineShared: boolean; r6InlineRanges: number[] };
function r6InlineAccept(prefix: string, value: R6Inline) { void prefix; void value; }
export function r6InlineRead(value: R6Inline) {
  r6InlineAccept("a", { r6InlineTag: "a", r6InlineShared: 1, r6InlineOnly: "hello" });
  r6InlineAccept("b", { r6InlineTag: "b", r6InlineShared: "yes", r6InlineRanges: [] });
  r6InlineAccept("c", { r6InlineTag: "c", r6InlineShared: true, r6InlineRanges: [] });
  if (value.r6InlineTag === "a") return value.r6InlineOnly;
  return value.r6InlineShared;
}
export function r6InlineReadGuard(value: R6Inline) {
  if (value.r6InlineTag === "a") return value.r6InlineShared;
  return value.r6InlineShared;
}
export const r6InlineAssigned: R6Inline = { r6InlineTag: "a", r6InlineShared: 3 };
export interface R6InlineOther { r6InlineShared: string; r6InlineTag: string }
export function r6InlineOther(value: R6InlineOther) { return value.r6InlineShared + value.r6InlineTag; }
