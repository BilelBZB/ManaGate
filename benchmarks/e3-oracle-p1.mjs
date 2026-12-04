/** Score the frozen task oracle using only real client interfaces. No provider or additional MCP tools. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
import {root,cli,steps,workspace,env,pointers} from "./e3-client-corpus.mjs";
const oracle=JSON.parse(await fs.readFile(new URL("./e3-span-oracle.json",import.meta.url)));
const totalLabel="200 files changed, 200 insertions(+), 200 deletions(-)";
const scenarios=["A","B","C"];
const samples=Number(process.argv[2]??5);
assert.ok(Number.isInteger(samples)&&samples>=1&&samples<=20);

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
async function replay(surface,scenario){
  const dir=await workspace("oracle-"+surface),environment=env(dir),client=new Client({name:"e3",version:"1"});
  const isMcp=surface==="mcp";
  const cache=new Map(), locations=new Map(),rows=[];
  let markerTokenDelta=0,markers=0;
  let raw=0,controlRequests=0,delivery=0,schema=0,requests=0,recallRequests=0,recallResponses=0,oracleHits=0,oracleTotal=0;
  try{
    if(isMcp){
      await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,"dist/mcp/server.js")],cwd:dir,
        env:{...environment,MANA_MCP_ROOT:dir,MANA_MCP_PROFILE:"developer"}}));
      schema=await countTokens(JSON.stringify((await client.listTools()).tools));
    }
    for(const [index,step] of steps.entries()){
      const kind=oracle.steps[index],required=facts(kind);
      const native=command("git",step.args,dir,environment);
      const request=send("mana_run",{command:"git",args:step.args});
      raw+=await countTokens(native);
      controlRequests+=await countTokens(["git",...step.args].join(" "));
      requests+=await countTokens(isMcp?JSON.stringify(request):["mana","run","--","git",...step.args].join(" "));
      const text=isMcp?textOf(await client.callTool(request)):command(process.execPath,[cli,"run","--","git",...step.args],dir,environment);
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
        for(const fact of required){
          if(scenario==="A" || (scenario==="B" && has([text,...extras].join("\n"),fact)))continue;
          const key=id+"/"+(scenario==="C"?"all":fact.needle);
          if(!cache.has(key)){
            let requestText,reply,body;
            if(scenario==="C"){
              const args=["result","show",id];
              requestText="mana "+args.join(" ");
              reply=body=command(process.execPath,[cli,...args],dir,environment);
            }else if(isMcp){
              const args=send("mana_result_grep",{resultId:id,pattern:fact.needle});
              requestText=JSON.stringify(args);
              reply=body=textOf(await client.callTool(args));
            }else{
              const line=locations.get(kind+"/"+fact.needle);
              assert.ok(line,"earlier display has no coordinate for "+fact.needle);
              const args=["recall",id,"--lines","stdout",String(line),"1"];
              requestText="mana "+args.join(" ");
              reply=command(process.execPath,[cli,...args],dir,environment);
              body=JSON.parse(reply).text;
            }
            recallRequests+=await countTokens(requestText);
            recallResponses+=await countTokens(reply);
            cache.set(key,body);
          }
          extras.push(cache.get(key));
        }
      }
      const evidence=[text,...extras].join("\n"), missing=required.filter(f=>!has(evidence,f)).map(f=>f.needle);
      oracleTotal+=required.length;oracleHits+=required.length-missing.length;
      rows.push({step:step.name,missing});
    }
    const total=requests+delivery+schema+recallRequests+recallResponses;
    return {surface,scenario,markers,markerTokenDelta,raw,controlRequests,requests,delivery,schema,recallRequests,recallResponses,oracleHits,oracleTotal,rows,
      saving:1-total/(raw+controlRequests),historicalSaving:1-(delivery+schema+recallResponses)/raw};
  }finally{if(isMcp)await client.close();await fs.rm(dir,{recursive:true,force:true});}
}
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
