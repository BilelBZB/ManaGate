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

/** Parse `file:line:text` records with the same unambiguous split as the native `explore::search`. */
export function searchInventory(stdout: string): SearchInventory | undefined {
  const body = stdout.endsWith("\n") ? stdout.slice(0, -1) : stdout;
  if (!body) return undefined;
  const files = new Map<string, string[]>();
  let matches = 0;
  for (const raw of body.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const positions: [string, string][] = [];
    for (let i = line.indexOf(":"); i >= 0; i = line.indexOf(":", i + 1)) {
      const rest = line.slice(i + 1);
      const end = rest.indexOf(":");
      if (end < 0) continue;
      const n = rest.slice(0, end);
      if (n && /^[0-9]+$/.test(n)) positions.push([line.slice(0, i), n]);
    }
    const only = positions.length === 1 ? positions[0] : undefined;
    if (!only || !only[0]) return undefined;
    const [file, n] = only;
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
