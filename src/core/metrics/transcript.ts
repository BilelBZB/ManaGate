import {ExecCoverage} from "./exec-usage.js";
import {createReadStream} from "node:fs";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";

type RecordValue=Record<string,unknown>;
const obj=(v:unknown):RecordValue=>typeof v==="object" && v!==null && !Array.isArray(v)?v as RecordValue:{};
function integer(value:unknown){
  if(typeof value!=="number" || !Number.isSafeInteger(value)||value<0)return null;
  return value;
}

/** Decode JSONL once for both the historical counters and the optional offline projection.
 * A malformed line carries no payload outside the reader. A byte ceiling freezes a growing rollout.
 */
export async function* transcriptRows(file:string,options:{size?:number;fd?:import("node:fs/promises").FileHandle;onMalformed?:()=>void;onBytes?:(b:Buffer|string)=>void}={}){
  if(options.size===0)return;
  const input=createReadStream(file,{fd:options.fd,autoClose:true,start:0,end:options.size===undefined?undefined:options.size-1});
  if(options.onBytes)input.on("data",options.onBytes);
  try{
    for await(const line of createInterface({input,crlfDelay:Infinity})){
      if(!line.trim())continue;
      let row:RecordValue;
      try{row=obj(JSON.parse(line.replace(/^\uFEFF/,"")));}
      catch{if(!options.onMalformed)throw Error("Invalid transcript JSONL");options.onMalformed();continue;}
      yield row;
    }
  }finally{input.destroy();}
}

/** Read one Codex rollout JSONL. Only counters and opaque transcript evidence leave the parser. */
export async function transcriptMetrics(file:string){
  const digest=createHash("sha256");
  const metrics=await usageFromRows(transcriptRows(file,{onBytes:b=>{digest.update(b);}}));
  return {...metrics,transcriptSha256:digest.digest("hex")};
}

/** Shared counter rules for a full rollout or a privacy-filtered stream of usage rows. */
export async function usageFromRows(records:AsyncIterable<RecordValue>|Iterable<RecordValue>){
  const models=new Set<string>(),efforts=new Set<string>(),calls=new Set<string>(),completed=new Set<string>();
  let total:RecordValue|undefined,peakInput:number|null=null,first:number|null=null,last:number|null=null;
  const exec=new ExecCoverage();
  const requestEvents:{input:number;output:number;cached:number|null;reasoning:number|null;singleRequest:boolean}[]=[];
  let priorInput=0,priorOutput=0,priorCache:number|null=0,priorReason:number|null=0,compactions=0,execTurns=0;
  let previousTotal=0,unidentifiedCalls=0,unnamedTurns=0,rows=0;
  for await(const row of records){
    rows++;
    const p=obj(row.payload),stamp=typeof row.timestamp==="string"?Date.parse(row.timestamp):NaN;
    if(Number.isFinite(stamp)){first=first===null?stamp:Math.min(first,stamp);last=last===null?stamp:Math.max(last,stamp);}
    if(row.type==="item.completed")await exec.observe(obj(row.item));
    if(row.type==="turn.completed"){
      execTurns++;const u=obj(row.usage),n=integer(u.input_tokens),o=integer(u.output_tokens);
      if(n===null||o===null)throw Error("Invalid exec usage");
      const c=integer(u.cached_input_tokens),r=integer(u.reasoning_output_tokens);
      if((c??0)>n||(r??0)>o)throw Error("Inconsistent provider token subsets");
      priorInput+=n;priorOutput+=o;priorCache=priorCache===null||c===null?null:priorCache+c;priorReason=priorReason===null||r===null?null:priorReason+r;
      total={input_tokens:priorInput,output_tokens:priorOutput,cached_input_tokens:priorCache,reasoning_output_tokens:priorReason,total_tokens:priorInput+priorOutput};
    }
    if(row.type==="compacted" || row.type==="event_msg"&&p.type==="context_compacted")compactions++;
    if(row.type==="turn_context"){
      if(typeof p.model==="string")models.add(p.model);
      if(typeof p.effort==="string")efforts.add(p.effort);
    }
    if(row.type==="response_item" && ["function_call","custom_tool_call","local_shell_call"].includes(String(p.type))){
      if(typeof p.call_id==="string")calls.add(p.call_id);
      else unidentifiedCalls++;
    }
    if(row.type!=="event_msg")continue;
    if(p.type==="task_complete" || p.type==="turn_complete"){
      if(typeof p.turn_id==="string")completed.add(p.turn_id);
      else unnamedTurns++;
    }
    if(p.type!=="token_count")continue;
    const info=obj(p.info),next=obj(info.total_token_usage);
    const n=integer(next.input_tokens),out=integer(next.output_tokens);
    if(n===null||out===null)continue;
    if(n+out<previousTotal)throw Error("Cumulative provider counters reset. Use a single fresh rollout.");
    if(n<priorInput||out<priorOutput)throw Error("A cumulative counter decreased");
    const cache=integer(next.cached_input_tokens),reason=integer(next.reasoning_output_tokens),lastUsage=obj(info.last_token_usage);
    if(n+out!==previousTotal){
      const di=n-priorInput,do_=out-priorOutput,dc=cache===null||priorCache===null?null:cache-priorCache,dr=reason===null||priorReason===null?null:reason-priorReason;
      if(dc!==null&&(dc<0||dc>di)||dr!==null&&(dr<0||dr>do_))throw Error("Inconsistent provider request increments");
      requestEvents.push({input:di,output:do_,cached:dc,reasoning:dr,singleRequest:integer(lastUsage.input_tokens)===di&&integer(lastUsage.output_tokens)===do_});
    }
    priorInput=n;priorOutput=out;priorCache=cache;priorReason=reason;previousTotal=n+out;total=next;
    const used=integer(obj(info.last_token_usage).input_tokens);
    if(used!==null)peakInput=Math.max(peakInput??0,used);
  }
  if(!total)throw Error("Transcript contains no cumulative Codex usage");
  const cached=integer(total.cached_input_tokens),inputTokens=integer(total.input_tokens)!;
  const output=integer(total.output_tokens)!,reasoning=integer(total.reasoning_output_tokens);
  if((cached??0)>inputTokens || (reasoning??0)>output)throw Error("Inconsistent provider token subsets");
  return {rows,models:[...models],efforts:[...efforts],
    input:inputTokens,cached,uncached:cached===null?null:inputTokens-cached,output,reasoning,
    providerTotal:integer(total.total_tokens),turns:execTurns||completed.size+unnamedTurns,tools:execTurns?exec.shell+exec.mcp:calls.size+unidentifiedCalls,
    scope:execTurns?"exec-turn-aggregate":"rollout-usage-events",usageEvents:requestEvents,compactionMarkers:execTurns?null:compactions,execCoverage:execTurns?exec.summary():undefined,
    maxReportedRequestInput:peakInput,transcriptElapsedMs:first===null||last===null?null:last-first};
}
