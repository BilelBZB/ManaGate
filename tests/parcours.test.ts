import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import {promises as fs} from "node:fs";
import path from "node:path";
import {commandRoute,classifyInvocation} from "../src/core/execution/registry.js";
import {configureClient} from "../src/core/integration/activate.js";
import {ResultStore} from "../src/core/storage/store.js";
import {readLineWindow} from "../src/core/retrieval/lines.js";
import {gitExploration} from "../src/reducers/git-explore.js";
import {groupMatches,groupPaths} from "../src/reducers/exploration.js";
import {compileFilter,applyFilter,filterStreams} from "../src/reducers/filter-pipeline.js";

test("routing preserves original argv and declines ambiguous shell and explicitly formatted output",()=>{
  const route=(executable:string,...args:string[])=>commandRoute({executable,args,cwd:"."});
  assert.equal(route("C:\\Git\\git.exe","-C","repo name","diff","--","a b.ts").mode,"specialized");
  for(const args of [["diff","--binary"],["status","-z"],["log","--pretty=format:%H"],["branch","new"],["worktree","remove","dir"]]){
    assert.equal(route("git",...args).mode,"native");
  }
  assert.equal(route("rg","--json","test").mode,"native");
  assert.equal(route("make").mode,"filter");
  assert.equal(route("npm","test").mode,"generic");
  assert.equal(route("mvnd.cmd","test").family,"MAVEN");
  assert.equal(classifyInvocation("git status | more"),undefined);
  assert.equal(classifyInvocation("git status > report"),undefined);
  assert.equal(classifyInvocation("git -C $root status"),undefined);
  assert.equal(classifyInvocation("mana reduce -- git status")?.used,true);
});
test("minimal activation is project scoped, reversible across surrounding edits and honors overrides",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"mana-guide-")),old=process.env.MANA_HOME;
  process.env.MANA_HOME=path.join(root,"private");
  try{
    const file=path.join(root,"AGENTS.override.md");
    await fs.writeFile(file,"# team\r\n");
    const activate=(on:boolean,profile:"minimal"|"minimal-mcp"="minimal")=>configureClient(root,"codex",on,"cli",profile);
    await activate(true);await activate(true);
    const installed=await fs.readFile(file,"utf8");
    assert.equal(installed.split("<!-- mana:codex-minimal -->").length,2);
    assert.ok(!await fs.stat(path.join(root,".codex")).catch(()=>null));
    await fs.writeFile(file,"before\r\n"+installed+"after\r\n");
    await activate(false);
    assert.equal(await fs.readFile(file,"utf8"),"before\r\n# team\r\nafter\r\n");
    await activate(true,"minimal-mcp");
    assert.match(await fs.readFile(path.join(root,".codex/config.toml"),"utf8"),/MANA_MCP_PROFILE = "context"/);
    await fs.appendFile(path.join(root,".codex/config.toml"),"# user\n");
    await assert.rejects(activate(false),/configuration changed/);
    assert.match(await fs.readFile(file,"utf8"),/mana:codex-minimal/);
  }finally{if(old===undefined)delete process.env.MANA_HOME;else process.env.MANA_HOME=old;}
});
test("human Git and rg output retain changed lines, full identities, literal names and positions",()=>{
  const hash="a".repeat(40);
  assert.ok(gitExploration("log","commit "+hash+"\nAuthor: A\nDate:   Tue\n\n    subject\n")?.includes(hash));
  const diff="@@ -11,9 +25,9 @@ fn\n"+[" A"," B"," C"," D"," E"," F"," G","-bad","+good"," SQLSTATE 40001",""].join("\n");
  assert.match(gitExploration("diff",diff)!,/old 12 new 26; raw 3\.\.7/);
  const hits=Array.from({length:26},(_,i)=>"C:\\My work\\orders.ts:"+(i+4)+":"+(i===15?"SQLSTATE 42P01":"order"));
  const body=groupMatches(hits.join("\n"))!;
  assert.match(body,/19:SQLSTATE 42P01/);assert.match(body,/recall --lines stdout/);
  assert.equal(groupMatches("a:12:b:21:c"),undefined);
  assert.equal(groupPaths("src/My dir/A.ts\nsrc/My dir/β test.ts\n"),"src/My dir/\nA.ts\nβ test.ts");
});
test("declarative replacements precede matching and preserve Rust capture expansion",()=>{
  const p=compileFilter({command:"x",strip:[],keep:[],ansi:false,stderr:true,head:0,tail:0,max:0,width:0,empty:"",
    matches:[],replace:[{pattern:"(?P<key>[a-z]+)=(\\d+)",replacement:"$2/$key/$$/$missing"}]});
  assert.equal(applyFilter("abc=12 xyz=2",p),"12/abc/$/ 2/xyz/$/");
  assert.deepEqual(filterStreams("hello\n","oops\n","make",false),{stdout:"hello\n",stderr:"oops\n"});
  assert.equal(filterStreams("hello\n","diagnostic\n","make",true).stderr,"diagnostic\n");
  assert.match(filterStreams("hello","ERROR: database offline","liquibase",true).stdout,/ERROR: database offline/);
});
test("targeted line retrieval has bounded payloads and recoverable UTF-8 byte cursors",async()=>{
  const store=new ResultStore(await fs.mkdtemp(path.join(os.tmpdir(),"mana-lines-")));
  const files=await store.create("TEST","ABCD");
  await fs.writeFile(files.stdout,"first\r\nsecond\n"+("é".repeat(9000))+"\nfourth\n");
  assert.equal((await readLineWindow(store,"TEST","ABCD","stdout",2,1)).text,"second\n");
  const third=await readLineWindow(store,"TEST","ABCD","stdout",3,1);
  assert.equal(third.nextByte,14+16384);assert.ok(!third.text.includes("\uFFFD"));
});

test("a diagnostic inside a hunk preserves its neighbors and both numbered ranges",()=>{
  const lines=Array.from({length:15},(_,i)=>i===7?" SQLSTATE 40001 invoice":" context "+i);
  const raw=["@@ -10,16 +20,16 @@",...lines,"-old","+new"].join("\n");
  const text=gitExploration("diff",raw)!;
  assert.match(text,/context 6\n SQLSTATE 40001 invoice\n context 8/);
  assert.match(text,/old 11 new 21; raw 3\.\.7/);
  assert.match(text,/old 19 new 29; raw 11\.\.15/);
  assert.ok(text.endsWith("-old\n+new"));
});
