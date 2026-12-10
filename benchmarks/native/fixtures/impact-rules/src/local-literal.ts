interface R6LlOther { r6LlTokens: number; r6LlSize: number }
declare const r6LlOther: R6LlOther;
export function r6LlRead(line: string) {
  const total = r6LlOther.r6LlTokens;
  {
    const event = JSON.parse(line) as { r6LlTokens?: number; r6LlSource?: string };
    if (event.r6LlSource === "mcp") return (event.r6LlTokens ?? 0) + total;
  }
  return r6LlOther.r6LlSize;
}
export function r6LlPairs(n: number) {
  const pairs: { r6LlA: number; r6LlLength: number }[] = [];
  for (let i = 0; i < n; i++) pairs.push({ r6LlA: i, r6LlLength: n - i });
  const result: typeof pairs = [];
  for (let i = 0; i < pairs.length; i++) result.push(pairs[i]!);
  return result;
}
// Negative: a non-empty initializer is contextually typed by the element literal.
export const r6LlSeeded: { r6LlSeed: number }[] = [{ r6LlSeed: 1 }];
// Negative: the variable is reassigned, or exported.
export function r6LlMoved() {
  let moved = JSON.parse("{}") as { r6LlMoved?: number };
  moved = { r6LlMoved: 2 };
  return moved.r6LlMoved;
}
export const r6LlShared = JSON.parse("{}") as { r6LlShared?: number };
