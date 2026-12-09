/**
 * A preview is a recoverable prefix, not a substitute for the complete observation.
 * Drop only a redundant suffix: every omitted line must occur verbatim in the prefix.
 * Case, spacing, counters and identifiers are evidence, not normalization opportunities.
 */
export function keepNovelLines(lines: string[]): number {
  if (lines.length <= 8) return lines.length;
  const seen = new Set<string>();
  let end = 3;
  for (const [index, line] of lines.entries()) {
    if (!seen.has(line)) {
      seen.add(line);
      end = Math.max(end, index + 1);
    }
  }
  return end;
}

/** Bound the preview in UTF-16 units without splitting a Unicode scalar. */
export function noveltyPreview(text: string, maxChars: number): string {
  const limit = Number.isFinite(maxChars) ? Math.max(0, Math.trunc(maxChars)) : 0;
  const sample = text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
  const lines = sample.split("\n");
  return lines.slice(0, keepNovelLines(lines)).join("\n");
}
