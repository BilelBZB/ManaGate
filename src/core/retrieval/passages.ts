import {hybridAnchors} from "./hybrid.js";
import type { DatabaseSync } from "node:sqlite";
import { suggestTerms } from "./spelling.js";

const stopWords = new Set(
  "a an the and or of to in on at by is be it as do i for are but not you all can how its who did with this that from have which where what does when les des une pour dans avec".split(" "),
);

/** Uses the existing evidence index to show context around ranked matches, within one stream. */
export function searchPassages(db: DatabaseSync, words: string[], limit: number, hybrid=false) {
  const unique = [...new Set(words.map(word => word.toLowerCase()))];
  const meaningful = unique.filter(word => !stopWords.has(word));
  const wanted = meaningful.length ? meaningful : unique;
  const query = db.prepare(
    "SELECT rowid,stream,line,part,snippet(lines,0,'','','...',24) AS excerpt,bm25(lines) AS rank, " +
    "(rowid IN (SELECT rowid FROM lines WHERE lines MATCH ?)) AS allTerms FROM lines WHERE lines MATCH ? " +
    "ORDER BY allTerms DESC,rank,rowid LIMIT ?",
  );
  function search(words: string[]) {
    const terms = words.map(word => {
      const literal = '"' + word.replaceAll('"', '""') + '"';
      return /[\d_]/u.test(word) ? literal : literal + "*";
    });
    return query.all(terms.join(" AND "), terms.join(" OR "), Math.min(100, limit * 3));
  }

  const literal=search(wanted);
  const original=hybrid?hybridAnchors(db,words,literal,Math.min(100,limit*3)):literal;
  const suggestions = original.some(row => row.allTerms === 1) ? undefined : suggestTerms(db, wanted);
  const corrected = suggestions ? search(suggestions.words).filter(row => row.allTerms === 1) : [];
  const correctedIds = new Set(corrected.map(row => Number(row.rowid)));
  const anchors = [...corrected, ...original.filter(row => !correctedIds.has(Number(row.rowid)))];
  const window = db.prepare("SELECT rowid,body,line,part,stream FROM lines WHERE rowid BETWEEN ? AND ? ORDER BY rowid");
  const hits = [];
  const displayed = new Set<number>();

  for (const match of anchors) {
    const id = Number(match.rowid);
    if (displayed.has(id)) continue;
    const line = Number(match.line);
    const part = Number(match.part);
    const stream = String(match.stream);
    let excerpt = String(match.excerpt);
    let from = line;
    let to = line;
    if (part === 0) {
      const neighbors = window.all(Math.max(1, id - 3), id + 3)
        .filter(row => row.stream === stream && Math.abs(Number(row.line) - line) <= 2);
      const center = neighbors.findIndex(row => Number(row.rowid) === id);
      const usable = (i: number) => i >= 0 && i < neighbors.length &&
        neighbors[i]!.part === 0 && Buffer.byteLength(String(neighbors[i]!.body)) <= 400;
      if (usable(center)) {
        let start = center;
        let end = center;
        let bytes = Buffer.byteLength(String(neighbors[center]!.body));
        for (const step of [1, -1]) {
          for (let i = center + step; usable(i); i += step) {
            const row = neighbors[i]!;
            if (displayed.has(Number(row.rowid))) break;
            const gap = Math.abs(Number(row.line) - Number(neighbors[i - step]!.line));
            const cost = Buffer.byteLength(String(row.body)) + gap;
            if (gap < 1 || gap > 2 || bytes + cost > 720) break;
            bytes += cost;
            start = Math.min(start, i);
            end = Math.max(end, i);
          }
        }
        const rows = neighbors.slice(start, end + 1);
        from = Number(rows[0]!.line);
        to = Number(rows.at(-1)!.line);
        excerpt = rows.map((row, i) => {
          const gap = i ? Number(row.line) - Number(rows[i - 1]!.line) : 0;
          return "\n".repeat(gap) + row.body;
        }).join("");
        for (const row of rows) displayed.add(Number(row.rowid));
      }
    }
    displayed.add(id);
    hits.push({
      stream, line, part, from, to, excerpt,
      allTerms: correctedIds.has(id) ? 0 : Number(match.allTerms),
      rank: Number(match.rank),
      ...(correctedIds.has(id) ? { matchedVia: suggestions!.substitutions } : {}),
    });
    if (hits.length === limit) break;
  }
  return hits;
}
