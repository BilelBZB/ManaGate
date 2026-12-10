/**
 * Critical digest of a large output (twin of `native/src/critical_digest.rs`).
 *
 * Every critical line the signal scanner reported (stderr lines, error signatures and their
 * continuation lines) is kept verbatim with 3 lines of context on each side, plus the first and
 * last 3 lines of each stream; omitted stretches are counted and stay retrievable by line
 * (`mana recall <id> --lines <stream> <start> <count>`). Nothing critical is dropped: the digest
 * is only an alternative to delivering the whole output.
 */
export const CONTEXT = 3;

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

/** Render the kept ranges; `critical` holds `[stream, line]` pairs (one-based) from `scanSignals`. */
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
    for (const [s, line] of critical) if (s === stream) mark(Math.max(line - CONTEXT, 0), line + CONTEXT);
    let k = 1;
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
  }
  return {text: out.join("\n"), kept};
}

/** Shape of a line for {@link shapeDigest}: every run of ASCII digits becomes `#`. */
function shape(line: string): string {
  return line.replace(/[0-9]+/g, "#");
}

/**
 * Shape digest of a large output without diagnostics (twin of `shape_digest`): every distinct
 * line shape (digits normalized) is shown once, verbatim at its first occurrence with its line
 * number; a repeated shape carries its count and last line. A unique line is therefore always
 * visible; the folded repeats stay retrievable by line. Undefined when folding does not halve
 * the line count.
 */
export function shapeDigest(stdout: string, stderr: string): {text: string; distinct: number} | undefined {
  const out: string[] = [];
  let total = 0, distinct = 0;
  for (const [stream, text] of [["stdout", stdout], ["stderr", stderr]] as const) {
    const lines = readlineLines(text);
    if (!lines.length) continue;
    total += lines.length;
    const seen = new Map<string, [number, number, number]>();
    lines.forEach((line, i) => {
      const key = shape(line), entry = seen.get(key);
      if (entry) { entry[1]++; entry[2] = i + 1; } else seen.set(key, [i + 1, 1, i + 1]);
    });
    distinct += seen.size;
    out.push(`@@ ${stream} ${lines.length} lines`);
    for (const [first, count, last] of seen.values()) {
      const line = lines[first - 1]!;
      out.push(count === 1 ? `${first}: ${line}` : `${first}: ${line} [x${count} same shape, last at ${last}]`);
    }
  }
  return total > 0 && distinct * 2 <= total ? {text: out.join("\n"), distinct} : undefined;
}

/**
 * Structured digest of a large unified diff (twin of `diff_digest`): totals, one line per file
 * (hunks, added, removed), then every distinct change once (digits normalized) with the file and
 * hunk where it first occurs and, when repeated, its count and number of files. Undefined when
 * the text is not a `diff --git` listing.
 */
export function diffDigest(stdout: string): string | undefined {
  const lines = readlineLines(stdout);
  if (!lines[0]?.startsWith("diff --git ")) return undefined;
  const files: {name: string; hunks: number; added: number; removed: number}[] = [];
  let hunk = "", inHunk = false;
  const changes = new Map<string, {file: number; hunk: string; line: string; count: number; seen: Set<number>}>();
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const rest = line.slice(11), at = rest.lastIndexOf(" b/");
      files.push({name: at >= 0 ? rest.slice(at + 3) : rest, hunks: 0, added: 0, removed: 0});
      inHunk = false;
      continue;
    }
    const file = files.length - 1, f = files[file]!;
    if (line.startsWith("@@")) {
      f.hunks++;
      const end = line.slice(2).indexOf("@@");
      hunk = end >= 0 ? line.slice(0, end + 4) : line;
      inHunk = true;
      continue;
    }
    if (!inHunk || !(line.startsWith("+") || line.startsWith("-"))) continue;
    if (line.startsWith("+")) f.added++; else f.removed++;
    const key = shape(line), entry = changes.get(key);
    if (entry) { entry.count++; entry.seen.add(file); }
    else changes.set(key, {file, hunk, line, count: 1, seen: new Set([file])});
  }
  const total = (k: "hunks" | "added" | "removed") => files.reduce((a, f) => a + f[k], 0);
  const out = [`files=${files.length} hunks=${total("hunks")} added=${total("added")} removed=${total("removed")}`,
    ...files.map(f => `${f.name} hunks=${f.hunks} +${f.added} -${f.removed}`),
    "changes (each distinct change once, digits normalized; repeats counted):"];
  for (const c of changes.values()) {
    const name = files[c.file]!.name;
    out.push(c.count === 1 ? `${name} ${c.hunk}: ${c.line}` : `${name} ${c.hunk}: ${c.line} [x${c.count} same shape in ${c.seen.size} files]`);
  }
  return out.join("\n");
}
