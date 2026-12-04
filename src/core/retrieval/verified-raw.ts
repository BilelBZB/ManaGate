import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import type {ResultStore} from "../storage/store.js";

export type Channel="stdout"|"stderr";

/** Authenticate the same bytes consumed by the visitor before allowing its output to leave Mana. */
export async function visitRaw(store:ResultStore,session:string,id:string,
  visit:(channel:Channel,chunk:Buffer)=>void, wanted?:Channel){
  const paths=store.paths(session,id);
  const expected=(await store.readReduced(session,id))?.delivery?.rawSha256;
  const sums=await Promise.all((["stdout","stderr"] as const).map(async channel=>{
    if(!expected && wanted && wanted!==channel)return "";
    const hash=expected?createHash("sha256"):undefined;
    for await(const part of createReadStream(paths[channel])){
      const chunk=part as Buffer;
      hash?.update(chunk);
      if(!wanted || wanted===channel)visit(channel,chunk);
    }
    return hash?.digest("hex")??"";
  }));
  if(expected && createHash("sha256").update(sums.join(":")).digest("hex")!==expected)
    throw Error("RAW integrity mismatch for "+id);
}

/** Read the verified combined text for operations which already require a complete scan. */
export async function readCombined(session:string,id:string,store:ResultStore){
  const chunks:{stdout:Buffer[];stderr:Buffer[]}={stdout:[],stderr:[]};
  await visitRaw(store,session,id,(channel,chunk)=>chunks[channel].push(chunk));
  const stdout=Buffer.concat(chunks.stdout).toString("utf8"),stderr=Buffer.concat(chunks.stderr).toString("utf8");
  return stderr ? stdout+(stdout && !stdout.endsWith("\n")?"\n":"")+stderr : stdout;
}

/** Verify an existing pair before exposing a derived diagnostic or a cached search. */
export async function verifyRaw(store:ResultStore,session:string,id:string){
  const expected=(await store.readReduced(session,id))?.delivery?.rawSha256;
  if(!expected)return;
  const {evidenceHash}=await import("../context/raw-delta.js");
  if(await evidenceHash(store.paths(session,id))!==expected)throw Error("RAW integrity mismatch for "+id);
}
