// Offline comparison on versioned inputs. No provider, git checkout, database or external service.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {extractFile} from "../dist/core/graph/index.js";
import {queryGraph} from "../dist/core/graph/validate.js";
import {repoMap} from "../dist/core/graph/map.js";
import {tableCandidates,decodeTable} from "../dist/core/context/codec.js";
import {makeRawDelta,restoreRawDelta} from "../dist/core/context/raw-delta.js";
import {GoalAnchors} from "../dist/core/context/goal-anchors.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";

const sha=s=>createHash("sha256").update(s).digest("hex");
const timed=async fn=>{const start=performance.now();const value=await fn();return {value,ms:+(performance.now()-start).toFixed(2)};};
const root="benchmarks/tasks/stock";
const files=["ui/stock.component.ts","src/main/java/bench/StockController.java","src/test/java/bench/StockControllerTest.java","availability.sql"];
const sources=files.map(f=>fs.readFileSync(path.join(root,f),"utf8").replaceAll("\r\n","\n"));
const parts=sources.map((s,i)=>extractFile(files[i],s));
const graph={nodes:parts.flatMap(g=>g.nodes),edges:parts.flatMap(g=>g.edges)};
const queries=[["compute reserved availability",files[1]],["render stock label",files[0]],["query stock view",files[3]]];
const maps=[];
for(const [query,target] of queries){
  const literal=await timed(()=>queryGraph(graph,query,6));
  const map=await timed(()=>repoMap(graph,query,64));
  const delivered=map.value.trimEnd().split("\n");
  const rank=delivered.findIndex(line=>line.startsWith(JSON.stringify(target)))+1;
  const tokens=await countTokens(map.value);
  maps.push({query,target,literalHits:literal.value.totalMatches,literalMs:literal.ms,rank,mapMs:map.ms,tokens});
  assert.ok(tokens<=64);
}

const rows=Array.from({length:96},(_,i)=>({inventory_identifier:"L-"+i,available_units:48-i,warehouse_reference:i%3===0?null:"Orléans",reservation_version:3}));
const payloads=Object.entries({array:JSON.stringify(rows),envelope:JSON.stringify({result:rows,cursor:"after-96",done:false}),
  keyed:JSON.stringify(Object.fromEntries(rows.map((r,i)=>["key-"+i,r]))),pretty:JSON.stringify({result:rows},null,2)});
const repo="greyok00/slimtoken", lock=JSON.parse(fs.readFileSync("references/upstream/research.lock.json")).repositories[repo];
const spec=lock.files.find(f=>f.path.endsWith("tool_result_compress.py"));
const ref=path.resolve(".mana-upstream-cache/research",repo,lock.revision,spec.path);
const bytes=fs.readFileSync(ref);
assert.equal(createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex"),spec.sha);
const py="import json,sys,runpy\nf=runpy.run_path(sys.argv[1])['_try_json']\nprint(json.dumps([f(x) for x in json.load(sys.stdin)]))";
const proc=spawnSync(process.env.PYTHON??(process.platform==="win32"?"py":"python3"),["-B","-c",py,ref],
  {input:JSON.stringify(payloads.map(p=>p[1])),encoding:"utf8",env:{...process.env,PYTHONUTF8:"1"}});
if(proc.status!==0)throw Error(proc.error?.message??proc.stderr);
const refBodies=JSON.parse(proc.stdout);
const codecs=[];
for(const [i,[name,raw]] of payloads.entries()){
  const rawTokens=await countTokens(raw);
  const measured=await timed(async()=>{
    let tokens=rawTokens,mode="raw";
    for(const encoded of tableCandidates(raw)??[]){
      assert.equal(decodeTable(encoded),raw);
      const n=await countTokens(encoded);
      if (n<tokens){tokens=n;mode=JSON.parse(encoded).format;}
    }
    return {tokens,mode};
  });
  const body=refBodies[i]??raw;
  codecs.push({name,sha256:sha(raw),rawTokens,...measured.value,ms:measured.ms,slimtokenBody:await countTokens(body),slimtokenReturnedBody:refBodies[i]!==null});
}
const lines=Array.from({length:100},(_,i)=>"warehouse refresh "+i);
lines.push("stock reservation version changed","warehouse reservation for stock committed");
const anchors = new GoalAnchors("warehouse reservation stock");
const measured=await timed(()=>{lines.forEach((v,i)=>anchors.add(v,i+1));return anchors.render();});
const legacy=lines.map((s,i)=>"stdout:"+(i+1)+" "+s).slice(0,3);
const stats=a=>({tokens:null,lateFact:a.some(s=>s.includes("committed")),earlierFact:a.some(s=>s.includes("version changed"))});
const anchor={firstThree:{...stats(legacy),tokens:await countTokens(legacy.join("\n"))},ranked:{...stats(measured.value),tokens:await countTokens(measured.value.join("\n"))},ms:measured.ms};
assert.ok(anchor.ranked.lateFact&&anchor.ranked.earlierFact);
const baseLines=Array.from({length:280},(_,i)=>"warehouse "+i+" pending");
const altered=baseLines.slice();altered[11]="warehouse 11 accepted";altered[251]="warehouse 251 closed";
const base={stdout:Buffer.from(baseLines.join("\n")),stderr:Buffer.alloc(0)};
const target={stdout:Buffer.from(altered.join("\n")),stderr:Buffer.alloc(0)};
const patch=makeRawDelta(base,target);
assert.deepEqual(restoreRawDelta(base,patch),target);
assert.equal(patch.version,2);
const delta={operations:patch.stdout.length,fullTokens:await countTokens(target.stdout.toString()),patchTokens:await countTokens(JSON.stringify(patch)),verified:true};
console.log(JSON.stringify({scope:"Local observations, o200k_base. Map includes filenames and line anchors. Slimtoken comparison covers the original _try_json body only, before storage and envelope. Latencies are single in-process observations, including first use where applicable.",encoding:"o200k_base",sourceRevision:lock.revision,sourceDigests:sources.map(sha),maps,codecs,anchor,delta},null,2));
