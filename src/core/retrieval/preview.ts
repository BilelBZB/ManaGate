import {promises as fs} from "node:fs";
import type {ResultStore} from "../storage/store.js";
import {renderObservation} from "../../reducers/native-render.js";
import {visitRaw} from "./verified-raw.js";
import {readResultPage} from "./page.js";

/** Request a new presentation by age; visibility of earlier model context is never assumed. */
export async function previewEvidence(store:ResultStore,session:string,ref:string,stream:"stdout"|"stderr",age:number) {
  if(!Number.isSafeInteger(age)||age<0)throw Error("Supply a nonnegative age in turns");
  const id=await store.resolveResultId(session,ref);
  const files=store.paths(session,id);
  if((await fs.stat(files[stream])).size>512*1024) {
    // The existing page API returns its byte cursor and meters its emitted JSON.
    return JSON.stringify(await readResultPage(session,id,stream,0,8192,store));
  }
  const chunks:Buffer[]=[];
  await visitRaw(store,session,id,(_channel,chunk)=>chunks.push(chunk),stream);
  const raw=Buffer.concat(chunks).toString("utf8");
  let text=raw;
  if(age>=10 && stream==="stdout" && raw && (await fs.stat(files.stderr)).size===0){
    const meta=JSON.parse(await fs.readFile(files.metadata,"utf8"));
    const reduced=await store.readReduced(session,id);
    if(meta.exitCode===0 && !meta.timedOut && !meta.signal && (!reduced||reduced.status==="PASS") && !reduced?.integrity && !reduced?.diagnostics?.length){
      try{
        const preview:unknown=await renderObservation("age-preview",JSON.stringify({raw,id,stream,age}));
        if(typeof preview==="string")text=preview;
      }catch(error){
        if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
        // A source-only installation can serve its complete redacted evidence without a native renderer.
      }
    }
  }
  await store.recordRetrieval(session,id,"preview","cli",text);
  return text;
}
