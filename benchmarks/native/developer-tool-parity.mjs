/**
 * Contract: native developer-tool reducers (native/src/dev_tools.rs) against `reduceDeveloperTool`
 * (src/reducers/developer-tools.ts) on the TypeScript renderer path, with the route computed by
 * `commandRoute` on one side and `exec_route::command_route` on the other.
 *
 * Families covered: git (status human and `-z`, diff, log, stash, worktree, branch, ls-tree, other
 * subcommands), rg (matches and `--files`), find `-print`, ls `-1`, cat, tsc and ng diagnostics,
 * psql (aligned, expanded, errors, machine formats), npm, docker, and every declarative profile of
 * `filter-data.ts` with lines derived from its own patterns and from the fixtures. Each case is
 * reduced with exit codes 0, 1 and null, and sometimes a timeout or stderr.
 *
 * Known tokenizer gap, outside this contract: `gpt-tokenizer` encodes U+FEFF as two tokens where the
 * native o200k encoder uses one, so a stream holding a BOM may report one token more in TypeScript
 * (see docs/r2c/MIGRATION_RUST_ONLY.md, L8 tokenizer item). Inputs here carry no BOM.
 *
 * Usage: node benchmarks/native/developer-tool-parity.mjs <mana-launcher> [--cases=N] [--json]
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath,pathToFileURL} from "node:url";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: developer-tool-parity.mjs <mana-launcher>");
const load=p=>import(pathToFileURL(path.join(root,"dist",...p.split("/"))).href);
const {reduceDeveloperTool}=await load("reducers/developer-tools.js");
const {commandRoute}=await load("core/execution/registry.js");
const {profiles,commands}=await load("reducers/filter-data.js");
const generated=Number(/^--cases=(\d+)$/.exec(process.argv.find(a=>a.startsWith("--cases="))??"")?.[1]??600);
const rng=seed=>()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"developer-tool-parity-"));
delete process.env.MANA_RENDERER;delete process.env.MANA_FILTERS;

const fixtures=path.join(root,"benchmarks","fixtures");
const fixtureLines=[];
for(const name of fs.readdirSync(fixtures).sort()){
  for(const f of ["raw.stdout","raw.stderr"]){const p=path.join(fixtures,name,f);if(fs.existsSync(p))fixtureLines.push(...fs.readFileSync(p,"utf8").split(/\r?\n/).slice(0,400));}
}
const noise=["ok","\u001b[31mred\u001b[0m","line\r","ERROR boom","error: x","warning: y","0 errors","3 warnings generated.","Caused by: z","FooException","fatal: nope","\u00e9\ud83d\ude00","\ttab","","  ","\u2028sep","x\u2029y","nbsp\u00a0x","sqlstate 42P01","TS2304","MD013 line"];
const pick=(r,a)=>a[Math.floor(r()*a.length)];
/** A crude literal that the profile's own pattern is likely to match. */
const literal=src=>src.replace(/^\^|\$$/g,"").replace(/\\s[+*]?/g," ").replace(/\\d[+*]?(\{[^}]*\})?/g,"42").replace(/\\S[+*]?/g,"word")
  .replace(/\\w[+*]?/g,"w").replace(/\.\*|\.\+|\.\?/g,"any").replace(/\[[^\]]*\][+*?]?/g,"a").replace(/\(\?[:!=<>P][^)]*\)|\(\?:|[()?*+|{}]/g,"").replace(/\\(.)/g,"$1");
function lines(r,n,extra=[]){const pool=[...noise,...extra];return Array.from({length:n},()=>r()<0.25&&fixtureLines.length?pick(r,fixtureLines):pick(r,pool)+(r()<0.2?" "+Math.floor(r()*99):""));}
const join=(r,a)=>a.join(r()<0.15?"\r\n":"\n")+(r()<0.7?"\n":"");

