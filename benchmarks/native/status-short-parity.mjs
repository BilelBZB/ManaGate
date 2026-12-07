/**
 * Parity contract for `git status -s` / `--short` on the native launcher route.
 *
 * The TypeScript route delivers the short format raw (`compactGitStatus` only knows the long
 * "Untracked files:" section). The native route must therefore print the same bytes and exit with
 * the same status, while answering without Node. Each state of a throwaway repository is checked
 * with the launcher (PATH without `node`, after one warm-up that creates the session pointer)
 * and with the TypeScript CLI.
 *
 * Usage: node benchmarks/native/status-short-parity.mjs <mana-launcher> [--json]
 * Local only: no network, no provider call. Requires `npm run build` (dist/) first.
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1")),"..","..");
const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: status-short-parity.mjs <mana-launcher>");
const cli=path.join(repo,"dist","cli","index.js");
assert.ok(fs.existsSync(cli),"run npm run build first");

const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"status-short-"));
const pkg=path.join(work,"package");fs.mkdirSync(pkg);
const bin=path.join(pkg,path.basename(launcher));fs.copyFileSync(launcher,bin);fs.chmodSync(bin,0o755);
fs.symlinkSync(path.join(repo,"dist"),path.join(pkg,"dist"),process.platform==="win32"?"junction":"dir");
const noNode=path.join(work,"no-node");fs.mkdirSync(noNode);
// git must stay reachable when node is hidden: keep only git's own directory on PATH.
const gitPath=spawnSync(process.platform==="win32"?"where":"which",["git"],{encoding:"utf8"}).stdout.split(/\r?\n/)[0].trim();
assert.ok(gitPath,"git not found");
const project=path.join(work,"project");fs.mkdirSync(project);
const git=(...a)=>assert.equal(spawnSync("git",a,{cwd:project,windowsHide:true}).status,0,"git "+a.join(" "));
git("init","-q");git("config","user.email","bench@example.invalid");git("config","user.name","bench");

const clean={...process.env};
for(const k of ["MANA_PROFILE_FILE","MANA_MISSION_ID","MANA_SESSION_ID","MANA_STORAGE","MANA_CONTEXT_MODE"])delete clean[k];
// The first native call of a workspace asks `dist/cli/native-context.js` (Node) for the session
// pointer; later calls within the hour reuse it. Warm it up once with Node reachable.
assert.equal(spawnSync(bin,["reduce","--","git","status","-s"],{cwd:project,windowsHide:true,
  env:{...clean,MANA_HOME:path.join(work,"home-native")}}).status,0,"warm-up");
const results=[];
const check=state=>{
  for(const flag of ["-s","--short"]){
    const nativeRun=spawnSync(bin,["reduce","--","git","status",flag],{cwd:project,windowsHide:true,
      env:{...clean,MANA_HOME:path.join(work,"home-native"),PATH:[path.dirname(gitPath),noNode].join(path.delimiter),Path:[path.dirname(gitPath),noNode].join(path.delimiter)}});
    const nodeRun=spawnSync(process.execPath,[cli,"reduce","--","git","status",flag],{cwd:project,windowsHide:true,
      env:{...clean,MANA_HOME:path.join(work,"home-node")}});
    assert.equal(nativeRun.status,nodeRun.status,`${state} ${flag}: status (native stderr ${nativeRun.stderr})`);
    assert.equal(nodeRun.status,0,`${state} ${flag}: TypeScript reference failed`);
    assert.deepEqual(nativeRun.stdout,nodeRun.stdout,`${state} ${flag}: stdout bytes`);
    assert.deepEqual(nativeRun.stderr,nodeRun.stderr,`${state} ${flag}: stderr bytes`);
    results.push({state,flag,bytes:nativeRun.stdout.length});
  }
};

check("empty repository");
for(let i=1;i<=6;i++)fs.writeFileSync(path.join(project,`f${i}.txt`),`v${i}\n`);
check("six untracked files");
git("add",".");git("commit","-qm","init");
check("clean tree");
fs.appendFileSync(path.join(project,"f1.txt"),"changed\n");git("mv","f2.txt","g2.txt");fs.rmSync(path.join(project,"f3.txt"));
fs.writeFileSync(path.join(project,"error warning conflict.txt"),"critical words in a path\n");
check("modified, renamed, deleted, critical-looking path");
for(let i=0;i<300;i++)fs.writeFileSync(path.join(project,`bulk${String(i).padStart(3,"0")}.txt`),"x\n");
check("300 untracked files");

if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
const report={format:"mana.status-short-parity.v1",platform:process.platform,cases:results.length,results};
if(process.argv.includes("--json"))process.stdout.write(JSON.stringify(report)+"\n");
else console.log(`${report.cases} cases identical (native without node vs TypeScript)`);
