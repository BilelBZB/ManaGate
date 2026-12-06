import {recalls} from "./recalls.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import {ResultStore} from "../../dist/core/storage/store.js";
import {SessionStateStore} from "../../dist/core/state/store.js";
import {reduceExecution} from "../../dist/core/execution/execute.js";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {collectSessionStats} from "../../dist/core/metrics/stats.js";
import {redactCommandArgs} from "../../dist/core/redaction/value.js";
import {minimalGuide} from "../../dist/core/integration/minimal.js";
import {armTotals,charge,scoreFacts,observationText} from "./measure.mjs";
import {hash} from "./transcript.mjs";

const schema=JSON.parse(await fs.readFile(new URL("../reports/mcp-profiles-2026-12-06.json",import.meta.url))).rows.find(r=>r.profile==="full").schemaTokens;
const guide=await countTokens(minimalGuide);
const idOf=n=>hash("replay-observation:"+n).slice(0,8).toUpperCase();
const q=(xs,f)=>xs.length?xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*f)-1]:null;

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
  for(const obs of s.events.filter(e=>e.eligible))for(const [i,e] of (obs.parts??[obs]).entries()){
    e.id=idOf(obs.parts?obs.at+"/"+i:obs.at);
    const p=await source.create("EVIDENCE",e.id);
    await fs.writeFile(p.stdout,e.body,{flag:"wx",mode:0o600});await fs.writeFile(p.stderr,"",{flag:"wx",mode:0o600});
  }
  return source;
}

/** Run ordered observations under one generation-aware consumer and one project-scoped engine book. */
export async function simulate(s,{root,source,project,arm,scenario,trained=false,onObservation,projectUnit,measure,grouped=false}){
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
      const obs=e,parts=obs.eligible&&obs.parts?obs.parts:[obs],rendered=[],extra=[],modes=[],units=[];
      let request=0,response=0;
      for(const part of parts){
        const override=projectUnit?.(part,obs);
        const e=override?{...part,exe:override.executable,args:override.args}:part;
        const apply=arm!=="N"&&obs.eligible&&override!==null&&(override||arm!=="M"||e.route&&["specialized","filter","generic"].includes(e.route.mode));
        if(!apply){rendered.push(e.body??e.wire);modes.push("passthrough");if(measure)units.push({text:rendered.at(-1),extra:[],request:0,response:0});continue;}
        let mode;
        const start=performance.now(),logical=e.time || 1700000000000+e.at;
        Date.now=()=>logical;
        const p=await store.create(session,e.id),stamp=new Date(logical).toISOString();
        const execution={id:e.id,sessionId:session,consumerId:session,source:"cli",captureOrigin:"client",executable:e.exe,args:redactCommandArgs(e.args),
          cwd:project,startedAt:stamp,finishedAt:stamp,durationMs:0,exitCode:e.exit,signal:null,timedOut:false,
          normalizedEnvironment:{},securityClass:"NORMAL",stdoutPath:p.stdout,stderrPath:p.stderr};
        await store.writeJson(p.metadata,execution);
        const r=await reduceExecution(execution,store);
        times.push(performance.now()-start);
        mode=r.delivery.mode;
        const decision=r.delivery.engine;
        if(decision){t.estimatedNet+=decision.estimatedNet;t.explorations+=Number(decision.exploring);}
        const recall=await recalls(scenario,r,e,session,store,cache,grouped);
        rendered.push(r.text);modes.push(mode);extra.push(...recall.bodies);
        request+=recall.requests.reduce((a,b)=>a+b,0);response+=recall.responses.reduce((a,b)=>a+b,0);
        if(measure)units.push({text:r.text,extra:recall.bodies,request:recall.requests.reduce((a,b)=>a+b,0),response:recall.responses.reduce((a,b)=>a+b,0)});
        t.recalls+=recall.responses.length;
        if(scenario==="full"||scenario==="canonical"||scenario==="raw"){
          for(const fact of e.facts.keys())if(!r.text.includes(fact)&&!recall.bodies.some(b=>b.includes(fact))){
            const printable=[r.text,...recall.bodies].some(b=>b.includes(fact.trim()));
            const key=[mode,recall.kinds.join("+")||"no-recall",printable?"edge-whitespace":"absent"].join("/");
            t.missingReasons[key]=(t.missingReasons[key]??0)+1;
          }
        }
        Date.now=realNow;
      }
      const mode=modes.length===1?modes[0]:"split";
      const changed=modes.some(m=>m!=="passthrough");
      const text=changed?rendered.join("\n"):observationText(obs);
      const body=changed?await countTokens(text):obs.sourceTokens;
      const wire=changed?await countTokens(obs.parts?obs.frameParts(rendered):obs.frame(text)):obs.rawTokens;
      if(measure)await measure(obs,units,wire);
      t.decisions[mode]=(t.decisions[mode]??0)+1;t.observations++;t.bodyTokens+=body;t.envelopeTokens+=wire-body;t.delivered+=wire;
      t.recallRequest+=request;t.recallResponse+=response;
      scoreFacts(t,obs,text,extra);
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
