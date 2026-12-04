import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {transcriptRows,usageFromRows} from "../../dist/core/metrics/transcript.js";
import {redactSensitiveText as mask,redactCommandArgs} from "../../dist/core/redaction/value.js";
import ts from "typescript";
import {cellInfo,toolInfo,recordedShell} from "./cells.mjs";

export const hash=s=>createHash("sha256").update(s).digest("hex");
const safeText=x=>typeof x==="string"?mask(x):"";
const object=x=>x!==null && typeof x==="object"&&!Array.isArray(x)?x:{};
const json=x=>{try{return JSON.parse(x);}catch{return null;}};
const usage=x=>Object.fromEntries(["input_tokens","cached_input_tokens","output_tokens","reasoning_output_tokens","total_tokens"].filter(k=>typeof x?.[k]==="number").map(k=>[k,x[k]]));
const shellNames=new Set(["exec_command","shell_command","shell","local_shell","Bash"]);
const clipped=s=>/…\s*\d+ tokens truncated|\.\.\.\s*\d+ tokens truncated|\[output truncated\]|Output truncated to \d+|Warning: truncated output \(original token count:/i.test(s);

/** Accept static literal command evidence only. No evaluation, variable expansion or script execution. */
function oneInvocation(code){
  if(typeof code!=="string" || code.length>131072 || !code.includes("exec_command"))return;
  const ast=ts.createSourceFile("capture.js",code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const hits=[];
  function walk(n){
    if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="exec_command"){
      const arg=n.arguments[0],fields={};
      if(arg && ts.isObjectLiteralExpression(arg))for(const p of arg.properties){
        if(ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer))fields[p.name.getText(ast).replace(/^["']|["']$/g,"")]=p.initializer.text;
      }
      hits.push(fields);
    }
    ts.forEachChild(n,walk);
  }
  walk(ast);
  if(hits.length===1 && hits[0].cmd && !/\b(?:eval|load|write_stdin)\s*\(/.test(code))return hits[0];
}

/** Decode nested JSON text before applying the common PEM/credential policy to decoded strings. */
function maskedPayload(value,depth=0){
  if(typeof value==="string"){
    const trimmed=value.trimStart();
    if(depth<6 && (trimmed.startsWith("{") || trimmed.startsWith("["))){
      const parsed=json(value);
      if(parsed && typeof parsed==="object"){
        const sanitized=maskedPayload(parsed,depth+1);
        if(JSON.stringify(sanitized)!==JSON.stringify(parsed))return JSON.stringify(sanitized);
      }
    }
    return mask(value);
  }
  if(Array.isArray(value))return value.map(v=>maskedPayload(v,depth+1));
  if(value && typeof value==="object"){
    // Apply the common JSON-member rules as well as policy on individual decoded values.
    const result=Object.fromEntries(Object.entries(value).map(([k,v])=>[mask(k),maskedPayload(v,depth+1)]));
    const encoded=JSON.stringify(result),redacted=mask(encoded);
    return redacted===encoded?result:(json(redacted)??"[REDACTED]");
  }
  return value;
}

/** Parse an actual shell result envelope; keep its original bytes around the reduction where possible. */
function outputView(value,isShell,codeMode){
  const blocks=Array.isArray(value);
  let multimedia=false;
  const texts=blocks?value.flatMap(b=>{
    if(["input_text","output_text","text"].includes(b?.type)&&typeof b.text==="string")return [{type:b.type,text:maskedPayload(b.text)}];
    multimedia=true;return [];
  }):[];
  const outer=blocks?JSON.stringify(texts):typeof value==="string"?maskedPayload(value):"";
  const envelopes=blocks && codeMode?texts.map((b,i)=>({i,v:json(b.text)})).filter(({v})=>v && typeof v.chunk_id==="string" && typeof v.output==="string"):[];
  const slot=envelopes.length===1?envelopes[0].i:texts.length===1?0:-1;
  const single=blocks?texts[slot]?.text:outer;
  const wrap=s=>blocks?JSON.stringify(texts.map((b,i)=>i===slot?{...b,text:s}:b)):s;
  const base={wire:outer,partial:multimedia||clipped(outer),multimedia};
  if(typeof value!=="string"&&!blocks)return {...base,unsupported:true};
  if(single===undefined||(!codeMode&&!isShell))return base;
  const v=object(json(single));
  if(typeof v.output==="string" && (typeof v.chunk_id==="string" || typeof v.metadata==="object")){
    const body=mask(v.output),exit=v.exit_code??v.metadata?.exit_code;
    // Unverified metadata and pretty printing stay in the original baseline. Only replace this JSON string.
    const token=JSON.stringify(v.output),at=single.indexOf(token,single.indexOf('"output"')+8);
    if(at<0 || single.slice(at,at+token.length)!==token)return base;
    const frame=s=>wrap(single.slice(0,at)+JSON.stringify(s)+single.slice(at+token.length));
    return {...base,wire:frame(body),body,frame,exit:Number.isInteger(exit)?exit:null,partial:base.partial||v.session_id!=null&&exit==null||clipped(body)};
  }
  if(codeMode)return base;
  const m=/^(?:Chunk ID:[^\n]*\n)?(?:Wall time:[^\n]*\n)?(?:Process exited with code|Exit code:)\s*(-?\d+)\r?\n(?:Wall time:[^\n]*\n)?(?:Original token count:[^\n]*\n)?(?:Final output|Output):\r?\n/i.exec(single);
  if(m)return {...base,body:single.slice(m[0].length),exit:Number(m[1]),frame:s=>wrap(m[0]+s)};
  return {...base,body:single,exit:null,frame:wrap};
}

/** Associate emitted chunks positionally only when the AST proves that exact emission order. */
function bindCell(out,call){
  if(!call.plan?.length)return;
  const decoded=json(out.wire),blocks=Array.isArray(decoded)?decoded:null;
  const slots=blocks?blocks.map((b,i)=>({i,text:b.text})):[{i:0,text:out.wire}];
  const completed=blocks && slots.length===call.plan.length+1 && /^Script completed(?:\r?\n|$)/.test(slots[0].text);
  if(completed)slots.shift();
  if(!completed && call.plan.some(p=>p.projection==="body"))return;
  if(slots.length!==call.plan.length)return;
  const ids=new Set(),parts=[];
  for(const [j,slot] of slots.entries()){
    const command=call.plan[j],v=json(slot.text);
    let view;
    if(command.projection==="body")view={body:slot.text,exit:null,frame:s=>s,partial:clipped(slot.text)};
    else{
      if(typeof v?.chunk_id!=="string"||!v.chunk_id||ids.has(v.chunk_id)||typeof v.output!=="string")return;
      ids.add(v.chunk_id);view=outputView(slot.text,true,true);
    }
    if(typeof view.body!=="string")return;
    parts.push({...view,cmd:command.cmd,replayShell:command.replayShell??call.hostShell,shell:true,cwd:command.cwdKnown?(command.workdir??call.cwd):"",fileRead:""});
  }
  function frameParts(values){
    const framed=values.map((s,i)=>parts[i].frame(s));
    if(!blocks)return framed[0];
    const copy=blocks.slice();for(const [i,slot] of slots.entries())copy[slot.i]={...blocks[slot.i],text:framed[i]};
    return JSON.stringify(copy);
  }
  if(frameParts(parts.map(p=>p.body))!==out.wire)return;
  return {parts,frameParts};
}

function shellInfo(p,cwd,legacy){
  const name=String(p.name??"").replace(/^functions\./,""),type=p.type;
  const args=object(typeof p.arguments==="string"?json(p.arguments):p.arguments);
  const codeMode=type==="custom_tool_call" && name==="exec";
  const meta=codeMode?cellInfo(p.input):toolInfo(name,type);
  const data=codeMode?(legacy?oneInvocation(p.input):meta.plan?.length===1?meta.plan[0]:undefined):type==="local_shell_call"?object(p.action):args;
  const cmd=data?.cmd??data?.command;
  const shell=type==="local_shell_call"||shellNames.has(name)||codeMode&&typeof cmd==="string";
  const fileRead=["read_file","Read","read"].includes(name) ? safeText(args.file_path??args.path??args.file) : "";
  const hostShell=/^[a-z]:[\\/]|^\\\\/i.test(cwd)?"powershell":undefined;
  return {...meta,hostShell,replayShell:(codeMode?data?.replayShell:recordedShell(data?.shell))??hostShell,cellKey:codeMode&&(p.call_id??p.id)?hash(String(p.call_id??p.id)):null,waitId:name==="wait"&&typeof args.cell_id==="string"?args.cell_id:null,shell,codeMode,fileRead,cmd:Array.isArray(cmd)&&cmd.every(s=>typeof s==="string")?redactCommandArgs(cmd):safeText(cmd),
    cwd:safeText(data?.workdir??data?.cwd??cwd)};
}

/** Read one authorized snapshot. Only masked output and literal command metadata enter volatile replay state. */
export async function readSession(entry,{legacy=false}={}){
  const events=[],counts={malformed:0,duplicate:0,orphan:0,missing:0,partial:0,multimedia:0,calls:0,hooks:0};
  const pendingCells=new Map();
  const calls=new Map(),outputs=new Set(),pending=new Set(),turns=new Set(),usageRows=[],requests=[];
  let cwd="",identity=null,format=false,execFormat=false,cumulative=-1,compacted=false,sessionStartHooks=0;
  let index=0,stamp=0,usageBad=false,anon=0,lastTotals;
  function observe(call,value,id){
    // A yielded cell can be resumed by its explicit ID. An intermediate payload destroys the
    // positional proof for a later wait. Only an untouched final emission can inherit the plan.
    const blocks=Array.isArray(value)?value:null;
    const header=typeof value==="string"?value:["text","input_text","output_text"].includes(blocks?.[0]?.type)?blocks[0].text:null;
    const emptyYield=(!blocks||blocks.length===1)&&typeof header==="string"&&/^Script running with cell ID [A-Za-z0-9_-]+\r?\nWall time[: ]+[^\r\n]+\r?\nOutput:\s*$/.test(header);
    const running=typeof header==="string"?/^Script running with cell ID ([A-Za-z0-9_-]+)\r?\nWall time[: ]/.exec(header):null;
    const completed=typeof header==="string"&&/^Script completed\r?\nWall time[: ]/.test(header);
    if(!legacy&&call.waitId){
      const origin=pendingCells.get(call.waitId);
      if(completed&&origin)call={...origin,tool:call.tool,toolType:call.toolType,continuation:true};
      if(!running||running[1]!==call.waitId||!emptyYield)pendingCells.delete(call.waitId);
    }else if(!legacy&&call.codeMode&&running){
      const key=running[1];
      if(pendingCells.has(key)||!emptyYield)pendingCells.set(key,null);
      else pendingCells.set(key,call);
    }
    let out=outputView(value,call.shell,call.codeMode);
    if(!legacy && call.codeMode){
      const bound=bindCell(out,call);
      if(bound){
        const {parts,frameParts}=bound;
        const partial=out.partial||parts.some(p=>p.partial);
        out=parts.length===1?{...out,...parts[0],wire:out.wire,frame:s=>frameParts([s]),partial,bound:true}:
          {...out,body:undefined,parts,frameParts,partial,bound:true};
      }else out={...out,bound:false};
    }
    out.truncated=clipped(out.wire);
    out.pending=!!running;
    if(!legacy&&running){out.partial=true;out.bound=false;}
    const token=id?hash(JSON.stringify([id,out.wire])):null;
    if(token&&outputs.has(token)){counts.duplicate++;return;}
    if(token)outputs.add(token);
    if(out.partial)counts.partial++;
    if(out.multimedia)counts.multimedia++;
    events.push({type:"observation",at:index,time:stamp,...call,...out});
    compacted=false;
  }
  const fd=await fs.open(entry.file,"r");
  try{
    const stat=await fd.stat({bigint:true});
    const real=await fs.realpath(entry.file);
    if(real!==entry.file || String(stat.dev)+"/"+String(stat.ino)!==entry.identity&&stat.ino!==0n || Number(stat.size)<entry.size)
      throw Error("Source changed before snapshot");
    for await(const row of transcriptRows(entry.file,{fd,size:entry.size,onMalformed:()=>counts.malformed++})){
      index++;const p=object(row.payload),type=row.type;
      const t=Date.parse(row.timestamp);if(Number.isFinite(t))stamp=t;
      if(type==="session_meta"){format=true;cwd=safeText(p.cwd);if(p.id)identity=hash(String(p.id));}
      if(type==="turn_context" && p.cwd)cwd=safeText(p.cwd);
      if(type==="compacted" || type==="event_msg" && p.type==="context_compacted"){
        if(!compacted){events.push({type:"compaction",at:index,time:stamp});compacted=true;}continue;
      }
      if(type==="event_msg" && ["hook_started","hook_completed"].includes(p.type)&&p.type==="hook_started"){
        counts.hooks++;if(p.hook_event==="SessionStart"||p.event_name==="SessionStart")sessionStartHooks++;
      }
      if(type==="event_msg" && p.type==="task_started"){
        if(!p.turn_id||!turns.has(p.turn_id))events.push({type:"turn",at:index});
        if(p.turn_id)turns.add(p.turn_id);
      }
      if(type==="event_msg" && p.type==="token_count"){
        const info=object(p.info),total=usage(info.total_token_usage);
        if(!Object.keys(total).length)continue;
        format=true;const sum=total.input_tokens+total.output_tokens;
        if(!Number.isSafeInteger(sum)||total.cached_input_tokens>total.input_tokens || total.reasoning_output_tokens>total.output_tokens ||
            total.total_tokens!=null&&total.total_tokens!==sum)usageBad=true;
        if(lastTotals && sum===cumulative && ["input_tokens","output_tokens","cached_input_tokens","reasoning_output_tokens"].some(k=>lastTotals[k]!==total[k]))usageBad=true;
        lastTotals=total;
        usageRows.push({type,payload:{type:p.type,info:{total_token_usage:total,last_token_usage:usage(info.last_token_usage)}}});
        if(sum!==cumulative && sum>0){requests.push({at:index,scope:"usage"});cumulative=sum;}
      }
      if(type==="turn.completed"){
        const key=row.turn_id??row.id;
        if(key && turns.has("exec/"+key)){counts.duplicate++;continue;}
        if(key)turns.add("exec/"+key);
        execFormat=true;const u=usage(row.usage);
        usageRows.push({type,usage:u});requests.push({at:index,scope:"exec",input:u.input_tokens,cached:u.cached_input_tokens??null});
      }
      if(type==="response_item" && ["function_call","local_shell_call","custom_tool_call"].includes(p.type)){
        format=true;const id=p.call_id??p.id;
        if(id&&calls.has(id)){counts.duplicate++;continue;}
        counts.calls++;if(id){calls.set(id,shellInfo(p,cwd,legacy));pending.add(id);}else counts.missing++;
      }
      if(type==="response_item" && ["function_call_output","local_shell_call_output","custom_tool_call_output"].includes(p.type)){
        const id=p.call_id??p.id,call=calls.get(id);
        if(!call)counts.orphan++;
        if(p.output==null){if(!pending.has(id))counts.missing++;continue;}
        observe(call??{...toolInfo(null,"unassociated"),shell:false,codeMode:false,cmd:"",cwd:""},p.output,id);
        pending.delete(id);
      }
      if(type==="item.completed"){
        const i=object(row.item);
        if(!["command_execution","mcp_tool_call"].includes(i.type))continue;
        if(i.id&&calls.has(i.id)){counts.duplicate++;continue;}
        if(i.id)calls.set(i.id,true);
        execFormat=true;counts.calls++;const value=i.type==="command_execution"?i.aggregated_output:i.result?.content;
        if(typeof value!=="string"&&!Array.isArray(value)){counts.missing++;continue;}
        observe({...toolInfo(i.type==="command_execution"?"shell":i.tool?("mcp__"+i.server+"__"+i.tool):null,i.type),shell:i.type==="command_execution",codeMode:false,cmd:safeText(i.command),cwd},value,i.id??"anon"+ ++anon);
        if(Number.isInteger(i.exit_code))events.at(-1).exit=i.exit_code;
      }
    }
  }finally{await fd.close();}
  counts.missing+=pending.size;
  let provider=null;
  try{
    if(usageBad||format&&execFormat&&usageRows.some(r=>r.type==="event_msg")&&usageRows.some(r=>r.type==="turn.completed"))throw Error();
    if(usageRows.length){
      const m=await usageFromRows(usageRows);
      provider={input:m.input,cached:m.cached,uncached:m.uncached,output:m.output,reasoning:m.reasoning,total:m.providerTotal};
      const deltas=m.usageEvents;
      if(deltas.length)for(const [i,r] of requests.entries())Object.assign(r,{input:deltas[i]?.input,cached:deltas[i]?.cached??null,single:deltas[i]?.singleRequest??false});
    }
  }catch{usageBad=true;}
  if(usageBad)for(const r of requests){delete r.input;delete r.cached;}
  return {identity,events,counts,requests,provider,usageBad,sessionStartHooks,recognized:format||execFormat};
}
