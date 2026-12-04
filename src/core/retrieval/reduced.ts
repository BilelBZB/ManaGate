import {createHash} from "node:crypto";
import {SessionStateStore} from "../state/store.js";
import type {ResultStore} from "../storage/store.js";

/** A span references the canonical redacted result, whose coordinates may differ from either RAW stream. */
export async function showReduced(store:ResultStore,session:string,id:string,range?:string){
  const reduced=await store.readReduced(session,id);
  if(!reduced)return;
  let expected=reduced.delivery?.canonicalSha256 ?? reduced.delivery?.span?.expandedSha;
  if(!expected && range!==undefined){
    const scope=await new SessionStateStore(store.getHome()).presentationScope(session);
    expected=scope.observations.find(a=>a.id===id && a.mode==="full")?.textSha;
    if(!expected){
      for(const a of scope.observations.filter(a=>a.mode==="spans")){
        const contract=(await store.readReduced(session,a.id))?.delivery?.span;
        expected=contract?.dependencies.find(d=>d.id===id)?.textSha;
        if(expected)break;
      }
    }
    if(!expected)throw Error("Canonical range has no verifiable receipt");
  }
  if(expected && createHash("sha256").update(reduced.text).digest("hex")!==expected)
    throw Error("Canonical evidence integrity mismatch for "+id);
  if(range===undefined){
    await store.recordRetrieval(session,id,"show","cli",reduced.text,undefined,{kind:"full"});
    if(expected && reduced.delivery?.mode==="full"){
      const {consumerKey}=await import("../context/delivery.js");
      // A missed optional receipt leaves the conservative historical score in force.
      await new SessionStateStore(store.getHome()).markRecalled(session,id,expected,consumerKey()).catch(()=>undefined);
    }
    return reduced.text;
  }
  const numbers=/^([1-9]\d*)-([1-9]\d*)$/.exec(range);
  const first=Number(numbers?.[1]),last=Number(numbers?.[2]),lines=reduced.text.split("\n");
  if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first>last||last>lines.length)
    throw Error("Invalid canonical line range (expected first-last)");
  const text=lines.slice(first-1,last).join("\n");
  await store.recordRetrieval(session,id,"show","cli",text,undefined,{kind:"reduced",ranges:[[first-1,last]]});
  return text;
}