const gen={
  gitStatus(r){const n=Math.floor(r()*14);const base=r()<0.5?"file":"src/mod";const width=r()<0.5?3:1;
    const files=Array.from({length:n},(_,i)=>"\t"+base+String((r()<0.8?i:i*2)+7).padStart(width,"0")+(r()<0.8?".ts":""));
    const head=["On branch main",r()<0.5?"Changes not staged for commit:":"","  (use \"git add <file>...\")",r()<0.3?"\tmodified:   x.ts":""];
    return {argv:["git",...(r()<0.3?["-C","repo"]:[]),"status",...(r()<0.3?["-uall"]:[])],stdout:join(r,[...head,"Untracked files:",r()<0.8?"  (use \"git add <file>...\" to include)":"oops",...files,"",r()<0.5?"nothing added to commit":""])};},
  gitPorcelain(r){const recs=Array.from({length:Math.floor(r()*6)},()=>{const xy=pick(r,["M "," M","R ","C ","??","!!","A ","Z "]);return xy+" "+pick(r,["a.ts","dir/b c.js","é.md",""])+(/[RC]/.test(xy)?"\0"+pick(r,["old.ts",""]):"");});
    return {argv:["git","status",r()<0.8?"-z":"-s",...(r()<0.2?["--porcelain=v2"]:["--porcelain"])],stdout:recs.join("\0")+(r()<0.85?"\0":"")};},
  gitDiff(r){const out=["diff --git a/x b/x","index 1..2","--- a/x","+++ b/x"];for(let h=0;h<1+Math.floor(r()*3);h++){out.push("@@ -"+(1+Math.floor(r()*900))+(r()<0.5?",9":"")+" +"+(1+Math.floor(r()*900))+",9 @@ fn");
      for(let i=0;i<Math.floor(r()*14);i++)out.push(pick(r,[" ctx"," ctx"," ctx"," error here","+add","-del"," same"," warning: w",""]));}
    if(r()<0.2)out.push("@@@ -1 -1 +1 @@@");return {argv:["git","diff",...(r()<0.3?["--cached"]:[])],stdout:join(r,out)};},
  gitLog(r){const out=[];for(let c=0;c<1+Math.floor(r()*4);c++){out.push("commit "+"a1b2c3d4e5".repeat(4)+(r()<0.3?" (HEAD -> main)":""),...(r()<0.2?["Merge: a b"]:[]),"Author: A <a@x>","Date:   Mon Dec 7 2026","","    subject "+c,"","    body");}
    return {argv:["git","log",...(r()<0.4?["-n5"]:[])],stdout:join(r,r()<0.1?["not a log",...out]:out)};},
  gitStash(r){return {argv:["git","stash","list"],stdout:join(r,Array.from({length:Math.floor(r()*5)},(_,i)=>"stash@{"+i+"}: "+pick(r,["WIP on main: x","On dev: y","odd"])))};},
  gitWorktree(r){return {argv:["git","worktree","list"],stdout:join(r,Array.from({length:Math.floor(r()*4)},()=>pick(r,["/repo  ","/w/x y   ","/z "])+pick(r,["abc1234 [main]","deadbeefcafe (detached HEAD)","zzz [x]"])))};},
  gitBranch(r){return {argv:["git","branch",...(r()<0.3?["-a"]:[])],stdout:join(r,Array.from({length:Math.floor(r()*6)},()=>pick(r,["* main","  dev","  feature/x","  ","   odd","  a   b"])))};},
  gitTree(r){const flags=pick(r,[["--name-only"],["-r","--name-only"],["--name-status"],["--name-only","--abbrev=8"],["-l","--name-only"]]);
    const names=Array.from({length:Math.floor(r()*10)},()=>pick(r,["src/a.ts","src/b.ts","lib/c.js","README.md","has space.txt","\"q\\303\\251.txt\"","dir/","src/deep/e.ts"]));
    return {argv:["git","ls-tree",...flags,"HEAD",...(r()<0.3?["--","src"]:[])],stdout:names.join("\n")+(r()<0.9?"\n":"")};},
  gitOther(r){return {argv:["git",pick(r,["show","rev-parse","status"]),pick(r,["--format=%H","HEAD","--porcelain=v2"])],stdout:join(r,lines(r,Math.floor(r()*30)))};},
  rgMatches(r){const files=["src/a.ts","lib/b.js","c:d.txt"];const out=[];for(let i=0;i<Math.floor(r()*40);i++)out.push(pick(r,files)+":"+(1+i)+":"+pick(r,["const x","error x","TS2304 y","plain","a:3:b","failed z"]));
    if(r()<0.1)out.push(":5:lead");return {argv:["rg",...pick(r,[["-n"],["--line-number","-i"],["-n","-F","--"],["-n","--json"]]),"pat"],stdout:join(r,out)};},
  rgFiles(r){return {argv:["rg","--files",...(r()<0.3?["--hidden"]:[])],stdout:join(r,Array.from({length:Math.floor(r()*20)},()=>pick(r,["src/a.ts","src/b.ts","x","win\\p\\q.cs","lib/z.js","bad\"q"])))};},
  find(r){return {argv:["find",".","-name","*.ts",...(r()<0.8?["-print"]:["-print0"])],stdout:join(r,Array.from({length:Math.floor(r()*20)},()=>pick(r,["./src/a.ts","./src/b.ts","./x.ts","./lib/y.ts"])))};},
  ls(r){return {argv:["ls",...(r()<0.8?["-1"]:["-la"]),"src"],stdout:join(r,Array.from({length:Math.floor(r()*20)},()=>pick(r,["a.ts","b.ts","dir/c","d"])))};},
  cat(r){return {argv:["cat","x.ts"],stdout:join(r,lines(r,Math.floor(r()*40)))};},
  tsc(r){const d=()=>pick(r,["src/a.ts(12,5): error TS2304: Cannot find name 'x'.","src/b.ts:3:9 - error TS7006: Parameter 'y' implicitly has an 'any' type.","error TS5083: Cannot read file 'tsconfig.json'.","\u001b[91merror\u001b[0m TS1005: ';' expected.","src/c.ts(1,1): Warning NG8001: x","plain"]);
    return {argv:[pick(r,["tsc","ng"]),...(r()<0.5?["build"]:["--noEmit"])],stdout:join(r,Array.from({length:Math.floor(r()*12)},d)),stderr:r()<0.3?join(r,[d(),d()]):""};},
  psql(r){const kind=r();let out;
    if(kind<0.4){const n=Math.floor(r()*5);out=[" id | name ","----+------",...Array.from({length:n},(_,i)=>"  "+i+" | n"+i+" "),"("+(r()<0.9?n:n+1)+" row"+(n===1?"":"s")+")"];}
    else if(kind<0.7){out=["-[ RECORD 1 ]---","id   | 1","name | a","-[ RECORD 2 ]---","id | 2","(2 rows)"];}
    else out=[pick(r,["ERROR:  relation \"x\" does not exist","NOTICE:  hi","SELECT 1","INSERT 0 1"]),"(1 row)"];
    if(r()<0.3)out=[...out,"",...out];
    return {argv:["psql",...(r()<0.2?[pick(r,["-At","--csv","-x"])]:[]),"-c","select"],stdout:join(r,out)};},
  npm(r){return {argv:[pick(r,["npm","docker"]),pick(r,["install","ps","build"]),...(r()<0.2?["--json"]:[])],stdout:join(r,lines(r,Math.floor(r()*60),["added 1 package","same","same","same"]))};},
};
const profileCases=[];
for(const [cmd,names] of Object.entries(commands))for(const name of names){
  const spec=profiles[name];const pats=[...spec.strip,...spec.keep,...spec.matches.map(m=>m.pattern),...spec.replace.map(m=>m.pattern)].map(literal);
  for(const sub of ["",...["build","test","install","run","plan","apply","sync","status","compile","format","check","--version"]]){
    const argv=[cmd,...(sub?[sub]:[])];
    const route=commandRoute({executable:argv[0],args:argv.slice(1),cwd:""});
    if(route.profile===name){profileCases.push({argv,pats});break;}
  }
}
const cases=[];
const names=Object.keys(gen);
for(let i=0;i<generated;i++){
  const r=rng(i+17);
  let c;
  if(profileCases.length&&r()<0.35){const p=profileCases[Math.floor(r()*profileCases.length)];c={argv:p.argv,stdout:join(r,lines(r,Math.floor(r()*(r()<0.2?400:60)),p.pats)),stderr:r()<0.3?join(r,lines(r,5,p.pats)):""};}
  else c=gen[names[i%names.length]](r);
  c.stderr??=r()<0.2?join(r,lines(r,3)):"";
  c.exitCode=[0,0,0,1,null][Math.floor(r()*5)];c.timedOut=r()<0.05;
  cases.push(c);
}

