import fs from "node:fs/promises";
import path from "node:path";
import {ResultStore} from "../../dist/core/storage/store.js";
import {SessionStateStore} from "../../dist/core/state/store.js";
import {reduceExecution} from "../../dist/core/execution/execute.js";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {collectSessionStats} from "../../dist/core/metrics/stats.js";
import {readLineWindow} from "../../dist/core/retrieval/lines.js";
import {showReduced} from "../../dist/core/retrieval/reduced.js";
import {readCombined} from "../../dist/core/retrieval/verified-raw.js";
import {redactCommandArgs} from "../../dist/core/redaction/value.js";
import {minimalGuide} from "../../dist/core/integration/minimal.js";
import {armTotals,charge} from "./measure.mjs";
import {hash} from "./transcript.mjs";

const schema=JSON.parse(await fs.readFile(new URL("../reports/mcp-profiles-2026-12-03.json",import.meta.url))).rows.find(r=>r.profile==="full").schemaTokens;
const guide=await countTokens(minimalGuide);
const idOf=n=>hash("replay-observation:"+n).slice(0,8).toUpperCase();
const q=(xs,f)=>xs.length?xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*f)-1]:null;
const contains=(text,line)=>text.includes(line);

/** The regular ResultStore owns every receipt. All arms share only the immutable masked stdout/stderr. */
class ReplayStore extends ResultStore{
  constructor(home,source){super(home);this.source=source;}
  paths(session,id){
    const paths=super.paths(session,id),raw=this.source.paths("EVIDENCE",id);
    return {...paths,stdout:raw.stdout,stderr:raw.stderr};
  }
}
export async function materialize(s,root){
  const source=new ResultStore(path.join(root,"evidence"));
  for(const e of s.events.filter(e=>e.eligible)){
    e.id=idOf(e.at);
    const p=await source.create("EVIDENCE",e.id);
    await fs.writeFile(p.stdout,e.body,{flag:"wx",mode:0o600});await fs.writeFile(p.stderr,"",{flag:"wx",mode:0o600});
  }
  return source;
}

/** Resolve only omitted evidence through existing retrieval entry points, once per target/range per generation. */
async function recalls(scenario,r,e,session,store,cache){
  const bodies=[],requests=[],responses=[];
  async function get(id,range,raw=false){
    const key=[id,range?.join("-")??"all",raw].join("/");
    if(!cache.has(key)){
      let reply,text,command;
      if(range && raw){
        const result=await readLineWindow(store,session,id,"stdout",range[0],range[1]-range[0]+1);
        reply=JSON.stringify(result);text=result.text;
        command=["mana","recall",id,"--lines","stdout",range[0],range[1]-range[0]+1].join(" ");
      }else if(raw){
        text=await readCombined(session,id,store);
        await store.recordRetrieval(session,id,"raw","cli",text,undefined,{kind:"full"});
        reply=text;command="mana debug raw "+id;
      }else{
        const span=range?.join("-");text=await showReduced(store,session,id,span);
        if(text===undefined)throw Error("Missing replay evidence");
        reply=text+"\n";command=["mana","result","show",id,span].filter(Boolean).join(" ");
      }
      requests.push(await countTokens(command));responses.push(await countTokens(reply));cache.set(key,text);
    }
    bodies.push(cache.get(key));
  }
  const spans=r.delivery?.span,mode=r.delivery?.mode;
  if(scenario==="full"){
    if(spans){for(const dep of spans.dependencies)await get(dep.id);}
    else if(r.lossy || ["reference","pack","delta","unchanged","diagnostics"].includes(mode)){
      const id=mode==="unchanged"&&r.delivery.base?r.delivery.base:e.id;
      // Use a verified RAW stream where a reduced body itself still omits input.
      const saved=await store.readReduced(session,id);
      const raw=r.lossy && (!saved || !saved.text.includes(e.body.trimEnd()));
      await get(id,undefined,raw);
    }
  }else if(scenario==="targeted"){
    const missing=[...e.facts].filter(([line])=>!contains(r.text,line));
    const groups=new Map();
    for(const [fact,i] of missing){
      let id=e.id,n=i+1,raw=true;
      for(const seg of spans?.segments??[]){
        const target=await store.readReduced(session,seg.target);
        const j=target?.text.split("\n").slice(seg.source,seg.source+seg.length).findIndex(l=>l.trimEnd()===fact.trimEnd());
        if(j>=0){id=seg.target;n=seg.source+j+1;raw=false;break;}
      }
      const k=id+"/"+raw,b=groups.get(k)??{id,raw,lines:new Set()};b.lines.add(n);groups.set(k,b);
    }
    for(const {id,raw,lines} of groups.values()){
      let start=0,end=0;
      for(const n of [...lines].sort((a,b)=>a-b)){
        if(start && (end+1!==n||n-start>=200)){await get(id,[start,end],raw);start=0;}
        if(!start)start=n;end=n;
      }
      if(start)await get(id,[start,end],raw);
    }
  }
  return {bodies,requests,responses};
}

