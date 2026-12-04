/**
 * Cross-observation verbatim span deduplication.
 *
 * Port of Headroom `headroom/transforms/cross_turn_dedup.py` (`dedup_blocks`, `_longest_match`,
 * `_num_and_key`, `_pointer`) at fd5e1f5c83481216073d89bcfcda3e2d152fa6dc, Apache-2.0.
 * A later observation's run of at least `minLines` lines that already appeared verbatim in an
 * earlier observation is replaced by a one-line pointer naming that observation.
 *
 * Invariants kept from Headroom:
 * - prefix-monotonic: block `k` is only matched against blocks `< k`, so appending an observation
 *   never rewrites an earlier one and the model's prompt prefix stays cacheable;
 * - keep-earliest: a folded span is never indexed, so a pointer always names verbatim text;
 * - a uniform line-number shift (`grep -n`, `sed -n` after an edit) still folds, and the pointer
 *   states the shift;
 * - a fold happens only when the pointer is shorter than the span it replaces.
 *
 * Mana-specific: the caller decides which earlier observations are still in the model's context
 * (same consumer, same compaction generation, delivered in full) and which lines are critical.
 * The policy can veto any diagnostic span. The text reaching this module is already
 * redacted, so a pointer can never resurrect a secret.
 */

/** Minimum folded run, in lines (Headroom `DEFAULT_MIN_LINES`). */
export const DEFAULT_MIN_LINES = 3;
/** Minimum folded run, in characters (Headroom `DEFAULT_MIN_CHARS`). */
export const DEFAULT_MIN_CHARS = 40;
/** Candidate anchors kept per line key, in first-seen order (Headroom `MAX_ANCHOR_CANDIDATES`). */
export const MAX_ANCHOR_CANDIDATES = 16;

/** One observation already in, or about to enter, the model's context. */
export interface SpanBlock {
  readonly text: string;
  /** Stable and absolute, so the pointer stays valid for the whole generation (`result ABCD2345`). */
  readonly label: string;
  /** Never rewritten, but still a reference target. */
  readonly protected?: boolean;
}

/** Counters returned with the rewritten blocks. */
export interface SpanStats {
  spansFolded: number;
  linesRemoved: number;
  charsRemoved: number;
}

export interface SpanDedupOptions {
  /** Exact zero-based coordinates, reported only for an accepted fold. */
  readonly onFold?: (match: {block: number; source: number; marker: number; length: number; delta: number}) => void;
  readonly minLines?: number;
  readonly minChars?: number;
  /**
   * Last word on a candidate span, given its lines and the uniform line-number shift found.
   *
   * Return `false` to refuse the fold and keep the lines verbatim, or a short note to accept it
   * and have that note carried inside the pointer. An empty note accepts the fold and leaves the
   * pointer byte-identical to Headroom's, which is what the parity fixture pins; omitting the
   * option entirely does the same.
   */
  readonly describeSpan?: (span: readonly string[], delta: number) => string | false;
}

interface Keyed {
  readonly number: number | null;
  readonly key: string;
  readonly content: string;
}

/**
 * Split an unpadded leading line number (`123:` or `123<TAB>`, no leading zero, at most 18 digits).
 * Non-numbered lines key on themselves, so a renumbered `grep -n` run still matches its original.
 */
function numAndKey(line: string): Keyed {
  const first = line.charCodeAt(0);
  if (first >= 0x31 && first <= 0x39) {
    let digits = 0;
    while (digits < line.length) {
      const code = line.charCodeAt(digits);
      if (code < 0x30 || code > 0x39) break;
      digits++;
    }
    const next = line[digits];
    if (digits <= 18 && (next === ":" || next === "\t")) {
      const parsed = Number(line.slice(0, digits));
      return {
        number: Number.isSafeInteger(parsed) ? parsed : null,
        key: line.slice(digits),
        content: line.slice(digits + 1),
      };
    }
  }
  return { number: null, key: line, content: line };
}

const TRIVIAL = new Set([
  "return", "pass", "else:", "try:", "except:", "finally:", "break", "continue",
  "});", "})", "],", "),", '"""', "'''", "...",
]);

function isTrivial(content: string): boolean {
  const s = content.trim();
  return [...s].length < 4 || TRIVIAL.has(s);
}

/** Python `repr()` of a short anchor, so pointers match Headroom byte for byte on ordinary text. */
function pythonRepr(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = quote;
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (character === "\\") out += "\\\\";
    else if (character === "\n") out += "\\n";
    else if (character === "\r") out += "\\r";
    else if (character === "\t") out += "\\t";
    else if (character === quote) out += "\\" + character;
    else if (code < 0x20 || code === 0x7f) out += "\\x" + code.toString(16).padStart(2, "0");
    else out += character;
  }
  return out + quote;
}

