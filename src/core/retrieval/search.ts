import {verifyRaw} from "./verified-raw.js";
import {recordTime} from "../metrics/profile.js";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";
import { ResultStore } from "../storage/store.js";
import { withFileLock } from "../locking/file-lock.js";

/** A disposable index lives with its redacted evidence and expires under the same retention policy. */
export async function searchEvidence(
  store: ResultStore,
  session: string,
  ref: string,
  query: string,
  limit = 10,
  source:"cli"|"mcp"|"internal"="cli",
  mode:"line"|"passage"|"auto"|"hybrid"="line",
) {
  const words = query.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 12);
  if (!words?.length || !Number.isInteger(limit) || limit < 1 || limit > 50)
    throw Error("Expected search terms and a limit of 1..50");
  const id = await store.resolveResultId(session, ref);
  await verifyRaw(store,session,id);
  const files = store.paths(session, id);
  const { DatabaseSync } = await import("node:sqlite");
  const hits = await withFileLock(
    path.join(files.directory, ".fts.lock"),
    async () => {
      const db = new DatabaseSync(path.join(files.directory, "search.sqlite"));
      try {
        if (
          !db.prepare("SELECT name FROM sqlite_master WHERE name='lines'").get()
        ) {
          const indexStart=performance.now();
          db.exec("BEGIN IMMEDIATE");
          db.exec(
            "CREATE VIRTUAL TABLE lines USING fts5(body,stream UNINDEXED,line UNINDEXED,part UNINDEXED)",
          );
          const insert = db.prepare("INSERT INTO lines VALUES(?,?,?,?)");
          for (const stream of ["stdout", "stderr"] as const) {
            const input = createReadStream(files[stream], { encoding: "utf8" });
            let n = 0;
            try {
              for await (const line of createInterface({
                input,
                crlfDelay: Infinity,
              })) {
                n++;
                for (let offset = 0; offset < line.length; ) {
                  let end = Math.min(offset + 4096, line.length);
                  if (
                    end < line.length &&
                    /[\uD800-\uDBFF]/.test(line[end - 1]!)
                  )
                    end--;
                  insert.run(line.slice(offset, end), stream, n, offset);
                  offset = end;
                }
              }
            } finally {
              input.destroy();
            }
          }
          db.exec("COMMIT");recordTime("sqlite.index",performance.now()-indexStart);
        }
        const queryStart=performance.now();
        const narrative=mode==="auto" && /^(?:how|what|why|where|which|when|comment|pourquoi|quel(?:le)?s?|où)(?=\s|[?!]|$)/iu.test(query.trim());
        if(mode==="hybrid" || mode==="passage" || narrative){
          const {searchPassages}=await import("./passages.js");
          const passages=searchPassages(db,words,narrative?Math.min(limit,3):limit,mode==="hybrid");
          recordTime("sqlite.query",performance.now()-queryStart);return passages;
        }
        const rows=db
          .prepare(
            "SELECT stream,line,part,snippet(lines,0,'[',']','...',24) AS excerpt,bm25(lines) AS rank, (rowid IN (SELECT rowid FROM lines WHERE lines MATCH ?)) AS allTerms FROM lines WHERE lines MATCH ? ORDER BY allTerms DESC,rank,rowid LIMIT ?",
          )
          .all(words.map(word=>'"'+word+'"').join(" AND "), words.map(word=>'"'+word+'"').join(" OR "),limit);
        recordTime("sqlite.query",performance.now()-queryStart);return rows;
      } finally {
        db.close();
      }
    },
  );
  const output = { result: id, hits };
  if(source!=="internal")await store.recordRetrieval(
    session,
    id,
    "search",
    source,
    JSON.stringify(output),undefined,{kind:"search",candidates:hits.length?[id]:[]},
  );
  return output;
}
