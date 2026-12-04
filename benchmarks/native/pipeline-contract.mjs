/** Compare only synthetic pipelines. Direct shell and wrapper each receive exactly one identical argument. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {performance} from "node:perf_hooks";

const contractOnly=process.argv[3]==="--check-only";
const bin=path.resolve(process.argv[2]);
const dir=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"pipeline-contract-"));
const project=path.join(dir,"fixture with spaces");
fs.mkdirSync(project);
const run=(exe,args,env={})=>{
  const start=performance.now();
  const r=spawnSync(exe,args,{cwd:project,env:{...process.env,...env},windowsHide:true,timeout:15000});
  if(r.error)throw r.error;
  return {...r,ms:performance.now()-start};
};
const mana=(kind,body,env)=>run(bin,["reduce","--shell",kind,"--",body],env);
const win=process.platform==="win32";
const gitBash=win&&path.join(process.env.ProgramFiles,"Git","bin","bash.exe");
const shell={
  bash:[gitBash&&fs.existsSync(gitBash)?gitBash:"bash",["-c"]],
  powershell:[win?path.join(process.env.SystemRoot,"System32/WindowsPowerShell/v1.0/powershell.exe"):"pwsh",["-NoProfile","-Command"]]
};
const direct=(kind,body)=>run(shell[kind][0],[...shell[kind][1],body]);
const kinds=Object.keys(shell).filter(k=>spawnSync(shell[k][0],[...shell[k][1],"exit 0"],{cwd:project,windowsHide:true}).error?.code!=="ENOENT");
const fixtures={
  bash:[
    "printf '%s\\n' 'with spaces' 'a|b' | head -n 1; printf 'problem\\n' >&2; exit 7",
    "set -o pipefail; (exit 17) | cat",
    "msg='two words'; printf '%s\\n' \"$msg\" \"$(printf X)\" | cat",
    "printf '\\000\\377\\r\\n\\001'; printf '\\376' >&2",
    "printf '%s\\n' '{\"sample\":[1,2]}' | cat"
  ],
  powershell:[
    "'a|b','two words' | Select-Object -First 1; [Console]::Error.WriteLine('problem'); exit 7",
    "cmd.exe /d /c exit 17 | Out-Null; $ok=$?; $rc=$LASTEXITCODE; [Console]::WriteLine($ok); exit $rc",
    "$x='two words'; $x,$('literal|bar') | Select-Object -Last 1",
    "$b=[byte[]](0,255,13,10,1); [Console]::OpenStandardOutput().Write($b,0,5); [Console]::OpenStandardError().WriteByte(254)",
    "[pscustomobject]@{sample=1} | ConvertTo-Json -Compress",
    "'aa','bb' | Set-Content -LiteralPath 'file with spaces'; Get-Content -LiteralPath 'file with spaces'"
  ]
};
if(!win)fixtures.powershell[1]="sh -c 'exit 17' | Out-Null; $ok=$?; $rc=$LASTEXITCODE; [Console]::WriteLine($ok); exit $rc";
const rows=[];
for(const kind of kinds){
  for(const body of fixtures[kind]){
    const a=direct(kind,body),b=mana(kind,body);
    assert.deepEqual([b.status,b.stdout,b.stderr],[a.status,a.stdout,a.stderr],kind+" equivalence");
  }
  const count=kind+" count";
  const counter=kind==="bash"?"printf '1' >> 'bash count'; printf 'OK' | cat":
    "[IO.File]::AppendAllText((Join-Path $PWD 'powershell count'),'1'); 'OK' | Select-Object -First 1";
  assert.equal(mana(kind,counter).status,0);
  assert.equal(fs.readFileSync(path.join(project,count),"utf8"),"1");
  const redact=mana(kind,kind==="bash"?"printf 'token=synthetic-blue\\n' | cat":"Write-Output 'token=synthetic-blue' | Select-Object -First 1");
  assert.equal(redact.status,0);
  assert.match(redact.stdout.toString(),/\[REDACTED\]/);
  assert.equal(redact.stdout.includes("synthetic-blue"),false);
  assert.equal(mana(kind,kind==="bash"?"sleep 5 | cat":"Start-Sleep -Seconds 5 | Out-Null",{MANA_NATIVE_TIMEOUT_MS:"250"}).status,124);
  if(contractOnly){rows.push({kind,byteComparisons:fixtures[kind].length,launches:1,timeout:124});continue;}
  const body=kind==="bash"?"printf 'pipeline\\n' | cat":"'pipeline' | Select-Object -First 1";
  const pairs=[];
  for(let i=0;i<9;i++){
    const pair={};
    for(const arm of i%2?["mana","direct"]:["direct","mana"]){
      const r=arm==="mana"?mana(kind,body):direct(kind,body);
      assert.equal(r.status,0);
      assert.equal(r.stdout.toString().trim(),"pipeline");
      pair[arm]=r.ms;
    }
    pairs.push(pair);
  }
  const q=(values,f)=>Math.round(values.toSorted((a,b)=>a-b)[Math.ceil(values.length*f)-1]*10)/10;
  const stats=f=>Object.fromEntries([["direct",pairs.map(p=>p.direct)],["mana",pairs.map(p=>p.mana)],["pairedDelta",pairs.map(p=>p.mana-p.direct)]].map(([key,v])=>[key,q(v,f)]));
  rows.push({kind,pairs:pairs.length,byteComparisons:fixtures[kind].length,launches:1,timeout:124,p50Ms:stats(.5),p95Ms:stats(.95)});
}
if(!rows.length)throw Error("No local shell available");
console.log(JSON.stringify({version:1,rows,fixtureDirectory:dir},null,2));
