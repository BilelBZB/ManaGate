import assert from "node:assert/strict";
import test from "node:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deriveHookSessionId, resolveHookSessionId, validateExplicitSessionId } from "../src/core/state/hook-session.js";
import { resolveSessionId } from "../src/core/state/session.js";
import { compactLiquibase } from "../src/reducers/liquibase/compact.js";
import { parseGraph, queryGraph, validateExtraction } from "../src/core/graph/validate.js";
import { parseCatalog, searchCatalog } from "../src/core/tools/catalog.js";
import { readLocalText } from "../src/core/tools/read-local.js";

test("ECC port prefers explicit hook ID, safely falls back", () => {
  assert.equal(resolveHookSessionId('{"session_id":"x"}',{ECC_SESSION_ID:"y",CLAUDE_SESSION_ID:"z"}),"x");
  assert.equal(resolveHookSessionId("bad",{ECC_SESSION_ID:" ",CLAUDE_SESSION_ID:"z"}),"z");
  assert.equal(resolveHookSessionId('{"session_id":42}',{}),"");
});
test("hook identity is workspace-scoped and safe even with path-like input", () => {
  const a=deriveHookSessionId("./a","../../secret");
  assert.match(a,/^H[A-F0-9]{32}$/);
  assert.equal(a,deriveHookSessionId("./a","../../secret"));
  assert.notEqual(a,deriveHookSessionId("./b","../../secret"));
  assert.notEqual(a,deriveHookSessionId("./a","other"));
});
test("explicit session overrides reject traversal and Windows device names",()=>{
  for(const id of ["../x","a/b","a\\b","CON","NUL",".","..","a:b", "x".repeat(129)]) assert.throws(()=>validateExplicitSessionId(id));
  assert.equal(validateExplicitSessionId("session_1-ok"),"session_1-ok");
});
test("session resolver integrates explicit hook payload without persisting raw ID",async()=>{
  const prev=process.env.MANA_SESSION_ID;
  delete process.env.MANA_SESSION_ID;
  try{assert.equal(await resolveSessionId("./a",undefined,undefined,'{"session_id":"../unsafe"}'),deriveHookSessionId("./a","../unsafe"));}
  finally{if(prev!==undefined)process.env.MANA_SESSION_ID=prev;}
});
const input = "########\nStarting Liquibase at 10:12\nLiquibase Version: 4.29.1\nINFO [liquibase.core] Parsing db/changelog.xml\nRunning Changeset: filepath::id::author\nChangeset filepath::id::author ran successfully\n";
test("RTK port removes known boilerplate and preserves original line numbers",()=>{
  const r=compactLiquibase(input,"stderr remains",false);
  assert.deepEqual(r.retained.map(x=>x.line),[3,5,6]);assert.equal(r.omitted,3);assert.equal(r.stderr,"stderr remains");
});
test("failed process retains every stdout line",()=>{
  const r=compactLiquibase(input,"error",true);assert.equal(r.retained.length,6);assert.equal(r.omitted,0);
});
test("critical message overrides boilerplate filter; no cap drops errors",()=>{
  const lines=Array.from({length:250},(_,i)=>`INFO [liquibase.integration] ERROR checksum ${i}`);
  const r=compactLiquibase(lines.join("\n"),"",false);assert.equal(r.retained.length,250);assert.equal(r.omitted,0);
});
const graph={nodes:[{id:"controller",label:"ClientController",file_type:"code",source_file:"Controller.java"},{id:"service",label:"ClientService",file_type:"code",source_file:"Service.java"}],edges:[{source:"controller",target:"service",relation:"calls",confidence:"INFERRED",source_file:"Controller.java"}]};
test("Graphify port accepts valid graph and preserves confidence in results",()=>{
  assert.deepEqual(validateExtraction(graph),[]);const r=queryGraph(parseGraph(graph),"controller",1);assert.equal(r.edges[0]?.confidence,"INFERRED");assert.equal(r.neighbors[0]?.id,"service");assert.equal(r.totalMatches,1);
});
test("Graphify port accepts links alias and rejects malformed/duplicate/dangling endpoints",()=>{
  assert.equal(parseGraph({nodes:graph.nodes,links:graph.edges}).edges.length,1);
  assert.throws(()=>parseGraph({nodes:[],edges:graph.edges}));
  assert.throws(()=>parseGraph({nodes:[graph.nodes[0],graph.nodes[0]],edges:[]}));
  assert.throws(()=>parseGraph({nodes:[{id:[]}],edges:[]}));
  assert.throws(()=>queryGraph(parseGraph(graph),"",1));
});
const markdown=`# Public APIs\n### Development\n| API | Description | Auth | HTTPS | CORS |\n|---|---|---|---|---|\n| [Example](https://example.org/api) | Source code search | \`apiKey\` | Yes | Unknown |\n| [Other](https://example.com) | Weather data | No | Yes | Yes |\n| [Bad](javascript:alert(1)) | Bad | No | No | No |\n| [Credentials](https://user:pass@example.com) | Bad | No | Yes | No |\n| malformed | row |\n`;
test("catalog parser accepts only valid web links, rejects embedded credentials and counts errors",()=>{
  const cat=parseCatalog(markdown);assert.equal(cat.entries.length,2);assert.equal(cat.malformedRows,3);assert.equal(cat.entries[0]?.sourceLine,5);assert.equal(cat.entries[0]?.auth,"apiKey");
});
test("catalog search is bounded and deterministic; no network call",()=>{
  const cat=parseCatalog(markdown);assert.equal(searchCatalog(cat,"code search").entries[0]?.name,"Example");assert.equal(searchCatalog(cat,"development",1).omittedMatches,1);assert.throws(()=>searchCatalog(cat,"",10));assert.throws(()=>searchCatalog(cat,"x",51));
});
test("local read limits input size and preserves valid content",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"mana-v2-read-"));
  try{const file=path.join(dir,"input.txt");await fs.writeFile(file,"hello");assert.equal(await readLocalText(file,5),"hello");await assert.rejects(readLocalText(file,4));await assert.rejects(readLocalText(dir,10));}
  finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("original RTK fixture cases are preserved; empty output never invents success",async()=>{
  const cases=JSON.parse(await fs.readFile("tests/fixtures/rtk/liquibase.json","utf8")) as {name:string;input:string;expected:string}[];
  assert.equal(cases.length,4);
  for(const entry of cases){
    const result=compactLiquibase(entry.input,"",false);
    assert.equal(result.retained.map(x=>x.text).join("\n"),entry.input?entry.expected: "",entry.name);
  }
});
