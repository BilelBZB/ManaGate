import {nestedTable,decodeNestedTable} from "./nested-table.js";
/** Lossless key-sharing for canonical JSON arrays. Only encode when every byte can be restored. */
export function encodeTable(raw:string):string|undefined{return tableCandidates(raw)?.[0];}

/** Offer every verified encoding to the token arbiter. The flat table remains the default public codec. */
export function tableCandidates(raw: string): string[] | undefined {
  if (raw.length > 2 * 1024 * 1024 || !raw.trimStart().startsWith("[")) return;
  try {
    const rows: unknown = JSON.parse(raw);
    if (
      !Array.isArray(rows) ||
      rows.length < 2 ||
      !rows[0] ||
      typeof rows[0] !== "object" ||
      Array.isArray(rows[0])
    )
      return;
    const keys = Object.keys(rows[0]),
      signature = JSON.stringify(keys);
    if (
      !keys.length ||
      keys.length > 128 ||
      JSON.stringify(rows) !== raw.trim()
    )
      return;
    const values: unknown[][] = [];
    for (const row of rows) {
      if (
        !row ||
        typeof row !== "object" ||
        Array.isArray(row) ||
        JSON.stringify(Object.keys(row)) !== signature
      )
        return;
      values.push(keys.map((key) => row[key]));
    }
    const encoded = JSON.stringify({
      format: "mana.table.v1",
      keys,
      rows: values,
      before: raw.slice(0, raw.length - raw.trimStart().length),
      after: raw.slice(raw.trimEnd().length),
    });
    const nested=nestedTable(rows,raw.slice(0,raw.length-raw.trimStart().length),raw.slice(raw.trimEnd().length));
    return [encoded,nested].filter((value):value is string=>value!==undefined && decodeTable(value)===raw);
  } catch {
    return;
  }
}
export function decodeTable(encoded: string): string {
  const d = JSON.parse(encoded);
  if(d?.format==="mana.table.v2" && Array.isArray(d.rows) && typeof d.before==="string" && typeof d.after==="string" && !/\S/.test(d.before+d.after))return decodeNestedTable(d.columns,d.rows,d.before,d.after);
  if (
    d?.format !== "mana.table.v1" ||
    !Array.isArray(d.keys) ||
    !d.keys.every((k: unknown) => typeof k === "string") ||
    new Set(d.keys).size !== d.keys.length ||
    !Array.isArray(d.rows) ||
    typeof d.before !== "string" ||
    typeof d.after !== "string" ||
    /\S/.test(d.before + d.after)
  )
    throw Error("Invalid Mana table");
  const rows = d.rows.map((row: unknown) => {
    if (!Array.isArray(row) || row.length !== d.keys.length)
      throw Error("Invalid table row");
    return Object.fromEntries(
      d.keys.map((key: string, i: number) => [key, row[i]]),
    );
  });
  return d.before + JSON.stringify(rows) + d.after;
}
