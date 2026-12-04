import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {promisify} from "node:util";
import {namedSession} from "../src/core/state/named-session.js";
import test from "node:test";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";

const run=promisify(execFile);
const corpus=await import(pathToFileURL(path.resolve("benchmarks/e3-client-corpus.mjs")).href);
async function fixture(label:string){
  const dir:string=await corpus.workspace(label), env=corpus.env(dir,{MANA_CONTEXT_MODE:"adaptive"});
  const cli=async(...args:string[])=>(await run(process.execPath,[corpus.cli,...args],{cwd:dir,env})).stdout;
  const session=path.join(env.MANA_HOME,"sessions",await namedSession(dir,env.MANA_HOME,"E2E"));
  const latest=async()=>JSON.parse(await fs.readFile(path.join(session,"state.json"),"utf8")).observations[0];
  const receipt=async(id:string)=>JSON.parse(await fs.readFile(path.join(session,"results",id,"reduced.json"),"utf8"));
  const events=async()=>JSON.parse((await fs.readFile(path.join(session,"retrievals.jsonl"),"utf8")).trimEnd().split("\n").at(-1)!);
  return {dir,env,cli,session,latest,receipt,events};
}

for(const surface of ["cli","mcp"])test(surface+" targeted recalls of A charge spans B and change the next real delivery",async()=>{
  const f=await fixture(surface);
  const client=new Client({name:"closure",version:"1"});
  if(surface==="mcp")await client.connect(new StdioClientTransport({command:process.execPath,args:[path.resolve("dist/mcp/server.js")],cwd:f.dir,env:{...f.env,MANA_MCP_ROOT:f.dir,MANA_MCP_PROFILE:"developer"}}));
  const tool=async(name:string,args:Record<string,unknown>)=>{const r=await client.callTool({name,arguments:args});assert.ok(!r.isError);};
  const deliver=async(...args:string[])=>{if(surface==="cli")await f.cli("run","--","git",...args);else await tool("mana_run",{command:"git",args});return f.latest();};
  try{
    const a=await deliver("diff","--name-only"),b=await deliver("diff","--name-only","--no-ext-diff");
    assert.equal(a.mode,"full");assert.equal(b.mode,"spans");
    for(let i=0;i<2;i++){
      if(surface==="cli")await f.cli("recall",a.id,"--lines","stdout","1","180");
      else await tool("mana_result_grep",{resultId:a.id,pattern:"component-"});
      const event=await f.events();assert.equal(event.chargedTo,b.id);assert.equal(event.attribution,"spans");
    }
    const engine=(await f.receipt(b.id)).delivery.engine;
    const book=JSON.parse(await fs.readFile(path.join(f.env.MANA_HOME,"workspaces",engine.project,"engine-cost.json"),"utf8"));
    assert.ok(book.rows.find((r:{key:string})=>r.key===engine.group+"/spans").recall>0);
    assert.equal(book.rows.find((r:{key:string})=>r.key===engine.group+"/full").recall,0);
    assert.equal((await deliver("diff","--name-only","--no-textconv")).mode,"full");
  }finally{if(surface==="mcp")await client.close();}
});

test("production recall command reads exactly the named canonical range",async()=>{
  const f=await fixture("marker");await f.cli("run","--","git","diff","--name-only");
  const text=await f.cli("run","--","git","diff","--name-only","--no-ext-diff");
  const b=await f.receipt((await f.latest()).id),seg=b.delivery.span.segments[0];
  const cmd=text.split("\n").find(s=>s.startsWith("recall: "))!.slice(8).split(" ");
  assert.deepEqual(cmd,["mana","result","show",seg.target,(seg.source+1)+"-"+(seg.source+seg.length)]);
  const target=await f.receipt(seg.target);
  assert.equal(await f.cli(...cmd.slice(1)),target.text.split("\n").slice(seg.source,seg.source+seg.length).join("\n")+"\n");
  await fs.writeFile(path.join(f.session,"results",seg.target,"reduced.json"),JSON.stringify({...target,text:"modified\n"+target.text}));
  await assert.rejects(f.cli(...cmd.slice(1)),/integrity/i);
});

test("tampered RAW is refused by line, grep and debug retrieval with intact reduced receipt",async()=>{
  const f=await fixture("damage");await f.cli("run","--","git","diff","--name-only");
  const a=await f.latest();await fs.appendFile(path.join(f.session,"results",a.id,"stdout.log"),"changed-evidence\n");
  for(const args of [["recall",a.id,"--lines","stdout","200","2"],["debug","raw",a.id],["result","grep",a.id,"changed-evidence"],["result","page",a.id,"stdout"],["recall",a.id,"--preview","stdout","0"],["context","search",a.id,"changed"],["result","diagnostics",a.id]]){
    await assert.rejects(f.cli(...args),(e:Error&{stdout?:string})=>/integrity/i.test(e.message)&&!e.stdout);
  }
  assert.equal(await f.cli("result","show",a.id),(await f.receipt(a.id)).text+"\n");
});

test("search records candidate ids while keeping its entire cost unattributed",async()=>{
  const f=await fixture("search");await f.cli("run","--","git","diff","--name-only");const a=await f.latest();
  for(const args of [["context","search",a.id,"component"],["context","find","component"]]){
    await f.cli(...args);const event=await f.events();
    assert.deepEqual(event.candidates,[a.id]);assert.equal(event.attribution,"unattributed");assert.ok(event.tokens>0);
  }
});

