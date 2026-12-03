import { nestedTable, decodeNestedTable } from "./nested-table.js";

import { jsonLayout } from "./json-layout.js";

const maxSize = 2 * 1024 * 1024;
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const whitespace = (v: unknown): v is string => typeof v === "string" && !/\S/.test(v);

export function encodeTable(raw: string): string | undefined { return tableCandidates(raw)?.[0]; }

function arrayTables(rows: unknown[], before: string, after: string): string[] {
  const first = rows[0];
  if (rows.length < 2 || !record(first)) return [];
  const keys = Object.keys(first);
  if (!keys.length || keys.length > 128) return [];
  const signature = JSON.stringify(keys);
  const values: unknown[][] = [];
  for (const row of rows) {
    if (!record(row) || JSON.stringify(Object.keys(row)) !== signature) return [];
    values.push(keys.map(key => row[key]));
  }
  const flat = JSON.stringify({format:"mana.table.v1", keys, rows:values, before, after});
  const nested = nestedTable(rows as Record<string,unknown>[], before, after);
  return nested ? [flat, nested] : [flat];
}

/** Select a key-sharing representation only when decoding restores the original text byte for byte. */
export function tableCandidates(raw: string): string[] | undefined {
  const trimmed = raw.trim();
  if (raw.length > maxSize || !["[", "{"].includes(trimmed[0] ?? "")) return;
  try {
    const doc: unknown = JSON.parse(trimmed);
    const compact=JSON.stringify(doc);
    const before = raw.slice(0, raw.length - raw.trimStart().length);
    const after = raw.slice(raw.trimEnd().length);
    if (compact !== trimmed) {
      const layout=/^[{\[](\r?\n)([ \t]{1,10})\S/.exec(trimmed);
      if (!layout || jsonLayout(compact,layout[2]!,layout[1]!,maxSize)!==trimmed) return;
      return tableCandidates(compact)?.map(inner=>JSON.stringify({format:"mana.table.v4",indent:layout[2],newline:layout[1],table:JSON.parse(inner),before,after})).filter(c=>decodeTable(c)===raw);
    }
    let candidates: string[];
    if (Array.isArray(doc)) candidates = arrayTables(doc, before, after);
    else if (record(doc)) {
      // TOON keyed tables retain the outer record IDs. For API envelopes, factor the largest row set.
      const ids = Object.keys(doc);
      const keyed = ids.length > 1 && ids.every(id => record(doc[id]));
      const field = Object.keys(doc).filter(k => Array.isArray(doc[k]) && doc[k].length >= 2)
        .sort((a,b) => (doc[b] as unknown[]).length - (doc[a] as unknown[]).length)[0];
      if (!keyed && field === undefined) return;
      const frame = keyed ? ids : {...doc, [field!]:null};
      const rows = keyed ? Object.values(doc) : doc[field!] as unknown[];
      candidates = arrayTables(rows, "", "").map(inner => JSON.stringify({
        format:"mana.table.v3", field:keyed ? null : field, frame, table:JSON.parse(inner), before, after,
      }));
    } else return;
    return candidates.filter(candidate => decodeTable(candidate) === raw);
  } catch { return; }
}

export function decodeTable(encoded: string): string {
  if (encoded.length > maxSize * 2) throw Error("Encoded table exceeds limit");
  const d = JSON.parse(encoded);
  if (!d || !whitespace(d.before) || !whitespace(d.after)) throw Error("Invalid Mana table");
  if (d.format === "mana.table.v4") {
    if (!d.table || !["mana.table.v1","mana.table.v2","mana.table.v3"].includes(d.table.format) || d.table.before!=="" || d.table.after!=="" || typeof d.indent!=="string") throw Error("Invalid layout table");
    const compact=decodeTable(JSON.stringify(d.table));
    const restored=jsonLayout(compact,d.indent,d.newline,maxSize-d.before.length-d.after.length);
    if (restored===undefined) throw Error("Invalid or oversized table layout");
    return d.before+restored+d.after;
  }
  if (d.format === "mana.table.v3") {
    if (!d.table || !["mana.table.v1","mana.table.v2"].includes(d.table.format) || d.table.before !== "" || d.table.after !== "") throw Error("Invalid inner table");
    const rows: unknown[] = JSON.parse(decodeTable(JSON.stringify(d.table)));
    let doc: Record<string,unknown>;
    if (d.field === null) {
      if (!Array.isArray(d.frame) || rows.length !== d.frame.length || !d.frame.every((k:unknown) => typeof k === "string") ||
          new Set(d.frame).size !== rows.length) throw Error("Invalid keyed table");
      doc = Object.fromEntries(rows.map((row,i) => [d.frame[i],row]));
    } else {
      if (typeof d.field !== "string" || !record(d.frame) || !Object.hasOwn(d.frame,d.field) || d.frame[d.field] !== null) throw Error("Invalid table envelope");
      doc = d.frame;
      doc[d.field] = rows;
    }
    const result = d.before + JSON.stringify(doc) + d.after;
    if (result.length > maxSize) throw Error("Expanded table exceeds limit");
    return result;
  }
  if (!Array.isArray(d.rows)) throw Error("Invalid Mana table");
  if (d.format === "mana.table.v2") return decodeNestedTable(d.columns, d.rows, d.before, d.after);
  if (d.format !== "mana.table.v1" || !Array.isArray(d.keys) || d.keys.length > 128 ||
      !d.keys.every((k:unknown) => typeof k === "string") || new Set(d.keys).size !== d.keys.length) throw Error("Invalid Mana table");
  let length = d.before.length + d.after.length + 2;
  const rows: string[] = [];
  for (const row of d.rows) {
    if (!Array.isArray(row) || row.length !== d.keys.length) throw Error("Invalid table row");
    const item = JSON.stringify(Object.fromEntries(d.keys.map((key:string,i:number) => [key,row[i]])));
    length += item.length + (rows.length ? 1 : 0);
    if (length > maxSize) throw Error("Expanded table exceeds limit");
    rows.push(item);
  }
  return d.before + "[" + rows.join(",") + "]" + d.after;
}
