/**
 * Parity contract for the native `mana hook claude` fast path (native/src/hook_fast.rs).
 *
 * For every case the installed launcher and the TypeScript hook receive the same stdin bytes,
 * each against its own copy of the same Mana home. Cases the launcher must answer natively run
 * with a PATH that contains no `node`: a delegation would fail loudly instead of passing silently.
 * After every native case both homes must be byte-identical, so the ledger written by Rust is
 * exactly the one TypeScript writes. Delegated cases must delegate and end with TypeScript's status.
 *
 * Usage: node benchmarks/native/hook-parity.mjs <mana-launcher> [--json]
 * Local only: no network, no provider call. Requires `npm run build` (dist/) first.
 */
import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {performance} from "node:perf_hooks";

const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: hook-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
assert.ok(fs.existsSync(cli),"run npm run build first");

const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"hook-parity-"));
// The launcher finds dist/ next to itself, as in the installed package.
const pkg=path.join(work,"package");
fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));
fs.copyFileSync(launcher,bin);
fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),process.platform==="win32"?"junction":"dir");
const windows=process.platform==="win32";
function directory(name){const p=path.join(work,name);fs.mkdirSync(p);return fs.realpathSync.native(p);}
const unicodeProject=directory("project é");
const project=windows?directory("Project ASCII"):unicodeProject;
const elsewhere=fs.realpathSync.native(fs.mkdirSync(path.join(work,"other"),{recursive:true})??path.join(work,"other"));
const noNode=fs.mkdirSync(path.join(work,"no-node"),{recursive:true})??path.join(work,"no-node");
const homes={native:path.join(work,"home-native"),node:path.join(work,"home-node")};

const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE"])delete clean[k];
const run=(exe,args,input,env,cwd=project)=>{
  const start=performance.now();
  const r=spawnSync(exe,args,{cwd,input,env,windowsHide:true,timeout:30000});
  if(r.error)throw r.error;
  return {status:r.status,stdout:r.stdout.toString(),stderr:r.stderr.toString(),ms:performance.now()-start};
};
const viaNative=(input,{extraEnv={},forbidNode,cwd})=>run(bin,["hook","claude",...(extraEnv.__observe?["--observe"]:[])],input,
  {...clean,...extraEnv,MANA_HOME:homes.native,...(forbidNode?{PATH:noNode,Path:noNode}:{})},cwd);
const viaNode=(input,{extraEnv={},cwd})=>run(process.execPath,[cli,"hook","claude",...(extraEnv.__observe?["--observe"]:[])],input,{...clean,...extraEnv,MANA_HOME:homes.node},cwd);

// Retrieval records carry their wall clock (`"at"`): masked, everything else compared byte for byte.
const tree=dir=>{
  const out={};
  const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
    if(e.isDirectory())walk(p);else out[path.relative(dir,p).split(path.sep).join("/")]=Buffer.from(fs.readFileSync(p,"latin1").replace(/"at":"\d{4}-\d\d-\d\dT[\d:.]+Z"/g,'"at":"<clock>"'),"latin1").toString("base64");}};
  if(fs.existsSync(dir))walk(dir);
  return out;
};
const event=(over={})=>JSON.stringify({cwd:project,session_id:"parity-session",hook_event_name:"PostToolUse",tool_name:"Bash",
  tool_input:{command:"git status"},tool_response:{stdout:"On branch main\n",stderr:"",interrupted:false,exitCode:0},...over});
const response=over=>({stdout:"ok\n",stderr:"",interrupted:false,...over});
const ledger=()=>{const files=Object.keys(tree(homes.node)).filter(f=>f.endsWith("/state.json"));assert.equal(files.length,1,"one session ledger");return path.join(homes.node,files[0]);};

// Seed: the first event of a session has no ledger yet, so it is delegated. TypeScript writes that
// first ledger from `emptyState` (hookCounts last); the second write reorders it to `readStored`'s
// canonical order, which is the only form the native path accepts. Both homes run both events.
const seed=event();
for(let i=0;i<2;i++){assert.equal(viaNative(seed,{}).status,0);assert.equal(viaNode(seed,{}).status,0);}
assert.deepEqual(tree(homes.native),tree(homes.node),"seeded homes differ");
const mainLedger=path.relative(homes.node,ledger());

