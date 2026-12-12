/**
 * Contract: native `mana run` (native/src/execute.rs, raccordé dans native/src/main.rs) against the
 * TypeScript `mana run` (`node dist/cli/index.js run -- …`), on the same command sequences.
 *
 * Each scenario runs the same sequence of commands twice, once per engine, each with its own
 * MANA_HOME, from the same workspace, under the same named session and context ID. Compared:
 * - every step: exit code, stdout and stderr, result IDs replaced by their rank in the scenario;
 * - after the sequence: the store file tree, the redacted logs byte for byte, `metadata.json`,
 *   `reduced.json`, `state.json` and the workspace pointer, with clocks (`at`, `startedAt`,
 *   `finishedAt`, `durationMs`, `reducerMs`, `lastUsedAt`, `expiresAt`, the expiry in span lease
 *   names, `.last-prune`) masked. Both engines
 *   receive the same result IDs (`MANA_TEST_RESULT_ID`, and a preload feeding `createShortId` on the
 *   TypeScript side), so token counts and hashes of texts carrying an ID are compared exactly.
 * Steps the native path owns run with `NODE_OPTIONS` pointing at a missing preload, so any hidden
 * delegation to Node fails the step.
 *
 * About 5 % of the steps are `mana observe` captures (file or stdin; invalid ones are delegated).
 * About 10 % of the steps run as `mana reduce` (minimal context mode), 8 % with `--memory` (redacted streams, nothing stored) and 8 % with
 * `--observe` (raw streams printed, `recordSimulation` stored).
 *
 * Invalid UTF-8 (code page 850, Latin-1, truncated, overlong, surrogate and final incomplete
 * sequences) is written into a share of the generated files. The strict comparison always
 * uses the original bytes. On Windows, a second comparison of each affected scenario expects
 * CP850 for invalid lines and unchanged UTF-8 otherwise. The TypeScript CLI gets these known
 * inputs as UTF-8 in a fresh home. Its outputs, all costs, hashes and state must match Rust.
 * No differences are excused on the basis of an observed output. Use --strict to require
 * historical parity as well. See output-encoding-contract.mjs for independent known answers.
 *
 * Commands: `sh -c` on Unix, `cmd /d /c` on Windows, printing generated files (small, large and
 * repeated outputs, diagnostics, ANSI, CRLF, secrets to redact, Unicode), with exit codes 0..3,
 * a missing executable, a destructive warning, and a fake `liquibase` fed with the fixtures.
 * Developer tools (`dev_tools.rs`): real `git` on a small repository built for the run (status,
 * `status -z`, log, diff, branch, ls-tree, stash list), real `ls -1` and `find -print`, and on Unix
 * fake `tsc`, `ng`, `psql`, `rg`, `npm`, `docker`, `make` (a declarative profile) and `mvn` that print
 * the files named by `MANA_FAKE_OUT`/`MANA_FAKE_ERR` and exit with `MANA_FAKE_EXIT` (`mvn` first
 * copies a fixture workspace). On Windows `tsc`, `ng`, `npm`, `mvn` and `liquibase` are `.cmd`
 * shims: the native launcher runs them through its `cross-spawn` plan, under the no-Node guard.
 *
 * Usage: node benchmarks/native/run-parity.mjs <mana-launcher> [--scenarios=N] [--json]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {windowsCapture} from "./windows-capture-fixture.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: run-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
assert.ok(fs.existsSync(cli),"run npm run build first");
const scenarios=Number(/^--scenarios=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--scenarios="))??"")?.[1]??24);
const windows=process.platform==="win32";

const work=fs.realpathSync(fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"run-parity-")));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));
fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),windows?"junction":"dir");
fs.symlinkSync(path.join(repo,"node_modules"),path.join(pkg,"node_modules"),windows?"junction":"dir");
fs.copyFileSync(path.join(repo,"package.json"),path.join(pkg,"package.json"));
const tools=path.join(work,"tools");fs.mkdirSync(tools);
// Same result IDs on both sides: the native launcher reads MANA_TEST_RESULT_ID; TypeScript gets it
// through this preload, which feeds the next 8-byte draw of createShortId.
const preload=path.join(work,"fixed-id.mjs");
fs.writeFileSync(preload,`import crypto from "node:crypto";import {syncBuiltinESMExports} from "node:module";
const A="23456789ABCDEFGHJKLMNPQRSTUVWXYZ";const original=crypto.randomBytes;let id=process.env.MANA_TEST_RESULT_ID;
crypto.randomBytes=function(size,...rest){if(size===8&&id&&rest.length===0){const b=Buffer.from([...id].map(c=>A.indexOf(c)));id=undefined;return b;}return original.call(this,size,...rest);};
syncBuiltinESMExports();`);
let idCounter=0;
const nextId=()=>{let n=idCounter++,s="";for(let i=0;i<8;i++){s="23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[n%32]+s;n=Math.floor(n/32);}return s;};
const data=path.join(work,"data");fs.mkdirSync(data);
// Fake liquibase: `liquibase <stdout-file> <stderr-file|-> <exit>`.
const capture=windows?windowsCapture(tools,data):undefined;
if(!windows){fs.writeFileSync(path.join(tools,"liquibase"),"#!/bin/sh\ncat \"$1\"\n[ \"$2\" != - ] && cat \"$2\" >&2\nexit \"$3\"\n");fs.chmodSync(path.join(tools,"liquibase"),0o755);}

// Fake developer tools (Unix only): print MANA_FAKE_OUT / MANA_FAKE_ERR, exit MANA_FAKE_EXIT.
const fakes=["tsc","ng","psql","rg","npm","docker","make"];
// Fake Maven (Unix): optionally copies MANA_FAKE_REPORTS (a fixture workspace) into its cwd first,
// so the reports it leaves are fresh; a later step without copy sees them stale.
if(!windows){fs.writeFileSync(path.join(tools,"mvn"),"#!/bin/sh\n[ -n \"$MANA_FAKE_REPORTS\" ] && cp -R \"$MANA_FAKE_REPORTS/.\" .\n[ -n \"$MANA_FAKE_OUT\" ] && cat \"$MANA_FAKE_OUT\"\n[ -n \"$MANA_FAKE_ERR\" ] && cat \"$MANA_FAKE_ERR\" >&2\nexit \"${MANA_FAKE_EXIT:-0}\"\n");fs.chmodSync(path.join(tools,"mvn"),0o755);}
// Windows: the same fakes as `.cmd` shims for the tools `cross-spawn` resolves (tsc, ng, npm, mvn),
// so the native shim plan (win_shim.rs) runs them through cmd.exe like TypeScript does.
const winFake="@echo off\r\nif not \"%MANA_FAKE_REPORTS%\"==\"\" xcopy /e /i /q /y \"%MANA_FAKE_REPORTS%\" . >nul\r\nif not \"%MANA_FAKE_OUT%\"==\"\" type \"%MANA_FAKE_OUT%\"\r\nif not \"%MANA_FAKE_ERR%\"==\"\" type \"%MANA_FAKE_ERR%\" 1>&2\r\nexit /b %MANA_FAKE_EXIT%\r\n";
if(windows)for(const name of ["tsc","ng","npm","mvn"])fs.writeFileSync(path.join(tools,name+".cmd"),winFake);
const mavenFixtures=fs.readdirSync(path.join(repo,"benchmarks","fixtures")).filter(n=>n.startsWith("maven-")).map(n=>path.join(repo,"benchmarks","fixtures",n));
if(!windows)for(const name of fakes){fs.writeFileSync(path.join(tools,name),"#!/bin/sh\n[ -n \"$MANA_FAKE_OUT\" ] && cat \"$MANA_FAKE_OUT\"\n[ -n \"$MANA_FAKE_ERR\" ] && cat \"$MANA_FAKE_ERR\" >&2\nexit \"${MANA_FAKE_EXIT:-0}\"\n");fs.chmodSync(path.join(tools,name),0o755);}
// A small real Git repository, shared read-only by every scenario (fixed identities and dates).
const gitRepo=path.join(work,"gitRepo");fs.mkdirSync(gitRepo);
const gitEnv={...process.env,GIT_AUTHOR_NAME:"A",GIT_AUTHOR_EMAIL:"a@x",GIT_COMMITTER_NAME:"A",GIT_COMMITTER_EMAIL:"a@x",GIT_AUTHOR_DATE:"2026-01-01T00:00:00Z",GIT_COMMITTER_DATE:"2026-01-01T00:00:00Z",GIT_CONFIG_NOSYSTEM:"1",HOME:work};
const g=(...a)=>{const r=spawnSync("git",["-c","init.defaultBranch=main","-c","core.autocrlf=false",...a],{cwd:gitRepo,env:gitEnv});if(r.status!==0)throw Error("git "+a.join(" ")+": "+r.stderr);};
g("init","-q");
for(let i=0;i<30;i++){fs.mkdirSync(path.join(gitRepo,"src",i%3?"a":"b"),{recursive:true});fs.writeFileSync(path.join(gitRepo,"src",i%3?"a":"b","f"+i+".ts"),Array.from({length:40},(_,j)=>"line "+j+(j===20?" error here":"")).join("\n")+"\n");}
g("add",".");g("commit","-qm","first commit\n\nbody text");g("branch","dev");g("branch","feature/x");
for(let i=0;i<30;i+=4)fs.writeFileSync(path.join(gitRepo,"src",i%3?"a":"b","f"+i+".ts"),Array.from({length:40},(_,j)=>"line "+j+(j===10?" changed":"")).join("\n")+"\n");
g("commit","-qam","second commit");
for(let i=0;i<30;i+=7)fs.writeFileSync(path.join(gitRepo,"src",i%3?"a":"b","f"+i+".ts"),"rewritten "+i+"\n");
fs.writeFileSync(path.join(gitRepo,"src","renamed.ts"),"x\n");
for(let i=0;i<12;i++)fs.writeFileSync(path.join(gitRepo,"untracked"+String(i).padStart(2,"0")+".log"),"u\n");
fs.writeFileSync(path.join(gitRepo,"note with space.md"),"n\n");
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const pieces=["ok","\u001b[31mred\u001b[0m","line\r","ERROR boom","error: x","WARNING: y","ÉCHEC du test","FAILED","Exception in thread","same","same","é😀","\ttab","",
  "password=hunter2secret","Bearer abcdefghijklmnopqrstuvwxyz","at com.acme.Foo(Foo.java:42)","[INFO] Building","BUILD SUCCESS","Caused by: x","ORA-00942: table"];
let fileNo=0;
// Invalid UTF-8 as console tools print it (OEM code page 850 `é` = 0x82, Latin-1, a lone
// continuation byte, truncated and overlong sequences, a surrogate encoding): TypeScript decodes
// the streams with StringDecoder("utf8"), so the stored evidence holds U+FFFD for each.
const invalid=[[0x82],[0xe9],[0x80],[0xc3],[0xe2,0x82],[0xf0,0x9f,0x98],[0xc0,0xaf],[0xed,0xa0,0x80],[0xff,0xfe]];
function textFile(r,lines){const p=path.join(data,(windows?"été & (2) ! # ^ ":"")+"f"+(fileNo++)+".txt");
  const text=Array.from({length:lines},()=>pieces[Math.floor(r()*pieces.length)]+(r()<0.3?" "+Math.floor(r()*1000):"")).join(r()<0.2?"\r\n":"\n")+(r()<0.6?"\n":"");
  if(r()<0.3){const parts=text.split("\n").map(l=>Buffer.from(l+"\n"));for(let i=0;i<parts.length;i++)if(r()<0.2)parts[i]=Buffer.concat([Buffer.from("Fichier sp"),Buffer.from(invalid[Math.floor(r()*invalid.length)]),Buffer.from("cifi\u00e9 "),parts[i]]);
    const all=Buffer.concat(parts);fs.writeFileSync(p,r()<0.3?Buffer.concat([all,Buffer.from(invalid[Math.floor(r()*invalid.length)])]):all);}
  else fs.writeFileSync(p,text);
  capture?.prepare(p);
  return p;}
function shell(out,err,code){
  if(windows)return capture.command(out,err,code);
  return ["sh",["-c",(out?`cat '${out}'`:":")+(err?`; cat '${err}' >&2`:"")+`; exit ${code}`]];
}
const liquibaseFixtures=["liquibase-evidence-01","audit-liquibase-sql"].map(n=>path.join(repo,"benchmarks","fixtures",n));
function devFile(r,kind){
  const p=path.join(data,"d"+(fileNo++)+".txt");const n=Math.floor(r()*30);let lines;
  if(kind==="tsc")lines=Array.from({length:n},()=>["src/a.ts(12,5): error TS2304: Cannot find name 'x'.","src/b.ts:3:9 - error TS7006: Parameter 'y' implicitly has an 'any' type.","error TS5083: Cannot read file.","plain line"][Math.floor(r()*4)]);
  else if(kind==="psql"){const m=1+Math.floor(r()*6);lines=[" id | name ","----+------",...Array.from({length:m},(_,i)=>"  "+i+" | n"+i+" "),"("+m+" rows)"];}
  // A quarter of the listings exceed the delivery budget, so the search inventory is exercised.
  else if(kind==="rg")lines=Array.from({length:n+20+(r()<0.25?400:0)},(_,i)=>["src/a.ts","lib/b.js"][i%7?0:1]+":"+(i+1)+":"+["const x","error here","plain"][Math.floor(r()*3)]);
  else lines=Array.from({length:n*4},()=>["added 1 package","same","same","make: *** [all] Error 2","gcc -c x.c","warning: unused","Entering directory '/x'","ok"][Math.floor(r()*8)]);
  fs.writeFileSync(p,lines.join("\n")+"\n");return p;
}
function devStep(r){
  const k=r();
  if(k<0.55||windows&&k<0.75){const argv=[["git","status"],["git","status","-z"],["git","status","--porcelain","-z"],["git","log"],["git","log","-n2"],["git","diff"],["git","branch"],["git","branch","-a"],["git","ls-tree","-r","--name-only","HEAD"],["git","stash","list"],["git","-C",gitRepo,"status"],["git","show","--stat","HEAD"]][Math.floor(r()*12)];
    if(r()<0.15&&!windows)return {argv:["ls","-1",path.join(gitRepo,"src","a")],native:true};
    if(r()<0.15&&!windows)return {argv:["find",path.join(gitRepo,"src"),"-name","*.ts","-print"],native:true};
    return {argv,native:true,cwd:gitRepo};}
  const tool=windows?["tsc","ng","npm"][Math.floor(r()*3)]:fakes[Math.floor(r()*fakes.length)];
  const kind=tool==="tsc"||tool==="ng"?"tsc":tool==="psql"?"psql":tool==="rg"?"rg":"lines";
  const argv=tool==="ng"?["ng","build"]:tool==="rg"?["rg","-n","x"]:tool==="psql"?["psql","-c","select"]:tool==="make"?["make"]:[tool,["install","ps","build"][Math.floor(r()*3)]];
  return {argv,native:true,env:{MANA_FAKE_OUT:devFile(r,kind),...(r()<0.3?{MANA_FAKE_ERR:devFile(r,"lines")}:{}),MANA_FAKE_EXIT:String([0,0,0,1,2][Math.floor(r()*5)])}};
}
function mavenStep(r){
  const f=mavenFixtures[Math.floor(r()*mavenFixtures.length)];
  const reports=fs.existsSync(path.join(f,"workspace"))&&r()<0.75?path.join(f,"workspace"):"";
  const exit=fs.readFileSync(path.join(f,"exit_code"),"utf8").trim();
  return {argv:["mvn",...[["test"],["-q","verify"],["-B","test"],["--batch-mode","package"]][Math.floor(r()*4)]],native:true,maven:true,
    env:{MANA_FAKE_OUT:path.join(f,"raw.stdout"),MANA_FAKE_ERR:fs.existsSync(path.join(f,"raw.stderr"))?path.join(f,"raw.stderr"):"",MANA_FAKE_EXIT:r()<0.8?exit:"0",MANA_FAKE_REPORTS:reports}};
}
// `mana observe`: a capture reported by a client shell (valid ones native, the others delegated).
function observeStep(r){
  const lines=n=>Array.from({length:n},()=>pieces[Math.floor(r()*pieces.length)]).join("\n")+(n?"\n":"");
  const pick=a=>a[Math.floor(r()*a.length)];
  const [executable,args]=pick([["sh",["-c","make"]],["git",["status"]],["git",["status","-z"]],["mvn",["test"]],["liquibase",["update"]],["tsc",["--noEmit"]],["rg",["-n","x"]],["mana-tool",["--token=sk-abcdefghijklmnopqrstuvwxyz123456"]]]);
  const doc={executable,args,stdout:executable==="git"&&args[1]==="-z"?"M  a.ts\0?? b c.ts\0":lines(Math.floor(r()*60)),stderr:r()<0.3?lines(3):"",
    exitCode:pick([0,0,1,2,null]),timedOut:r()<0.1,startedAt:"2026-12-07T10:00:00.000Z",finishedAt:pick(["2026-12-07T10:00:01.234Z","2026-12-07T11:00:02.5+01:00","2026-12-07T10:00:00.1239Z"])};
  if(r()<0.3)doc.signal=null;
  let valid=true;const k=r();
  if(k<0.05){doc.extra=1;valid=false;}else if(k<0.1){doc.exitCode=1.5;valid=false;}else if(k<0.13){doc.signal=pick(["SIGTERM","SIGKILL","SIGBOGUS"]);doc.exitCode=null;valid=doc.signal!=="SIGBOGUS"&&process.platform!=="darwin";}
  else if(k<0.16){doc.finishedAt="2026-12-07T09:00:00Z";valid=false;}else if(k<0.19){doc.startedAt=pick(["2026-12-07T10:00Z","2026-12-07T11:00:00+0100"]);}
  else if(k<0.2){doc.startedAt="2026-12-07T10:00:00.5+01";valid=false;}
  else if(k<0.21){delete doc.stdout;valid=false;}
  const file=path.join(data,"capture"+(fileNo++)+".json");fs.writeFileSync(file,JSON.stringify(doc));
  if(r()<0.25)return {observe:"-",stdin:fs.readFileSync(file),argv:["observe"],native:valid};
  return {observe:file,argv:["observe"],native:valid};
}
function step(r){
  const k=r();
  if(k>=0.55&&k<0.6)return observeStep(r);
  if(k>=0.6&&k<0.68)return mavenStep(r);
  if(k>=0.68)return devStep(r);
  if(k<0.08)return {argv:["mana-missing-tool-"+Math.floor(r()*3)],native:true};
  if(k<0.12)return {argv:windows?["cmd",["/d","/c","echo rm -rf build"]].flat():["sh","-c","echo rm -rf build"],native:true};
  if(k<0.28){const f=liquibaseFixtures[Math.floor(r()*liquibaseFixtures.length)];
    const out=r()<0.7?path.join(f,"raw.stdout"):textFile(r,Math.floor(r()*60));
    return {argv:["liquibase",out,r()<0.4?path.join(f,"raw.stderr"):"-",String([0,0,1][Math.floor(r()*3)])],native:true};}
  const big=r()<0.3;const out=r()<0.9?textFile(r,big?600+Math.floor(r()*900):Math.floor(r()*40)):"";
  const err=r()<0.35?textFile(r,Math.floor(r()*20)):"";
  const [exe,args]=shell(out,err,[0,0,1,2,3][Math.floor(r()*5)]);
  return {argv:[exe,...args],native:true};
}

const clean={...process.env};
for(const k of ["MANA_HOME","MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","ECC_SESSION_ID","CLAUDE_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE",
  "MANA_CONTEXT_BUDGET","MANA_CONTEXT_ID","CODEX_THREAD_ID","CLAUDE_CODE_SESSION_ID","MANA_ENGINE_FEEDBACK","MANA_FILTERS","NODE_OPTIONS","MANA_NATIVE_TRACE"])delete clean[k];
const sep=windows?";":":";
clean.PATH=tools+sep+(process.env.PATH??process.env.Path??"");if(windows)delete clean.Path;
delete clean.MANA_PARITY_LIQUIBASE;
// This synthetic corpus deliberately mixes pages. Keep the two paths reproducible in
// detached processes, regardless of the console and settings inherited by the parent.
clean.MANA_OUTPUT_CODEPAGE=windows?"850":"65001";
if(windows)Object.assign(clean,{MANA_PARITY_OUT:data,MANA_PARITY_ERR:data});

const resultsOf=home=>{const out=[];const s=path.join(home,"sessions");if(!fs.existsSync(s))return out;
  for(const session of fs.readdirSync(s)){const r=path.join(s,session,"results");if(fs.existsSync(r))for(const id of fs.readdirSync(r))out.push(id);}return out;};
function runEngine(engine,home,cwd,steps,env,fixedIds){
  const ids=[],outputs=[];
  for(const [i,s] of steps.entries()){
    const before=new Set(resultsOf(home));
    const guard=engine==="native"&&s.native?{NODE_OPTIONS:"--require="+path.join(work,"no-node-allowed.cjs")}:{};
    const e={...clean,...env,...(s.env??{}),MANA_HOME:home,MANA_TEST_RESULT_ID:fixedIds[i],...guard};
    const where=s.cwd??(s.maven?path.join(cwd,"m"):cwd);
    const run=s.observe?["observe",s.observe]:[s.sub??"run",...(s.flags??[]),"--",...s.argv];
    const input=s.stdin;
    const r=engine==="native"?spawnSync(bin,run,{cwd:where,env:e,windowsHide:true,timeout:60000,input})
      :spawnSync(process.execPath,["--import",pathToFileURL(preload).href,cli,...run],{cwd:where,env:e,windowsHide:true,timeout:60000,input});
    if(r.error)throw r.error;
    const created=resultsOf(home).filter(id=>!before.has(id));
    ids.push(created[0]);
    outputs.push({status:r.status,stdout:r.stdout.toString(),stderr:r.stderr.toString(),created:created.length});
  }
  return {ids,outputs};
}
function relabel(text,ids){for(const [i,id] of ids.entries())if(id)text=text.split(id).join("R"+(i+1));return text;}
const CLOCKS=new Set(["at","startedAt","finishedAt","durationMs","reducerMs","lastUsedAt","updatedAt","expiresAt"]);
function normalizeJson(value){
  if(Array.isArray(value))return value.map(normalizeJson);
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,CLOCKS.has(k)?"<clock>":normalizeJson(v)]));
  return value;
}
function snapshot(home,ids){
  const out={},problems=[];
  const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
    if(e.isDirectory()){walk(p);continue;}
    // Span leases are named <id>.<expiry in ms>: the expiry is a clock.
    const rel=relabel(path.relative(home,p).split(path.sep).join("/"),ids).replace(/(\/leases\/[^/]+)\.\d+$/,"$1.<clock>");
    let text=fs.readFileSync(p,"utf8");
    if(rel===".last-prune"){out[rel]="<clock>";continue;}
    if(rel.endsWith(".json")){
      const json=JSON.parse(text);
      if(rel.endsWith("reduced.json")&&json.textSha===undefined&&typeof json.text!=="string")problems.push("reduced without text "+rel);
      text=JSON.stringify(normalizeJson(JSON.parse(relabel(text.split(home).join("<home>").split(JSON.stringify(home).slice(1,-1)).join("<home>"),ids))));
    }else text=relabel(text,ids);
    out[rel]=text;}};
  if(fs.existsSync(home))walk(home); // a scenario of `--memory` steps stores nothing
  return {files:out,problems};
}

function compare(s,list,ts,nat,A,B,kind){
  const mismatches=[];
  for(let i=0;i<list.length;i++){
    const a=ts.outputs[i],b=nat.outputs[i];
    // Stack frames name TypeScript's own files: compared without them, like every other contract.
    const frames=t=>t.replace(/\n    at .*/g,"");
    const want={status:a.status,stdout:relabel(a.stdout,ts.ids),stderr:frames(relabel(a.stderr,ts.ids)),created:a.created};
    const got={status:b.status,stdout:relabel(b.stdout,nat.ids),stderr:frames(relabel(b.stderr,nat.ids)),created:b.created};
    try{assert.deepEqual(got,want);}catch{mismatches.push({scenario:s,step:i,argv:list[i].argv,want,got});}
  }
  for(const p of [...A.problems,...B.problems])mismatches.push({scenario:s,problem:p});
  const keys=new Set([...Object.keys(A.files),...Object.keys(B.files)]);
  for(const k of keys)if(A.files[k]!==B.files[k]){
    mismatches.push({scenario:s,file:k,want:A.files[k]?.slice(0,700),got:B.files[k]?.slice(0,700)});
    if(process.env.MANA_RUN_PARITY_DUMP)fs.appendFileSync(process.env.MANA_RUN_PARITY_DUMP,JSON.stringify({kind,scenario:s,file:k,want:A.files[k],got:B.files[k]})+"\n");
  }
  return mismatches;
}

