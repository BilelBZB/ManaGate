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
