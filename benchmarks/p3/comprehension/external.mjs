import fs from "node:fs/promises";
import {publicSources} from "./fixture.mjs";
import {sha} from "../storage.mjs";
import {redactSensitiveText} from "../../../dist/core/redaction/value.js";

export const version=process.env.MANA_P3A_PROTOCOL??"v2";
if(!["v2","v3"].includes(version))throw Error("Unsupported public protocol");
const manifest=await fs.readFile(new URL("./protocol-"+version+".json",import.meta.url));
export const protocol=JSON.parse(manifest),protocolSha256=sha(manifest);
const instruction=await fs.readFile(new URL("./mission-"+version+".md",import.meta.url));
if(sha(instruction)!==protocol.missionSha256)throw Error("Public instruction digest mismatch");
export const prompt=instruction.toString("utf8"),mission=protocol.mission;

/** Load only the original public blobs. No filesystem location for a private answer is needed. */
export function sources(){
  const input=publicSources(protocol.revision);
  if(input.revision!==protocol.fixtureSha256)throw Error("Public fixture mismatch");
  return input;
}

/** Validate structure and citation coordinates only. Missing or wrong facts belong to the external grader. */
export function inspectFormat(raw,files){
  if(typeof raw!=="string"||Buffer.byteLength(raw)>65536)return "missing-or-oversize";
  let data;
  try{data=JSON.parse(raw);}catch{return "invalid-json";}
  const keys=(obj,expected)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join()===expected;
  if(!keys(data,"facts")||!Array.isArray(data.facts)||data.facts.length>protocol.ids.length)return "invalid-schema";
  const seen=new Set();
  for(const fact of data.facts){
    if(!keys(fact,"answer,id,references")||!protocol.ids.includes(fact.id)||seen.has(fact.id)||
      typeof fact.answer!=="string"||!Array.isArray(fact.references)||fact.references.length>protocol.maxReferences)return "invalid-schema";
    seen.add(fact.id);
    for(const ref of fact.references){
      const parts=typeof ref==="string"&&/^([^:\r\n]+):([1-9]\d*)-([1-9]\d*)$/.exec(ref);
      if(!parts||!files.has(parts[1]))return "outside-fixture-or-invalid-reference";
      const [,file,a,b]=parts,start=Number(a),end=Number(b),lines=files.get(file).split("\n");
      if(lines.at(-1)==="")lines.pop();
      if(end<start||end-start+1>protocol.maxLines||end>lines.length)return "outside-fixture-or-invalid-reference";
    }
  }
  return "valid-format";
}

/** Bind the submitted bytes to the last completed message before a successfully drained final turn. */
export function collect(events,complete,files){
  if(!complete)return {raw:null,digest:null,format:"incomplete"};
  const event=events.filter(e=>e.type==="item.completed"&&e.item?.type==="agent_message").at(-1);
  const raw=event?.item.text,digest=event?.originalAnswerSha256??null;
  if(typeof raw!=="string"||sha(raw)!==digest)return {raw:null,digest,format:"original-unavailable"};
  return {raw,digest,format:inspectFormat(raw,files)};
}

/** Publish verbatim only inert identifiers and citations drawn from the public corpus. Never repair an answer. */
export function publishable(raw,files){
  if(typeof raw!=="string"||Buffer.byteLength(raw)>65536||redactSensitiveText(raw)!==raw||
    /[^A-Za-z0-9_$.,:{}[\]"/\s-]/.test(raw)||/(?:[A-Za-z]:[\\/]|\/\/|\.\.\/|@)/.test(raw))return false;
  const vocabulary=new Set(("facts id answer references "+prompt).match(/[A-Za-z_$][\w$]*/g));
  const unknown=new Set((raw.match(/[A-Za-z_$][\w$]*/g)??[]).filter(s=>!vocabulary.has(s)));
  for(const [name,body] of files){
    if(!unknown.size)break;
    for(const token of (name+"\n"+body).match(/[A-Za-z_$][\w$]*/g)??[])unknown.delete(token);
  }
  return !unknown.size;
}

/** All arms must complete activation and collection for the precise public protocol. */
export function qualifiesExternal(r,head){
  const cases=["valid-format","invalid-json","outside-fixture-or-invalid-reference"];
  return r?.kind==="external-format-rehearsal"&&r.head===head&&r.dirty===false&&r.complete===true&&
    r.protocolSha256===protocolSha256&&r.fixtureSha256===protocol.fixtureSha256&&r.cases?.length===3&&
    protocol.matrix.slice(0,3).every((arm,i)=>{
      const c=r.cases[i],b=c?.boundary;
      return c?.arm===arm&&c.format===cases[i]&&c.exact===true&&c.threadStarted===true&&b?.arm===arm&&b.passed===true&&b.shell?.mode==="workspace-write"&&(version!=="v3"||b.vault?.fixture==="allowed"&&b.vault?.list==="denied"&&b.vault?.read==="denied")&&
        (arm==="H0"?["inside","cwd","operand"].every(k=>b.mcp?.[k]===true):b.mcp===null);
    });
}
