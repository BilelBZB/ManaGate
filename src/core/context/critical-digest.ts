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
const FRAMES = 5, FRAME_SCAN = 20, FOLD_MIN = 20, EXTREMES = 6, FIELD_LINES = 3;
/** Header line stating what numeric extremes compare. */
export const NUMBERS_NOTE = "numbers: signed decimals with exponent and unit are compared; digits inside identifiers, paths, versions, addresses, dates and times are not";
/** A line in diagnostic form: a severity prefix or `error:`, `Exception:`, `failure:` (optionally `error[E0382]:`). */
const DIAGNOSTIC = /^[ \t]*\[?(?:error|fatal|critical|severe|warn|warning)\]?(?:[ \t:]|$)|\b(?:error|exception|failure)(?:\[[A-Za-z0-9]+\])?:/i;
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
const isDigit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";
const isAlpha = (c: string | undefined) => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));

/**
 * Numeric values of a line (twin of `values`): a signed decimal with optional exponent and unit,
 * standing alone. Digits inside identifiers, paths, versions, addresses, dates and times are
 * not values. Each value: [text, number, unit].
 */
function values(line: string): [string, number, string][] {
  const out: [string, number, string][] = [];
  const left = (i: number) => i === 0 || " \t=,([{\"'".includes(line[i - 1]!);
  let i = 0;
  while (i < line.length) {
    const signed = line[i] === "-" && isDigit(line[i + 1]);
    if (!(isDigit(line[i]) || signed) || !left(i)) { i++; continue; }
    const start = i;
    if (signed) i++;
    while (isDigit(line[i])) i++;
    if (line[i] === "." && isDigit(line[i + 1])) { i++; while (isDigit(line[i])) i++; }
    if (line[i] === "e" || line[i] === "E") {
      let j = i + 1;
      if (line[j] === "+" || line[j] === "-") j++;
      if (isDigit(line[j])) { while (isDigit(line[j])) j++; i = j; }
    }
    const end = i;
    if (".:-/".includes(line[i] ?? "x") && line[i] !== undefined && isDigit(line[i + 1])) {
      while (i < line.length && (isDigit(line[i]) || ".:-/".includes(line[i]!))) i++;
      continue;
    }
    const unitStart = i;
    while (i < line.length && i - unitStart < 3 && (isAlpha(line[i]) || line[i] === "%")) i++;
    if (i === line.length || " \t,;)]}\"'".includes(line[i]!)) {
      const n = Number(line.slice(start, end));
      if (Number.isFinite(n)) out.push([line.slice(start, i), n, line.slice(unitStart, i)]);
    } else {
      while (i < line.length && line[i] !== " " && line[i] !== "\t") i++;
    }
  }
  return out;
}

/** One entry per distinct shape among `picked` lines (one-based), in first-occurrence order. */
function shapes(lines: readonly string[], picked: Iterable<number>): string[] {
  type Slot = [string, number, number, string, number, number, string];
  const groups = new Map<string, {first: number; count: number; last: number; extremes: Slot[]}>();
  for (const k of picked) {
    const line = lines[k - 1]!, key = shape(line), found = values(line), g = groups.get(key);
    if (g) {
      g.count++; g.last = k;
      g.extremes.forEach((slot, i) => {
        const v = found[i];
        if (!v) return;
        if (v[1] < slot[1]) { slot[0] = v[0]; slot[1] = v[1]; slot[2] = k; }
        if (v[1] > slot[4]) { slot[3] = v[0]; slot[4] = v[1]; slot[5] = k; }
      });
    } else groups.set(key, {first: k, count: 1, last: k, extremes: found.map(([t, n, u]) => [t, n, k, t, n, k, u] as Slot)});
  }
  const out: string[] = [];
  for (const g of groups.values()) {
    const line = lines[g.first - 1]!;
    if (g.count === 1) { out.push(`${g.first}: ${line}`); continue; }
    out.push(`${g.first}: ${line} [x${g.count} same shape, last at ${g.last}]`);
    const differing = g.extremes.map((e, i) => [e, i] as const).filter(([e]) => e[1] !== e[4]);
    differing.slice(0, EXTREMES).forEach(([[min, , atMin, max, , atMax, unit], field], shown) => {
      out.push(`  value ${field + 1}${unit ? ` (${unit})` : ""}: min ${min} at ${atMin}, max ${max} at ${atMax}`);
      // The original lines of the extremes, for the first fields.
      if (shown < FIELD_LINES) for (const at of [atMin, atMax]) if (at !== g.first) out.push(`    ${at}: ${lines[at - 1]}`);
    });
    if (differing.length > EXTREMES) out.push(`  [${differing.length - EXTREMES} more numeric fields differ, not shown]`);
  }
  return out;
}

/** Render one stream: kept ranges, then the other lines by shape. */
function render(stream: string, lines: readonly string[], keep: boolean[], limits: readonly string[], out: string[]): number {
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
  if (limits.length) out.push(`@@ ${stream} limits`, ...limits);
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
    // Last occurrence of each repeated shape, for recurring diagnostics.
    const lastOf = new Map<string, number>();
    for (const k of at) lastOf.set(shape(lines[k - 1]!), k);
    const firstOf = new Map<string, number>();
    const limits: string[] = [];
    for (const k of at) {
      const line = lines[k - 1]!, key = shape(line);
      if (counts.get(key)! >= FOLD_MIN && !COORDINATE.test(line) && !FRAME.test(line)) {
        if (!firstOf.has(key)) firstOf.set(key, k);
        const first = firstOf.get(key)!, last = lastOf.get(key)!;
        if (DIAGNOSTIC.test(line)) {
          // A recurring diagnostic: first and last occurrences stay in place with their context.
          if (k === first || k === last) mark(Math.max(k - CONTEXT, 0), k + CONTEXT);
          if (k === first) limits.push(`recurring diagnostic x${counts.get(key)}: first at ${first} and last at ${last} kept in place, the others counted below`);
        } else if (k === first) {
          // An ordinary occurrence (a reported word in prose): first one in place.
          mark(k, k);
          limits.push(`repeated reported line x${counts.get(key)} without diagnostic form: first at ${first} kept in place, the others counted below`);
        }
        continue;
      }
      mark(Math.max(k - CONTEXT, 0), k + CONTEXT);
      let frames = 0;
      for (let j = k + 1; j <= Math.min(k + FRAME_SCAN, n); j++) {
        if (FRAME.test(lines[j - 1]!)) {
          if (frames === FRAMES) { limits.push(`causal chain after line ${k} truncated: ${FRAMES} frames kept, more from line ${j}`); break; }
          mark(j, j); frames++;
        }
      }
    }
    kept += render(stream, lines, keep, limits, out);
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
    "changes (each distinct change once; folded edits keep every number unchanged and list their files; an edit that changes a value is shown alone):"];
  for (const c of changes.values()) {
    const name = files[c.file]!.name;
    const names = c.files.slice(0, 8).map(f => files[f]!.name).join(", "), more = c.files.length - 8;
    out.push(c.count === 1 ? `${name} ${c.hunk}` : `${name} ${c.hunk} [x${c.count} same edit in ${c.files.length} files: ${names}${more > 0 ? `, +${more} more` : ""}]`, ...c.text);
  }
  return out.join("\n");
}