/** One line naming the earlier observation, its run length, the line-number shift and any note. */
function pointer(span: readonly string[], label: string, delta: number, note: string): string {
  // Headroom: content (after any line number) of the first span line that is not blank.
  const lead = span.find((line) => line.trim());
  const raw = lead === undefined ? "" : numAndKey(lead).content.trim();
  const characters = [...raw];
  const anchor = characters.length > 20 ? characters.slice(0, 17).join("") + "..." : raw;
  const shift = delta === 0 ? "" : " " + (delta > 0 ? "+" : "") + delta + "L";
  const suffix = note ? "; " + note : "";
  return "[↑" + span.length + "L same as " + label + shift + ": " + pythonRepr(anchor) + suffix + "]";
}

/** Line key to the earlier `[block, line]` positions that carry it, in first-seen order. */
type Index = Map<string, [number, number][]>;

function indexLines(lines: readonly (string | null)[], block: number, index: Index): void {
  for (const [position, line] of lines.entries()) {
    if (line === null) continue;
    const { key, content } = numAndKey(line);
    if (isTrivial(content)) continue;
    let bucket = index.get(key);
    if (!bucket) index.set(key, (bucket = []));
    if (bucket.length < MAX_ANCHOR_CANDIDATES) bucket.push([block, position]);
  }
}

interface Match {
  readonly source: number;
  readonly length: number;
  readonly block: number;
  readonly delta: number;
}

/**
 * Longest run starting at `start` found in a single earlier block, allowing one uniform line shift.
 * A hole in the corpus (a line that was itself folded) ends the run, which keeps pointers truthful.
 */
function longestMatch(
  current: readonly string[],
  start: number,
  index: Index,
  corpus: readonly (string | null)[][],
): Match | undefined {
  const candidates = index.get(numAndKey(current[start]!).key);
  if (!candidates) return undefined;
  let best: Match = { length: 0, block: 0, delta: 0, source: 0 };
  for (const [block, position] of candidates) {
    const lines = corpus[block]!;
    let length = 0;
    let delta: number | undefined;
    while (start + length < current.length && position + length < lines.length) {
      const earlier = lines[position + length];
      if (earlier === null || earlier === undefined) break;
      const later = current[start + length]!;
      const a = numAndKey(later), b = numAndKey(earlier);
      if (a.key !== b.key) break;
      if (a.number !== null && b.number !== null) {
        const shift = a.number - b.number;
        if (delta === undefined) delta = shift;
        else if (delta !== shift) break;
      } else if (later !== earlier) break;
      length++;
    }
    if (length > best.length) best = { length, block, delta: delta ?? 0, source: position };
  }
  return best.length > 0 ? best : undefined;
}

/**
 * Rewrite later verbatim spans as pointers.
 *
 * Never throws and never loses a line: a block it cannot shorten comes back unchanged, so the
 * caller can always fall back to the original delivery.
 */
export function dedupBlocks(
  blocks: readonly SpanBlock[],
  options: SpanDedupOptions = {},
): { blocks: string[]; stats: SpanStats } {
  const minLines = options.minLines ?? DEFAULT_MIN_LINES;
  const minChars = options.minChars ?? DEFAULT_MIN_CHARS;
  const stats: SpanStats = { spansFolded: 0, linesRemoved: 0, charsRemoved: 0 };
  const split = blocks.map((block) => block.text.split("\n"));
  const corpus: (string | null)[][] = [];
  const index: Index = new Map();
  const rewritten: string[] = [];
  for (const [position, block] of blocks.entries()) {
    const lines = split[position]!;
    if (block.protected) {
      const verbatim = lines.slice();
      indexLines(verbatim, corpus.length, index);
      corpus.push(verbatim);
      rewritten.push(block.text);
      continue;
    }
    const kept: string[] = [];
    const verbatim: (string | null)[] = [];
    let i = 0;
    while (i < lines.length) {
      const match = longestMatch(lines, i, index, corpus);
      if (match && match.length >= minLines) {
        const span = lines.slice(i, i + match.length);
        const spanText = span.join("\n");
        const note = options.describeSpan ? options.describeSpan(span, match.delta) : "";
        const marker = note === false ? "" : pointer(span, blocks[match.block]!.label, match.delta, note);
        if (note !== false && [...spanText].length >= minChars && marker.length < spanText.length) {
          stats.spansFolded++;
          stats.linesRemoved += match.length;
          stats.charsRemoved += Math.max(0, [...spanText].length - [...marker].length);
          options.onFold?.({ ...match, marker: kept.length });
          kept.push(marker);
          for (let hole = 0; hole < match.length; hole++) verbatim.push(null);
          i += match.length;
          continue;
        }
      }
      kept.push(lines[i]!);
      verbatim.push(lines[i]!);
      i++;
    }
    indexLines(verbatim, corpus.length, index);
    corpus.push(verbatim);
    rewritten.push(kept.join("\n"));
  }
  return { blocks: rewritten, stats };
}

/** Cache-safety check: deduplicating any prefix yields the prefix of the full result. */
export function isPrefixMonotonic(
  blocks: readonly SpanBlock[],
  options: SpanDedupOptions = {},
): boolean {
  const full = dedupBlocks(blocks, options).blocks;
  for (let k = 1; k <= blocks.length; k++) {
    const partial = dedupBlocks(blocks.slice(0, k), options).blocks;
    if (partial.length !== k || partial.some((text, i) => text !== full[i])) return false;
  }
  return true;
}
