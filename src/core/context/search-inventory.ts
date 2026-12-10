/**
 * Inventory of a large `rg -n`/`grep -n` result for budgeted delivery (twin of
 * `native/src/search_inventory.rs`).
 *
 * Every file and every matching line number stays listed; only the matched text is left in the
 * stored evidence, retrievable with `mana result grep|around|show`. Nothing is truncated: when
 * the line numbers do not fit, the counts-only form still names every file, and when the
 * output is not a plain `file:line:text` listing there is no inventory at all.
 */
export interface SearchInventory {
  /** `matches=… files=…`, then one line per file: `path n1,n2,…`. */
  detailed: string;
  /** `matches=… files=…`, then one line per file: `path (count)`. */
  counts: string;
}

/**
 * Parse `file:line:text` records. The separator is the first `:<digits>:` whose left part is an
 * existing file (`isFile`); this keeps a listing whose matched text itself contains `x.rs:3:` and a
 * file name that contains `:<digits>:`. A record with no such split makes the whole listing
 * ineligible (no inventory).
 */
export function searchInventory(stdout: string, isFile: (file: string) => boolean): SearchInventory | undefined {
  const body = stdout.endsWith("\n") ? stdout.slice(0, -1) : stdout;
  if (!body) return undefined;
  const files = new Map<string, string[]>();
  const known = new Map<string, boolean>();
  const exists = (file: string) => { let v = known.get(file); if (v === undefined) { v = isFile(file); known.set(file, v); } return v; };
  let matches = 0;
  for (const raw of body.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    let split: [string, string] | undefined;
    for (let i = line.indexOf(":"); i >= 0 && !split; i = line.indexOf(":", i + 1)) {
      const rest = line.slice(i + 1);
      const end = rest.indexOf(":");
      if (end < 0) continue;
      const n = rest.slice(0, end);
      if (i > 0 && n && /^[0-9]+$/.test(n) && exists(line.slice(0, i))) split = [line.slice(0, i), n];
    }
    if (!split) return undefined;
    const [file, n] = split;
    const lines = files.get(file);
    if (lines) lines.push(n);
    else files.set(file, [n]);
    matches++;
  }
  const header = `matches=${matches} files=${files.size}`;
  const detailed = [header, ...[...files].map(([file, lines]) => `${file} ${lines.join(",")}`)].join("\n");
  const counts = [header, ...[...files].map(([file, lines]) => `${file} (${lines.length})`)].join("\n");
  return { detailed, counts };
}