const results=[];
const nativeCase=(name,input,extraEnv={},cwd=project)=>{
  const a=viaNative(input,{extraEnv,forbidNode:true,cwd}),b=viaNode(input,{extraEnv,cwd});
  assert.equal(a.status,0,name+": native failed (delegated?) "+a.stderr);
  assert.equal(a.stdout,b.stdout,name+": stdout");
  assert.equal(a.status,b.status,name+": status");
  assert.deepEqual(tree(homes.native),tree(homes.node),name+": homes differ");
  results.push({name,mode:"native",nativeMs:a.ms,nodeMs:b.ms});
};
// An event TypeScript rejects by throwing a known error: answered without Node, same bytes.
const nativeError=(name,input,extraEnv={})=>{
  const a=viaNative(input,{extraEnv,forbidNode:true}),b=viaNode(input,{extraEnv});
  const frames=t=>t.replace(/\n    at .*/g,"");
  assert.equal(a.status,b.status,name+": status "+a.stderr);
  assert.equal(a.stdout,b.stdout,name+": stdout");
  assert.equal(frames(a.stderr),frames(b.stderr),name+": stderr");
  assert.deepEqual(tree(homes.native),tree(homes.node),name+": homes differ");
  results.push({name,mode:"native",nativeMs:a.ms,nodeMs:b.ms});
};
const delegated=(name,input,extraEnv={},cwd=project)=>{
  const blocked=viaNative(input,{extraEnv,forbidNode:true,cwd});
  assert.notEqual(blocked.status,0,name+": expected delegation, native answered "+blocked.stdout);
  const a=viaNative(input,{extraEnv,cwd}),b=viaNode(input,{extraEnv,cwd});
  // Delegation hands over the same bytes, so it must end like TypeScript, errors included.
  assert.equal(a.status,b.status,name+": delegated status "+a.stderr);
  if(name!=="long output")assert.equal(a.stdout,b.stdout,name+": delegated stdout");
  else for(const [reply,home] of [[a,homes.native],[b,homes.node]]){
    const text=JSON.parse(reply.stdout).hookSpecificOutput.updatedToolOutput.stdout;
    const id=/result=([A-Z0-9]+)$/.exec(text)?.[1];assert.ok(id&&Object.keys(tree(home)).some(file=>file.split("/").includes(id)),name+": result must exist");
    assert.equal(text.slice(0,-id.length),JSON.parse(b.stdout).hookSpecificOutput.updatedToolOutput.stdout.replace(/[A-Z0-9]+$/,""));
  }
  results.push({name,mode:"delegated",nativeMs:a.ms});
};

nativeCase("short output, first count",event());
nativeCase("short output, second count",event());
nativeCase("observe mode short output",event(),{__observe:"1"});
nativeCase("other workspace writes nothing",event({cwd:elsewhere}));
nativeCase("missing workspace writes nothing",event({cwd:path.join(work,"missing")}));
nativeCase("2047 UTF-16 units with surrogate pairs",event({tool_response:response({stdout:"😀".repeat(1023)+"x"})}));
nativeCase("exitCode integral float",event({tool_response:response({exitCode:1.0})}));
nativeCase("unsupported shape: extra response key",event({tool_response:response({extra:true})}));
nativeCase("unsupported shape: interrupted",event({tool_response:response({interrupted:true})}));
nativeCase("unsupported shape: missing tool_input",event({tool_input:undefined}));
nativeCase("unsupported shape: command over 4096",event({tool_input:{command:"x".repeat(4097)}}));
nativeCase("long output, plain command, stderr",event({tool_input:{command:"mvn -q test"},tool_response:response({stdout:"line\n".repeat(2000),stderr:"warn\n"})}));
nativeCase("non-Bash tool answers {} natively",event({tool_name:"Read"}));
nativeCase("other event answers {} natively",event({hook_event_name:"Stop"}));
nativeCase("observe mode, non-Bash event",event({hook_event_name:"PreCompact"}),{__observe:"1"});
nativeCase("empty prompt counted natively",event({hook_event_name:"UserPromptSubmit",prompt:""}));
for(const command of ["mvn test | tail","git status | grep x","rg -n TODO src | rg -i fix","cat a.txt > b.txt","git log --format=%H | head","echo $HOME | grep x"])
  nativeCase("long output, pipeline: "+command,event({tool_input:{command},tool_response:response({stdout:"line\n".repeat(2000),stderr:command.length%2?"warn\n":""})}));

