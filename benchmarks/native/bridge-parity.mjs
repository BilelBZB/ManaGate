/** R6 L5: CLI mission transfers and exact YAML/Markdown serialization against the real TS oracle.
 * Uses isolated synthetic homes and mission IDs; never edits a user workspace or weakens assertions.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {usageMapper} from "./native-usage.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
const mapUsage=usageMapper(launcher);
assert.ok(fs.existsSync(launcher),"Expected mana launcher");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"bridge-parity-"));
const cwd=path.join(work,"ws"),pkg=path.join(work,"package");
fs.mkdirSync(cwd);fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
for(const d of ["dist","references"])fs.symlinkSync(path.join(repo,d),path.join(pkg,d),process.platform==="win32"?"junction":"dir");
// A hybrid package is declared by its marker (AGENTS.md, Rust-only decision); without it the launcher is native-only.
fs.writeFileSync(path.join(pkg,".mana-hybrid"),"");
const cli=path.join(repo,"dist","cli","index.js");
const clean={...process.env,MANA_SESSION_ID:"bridge-parity"};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_CONTEXT_MODE","MANA_STORAGE","NODE_OPTIONS","MANA_NATIVE_TRACE"])delete clean[k];
let cases=0,native=0;
function compare(args,expectedNative=true){
  const outputs=["rust","ts"].map(engine=>{
    const a=spawnSync(engine==="rust"?bin:process.execPath,engine==="rust"?args:[cli,...args],{
      cwd,env:{...clean,MANA_HOME:path.join(work,engine),...(engine==="rust"?{MANA_NATIVE_TRACE:"1"}:{})},encoding:"utf8",timeout:60000,maxBuffer:8*1024*1024,windowsHide:true
    });
    if(a.error)throw a.error;
    const trace=a.stderr.split("\n");
    if(engine==="rust"){
      const routed=trace.some(l=>/"path":"bridge-native"/.test(l));
      if(routed)native++;
      if(expectedNative)assert.ok(routed,JSON.stringify(args)+": unexpected fallback");
    }
    const stderr=trace.filter(l=>!l.startsWith('{"manaNativeTrace"')).join("\n").replace(/\n    at .*/g,"");
    return {status:a.status,stdout:a.stdout,stderr:engine==="rust"?stderr:mapUsage(stderr)};
  });
  assert.deepEqual(outputs[0],outputs[1],JSON.stringify(args));
  cases++;
  return outputs[1].stdout;
}
const file=(name,text)=>{const f=path.join(work,name);fs.writeFileSync(f,text);return f;};
const sentinel = "U3ludGhldGljTWFuYVNlY3JldA==";
const texts=[
  "Authorization: bAsIc " + sentinel,
  "Recheck the output for \t a literal tab and \u0007 a control character.",
  "Review the transaction before commit.",
  "true", "42", "null", "0xABCDEF", "Decision: keep data",
  'Value contains "quotes" and : punctuation',
  "Apostrophe's value: retain",
  "First line\nSecond line\n\nLast line",
  "Keep the transaction atomic and verify the evidence. ".repeat(6).trim(),
  "Unicode éàç and emoji 🚀",
];
for(const [i,t] of texts.entries()){
  const id="00000000-0000-4000-8000-"+String(i+1).padStart(12,"0");
  const doc={schema:"mana.mission.v1",id,version:1,spec:{title:"Synthetic mission "+i,objective:"Validate the transaction\nwithout data loss.",decisions:["Preserve data"],constraints:["No production"],acceptance:["Tests pass"],instructions:["Use test fixtures"]},events:[{kind:"decision",text:t}]};
  const first=JSON.parse(compare(["bridge","import",file("mission-"+i+".json",JSON.stringify(doc))]));
  compare(["bridge","export",id,"json"]);
  const md=compare(["bridge","export",id,"md"]);
  assert.ok(md.includes("# Mana Bridge"));
  if(t.includes(sentinel)) assert.ok(!md.includes(sentinel) && md.includes("[REDACTED]"));
  compare(["bridge","report",id]);
  const report=compare(["bridge","report",id]);
  compare(["bridge","verify",id,file("report-"+i+".json",report)]);
  compare(["bridge","record",id,first.hash,file("event-"+i+".json",JSON.stringify({kind:"task",text:"Validate the transaction"}))]);
  compare(["bridge","diff",id,"1","2"]);
  compare(["bridge","export",id,"md","2"]);
  compare(["bridge","handoff",id,"transaction"]);
  compare(["bridge","context",id,"transaction"]); // missing index is a structured result
}
// Refusals: TypeScript's own errors (Error/SyntaxError lines, zod dumps, usage), natively.
{
  const id="00000000-0000-4000-8000-000000000001",unknown="00000000-0000-4000-8000-0000000000ff";
  const latest=JSON.parse(compare(["bridge","export",id,"json"]));
  const doc=(over)=>file("bad-"+Math.random().toString(36).slice(2)+".json",JSON.stringify({schema:"mana.mission.v1",spec:{title:"T",objective:"O",decisions:[],constraints:[],acceptance:["A"],instructions:[]},...over}));
  const refusals=[
    ["bridge"],["bridge","import"],
    ["bridge","import",path.join(work,"missing.json")],["bridge","import",work],
    ["bridge","import",file("broken.json","{\"schema\":")],["bridge","import",file("plain.txt","hello")],
    ["bridge","import",file("heading.md","---\nversion: 1\n---\n# Mana Bridge\n## Unknown\n- x\n")],
    ["bridge","import",file("noheading.md","---\nversion: 1\n---\n# Mana Bridge\n- x\n")],
    ["bridge","import",file("bad-fence.md","# Mana Bridge\n~~~yaml\na: 1")],
    ["bridge","import",file("wrong-fence.md","# Mana Bridge\n~~~json\na: 1\n~~~")],
    ["bridge","import",file("wrong-heading.md","# Mana Bridge extra\n~~~yaml\na: 1\n~~~")],
    ["bridge","import",file("alias-fence.md","# Mana Bridge\n~~~yaml\na: &x 1\nb: *x\n~~~")],
    ["bridge","import",file("alias-front.md","---\na: &x [1]\nb: [*x]\n---\n# Mana Bridge\n## Titre\n> T\n")],
    ["bridge","import",doc({schema:"other",spec:{title:"  ",objective:"",decisions:[1],acceptance:[],extra:1},events:[{kind:"nope",text:""}],zz:1})],
    ["bridge","import",doc({version:2})],
    ["bridge","import",doc({id,version:1})],
    ["bridge","import",doc({id:"not-a-uuid",version:1.5})],
    ["bridge","import",file("delta-id.json",JSON.stringify({schema:"mana.mission.delta.v1",id:7}))],
    ["bridge","import",file("delta-base.json",JSON.stringify({schema:"mana.mission.delta.v1",id,from:99}))],
    ["bridge","import",file("delta-shape.json",JSON.stringify({schema:"mana.mission.delta.v1",id,from:latest.version,to:"x",changes:{title:""}}))],
    ["bridge","export","not-a-uuid","json"],["bridge","export",unknown,"json"],["bridge","export",id,"md","99"],
    ["bridge","context",id,"   "],["bridge","diff",id,"99"],["bridge","handoff",id,"x".repeat(300)],
    ["bridge","report",id,...Array(13).fill("ZZZZZZZZ")],["bridge","report",id,"ZZZZZZZZ"],["bridge","report",unknown],
    ["bridge","verify",id,file("null.json","null")],["bridge","verify",id,file("arr.json","[]")],
    ["bridge","verify",id,file("wrong.json",JSON.stringify({id,version:latest.version,evidence:[]}))],
    ["bridge","verify",id,file("refs.json",JSON.stringify({id,version:1.5,evidence:[]}))],
    ["bridge","verify",id,path.join(work,"missing.json")],
    ["bridge","record",id,"0".repeat(64),file("ev1.json",JSON.stringify({kind:"task",text:"x"}))],
    ["bridge","record",id,JSON.parse(compare(["bridge","report",id])).specSha256,file("ev2.json",JSON.stringify({kind:"bad",text:" ",extra:1}))],
    ["bridge","record",id,JSON.parse(compare(["bridge","report",id])).specSha256,file("ev3.json",JSON.stringify({kind:"task",text:"x",result:"ZZZZZZZZ"}))],
    ["bridge","record",id,"0".repeat(64),file("ev4.json","{oops")],
    ["bridge","nope",id],
  ];
  if(process.platform!=="win32"){
    const loop=path.join(work,"symlink-loop");fs.symlinkSync("symlink-loop",loop);
    refusals.push(["bridge","import",loop]);
    refusals.push(["bridge","import",path.join(file("not-directory","x"),"child")]);
    refusals.push(["bridge","import",path.join(work,"x".repeat(300))]);
  }
  for(const args of refusals)compare(args);
}
console.log(JSON.stringify({format:"mana.bridge-parity.v1",platform:process.platform,cases,native,mismatches:0,work}));