// Limit strict differences to the affected handles and their ledgers. Every file, including
// the complete ledgers and all derived values, is checked again by the functional comparison.
function relatedToInput(diff,inputs,A,B){
  if(diff.problem)return false;
  if(diff.step!==undefined)return !!inputs[diff.step]&&diff.want.status===diff.got.status&&diff.want.created===diff.got.created;
  if(!Object.hasOwn(A.files,diff.file)||!Object.hasOwn(B.files,diff.file))return false;
  const affected=id=>!!inputs[Number(/(?:^|\/)R(\d+)$/.exec(id)?.[1])-1];
  if(diff.file.endsWith("/state.json"))return JSON.parse(B.files[diff.file]).observations.some(x=>affected(x.id));
  if(diff.file.endsWith("/engine-cost.json"))return JSON.parse(B.files[diff.file]).rows.some(row=>row.recent.some(x=>affected(x.id)));
  const match=/\/results\/R(\d+)\/(stdout\.log|stderr\.log|reduced\.json)$/.exec(diff.file);
  if(!match)return false;
  const input=inputs[Number(match[1])-1];
  return !!input&&(match[2]==="reduced.json"||!!input.changes[match[2].split(".")[0]]);
}

const mismatches=[],strict=[],oem=[];let steps=0,nativeSteps=0;const toolCounts={};
for(let s=0;s<scenarios;s++){
  const r=rng(s+101);
  const cwd=path.join(work,"ws"+s);fs.mkdirSync(cwd);
  const list=[];const n=3+Math.floor(r()*6);
  for(let i=0;i<n;i++){
    const base=i>0&&r()<0.3?list[Math.floor(r()*i)]:step(r);
    // `--memory` streams redacted output and stores nothing; `--observe` simulates the delivery.
    // A missing executable under `--memory` fails at spawn: the native launcher answers it itself
    // (Node's message on stderr, exit 1, no stack trace), so the step runs under the no-Node guard.
    // `mana reduce` (minimal context mode) on 10 % of the steps, for commands outside the Alpha
    // native routes (`registry::classify`: git, rg, builds…), which keep their own adaptive engine
    // (docs/reprise/ALPHA_NATIVE.md) and are not a TypeScript twin.
    const reducible=["sh","cmd","liquibase"].includes(base.argv[0])&&!base.flags&&!base.observe;
    const f=base.observe?1:r();list.push(f<0.08?{...base,flags:["--memory"],native:base.native}:f<0.16?{...base,flags:["--observe"]}
      :f<0.26&&reducible?{...base,sub:"reduce"}:base);
  }
  // Always exercised once, whatever the random draw: the native spawn failure under `--memory`.
  if(s===0)list.push({argv:["mana-missing-tool-0","arg"],native:true,flags:["--memory"]});
  const env={MANA_SESSION_ID:"parity"+s,MANA_CONTEXT_ID:"ctx"+(s%3),...(r()<0.3?{MANA_CONTEXT_BUDGET:String([64,256,2000][s%3])}:{})};
  const homes={ts:path.join(work,"home-ts-"+s),native:path.join(work,"home-native-"+s)};
  const fixedIds=list.map(nextId);
  const inputs=list.map(x=>capture?.inspect(x,cwd,clean));
  // Each engine starts from an empty Maven workspace, so report freshness depends on its own steps.
  const resetMaven=()=>{fs.rmSync(path.join(cwd,"m"),{recursive:true,force:true});fs.mkdirSync(path.join(cwd,"m"));};
  resetMaven();const ts=runEngine("ts",homes.ts,cwd,list,env,fixedIds);
  resetMaven();const nat=runEngine("native",homes.native,cwd,list,env,fixedIds);
  for(const [i,id] of fixedIds.entries())if(ts.ids[i]&&ts.ids[i]!==id||nat.ids[i]&&nat.ids[i]!==id)mismatches.push({scenario:s,step:i,problem:"fixed id not used",ts:ts.ids[i],native:nat.ids[i],step_:{argv:list[i].argv,flags:list[i].flags,sub:list[i].sub,observe:list[i].observe,native:list[i].native}});
  steps+=list.length;nativeSteps+=list.filter(x=>x.native).length;
  for(const x of list){const t=path.basename(x.argv[0]);toolCounts[t]=(toolCounts[t]??0)+1;for(const k of [x.sub,...(x.flags??[])])if(k)toolCounts[k]=(toolCounts[k]??0)+1;}
  const A=snapshot(homes.ts,ts.ids),B=snapshot(homes.native,nat.ids);
  const raw=compare(s,list,ts,nat,A,B,"strict");
  strict.push(...raw);
  if(!inputs.some(Boolean)){mismatches.push(...raw);continue;}
  mismatches.push(...raw.filter(x=>!relatedToInput(x,inputs,A,B)));
  const decoded=list.map((x,i)=>({...x,env:{...x.env,...inputs[i]?.env}}));
  const home=path.join(work,"home-expected-"+s);
  resetMaven();
  const expected=runEngine("ts",home,cwd,decoded,env,fixedIds);
  assert.deepEqual(expected.ids,nat.ids,"OEM result ids");
  mismatches.push(...compare(s,list,expected,nat,snapshot(home,expected.ids),B,"oem"));
  for(const [i,input] of inputs.entries()){
    if(input)oem.push({scenario:s,step:i,streams:input.changes});
  }
}
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.run-parity.v2",platform:process.platform,scenarios,steps,nativeSteps,tools:toolCounts,
  mismatches:strict.length,historicalParity:strict.length?"FAIL":"PASS",
  differences:strict.map(({scenario,step,file,problem})=>({scenario,step,file,problem})),oem,
  functionalMismatches:mismatches.length,functional:mismatches.length?"FAIL":"PASS"};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report);
for(const m of mismatches.slice(0,6))console.error(JSON.stringify(m).slice(0,1500));
assert.equal(mismatches.length,0,"run parity mismatches");
if(process.argv.includes("--strict"))assert.equal(strict.length,0,"historical parity mismatches");
