/**
 * Contract: `mana_core::zod_schema` issues against the real Mana Bridge zod schemas
 * (`parseMission`, `applyDelta`'s `delta.parse`, `parseEventRequest`). Mutated mission documents,
 * deltas and event requests (wrong types, missing and extra keys, bounds, blank and padded text,
 * digests, UUIDs, floats, nulls) must give exactly zod's `issues`, in order, or none when zod
 * accepts the value. Deterministic seed; zero mismatches required.
 *
 * Usage: node benchmarks/native/zod-mission-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import {fileURLToPath} from "node:url";

const launcher=process.argv[2]??"";
assert.ok(fs.existsSync(launcher),"usage: zod-mission-parity.mjs <mana-launcher>");
const total=Number(process.argv.find(a=>a.startsWith("--cases="))?.slice(8)??3000);
const mission=await import(fileURLToPath(new URL("../../dist/core/bridge/mission.js",import.meta.url)));
const handoff=await import(fileURLToPath(new URL("../../dist/core/bridge/handoff.js",import.meta.url)));

let seed=0x2545f491;
const r=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
const int=n=>Math.floor(r()*n);
const pick=xs=>xs[int(xs.length)];
const digest="a".repeat(64),uuid="123e4567-e89b-42d3-a456-426614174000";
const spec=()=>({title:"Ship it",objective:"Validate the transaction",decisions:["Keep data"],constraints:[],acceptance:["Tests pass"],instructions:["Use fixtures"]});
const valid={
  document:()=>({schema:"mana.mission.v1",id:uuid,version:2,parent:digest,spec:spec(),events:[{kind:"task",text:"Run tests",proof:{result:"ABCD2345",sha256:digest}}]}),
  delta:()=>({schema:"mana.mission.delta.v1",id:uuid,from:1,to:2,base:digest,target:digest,targetParent:digest,events:[{kind:"decision",text:"Keep"}],
    changes:{title:"New",objective:"Obj",decisions:{at:0,remove:1,insert:["x"]}}}),
  event:()=>({kind:"task",text:"Validate",result:"ABCD2345"}),
};
const odd=[undefined,null,true,0,1,-1,1.5,2**53,"","   "," padded ","x".repeat(4097),"x".repeat(513),"é😀","ABCD2345","abcd2345","A".repeat(64),digest,uuid,"not-a-uuid",
  [],["  "],["x".repeat(4097)],Array(129).fill("a"),Array(65).fill({kind:"task",text:"t"}),{},{extra:1},"mana.mission.v1","mana.mission.delta.v1","task","Task"];
// Paths into each value, to replace, delete or extend.
function paths(v,prefix=[]){const out=[prefix];if(v&&typeof v==="object")for(const k of Object.keys(v))out.push(...paths(v[k],[...prefix,Array.isArray(v)?Number(k):k]));return out;}
function mutate(v){
  const doc=structuredClone(v);
  for(let n=1+int(3);n>0;n--){
    const all=paths(doc).filter(p=>p.length);if(!all.length)break;
    const p=pick(all),parent=p.slice(0,-1).reduce((o,k)=>o?.[k],doc),key=p.at(-1);
    if(!parent||typeof parent!=="object")continue;
    const op=int(4);
    // Arrays lose an element rather than gain a hole (JSON has no `undefined` element).
    const drop=()=>{if(Array.isArray(parent))parent.splice(key,1);else delete parent[key];};
    if(op===0){const x=pick(odd);if(x===undefined)drop();else parent[key]=structuredClone(x);}
    else if(op===1)drop();
    else if(op===2&&!Array.isArray(parent))parent[pick(["extra","zz","10","2"])]=1;
    else parent[key]=structuredClone(pick(odd)??null);
  }
  return doc;
}
const zodIssues={
  document:v=>{try{mission.parseMission(v);return [];}catch(e){if(e?.name!=="ZodError")return null;return e.issues;}},
  delta:v=>{try{mission.applyDelta({id:"x",version:0,spec:spec()},v);return [];}catch(e){if(e?.name!=="ZodError")return [];return e.issues;}},
  event:v=>{try{handoff.parseEventRequest(v);return [];}catch(e){return e.issues;}},
};
const cases=[];
for(const schema of ["document","delta","event"]){
  cases.push({schema,value:valid[schema]()},{schema},{schema,value:null},{schema,value:[]},{schema,value:"x"});
}
while(cases.length<total){const schema=pick(["document","document","delta","event"]);cases.push({schema,value:r()<0.05?valid[schema]():mutate(valid[schema]())});}
const expected=cases.map(c=>zodIssues[c.schema](c.value));
const run=spawnSync(launcher,["internal","zod-mission"],{input:cases.map(c=>JSON.stringify(c)).join("\n")+"\n",maxBuffer:1<<28});
assert.equal(run.status,0,run.stderr.toString());
const got=run.stdout.toString().trim().split("\n").map(l=>JSON.parse(l).issues);
let failing=0,compared=0;const mismatches=[];
for(let i=0;i<cases.length;i++){
  if(expected[i]===null)continue;// a non-zod failure of parseMission (later checks): not this contract
  compared++;if(expected[i].length)failing++;
  if(JSON.stringify(got[i])!==JSON.stringify(expected[i]))mismatches.push({case:cases[i],want:expected[i],got:got[i]});
}
const report={format:"mana.zod-mission-parity.v1",platform:process.platform,cases:compared,failing,mismatches:mismatches.length};
if(mismatches.length){console.error(JSON.stringify(mismatches.slice(0,3),null,1).slice(0,6000));process.exitCode=1;}
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
