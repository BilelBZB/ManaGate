/**
 * R2c step 0: where does the time of one Mana command go?
 *
 * Splits the latency an agent pays per command into: bare Node start, Mana CLI module loading,
 * the raw tool itself, the native launcher route and the Node route. Run it on the real host
 * (Windows first) before deciding what to migrate: if Node start and module loading dominate,
 * moving algorithms to Rust inside a Node process gains nothing; a native hot path does.
 *
 * With --trace, launcher rows also run with MANA_NATIVE_TRACE=1 and report the median of each
 * internal phase (µs since main) and `outsideMs`: wall time minus the launcher's own total, i.e.
 * process creation, loading and exit as seen by the caller.
 *
 * Usage: node benchmarks/native/hot-path-profile.mjs <mana-launcher> [runs] [--json] [--trace]
 * Local only: runs `git status` in a throwaway repository, no network, no provider call.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {performance} from "node:perf_hooks";

const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: hot-path-profile.mjs <mana-launcher> [runs]");
const runs=Number.parseInt(process.argv[3]??"15",10)||15;
const cli=path.join(repo,"dist","cli","index.js");
assert.ok(fs.existsSync(cli),"run npm run build first");

const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"hot-path-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),process.platform==="win32"?"junction":"dir");
const project=path.join(work,"project");fs.mkdirSync(project);
const git=(...a)=>assert.equal(spawnSync("git",a,{cwd:project,windowsHide:true}).status,0,"git "+a.join(" "));
git("init","-q");git("config","user.email","bench@example.invalid");git("config","user.name","bench");
for(let i=0;i<40;i++)fs.writeFileSync(path.join(project,`f${i}.txt`),`line ${i}\n`);
git("add",".");git("commit","-qm","init");
for(let i=0;i<10;i++)fs.appendFileSync(path.join(project,`f${i}.txt`),"changed\n");

const env={...process.env,MANA_HOME:path.join(work,"home")};
for(const k of ["MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","MANA_STORAGE"])delete env[k];
const tracing=process.argv.includes("--trace");
const med=xs=>{const s=[...xs].sort((a,b)=>a-b);return s[Math.floor(s.length/2)];};
const sample=(exe,args,input)=>{
  const traced=tracing&&exe===bin;
  const ms=[],traces=[];let last;
  for(let i=0;i<runs+2;i++){
    const t=performance.now();
    last=spawnSync(exe,args,{cwd:project,env:traced?{...env,MANA_NATIVE_TRACE:"1"}:env,input,windowsHide:true,timeout:60000});
    if(i<2)continue; // two warm-up runs: file cache, not the cold start
    const wall=performance.now()-t;ms.push(wall);
    if(traced){
      const line=last.stderr.toString().split(/\r?\n/).find(l=>l.startsWith('{"manaNativeTrace"'));
      if(line)traces.push({wall,...JSON.parse(line).manaNativeTrace});
    }
  }
  if(last.error)throw last.error;
  ms.sort((a,b)=>a-b);
  const row={p50:+ms[Math.floor(ms.length/2)].toFixed(1),min:+ms[0].toFixed(1),max:+ms.at(-1).toFixed(1),status:last.status};
  if(traces.length){
    const names=[...new Set(traces.flatMap(t=>t.phases.map(p=>p[0])))];
    row.trace={path:traces.at(-1).path,
      phasesUs:Object.fromEntries(names.map(n=>[n,med(traces.map(t=>t.phases.find(p=>p[0]===n)?.[1]).filter(v=>v!==undefined))])),
      totalUs:med(traces.map(t=>t.total)),outsideMs:+med(traces.map(t=>t.wall-t.total/1000)).toFixed(1)};
  }
  return row;
};
const hook=JSON.stringify({cwd:fs.realpathSync(project),session_id:"profile",hook_event_name:"PostToolUse",tool_name:"Bash",
  tool_input:{command:"git status"},tool_response:{stdout:"On branch main\n",stderr:"",interrupted:false,exitCode:0}});
const node=process.execPath;
// Same hook for a foreign workspace: the launcher reads stdin, compares paths and answers `{}` with
// no lock and no write. Its time is essentially Windows process creation and loading.
const elsewhere=JSON.stringify({...JSON.parse(hook),cwd:os.tmpdir()});
const rows={
  "node: bare start":sample(node,["-e",""]),
  "node: Mana CLI load (--help)":sample(node,[cli,"--help"]),
  "git status: raw":sample("git",["status"]),
  "git status: launcher, native route":sample(bin,["reduce","--","git","status"]),
  "git status: Node route":sample(node,[cli,"reduce","--","git","status"]),
  "git status -s: raw":sample("git",["status","-s"]),
  "git status -s: launcher, native route":sample(bin,["reduce","--","git","status","-s"]),
  "git status -s: Node route":sample(node,[cli,"reduce","--","git","status","-s"]),
  "git status -sb: launcher, delegated to Node":sample(bin,["reduce","--","git","status","-sb"]),
  // A tiny executable shipped with the OS: the process-creation floor of this machine, whatever Mana does.
  "system floor: tiny OS executable":sample(process.platform==="win32"?path.join(process.env.SystemRoot??"C:\\Windows","System32","hostname.exe"):"/bin/true",[]),
  "launcher: process start only (hook, other workspace)":sample(bin,["hook","claude"],elsewhere),
  "hook claude short output: launcher":sample(bin,["hook","claude"],hook),
  "hook claude short output: Node":sample(node,[cli,"hook","claude"],hook),
};
const report={format:"mana.hot-path-profile.v1",platform:process.platform,arch:process.arch,node:process.version,
  cpus:os.cpus().length,runs,rows};
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");
else{console.log(`${report.platform} ${report.arch} node ${report.node}, ${runs} runs (p50 / min / max ms)`);
  for(const [k,v] of Object.entries(rows)){
    console.log(`${k.padEnd(54)} ${String(v.p50).padStart(7)} ${String(v.min).padStart(7)} ${String(v.max).padStart(7)}  exit ${v.status}`);
    if(v.trace)console.log(`${"".padEnd(4)}trace ${v.trace.path}: outside ${v.trace.outsideMs} ms, inside ${(v.trace.totalUs/1000).toFixed(2)} ms, phases (µs) ${JSON.stringify(v.trace.phasesUs)}`);
  }}
