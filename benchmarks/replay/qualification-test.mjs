import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {cellInfo} from "./cells.mjs";
import {readSession} from "./transcript.mjs";
import {listSources} from "./sources.mjs";
import {prepare,factsOf,bindTargetFacts} from "./measure.mjs";
import {explorationOf,compoundCommand} from "./exploration.mjs";

export async function qualify(root){
  const one='text(await tools.exec_command({cmd:"cat A.java"}))',two=one+';text(await tools.exec_command({cmd:"rg X"}))';
  assert.equal(cellInfo(two).plan.length,2);
  assert.equal(cellInfo('if(false){'+one+'}').plan,undefined);
  assert.equal(cellInfo('const x=await tools.exec_command({cmd:runtime});text(x)').category,"cell-dynamic");
  assert.equal(cellInfo('text(await tools.exec_command({...options,cmd:"ls"}))').plan,undefined);
  assert.equal(cellInfo('const text=await tools.exec_command({cmd:"ls"});text(text)').plan,undefined);
  const run=(cmd,cwd="C:/bench")=>explorationOf({shell:true,cmd,cwd});
  assert.equal(run(`pwsh -NoLogo -Command "gc 'a;b|c.java' | Select-Object -Skip 2 -First 4"`).target,run(["cat","a;b|c.java"]).target);
  assert.deepEqual(run(["pwsh","-Command","gc a.java | Select-Object -Skip 2 -First 4"]).range,[3,6]);
  assert.deepEqual(run("sed -n '5,9p' q.java","/bench").range,[5,9]);
  for(const cmd of ["head -n 8 q.java","tail -2 q.java","nl q.java","type q.java","cat q.java"])assert.equal(run(cmd).java,true);
  for(const cmd of ["rg x","grep x a","Select-String x a","Get-ChildItem","find /a","fd x","ls"])assert.equal(run(cmd).type,"search");
  assert.equal(run("cat a.java; mvn test").certainty,"probable");
  assert.equal(run("find . -delete").certainty,"probable");
  assert.equal(run("tail -n 10 q.java | Select-Object -First 2").range,null);
  assert.equal(run("echo 'cat a.java | rg x'"),null);
  assert.equal(compoundCommand("cat 'a|b'","/bench"),false);
  assert.equal(compoundCommand(["pwsh","-Command","gc a | Select-Object -First 1"],"C:/bench"),true);
  const long=Array.from({length:101},(_,i)=>"neutral line "+i);long[4]="ERROR critical diagnostic";
  const {neutral,facts}=factsOf(long.join("\n"));assert.ok(neutral.size>=10);assert.ok(neutral.has(long[0])&&neutral.has(long[50])&&neutral.has(long[100]));
  assert.ok(facts.has(long[4])&&!neutral.has(long[4]));
  // The middle fact of a physical cell need not be a local anchor of either child.
  const chunks=[{body:"a\nb\nc\nd\ne\nf"},{body:"g\nh"}];
  const physical=factsOf(chunks.map(p=>p.body).join("\n")).facts;
  assert.equal(factsOf(chunks[0].body).facts.has("e"),false);
  bindTargetFacts(chunks,physical);assert.equal(chunks[0].targetFacts.get("e"),4);
  assert.deepEqual([...chunks[1].targetFacts],[["h",1]]);
  for(const child of chunks)for(const [fact,index] of child.targetFacts)assert.equal(child.body.split("\n")[index],fact);
  const rows=[],meta={type:"input_text",text:"Script completed\nWall time: 1s"},block=(id,output)=>({type:"text",text:JSON.stringify({chunk_id:id,exit_code:0,output})});
  function cell(id,input,outputs){
    rows.push({type:"response_item",payload:{type:"custom_tool_call",name:"exec",call_id:id,input}},
      {type:"response_item",payload:{type:"custom_tool_call_output",call_id:id,output:outputs}});
  }
  cell("ok",two,[meta,block("a","first"),block("b","second")]);
  cell("opaque",two,[meta,block("a","combined")]);
  cell("alias",two,[meta,block("a","first"),block("a","second")]);
  cell("conditional",'if(false){'+one+'}',[meta,block("a","unrelated")]);
  cell("clip",two,[meta,block("x","[output truncated]"),block("y","ok")]);
  cell("plain",'const q=await tools.exec_command({cmd:"cat q.java"});text(q.output)',[meta,{type:"text",text:"plain result"}]);
  cell("yielded",two,"Script running with cell ID 73\nWall time 1s\nOutput:\n");
  rows.push({type:"response_item",payload:{type:"function_call",name:"wait",call_id:"wait1",arguments:'{"cell_id":"73"}'}},
    {type:"response_item",payload:{type:"function_call_output",call_id:"wait1",output:[meta,block("x","third"),block("y","fourth")]}});
  cell("partly-yielded",two,[{type:"input_text",text:"Script running with cell ID 74\nWall time 1s\nOutput:\n"},block("early","already emitted")]);
  rows.push({type:"response_item",payload:{type:"function_call",name:"wait",call_id:"wait2",arguments:'{"cell_id":"74"}'}},
    {type:"response_item",payload:{type:"function_call_output",call_id:"wait2",output:[meta,block("x","third"),block("y","fourth")]}});
  const file=path.join(root,"cells.jsonl"),manifest=path.join(root,"cells-sources.txt");
  await fs.writeFile(file,rows.map(r=>JSON.stringify(r)).join("\n"));await fs.writeFile(manifest,file);
  const session=await readSession((await listSources(manifest)).files[0]),stats=await prepare(session);
  const [yes,opaque,alias,conditional,clip,plain]=session.events;
  assert.equal(stats.split,2);assert.equal(stats.eligible,3);assert.equal(stats.boundContinuations,1);assert.equal(yes.parts.length,2);
  assert.equal(yes.frameParts(yes.parts.map(p=>p.body)),yes.wire);assert.equal(plain.body,"plain result");
  assert.equal(session.events[6].cellKey,session.events[7].cellKey);assert.equal(session.events[7].continuation,true);
  assert.equal(session.events[9].eligible,false);
  for(const e of [opaque,alias,conditional,clip])assert.equal(e.eligible,false);
  for(const group of [stats.tools,stats.categories,stats.cross,stats.access,stats.eligibility]){
    assert.equal(Object.values(group).reduce((a,b)=>a+b.observations,0),10);
    assert.equal(Object.values(group).reduce((a,b)=>a+b.tokens,0),stats.textTokens);
  }
  // A typed canonical reference can be fully resolved while its reducer has normalized whitespace.
  const {recalls}=await import("./recalls.mjs");
  const {ResultStore}=await import("../../dist/core/storage/store.js");
  const {evidenceHash}=await import("../../dist/core/context/raw-delta.js");
  const resultStore=new ResultStore(path.join(root,"recall-contract")),id="ABCD1234",sid="OFFLINE";
  const files=await resultStore.create(sid,id),body=" lead  \nsecond\n";
  await fs.writeFile(files.stdout,body);await fs.writeFile(files.stderr,"");
  const delivery={mode:"reference",rawSha256:await evidenceHash(files)};
  await resultStore.writeJson(files.reduced,{text:"lead\nsecond",delivery});
  const obs={id,body,...factsOf(body)},offered={text:"full: mana result show "+id,delivery,lossy:false};
  const get=(scenario,r=offered)=>recalls(scenario,r,obs,sid,resultStore,new Map());
  assert.deepEqual((await get("canonical")).bodies,["lead\nsecond"]);
  assert.deepEqual((await get("raw")).bodies,[body]);
  assert.equal((await get("full",{...offered,delivery:{...delivery,mode:"table"}})).bodies.length,0);
  const focused=await recalls("targeted",offered,{...obs,targetFacts:new Map([["second",1]])},sid,resultStore,new Map());
  assert.deepEqual(focused.bodies,["second\n"]);assert.equal(focused.requests.length,1);
  assert.equal((await recalls("targeted",offered,{...obs,targetFacts:new Map()},sid,resultStore,new Map())).requests.length,0);
  await fs.writeFile(files.stdout,"tampered");
  await assert.rejects(get("raw"),/integrity mismatch/);
  return manifest;
}
