/** Score the frozen task oracle using only real client interfaces. No provider or additional MCP tools. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {namedSession} from "../dist/core/state/named-session.js";
import {pathToFileURL} from "node:url";
import {root,cli,steps,workspace,env,pointers} from "./e3-client-corpus.mjs";
const oracle=JSON.parse(await fs.readFile(new URL("./e3-span-oracle.json",import.meta.url)));
const totalLabel="200 files changed, 200 insertions(+), 200 deletions(-)";
const scenarios=["A","B","C"];


function facts(kind){
  const checks=oracle.files.map(file=>({needle:file,hit:line=>{
    if(kind==="paths")return line.trim()===file;
    if(kind==="status")return line.endsWith(file)&&/^ M\s/.test(line);
    return line.trim().startsWith(file+" ") && /\|\s*2\s+\+-\s*$/.test(line);
  }}));
  if(kind==="diffstat")checks.push({needle:"200 files changed",hit:line=>line.trim()===totalLabel});
  return checks;
}
function has(text,fact){return text.split(/\r?\n/).some(fact.hit);}
function command(bin,args,dir,environment){
  const r=spawnSync(bin,args,{cwd:dir,env:environment,encoding:"utf8",timeout:60000,maxBuffer:16*1024*1024,windowsHide:true});
  assert.equal(r.status,0,r.error?.message??r.stderr);
  return r.stdout;
}
const send=(name,args)=>({name,arguments:args});
const textOf=reply=>{assert.ok(!reply.isError,JSON.stringify(reply));return reply.content.map(v=>v.text).join("\n");};

/** Real targeted recalls are interleaved with observations. Separate homes prevent cross-arm learning. */
export async function replay(surface,scenario,experiment){
  const dir=experiment?.dir??await workspace("oracle-"+surface),environment=env(dir,experiment?.env),client=new Client({name:"e3",version:"1"});
  const program=experiment?.runtime?path.join(experiment.runtime,"cli/index.js"):cli;
  const server=experiment?.runtime?path.join(experiment.runtime,"mcp/server.js"):path.join(root,"dist/mcp/server.js");
  const session=path.join(environment.MANA_HOME,"sessions",await namedSession(dir,environment.MANA_HOME,environment.MANA_SESSION_ID));
  const evidenceFile=path.join(session,"retrievals.jsonl");
  const events=async()=>(await fs.readFile(evidenceFile,"utf8").catch(e=>{if(e.code==="ENOENT")return "";throw e;})).trim().split("\n").filter(Boolean).map(line=>JSON.parse(line));
  if(experiment)assert.equal(await fs.stat(path.join(session,"state.json")).then(()=>true,()=>false),false,"fresh conversation required");
  const isMcp=surface==="mcp";
  const cache=new Map(), locations=new Map(),rows=[];
  let markerTokenDelta=0,markers=0;
  let raw=0,controlRequests=0,delivery=0,schema=0,requests=0,recallRequests=0,recallResponses=0,oracleHits=0,oracleTotal=0;
  try{
    if(isMcp){
      await client.connect(new StdioClientTransport({command:process.execPath,args:[server],cwd:dir,
        env:{...environment,MANA_MCP_ROOT:dir,MANA_MCP_PROFILE:"developer"}}));
      schema=await countTokens(JSON.stringify((await client.listTools()).tools));
    }
    for(const [index,step] of steps.entries()){
      const start={raw,delivery,requests,controlRequests,recallRequests,recallResponses};
      const calls=[],previouslyRecalled=[...cache.keys()].filter(k=>k.endsWith("/all")).map(k=>k.split("/")[0]);
      const eventOffset=experiment?(await events()).length:0;
      const kind=oracle.steps[index],required=facts(kind);
      const native=command("git",step.args,dir,environment);
      const request=send("mana_run",{command:"git",args:step.args});
      raw+=await countTokens(native);
      controlRequests+=await countTokens(["git",...step.args].join(" "));
      requests+=await countTokens(isMcp?JSON.stringify(request):["mana","run","--","git",...step.args].join(" "));
      const text=isMcp?textOf(await client.callTool(request)):command(process.execPath,[program,"run","--","git",...step.args],dir,environment);
      const deliveredTokens=await countTokens(text);
      delivery+=deliveredTokens;
      // Compare only the production hint, retaining this observation's actual random IDs and body.
      const legacy=text.replace(/(?:\nrecall: mana result show [0-9A-Z]{8}(?: \d+-\d+)?)+(?=\n?$)/,"\nrecall: mana result show <id>");
      if(legacy!==text){markers++;markerTokenDelta+=deliveredTokens-await countTokens(legacy);}
      const refs=pointers(text), extras=[];
      // Record line numbers from an earlier complete display of this exact Git format.
      // git name-only and diffstat each print a single contiguous sequence of file rows.
      if(!refs.length && ["paths","diffstat"].includes(kind)){
        const display=text.split(/\r?\n/);
        const first=display.findIndex(l=>kind==="paths"?/^component-\d+\.txt$/.test(l.trim()):/^component-\d+\.txt\s+\|/.test(l.trim()));
        if(first>=0)for(const fact of required){
          const at=display.findIndex(fact.hit);
          if(at>=first)locations.set(kind+"/"+fact.needle,at-first+1);
        }
      }
      for(const id of new Set(refs)){
        if(experiment?.grouped && scenario==="B" && !isMcp){
          const missing=required.filter(f=>!has([text,...extras].join("\n"),f)&&!cache.has(id+"/"+f.needle));
          const requested=missing.map(f=>[locations.get(kind+"/"+f.needle),f]).sort((a,b)=>a[0]-b[0]);
          if(requested.length>1&&requested.every(([line],i)=>line>0&&(!i||requested[i-1][0]<line))){
            const spec=requested.map(([line])=>line).join(",");
            const args=["recall",id,"--ranges","stdout",spec];
            const reply=command(process.execPath,[program,...args],dir,environment),bundle=JSON.parse(reply);
            for(const [index,[line,f]] of requested.entries()){
              assert.equal(bundle.ranges[index][0],line);
              assert.ok(has(bundle.ranges[index][1],f));
              cache.set(id+"/"+f.needle,bundle.ranges[index][1]);
            }
            const tokens=await countTokens(reply);
            calls.push({target:id,tokens,payload:await countTokens(JSON.stringify(bundle))});
            recallRequests+=await countTokens("mana "+args.join(" "));recallResponses+=tokens;
          }
        }
        for(const fact of required){
          if(scenario==="A" || (scenario==="B" && has([text,...extras].join("\n"),fact)))continue;
          const key=id+"/"+(scenario==="C"?"all":fact.needle);
          if(!cache.has(key)){
            let requestText,reply,body;
            if(scenario==="C"){
              const args=["result","show",id];
              requestText="mana "+args.join(" ");
              reply=body=command(process.execPath,[program,...args],dir,environment);
            }else if(isMcp){
              const args=send("mana_result_grep",{resultId:id,pattern:fact.needle});
              requestText=JSON.stringify(args);
              reply=body=textOf(await client.callTool(args));
            }else{
              const line=locations.get(kind+"/"+fact.needle);
              assert.ok(line,"earlier display has no coordinate for "+fact.needle);
              const args=["recall",id,"--lines","stdout",String(line),"1"];
              requestText="mana "+args.join(" ");
              reply=command(process.execPath,[program,...args],dir,environment);
              body=JSON.parse(reply).text;
            }
            calls.push({target:id,tokens:await countTokens(reply),payload:await countTokens(isMcp && scenario==="B"?reply:scenario==="C"?reply.replace(/\r?\n$/,""):JSON.stringify(JSON.parse(reply)))});
            recallRequests+=await countTokens(requestText);
            recallResponses+=await countTokens(reply);
            cache.set(key,body);
          }
          extras.push(cache.get(key));
        }
      }
      const evidence=[text,...extras].join("\n"), missing=required.filter(f=>!has(evidence,f)).map(f=>f.needle);
      oracleTotal+=required.length;oracleHits+=required.length-missing.length;
      const row={step:step.name,missing};
      if(experiment){
        const {observations,generation=0}=JSON.parse(await fs.readFile(path.join(session,"state.json"),"utf8"));
        const latest=observations[0];
        const receipt=JSON.parse(await fs.readFile(path.join(session,"results",latest.id,"reduced.json"),"utf8"));
        const d=receipt.delivery, ids=[...new Set(refs)].sort();
        assert.deepEqual(ids,(d.span?.dependencies??[]).map(r=>r.id).sort(),"only actually folded dependencies");
        const charged=(await events()).slice(eventOffset).filter(e=>e.resultId && ["show","grep","around","page"].includes(e.operation));
        assert.deepEqual(charged.map(e=>e.resultId),calls.map(c=>c.target),"one retrieval event per actual call");
        const seen=observations.slice(1).find(a=>a.mode==="full" && a.raw===latest.raw && a.consumer===latest.consumer && a.generation===latest.generation);
        Object.assign(row,{id:latest.id,generation,mode:d.mode,group:d.engine?.group??null,explore:d.engine?.exploring??false,
          estimatedCost:d.engine?receipt.rawTokenEstimate-d.engine.estimatedNet:null,samples:d.engine?.observations??0,
          refs:ids,previouslyRecalled,duplicateFull:d.mode==="full" && !!seen,repeatTarget:seen?.id??null,
          recallCalls:calls,events:charged.map(e=>({target:e.resultId,owner:e.chargedTo??null,engine:e.attribution,tokens:e.tokens})),
          raw:raw-start.raw,delivery:delivery-start.delivery,requests:requests-start.requests,control:controlRequests-start.controlRequests,
          recallRequest:recallRequests-start.recallRequests,recallResponse:recallResponses-start.recallResponses});
      }
      rows.push(row);
    }
    const total=requests+delivery+schema+recallRequests+recallResponses;
    return {surface,scenario,markers,markerTokenDelta,raw,controlRequests,requests,delivery,schema,recallRequests,recallResponses,oracleHits,oracleTotal,rows,
      saving:1-total/(raw+controlRequests),historicalSaving:1-(delivery+schema+recallResponses)/raw};
  }finally{if(isMcp)await client.close();if(!experiment)await fs.rm(dir,{recursive:true,force:true});}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
const samples=Number(process.argv[2]??5);
assert.ok(Number.isInteger(samples)&&samples>=1&&samples<=20);
const trials=[];
for(let n=0;n<samples;n++){
  for(const scenario of scenarios.map((_,i)=>scenarios[(i+n)%scenarios.length])){
    for(const surface of n%2?["mcp","cli"]:["cli","mcp"])trials.push({pair:n,...await replay(surface,scenario)});
  }
}
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
const summary=["cli","mcp"].flatMap(surface=>scenarios.map(scenario=>{
  const rows=trials.filter(r=>r.surface===surface&&r.scenario===scenario);
  return {surface,scenario,quality:Math.min(...rows.map(r=>r.oracleHits/r.oracleTotal)),saving:median(rows.map(r=>r.saving)),
    historicalSaving:median(rows.map(r=>r.historicalSaving))};
}));
console.log(JSON.stringify({scope:"Local o200k, text payloads, complete request strings and one MCP tool list; C uses CLI result show on both surfaces. Each missing target charged once.",samples,summary,trials},null,2));
for(const row of summary){
  if(row.scenario==="B")assert.ok(row.quality===1 && row.saving>=.25,JSON.stringify(row));
  if(row.scenario==="C")assert.ok(row.quality===1 && row.historicalSaving>=(row.surface==="cli"?.091:.044),JSON.stringify(row));
}

}