// Ledger shapes now written natively through native/src/session_state.rs (generic JavaScript-faithful
// JSON): a first ledger, a reclaimable dead-owner lock, unknown members (dropped by readStored, like
// TypeScript) and any number spelling. Both homes get the same edit, then must stay byte-identical.
const nativeLedger=path.join(homes.native,mainLedger),nodeLedger=path.join(homes.node,mainLedger);
const editBoth=edit=>{for(const f of [nativeLedger,nodeLedger])fs.writeFileSync(f,edit(fs.readFileSync(f,"utf8")));};
nativeCase("new session, no ledger yet",event({session_id:"another"}));
for(const f of [nativeLedger,nodeLedger])fs.writeFileSync(path.join(path.dirname(f),".state.lock"),"999999999\n");
nativeCase("dead owner lock reclaimed",event());
editBoth(t=>t.replace("{\n","{\n  \"unknown\": 1,\n"));
nativeCase("unknown member dropped like TypeScript",event());
for(const literal of ["0.0","1e2","-0","1.50","5E-1","0.0000001","1e21","9007199254740993","1000000000000000.3","562949953421312.3","0.5"]){
  editBoth(t=>t.replace(/"revision": [^,\n]+/,`"revision": ${literal}`));
  nativeCase(`number ${literal} respelled like TypeScript`,event());
}
editBoth(t=>t.replace(/"sinceFull": [^,\n]+/,'"sinceFull": 0.25'));
nativeCase("nested decimal",event());

// A ledger the native writer refuses must be delegated before any mutation, the lock file included
// (Windows probe on the first implementation). Watch the session directory while the launcher runs
// with no node available, then require that nothing changed.
const touchedWithoutNode=async input=>{
  const dir=path.dirname(nativeLedger),seen=new Set();
  const watcher=fs.watch(dir,(_,name)=>{if(name)seen.add(String(name));});
  const child=spawn(bin,["hook","claude"],{cwd:project,env:{...clean,MANA_HOME:homes.native,PATH:noNode,Path:noNode},windowsHide:true});
  child.on("error",()=>{});child.stdin.end(input);
  await once(child,"close");
  await new Promise(r=>setTimeout(r,100));
  watcher.close();
  return [...seen];
};
// A count-only update preserves a valid JS string even when it contains isolated UTF-16 units.
// This formerly delegated. Require byte-for-byte equality with TypeScript *without* Node.
{
  editBoth(t=>t.replace("{\n",'{\n  "goal": "\\ud800",\n'));
  nativeCase("lone surrogate in ledger",event());
  for(const goal of ["\udc00x","\ud800\ud800","\ud800a😀�\udc00"]){
    editBoth(t=>t.replace(/"goal": [^\n]+/,`"goal": ${JSON.stringify(goal)},`));
    nativeCase("opaque UTF-16 ledger value "+JSON.stringify(goal),event());
    assert.equal(JSON.parse(fs.readFileSync(nativeLedger,"utf8")).goal,goal);
  }
  // JSON object keys also consist of UTF-16 units. Duplicate escapes and astral spelling
  // must compare by code unit, with JavaScript's integer-key ordering, not replacement chars.
  editBoth(t=>t.replace('"hookCounts": {','"hookCounts": {"\\uD800":1,"2":3,"\\ud800":4,"01":5,"\\udc00":6,"\\ud83d\\ude00":7,"😀":8,'));
  nativeCase("opaque UTF-16 ledger keys",event());
  const counts=JSON.parse(fs.readFileSync(nativeLedger,"utf8")).hookCounts;
  assert.equal(counts["\ud800"],4);
  assert.equal(counts["\udc00"],6);
  assert.equal(counts["😀"],8);
  assert.equal(Object.keys(counts)[0],"2");
  editBoth(t=>t.replace('"emission": {','"emission": {"\\ud800":{"\\udc00":"\\ud800","\\ufffd":"\\udc00"},'));
  nativeCase("nested opaque UTF-16 ledger keys",event());
  const nested=JSON.parse(fs.readFileSync(nativeLedger,"utf8")).emission["\ud800"];
  assert.equal(nested["\udc00"],"\ud800");
  assert.equal(nested["\ufffd"],"\udc00");
  // Restore the ordinary emission shape before testing the unrelated corruption case.
  editBoth(t=>{const state=JSON.parse(t);delete state.emission["\ud800"];return JSON.stringify(state,null,2)+"\n";});
  // Retain the original value for the following structural-corruption regression.
  editBoth(t=>t.replace(/"goal": [^\n]+/,'"goal": "\\ud800",'));
}
// A structurally invalid ledger is refused natively, before any write and without repair.
// Documented divergence: TypeScript silently replaces a non-object hookCounts.
{
  const name="non-object hookCounts";
  // On its own: without the lone surrogate of the previous case.
  editBoth(t=>t.replace('  "goal": "\\ud800",\n',"").replace(/"hookCounts": \{[^}]*\}/,'"hookCounts": 5'));
  const before=tree(homes.native);
  assert.deepEqual(await touchedWithoutNode(event()),[],name+": session directory touched before refusal");
  const a=viaNative(event(),{forbidNode:true});
  assert.equal(a.status,1,name+": status");
  assert.equal(a.stdout,"",name+": stdout");
  assert.match(a.stderr.trim(),/^Error: Hook event refused: the session ledger is invalid \(non-object hookCounts\)$/,name+": stderr");
  assert.deepEqual(tree(homes.native),before,name+": native home changed");
  results.push({name,mode:"native-refusal",nativeMs:a.ms});
}

