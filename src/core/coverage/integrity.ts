import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import path from "node:path";
import type {ManaResult} from "../../domain/types.js";
import type {ResultStore} from "../storage/store.js";
import {evidenceHash} from "../context/raw-delta.js";

/** Only equivalent facts may replace an audited representation. Structured suites carry exact test IDs in canonical text. */
export function preservesIntegrity(result:ManaResult, candidate:string) {
  const evidence=result.integrity;
  if (!evidence) return true;
  if (evidence.structured) return candidate.includes(result.text);
  const required=result.text.split("\n").filter(line=>/^(?:process_exit=|reports_|suites_partial=|timed_out=|structured_reports=|diagnostics_total=|failure_ids_unavailable=)|\b(?:caused by|SQLSTATE|ORA-\d+|SQLException)\b/i.test(line));
  return candidate.includes(evidence.facts) && required.every(line=>candidate.includes(line));
}

async function digest(file:string) {
  const hash=createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** Verify local evidence without emitting its contents or recording a model retrieval. Older results may lack delivery receipts. */
export async function inspectIntegrity(store:ResultStore,session:string,requested:string) {
  const id=await store.resolveResultId(session,requested);
  const result=await store.readReduced(session,id);
  if (!result) throw Error("No reduced result available");
  const paths=store.paths(session,id);
  const raw=result.delivery?.rawSha256;
  const rawVerified=raw ? await evidenceHash(paths).then(hash=>hash===raw,()=>false) : null;
  const evidence=result.integrity;
  let indexVerified:boolean|null=null;
  const reports:{number:number;verified:boolean}[]=[];
  if (evidence?.indexHash) {
    const directory=path.join(paths.directory,"reports");
    indexVerified=await digest(path.join(directory,"index.json")).then(hash=>hash===evidence.indexHash,()=>false);
    for(const [i,expected] of evidence.reportHashes.entries()){
      if(!expected) continue;
      const verified=await digest(path.join(directory,(i+1)+".json")).then(hash=>hash===expected,()=>false);
      reports.push({number:i+1,verified});
    }
  }
  return {id,status:result.status,facts:evidence?.facts,rawVerified,indexVerified,reports,
    representationPreserved:result.delivery?.representationPreserved??null,
    damaged:rawVerified===false||indexVerified===false||reports.some(r=>!r.verified)};
}
