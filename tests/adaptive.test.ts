import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import {tmpdir} from "node:os";
import {promises as fs} from "node:fs";
import {observe} from "../src/core/execution/observe.js";
import {ResultStore} from "../src/core/storage/store.js";
import {SessionStateStore} from "../src/core/state/store.js";
import {configureClient,activeClient} from "../src/core/integration/activate.js";
import {decodeTable,tableCandidates} from "../src/core/context/codec.js";

test("lossless nested columns preserve key order, null, and literal dotted keys",()=>{
  const text=' [{"unit":{"__proto__":9,"a.b":null},"count":2},{"unit":{"__proto__":4,"a.b":false},"count":0}]\n';
  const candidates=tableCandidates(text)!;
  assert.equal(candidates.length,2);
  for(const candidate of candidates)assert.equal(decodeTable(candidate),text);
  const bad=JSON.parse(candidates[1]!);bad.rows[0].pop();
  assert.throws(()=>decodeTable(JSON.stringify(bad)),/row/);
});
test("client configuration activates idempotently and restores original bytes",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-active-")),old=process.env.MANA_HOME;
  process.env.MANA_HOME=path.join(root,"mana-home");
  try{
    await fs.mkdir(path.join(root,".codex"));
    const prior='# existing\r\n[mcp_servers.calendar]\r\ncommand = "calendar"\r\n';
    await fs.writeFile(path.join(root,".codex/config.toml"),prior);
    for(const client of ["claude","codex","gemini"] as const){
      await configureClient(root,client,true,"example/index.js");
      await configureClient(root,client,true,"example/index.js");
      assert.equal(await activeClient(root,client),"active");
      await configureClient(root,client,false,"example/index.js");
      assert.equal(await activeClient(root,client),"inactive");
    }
    const guide=path.join(root,"GEMINI.md");
    await fs.writeFile(guide,"User guide\r\n");
    await configureClient(root,"gemini",true,"example/index.js","minimal-mcp");
    const cfg=JSON.parse(await fs.readFile(path.join(root,".gemini/settings.json"),"utf8"));
    assert.equal(cfg.hooks.PreCompress[0].hooks[0].command,"mana hook gemini");
    assert.deepEqual(cfg.mcpServers.mana.env,{MANA_MCP_PROFILE:"context"});
    assert.equal(cfg.mcpServers.mana.trust,undefined);
    await fs.appendFile(guide,"Keep this edit\n");
    await configureClient(root,"gemini",false,"example/index.js");
    assert.equal(await fs.readFile(guide,"utf8"),"User guide\r\nKeep this edit\n");
    const {instructionCost}=await import("../src/core/integration/instruction-cost.js");
    await fs.writeFile(path.join(root,"AGENTS.md"),"User guide\nKeep this edit    \n");
    const inventory=await instructionCost(root);
    assert.equal(inventory.files.find(f=>f.file==="GEMINI.md")?.duplicateOf,"AGENTS.md");
    assert.ok(!JSON.stringify(inventory).includes("Keep this edit"));
    assert.equal(await fs.readFile(path.join(root,".codex/config.toml"),"utf8"),prior);
    await assert.rejects(fs.access(path.join(root,".claude/settings.local.json")));
  }finally{if(old===undefined)delete process.env.MANA_HOME;else process.env.MANA_HOME=old;await fs.rm(root,{recursive:true,force:true});}
});
test("small RAW preserves streams and exit, repeated failures keep late diagnostics",async()=>{
  const dir=await fs.mkdtemp(path.join(tmpdir(),"mana-adapt-")),store=new ResultStore(dir);
  const capture=(stdout:string,stderr:string,executable="node",exitCode=1,client="one")=>observe({executable,args:[],stdout,stderr,exitCode,
    timedOut:false,startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},dir,"ADAPT",store,client);
  try{
    const first=await capture("zero=0","failure details");
    assert.deepEqual(first.rawStreams,{stdout:"zero=0",stderr:"failure details"});
    assert.equal(first.exitCode,1);assert.equal(first.lossy,false);
    const raw=Array.from({length:400},(_,i)=>"image component build "+i+" architecture stable").join("\n");
    const a=await capture(raw,"","node",0);
    const b=await capture(raw,"","node",0);
    assert.equal(b.delivery?.base,a.resultId);
    const other=await capture(raw,"","node",0,"two");
    assert.equal(other.delivery?.base,undefined);
    const {execFileSync}=await import("node:child_process");execFileSync("git",["init","-q"],{cwd:dir});
    execFileSync("git",["-c","user.name=Test","-c","user.email=test@example.invalid","commit","-q","--allow-empty","-m","fixture"],{cwd:dir});
    await new SessionStateStore(dir).checkpoint("ADAPT",dir,[]);
    const fresh=await capture(raw,"","node",0);
    assert.equal(fresh.delivery?.base,undefined);
    const failed=raw+"\n[ERROR] Failed case StockTest:15 expected:<0> but was:<-3>\nSQLSTATE 42P01 MissingStock";
    for(let i=0;i<2;i++){
      const r=await capture(failed,"","mvn",1);
      assert.match(r.text,/StockTest:15 expected:<0> but was:<-3>/);
      assert.match(r.text,/42P01 MissingStock/);
      assert.notEqual(r.delivery?.mode,"unchanged");
    }
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("semantic impact resolves relative imports and excludes same-name locals",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-impact-"));
  try{
    const {execFileSync}=await import("node:child_process");execFileSync("git",["init","-q"],{cwd:root});
    await fs.writeFile(path.join(root,"stock.ts"),"export const stock = 4;\n");
    await fs.writeFile(path.join(root,"stock.spec.ts"),"import {stock} from './stock.js';\nexport const actual = stock;\n");
    await fs.writeFile(path.join(root,"other.ts"),"export const stock = 2;\n");
    const {symbolImpact}=await import("../src/core/graph/impact.js");
    const result=await symbolImpact(root,"stock.ts",1,14,path.join(root,".cache"));
    assert.deepEqual(result.tests,["stock.spec.ts"]);
    assert.ok(result.references.some(r=>r.file==="stock.spec.ts"&&r.line===2));
    assert.ok(result.references.every(r=>r.file!=="other.ts"));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("a cold search reaches evidence outside the eight recent handles",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-cold-")),store=new ResultStore(root);
  try{
    for(let i=0;i<10;i++)await observe({executable:"inventory",args:[],stdout:i===0?"rare warehouse SKU733":"item "+i,stderr:"",
      exitCode:0,timedOut:false,startedAt:"2026-01-01T10:00:00Z",finishedAt:"2026-01-01T10:00:01Z"},root,"COLD",store);
    const {findEvidence}=await import("../src/core/retrieval/find.js");
    const result=await findEvidence(store,"COLD","rare SKU733","cli");
    assert.equal(result.coldSearched,2);
    assert.ok(result.hits[0]?.allTerms);
    assert.match(result.hits[0]!.excerpt,/SKU733/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
test("native hook counts a small passthrough and compaction without a Git revision",async()=>{
  const root=await fs.mkdtemp(path.join(tmpdir(),"mana-hook-metrics-")),store=new ResultStore(root);
  try{
    const {nativeHook}=await import("../src/core/context/native-hook.js");
    const {resolveSessionId}=await import("../src/core/state/session.js");
    const event={cwd:root,session_id:"x",hook_event_name:"PostToolUse",tool_name:"Bash",tool_input:{command:"docker images"},tool_response:{stdout:"hi",stderr:"",interrupted:false}};
    assert.deepEqual(await nativeHook("claude",event,root,store),{});
    assert.deepEqual(await nativeHook("codex",{cwd:root,session_id:"x",hook_event_name:"PreCompact"},root,store),{});
    // Both events carry the same conversation id, so both counters land on that conversation's session.
    const ledger=new SessionStateStore(root),sid=await resolveSessionId(root,root,undefined,JSON.stringify({session_id:"x"}));
    assert.deepEqual(await ledger.hookCounts(sid),{"claude.short-output":1,"codex.compaction":1});
    // The workspace pointer is a different session and stays empty: the hook no longer writes there.
    assert.deepEqual(await ledger.hookCounts(await resolveSessionId(root,root)),{});
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
