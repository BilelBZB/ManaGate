/**
 * Digests of large outputs (twin of `native/src/critical_digest.rs`).
 *
 * - {@link criticalDigest}: every line the signal scanner reported is kept verbatim with 3 lines
 *   of context, the next stack frames of each kept line (up to 5 within 20 lines: causal chains
 *   and first relevant frames, whatever their distance), and the first and last 3 lines of each
 *   stream. A reported line whose shape (digits normalized) repeats 20 times or more and that
 *   carries no source coordinate or frame is an ordinary occurrence (for example the word
 *   "error" in prose): only its first occurrence is kept in place. Every other line is then
 *   listed once per distinct shape, with its count, last line and numeric extremes.
 * - {@link shapeDigest}: the same shape listing for an output without diagnostics.
 * - {@link diffDigest}: a unified diff by file and hunk, folding only identical edits.
 *
 * Numeric extremes: for a repeated shape, each numeric field whose values differ shows its
 * minimum and maximum with their lines, so an anomaly stays visible. Omitted lines stay
 * retrievable by line number.
 */
export const CONTEXT = 3;
const FRAMES = 5, FRAME_SCAN = 20, FOLD_MIN = 20, EXTREMES = 6;
const COORDINATE = /[A-Za-z0-9_./\\-]+\.[A-Za-z]{1,5}[:(][0-9]+/;
const FRAME = /^[ \t]*(?:at[ \t]|goroutine[ \t][0-9]|Caused by:|File "|[0-9]+:[ \t]+0x)|\.(?:java|kt|scala|go|py|ts|tsx|js|mjs|cjs|rs|cs|rb|php|c|cc|cpp|h|swift)[:(][0-9]+|\+0x[0-9a-f]+$/;

/** `readline` lines (`crlfDelay: Infinity`): `\n`, `\r\n` and lone `\r` end a line. */
export function readlineLines(text: string): string[] {
  const out: string[] = [];
  let start = 0, i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === 10) { out.push(text.slice(start, i)); i++; start = i; }
    else if (c === 13) { out.push(text.slice(start, i)); i += text.charCodeAt(i + 1) === 10 ? 2 : 1; start = i; }
    else i++;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Shape of a line: every run of ASCII digits becomes `#`. */
function shape(line: string): string {
  return line.replace(/[0-9]+/g, "#");
}
function numbers(line: string): string[] {
  return line.match(/[0-9]+/g) ?? [];
}
function numericCmp(a: string, b: string): number {
  const x = a.replace(/^0+/, ""), y = b.replace(/^0+/, "");
  return x.length !== y.length ? x.length - y.length : x < y ? -1 : x > y ? 1 : 0;
}

/** One entry per distinct shape among `picked` lines (one-based), in first-occurrence order. */
function shapes(lines: readonly string[], picked: Iterable<number>): string[] {
  const groups = new Map<string, {first: number; count: number; last: number; extremes: [string, number, string, number][]}>();
  for (const k of picked) {
    const line = lines[k - 1]!, key = shape(line), values = numbers(line), g = groups.get(key);
    if (g) {
      g.count++; g.last = k;
      g.extremes.forEach((slot, i) => {
        const v = values[i];
        if (v === undefined) return;
        if (numericCmp(v, slot[0]) < 0) { slot[0] = v; slot[1] = k; }
        if (numericCmp(v, slot[2]) > 0) { slot[2] = v; slot[3] = k; }
      });
    } else groups.set(key, {first: k, count: 1, last: k, extremes: values.map(v => [v, k, v, k] as [string, number, string, number])});
  }
  const out: string[] = [];
  for (const g of groups.values()) {
    const line = lines[g.first - 1]!;
    if (g.count === 1) { out.push(`${g.first}: ${line}`); continue; }
    out.push(`${g.first}: ${line} [x${g.count} same shape, last at ${g.last}]`);
    g.extremes.map((e, i) => [e, i] as const).filter(([e]) => e[0] !== e[2]).slice(0, EXTREMES)
      .forEach(([[min, atMin, max, atMax], i]) => out.push(`  value ${i + 1}: min ${min} at ${atMin}, max ${max} at ${atMax}`));
  }
  return out;
}

/** Render one stream: kept ranges, then the other lines by shape. */
function render(stream: string, lines: readonly string[], keep: boolean[], out: string[]): number {
  const n = lines.length;
  let kept = 0, k = 1;
  while (k <= n) {
    if (!keep[k]) {
      const start = k;
      while (k <= n && !keep[k]) k++;
      out.push(`[${k - start} lines omitted]`);
      continue;
    }
    const start = k;
    while (k <= n && keep[k]) k++;
    out.push(`@@ ${stream} ${start}-${k - 1}`, ...lines.slice(start - 1, k - 1));
    kept += k - start;
  }
  const others: number[] = [];
  for (let i = 1; i <= n; i++) if (!keep[i]) others.push(i);
  if (others.length) {
    const listed = shapes(lines, others);
    const distinct = listed.filter(l => !l.startsWith("  ")).length;
    out.push(`@@ ${stream} other lines by shape (${others.length} lines, ${distinct} shapes)`, ...listed);
  }
  return kept;
}

/** Critical digest; `critical` holds `[stream, line]` pairs (one-based) from `scanSignals`. */
export function criticalDigest(stdout: string, stderr: string, critical: readonly (readonly [string, number])[]): {text: string; kept: number} {
  const out: string[] = [];
  let kept = 0;
  for (const [stream, text] of [["stdout", stdout], ["stderr", stderr]] as const) {
    const lines = readlineLines(text);
    const n = lines.length;
    if (!n) continue;
    const keep = new Array<boolean>(n + 1).fill(false);
    const mark = (a: number, b: number) => { for (let k = Math.max(a, 1); k <= Math.min(b, n); k++) keep[k] = true; };
    mark(1, CONTEXT);
    mark(Math.max(n - (CONTEXT - 1), 0), n);
    const at = [...new Set(critical.filter(([s, line]) => s === stream && line >= 1 && line <= n).map(([, line]) => line))].sort((a, b) => a - b);
    const counts = new Map<string, number>();
    for (const k of at) { const key = shape(lines[k - 1]!); counts.set(key, (counts.get(key) ?? 0) + 1); }
    const firstOf = new Set<string>();
    for (const k of at) {
      const line = lines[k - 1]!, key = shape(line);
      if (counts.get(key)! >= FOLD_MIN && !COORDINATE.test(line) && !FRAME.test(line)) {
        // Only the first ordinary occurrence of a shape stays in place.
        if (!firstOf.has(key)) { firstOf.add(key); mark(k, k); }
        continue;
      }
      mark(Math.max(k - CONTEXT, 0), k + CONTEXT);
      let frames = 0;
      for (let j = k + 1; j <= Math.min(k + FRAME_SCAN, n); j++) {
        if (FRAME.test(lines[j - 1]!)) { mark(j, j); if (++frames === FRAMES) break; }
      }
    }
    kept += render(stream, lines, keep, out);
  }
  return {text: out.join("\n"), kept};
}

/**
 * Shape digest of an output without diagnostics: every distinct line shape once, with counts and
 * numeric extremes. Undefined when folding does not halve the line count.
 */
export function shapeDigest(stdout: string, stderr: string): {text: string; distinct: number} | undefined {
  const out: string[] = [];
  let total = 0, distinct = 0;
  for (const [stream, text] of [["stdout", stdout], ["stderr", stderr]] as const) {
    const lines = readlineLines(text);
    if (!lines.length) continue;
    total += lines.length;
    const listed = shapes(lines, lines.map((_, i) => i + 1));
    const d = listed.filter(l => !l.startsWith("  ")).length;
    distinct += d;
    out.push(`@@ ${stream} ${lines.length} lines, ${d} shapes`, ...listed);
  }
  return total > 0 && distinct * 2 <= total ? {text: out.join("\n"), distinct} : undefined;
}

/**
 * Structured digest of a large unified diff (twin of `diff_digest`): totals, one line per file
 * (hunks, added, removed), then every distinct change once with the file and hunk where it first
 * occurs. Removed and added lines pair up in order as edits (the surplus of either side stands
 * alone); an edit is folded with others only when both lines have the same shape AND the edit
 * keeps every number unchanged; an edit that changes a value and any lone line are folded only
 * with exactly identical text. Undefined when the text is not a `diff --git` listing.
 */
export function diffDigest(stdout: string): string | undefined {
  const lines = readlineLines(stdout);
  if (!lines[0]?.startsWith("diff --git ")) return undefined;
  const files: {name: string; hunks: number; added: number; removed: number}[] = [];
  const changes = new Map<string, {file: number; hunk: string; text: string[]; count: number; files: number[]}>();
  const add = (key: string, file: number, hunk: string, text: string[]) => {
    const c = changes.get(key);
    if (c) { c.count++; if (!c.files.includes(file)) c.files.push(file); }
    else changes.set(key, {file, hunk, text, count: 1, files: [file]});
  };
  let hunk = "", inHunk = false, i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith("diff --git ")) {
      const rest = line.slice(11), at = rest.lastIndexOf(" b/");
      files.push({name: at >= 0 ? rest.slice(at + 3) : rest, hunks: 0, added: 0, removed: 0});
      inHunk = false; i++;
      continue;
    }
    const file = files.length - 1, f = files[file]!;
    if (line.startsWith("@@")) {
      f.hunks++;
      const end = line.slice(2).indexOf("@@");
      hunk = end >= 0 ? line.slice(0, end + 4) : line;
      inHunk = true; i++;
      continue;
    }
    if (!inHunk || !(line.startsWith("-") || line.startsWith("+"))) { i++; continue; }
    const start = i;
    while (i < lines.length && lines[i]!.startsWith("-")) i++;
    const minus = lines.slice(start, i);
    const plusStart = i;
    while (i < lines.length && lines[i]!.startsWith("+")) i++;
    const plus = lines.slice(plusStart, i);
    f.removed += minus.length; f.added += plus.length;
    // Removed and added lines pair up in order; the surplus of either side stands alone.
    const pairs = Math.min(minus.length, plus.length);
    for (let k = 0; k < pairs; k++) {
      const old = minus[k]!, neu = plus[k]!;
      const key = numbers(old).join("\0") === numbers(neu).join("\0") && numbers(old).length === numbers(neu).length
        ? `E\0${shape(old)}\0${shape(neu)}` : `X\0${old}\0${neu}`;
      add(key, file, hunk, [old, neu]);
    }
    for (const l of [...minus.slice(pairs), ...plus.slice(pairs)]) add(`L\0${l}`, file, hunk, [l]);
  }
  const total = (k: "hunks" | "added" | "removed") => files.reduce((a, x) => a + x[k], 0);
  const out = [`files=${files.length} hunks=${total("hunks")} added=${total("added")} removed=${total("removed")}`,
    ...files.map(x => `${x.name} hunks=${x.hunks} +${x.added} -${x.removed}`),
    "changes (each distinct change once; only identical edits folded):"];
  for (const c of changes.values()) {
    const name = files[c.file]!.name;
    out.push(c.count === 1 ? `${name} ${c.hunk}` : `${name} ${c.hunk} [x${c.count} same edit in ${c.files.length} files]`, ...c.text);
  }
  return out.join("\n");
}