const child=spawn(launcher,["internal","dev-reduce"],{stdio:["pipe","pipe","inherit"],windowsHide:true,env:{...process.env}});
const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const mismatches=[];const families={};let lossy=0;
for(const [i,c] of cases.entries()){
  const id="ID"+String(i).padStart(6,"0");
  const stdoutPath=path.join(work,i+".out"),stderrPath=path.join(work,i+".err");
  fs.writeFileSync(stdoutPath,c.stdout);fs.writeFileSync(stderrPath,c.stderr);
  const execution={id,sessionId:"S",source:"cli",executable:c.argv[0],args:c.argv.slice(1),cwd:"",stdoutPath,stderrPath,exitCode:c.exitCode,timedOut:c.timedOut,signal:null};
  const route=commandRoute(execution);
  if(!route.recognized)continue;
  families[route.family]=(families[route.family]??0)+1;
  const ts=await reduceDeveloperTool(execution,route.family,route);
  child.stdin.write(JSON.stringify({executable:execution.executable,args:execution.args,stdout:c.stdout,stderr:c.stderr,exitCode:c.exitCode,timedOut:c.timedOut,id})+"\n");
  const got=JSON.parse((await reader.next()).value);
  const want=JSON.parse(JSON.stringify(ts));
  if(ts.lossy)lossy++;
  try{assert.deepEqual(got,want);}catch{mismatches.push({i,argv:c.argv,want:JSON.stringify(want).slice(0,900),got:JSON.stringify(got).slice(0,900)});}
}
child.stdin.end();await new Promise(r=>child.on("close",r));
fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.developer-tool-parity.v1",platform:process.platform,cases:Object.values(families).reduce((a,b)=>a+b,0),profiles:profileCases.length,families:Object.keys(families).length,lossy,mismatches:mismatches.length};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");else console.log(report,families);
for(const m of mismatches.slice(0,5))console.error(JSON.stringify(m));
assert.equal(mismatches.length,0,"developer-tool parity mismatches");