// Former Windows-only delegation is now required to work natively. Keep the original
// workspace and event, and compare the two homes byte-for-byte without Node on the native PATH.
if(windows)nativeCase("Unicode workspace, matching bytes",event({cwd:unicodeProject}),{},unicodeProject);
const unicodeCaseProject=directory("Project É-İ-ΟΣ-𐐀");
nativeCase("Unicode workspace casing and astral letter",event({cwd:unicodeCaseProject,session_id:"é😀"}),{},unicodeCaseProject);
// Long clean outputs of plain commands are replaced natively since R6 L4: see
// benchmarks/native/hook-replace-parity.mjs (fixed result IDs, clocks masked).
// Explicit sessions resolve natively (`resolveSessionId` precedence), first and later events.
// Invalid IDs throw TypeScript's own error text, reproduced natively.
for(const [label,extra] of [["named session",{MANA_SESSION_ID:"parity"}],["mission session",{MANA_MISSION_ID:"123e4567-e89b-12d3-a456-426614174000"}]]){
  nativeCase(label+", first event",event(),extra);
  nativeCase(label+", second event",event(),extra);
}
nativeError("invalid named session",event(),{MANA_SESSION_ID:"../bad"});
nativeError("invalid mission session",event(),{MANA_MISSION_ID:"nope"});
nativeError("invalid mission session over a valid name",event(),{MANA_MISSION_ID:"nope",MANA_SESSION_ID:"fine"});
// The ledger of "parity-session" is still the refused one above: a fresh session exercises the
// prompt evidence search itself (L5), first with no evidence, then after a recorded command.
nativeCase("user prompt, no evidence yet",event({session_id:"prompt-session",hook_event_name:"UserPromptSubmit",prompt:"hello"}));
nativeCase("short output in the prompt session",event({session_id:"prompt-session"}));
nativeCase("user prompt evidence (search, L5)",event({session_id:"prompt-session",hook_event_name:"UserPromptSubmit",prompt:"what is the branch status"}));
// Every event on that structurally invalid ledger is refused natively, a prompt included.
{
  const name="user prompt on a refused ledger",before=tree(homes.native);
  const a=viaNative(event({hook_event_name:"UserPromptSubmit",prompt:"hello"}),{forbidNode:true});
  assert.equal(a.status,1,name+": status");
  assert.equal(a.stdout,"",name+": stdout");
  assert.match(a.stderr.trim(),/^Error: Hook event refused: the session ledger is invalid \(non-object hookCounts\)$/,name+": stderr");
  assert.deepEqual(tree(homes.native),before,name+": native home changed");
  results.push({name,mode:"native-refusal",nativeMs:a.ms});
}
nativeError("malformed json","{");
nativeError("malformed json, long source",event().slice(0,-2)+",}");
nativeError("empty input","");

const median=xs=>{const s=[...xs].sort((a,b)=>a-b);return s[Math.floor(s.length/2)];};
// Latency on the common case, fresh homes so counters keep incrementing natively.
homes.native=path.join(work,"timing-native");homes.node=path.join(work,"timing-node");
for(let i=0;i<2;i++){viaNative(seed,{});viaNode(seed,{});}
const timing={native:[],node:[]};
for(let i=0;i<15;i++){timing.native.push(viaNative(seed,{forbidNode:true}).ms);timing.node.push(viaNode(seed,{}).ms);}
assert.deepEqual(tree(homes.native),tree(homes.node),"timing homes differ");
const report={format:"mana.hook-parity.v1",platform:process.platform,arch:process.arch,node:process.version,
  cases:results.length,native:results.filter(r=>r.mode==="native"||r.mode==="native-refusal").length,delegated:results.filter(r=>r.mode==="delegated").length,
  delegatedCases:results.filter(r=>r.mode==="delegated").map(r=>r.name),
  shortOutputP50Ms:{native:+median(timing.native).toFixed(1),node:+median(timing.node).toFixed(1)}};
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");
else console.log(report);