/** Run ordered observations under one generation-aware consumer and one project-scoped engine book. */
export async function simulate(s,{root,source,project,arm,scenario,trained=false,onObservation}){
  const session=trained?"TRAINED":"COLD",home=path.join(root,arm,scenario);
  const store=new ReplayStore(home,source),ledger=new SessionStateStore(home),cache=new Map(),t=armTotals(),times=[];
  process.env.MANA_CONTEXT_MODE=arm==="M"?"minimal":"adaptive";
  process.env.MANA_ENGINE_FEEDBACK=arm==="fixed"?"fixed":"adaptive";process.env.MANA_CONTEXT_ID=session;
  process.env.MANA_HOME=home;process.env.MANA_REPLAY_ARM=arm;
  t.instructions=arm==="M"?guide:0;t.schemas=arm==="M"||arm==="N"?0:schema;
  const n=s.requests.length?s.requests:s.events.filter(e=>e.type==="turn");
  charge(t,t.instructions+t.schemas,{turns:n.length,cached:n.reduce((a,r)=>a+(r.input>0&&r.cached!=null?r.cached/r.input:0),0),unknown:n.filter(r=>!(r.input>0&&r.cached!=null)).length});
  const realNow=Date.now;
  try{
    for(const e of s.events){
      if(e.type==="compaction"){cache.clear();if(arm!=="N")await ledger.forgetPresentations(session);continue;}
      if(e.type!=="observation")continue;
      let wire=e.rawTokens,body=e.sourceTokens,text=e.body??e.wire,extra=[],request=0,response=0,mode="passthrough";
      const apply=arm!=="N"&&e.eligible && (arm!=="M"||e.route&&["specialized","filter","generic"].includes(e.route.mode));
      if(apply){
        const start=performance.now(),logical=e.time || 1700000000000+e.at;
        Date.now=()=>logical;
        const p=await store.create(session,e.id),stamp=new Date(logical).toISOString();
        const execution={id:e.id,sessionId:session,consumerId:session,source:"cli",captureOrigin:"client",executable:e.exe,args:redactCommandArgs(e.args),
          cwd:project,startedAt:stamp,finishedAt:stamp,durationMs:0,exitCode:e.exit,signal:null,timedOut:false,
          normalizedEnvironment:{},securityClass:"NORMAL",stdoutPath:p.stdout,stderrPath:p.stderr};
        await store.writeJson(p.metadata,execution);
        const r=await reduceExecution(execution,store);
        times.push(performance.now()-start);
        text=r.text;mode=r.delivery.mode;body=await countTokens(text);wire=await countTokens(e.frame(text));
        const decision=r.delivery.engine;
        if(decision){t.estimatedNet+=decision.estimatedNet;t.explorations+=Number(decision.exploring);}
        const recall=await recalls(scenario,r,e,session,store,cache);
        extra=recall.bodies;request=recall.requests.reduce((a,b)=>a+b,0);response=recall.responses.reduce((a,b)=>a+b,0);
        t.recalls+=recall.responses.length;
        Date.now=realNow;
      }
      t.decisions[mode]=(t.decisions[mode]??0)+1;t.observations++;t.bodyTokens+=body;t.envelopeTokens+=wire-body;t.delivered+=wire;
      t.recallRequest+=request;t.recallResponse+=response;
      t.criticalTotal+=e.critical.size;t.factsTotal+=e.facts.size;
      for(const fact of e.critical)if(contains(text,fact))t.criticalPresent++;
      for(const fact of e.facts.keys())if(contains(text,fact)||extra.some(b=>contains(b,fact)))t.factsAfterRecall++;
      charge(t,wire+request+response,e.exposure);
      const bucket=t.byFamily[e.family]??={observations:0,tokens:0,estimatedCumulative:0};
      bucket.observations++;bucket.tokens+=wire+request+response;bucket.estimatedCumulative+=(wire+request+response)*e.exposure.turns;
      if(onObservation)await onObservation({arm,scenario,trained,ordinal:e.at,family:e.family,tokens:wire,body,envelope:wire-body,
        recallRequest:request,recallResponse:response,turns:e.exposure.turns,mode});
    }
  }finally{Date.now=realNow;}
  if(arm!=="N"){
    const stats=await collectSessionStats(session,store);
    let lines="";try{lines=await fs.readFile(path.join(home,"sessions",session,"retrievals.jsonl"),"utf8");}catch(e){if(e.code!=="ENOENT")throw e;}
    for(const row of lines.trim().split("\n").filter(Boolean).map(JSON.parse))t[row.chargedTo?"attributed":"unattributed"]+=row.tokens;
    t.ledgerPayload=stats.retrievalTokens;
    if(t.attributed+t.unattributed!==t.ledgerPayload || stats.retrievalCount!==t.recalls)throw Error("Retrieval conservation failed");
  }
  t.total=t.delivered+t.instructions+t.schemas+t.recallRequest+t.recallResponse;
  t.estimatedCached=+t.estimatedCached.toFixed(3);
  t.estimatedUncached=+(t.cumulative-t.estimatedCached-t.unknownCache).toFixed(3);
  return {metrics:t,runtime:{observations:times.length,p50Ms:q(times,.5),p95Ms:q(times,.95),rssBytes:process.memoryUsage().rss}};
}
