import {createReadStream} from "node:fs";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";

type RecordValue=Record<string,unknown>;
const obj=(v:unknown):RecordValue=>typeof v==="object" && v!==null && !Array.isArray(v)?v as RecordValue:{};
function integer(value:unknown){
  if(typeof value!=="number" || !Number.isSafeInteger(value)||value<0)return null;
  return value;
}

/** Read one Codex rollout JSONL. Only counters and opaque transcript evidence leave the parser. */
export async function transcriptMetrics(file:string){
  const input=createReadStream(file);
  const digest=createHash("sha256");
  input.on("data",chunk=>digest.update(chunk));
  const models=new Set<string>(),efforts=new Set<string>(),calls=new Set<string>(),completed=new Set<string>();
  let total:RecordValue|undefined,peakInput:number|null=null,first:number|null=null,last:number|null=null;
  let previousTotal=0,unidentifiedCalls=0,unnamedTurns=0,rows=0;
  try{
    for await(const line of createInterface({input,crlfDelay:Infinity})){
      if(!line.trim())continue;
      rows++;
      const row=obj(JSON.parse(line)),p=obj(row.payload),stamp=typeof row.timestamp==="string"?Date.parse(row.timestamp):NaN;
      if(Number.isFinite(stamp)){first=first===null?stamp:Math.min(first,stamp);last=last===null?stamp:Math.max(last,stamp);}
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
      previousTotal=n+out;total=next;
      const used=integer(obj(info.last_token_usage).input_tokens);
      if(used!==null)peakInput=Math.max(peakInput??0,used);
    }
  }finally{input.destroy();}
  if(!total)throw Error("Transcript contains no cumulative Codex usage");
  const cached=integer(total.cached_input_tokens),inputTokens=integer(total.input_tokens)!;
  const output=integer(total.output_tokens)!,reasoning=integer(total.reasoning_output_tokens);
  if((cached??0)>inputTokens || (reasoning??0)>output)throw Error("Inconsistent provider token subsets");
  return {transcriptSha256:digest.digest("hex"),rows,models:[...models],efforts:[...efforts],
    input:inputTokens,cached,uncached:cached===null?null:inputTokens-cached,output,reasoning,
    providerTotal:integer(total.total_tokens),turns:completed.size+unnamedTurns,tools:calls.size+unidentifiedCalls,
    maxReportedRequestInput:peakInput,transcriptElapsedMs:first===null||last===null?null:last-first};
}