test("ambiguous sources, expired leases, other consumers and compaction keep recall costs global",async()=>{
  const f=await fixture("ambiguous");
  await f.cli("run","--","git","diff","--name-only");const a=await f.latest();
  await f.cli("run","--","git","diff","--name-only","--no-ext-diff");const b=await f.latest();
  await f.cli("run","--","git","diff","--name-only","--no-textconv");const c=await f.latest();
  assert.equal(b.mode,"spans");assert.equal(c.mode,"spans");
  const recall=async()=>{await f.cli("result","show",a.id);return f.events();};
  let event=await recall();assert.equal(event.attribution,"unattributed");
  assert.deepEqual(event.candidates.sort(),[b.id,c.id].sort());assert.ok(event.tokens>0);
  const targetFile=(id:string)=>path.join(f.session,"results",id,"reduced.json");
  const expired=await f.receipt(c.id);expired.delivery.span.expiresAt=Date.now()-1;
  await fs.writeFile(targetFile(c.id),JSON.stringify(expired));
  event=await recall();assert.equal(event.chargedTo,b.id);
  const target=await f.receipt(a.id),outside=target.text.split("\n").length;
  await f.cli("result","show",a.id,outside+"-"+outside);assert.equal((await f.events()).attribution,"unattributed");
  await run(process.execPath,[corpus.cli,"result","show",a.id],{cwd:f.dir,env:{...f.env,MANA_CONTEXT_ID:"another-consumer"}});
  assert.equal((await f.events()).attribution,"unattributed");
  const {SessionStateStore}=await import("../src/core/state/store.js");
  await new SessionStateStore(f.env.MANA_HOME).forgetPresentations(path.basename(f.session));
  assert.equal((await recall()).attribution,"unattributed");
});

test("a live span still pays when ordinary observations roll out its ledger anchor",async()=>{
  const f=await fixture("rollover");
  await f.cli("run","--","git","diff","--name-only");const a=await f.latest();
  await f.cli("run","--","git","diff","--name-only","--no-ext-diff");const b=await f.latest();
  const file=path.join(f.session,"state.json"),state=JSON.parse(await fs.readFile(file,"utf8"));
  // Fill the ordinary ledger to its existing 128-entry limit before the next real delivery.
  state.observations=[...Array.from({length:127},(_,i)=>({...a,id:i.toString().padStart(8,"0")})),b];
  await fs.writeFile(file,JSON.stringify(state));
  await f.cli("run","--","git","status","--porcelain");
  await f.cli("result","show",a.id);assert.equal((await f.events()).chargedTo,b.id);
});

test("each of two dependencies charges the same referring observation",async()=>{
  const f=await fixture("two-targets");
  async function observe(arg:string,stdout:string){
    const filename=path.join(f.dir,"capture.json");
    await fs.writeFile(filename,JSON.stringify({executable:"inventory-export",args:[arg],stdout,stderr:"",exitCode:0,timedOut:false,
      startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"}));
    await f.cli("observe",filename);return f.latest();
  }
  const lines=(label:string)=>Array.from({length:110},(_,i)=>label+" inventory key SKU-"+i+" warehouse north available "+i%7).join("\n");
  const x=lines("parts"),y=lines("orders"),a=await observe("parts",x),d=await observe("orders",y);
  assert.equal(a.mode,"full");assert.equal(d.mode,"full");
  const b=await observe("both",x+"\nunion\n"+y);
  const contract=(await f.receipt(b.id)).delivery.span;
  assert.deepEqual(contract.dependencies.map((dep:{id:string})=>dep.id).sort(),[a.id,d.id].sort());
  await f.cli("recall",d.id,"--lines","stdout","7","2");
  assert.equal((await f.events()).attribution,"unattributed"); // Only the tail of D was folded.
  for(const [target,line] of [[a,"7"],[d,"100"]]){
    await f.cli("recall",target.id,"--lines","stdout",line,"2");
    assert.equal((await f.events()).chargedTo,b.id);
  }
});

test("a verified complete recall has zero marginal recall cost in its own conversation",async()=>{
  const f=await fixture("marginal");
  await f.cli("run","--","git","diff","--name-only");
  const a=await f.latest();
  await f.cli("run","--","git","diff","--name-only","--no-ext-diff");
  const b=await f.latest();
  assert.equal(b.mode,"spans");
  await run(process.execPath,[corpus.cli,"result","show",a.id],{cwd:f.dir,env:{...f.env,MANA_CONTEXT_ID:"another-consumer"}});
  const stateFile=path.join(f.session,"state.json");
  const readState=async()=>JSON.parse(await fs.readFile(stateFile,"utf8"));
  assert.equal((await readState()).observations.find((r:{id:string})=>r.id===a.id).recalledSha,undefined);
  await f.cli("result","show",a.id);
  const event=await f.events();
  assert.equal(event.chargedTo,b.id);
  await f.cli("run","--","git","diff","--name-only","--no-textconv");
  const next=await f.latest();
  assert.equal(next.mode,"spans","re-sending the same verified target charged its complete recall again");
  const engine=(await f.receipt(b.id)).delivery.engine;
  const book=JSON.parse(await fs.readFile(path.join(f.env.MANA_HOME,"workspaces",engine.project,"engine-cost.json"),"utf8"));
  assert.equal(book.rows.reduce((sum:number,row:{recall:number})=>sum+row.recall,0),event.tokens);
  assert.deepEqual((await f.receipt(next.id)).delivery.span.dependencies.map((d:{id:string})=>d.id),[a.id]);
  const {SessionStateStore}=await import("../src/core/state/store.js");
  await new SessionStateStore(f.env.MANA_HOME).forgetPresentations(path.basename(f.session));
  await f.cli("run","--","git","diff","--name-only");
  assert.equal((await f.latest()).mode,"full","compaction invalidates content knowledge");
});
