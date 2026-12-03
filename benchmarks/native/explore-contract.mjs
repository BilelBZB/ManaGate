import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {parse} from "yaml";

const binary=path.resolve(process.argv[2]);
const required=parse(await fs.readFile(fileURLToPath(new URL("./fixtures/explore/critical.yaml",import.meta.url)),"utf8"));
const scratch=await fs.mkdtemp(path.join(os.tmpdir(),"mana-explore-"));
const repo=path.join(scratch,"repo"),home=path.join(scratch,"home");
const env={...process.env,MANA_HOME:home,MANA_NATIVE_SESSION:"EXPLORATION",
  LC_ALL:"C",GIT_CONFIG_GLOBAL:path.join(scratch,"empty"),GIT_CONFIG_NOSYSTEM:"1"};
await fs.mkdir(repo);
function run(bin,args){
  const r=spawnSync(bin,args,{cwd:repo,env,encoding:"utf8",timeout:20000,maxBuffer:2**21});
  if(r.error)throw r.error;
  return r;
}
function checked(bin,args){const r=run(bin,args);assert.equal(r.status,0,r.stderr);return r.stdout;}
const git=(...args)=>checked("git",args);
git("init","-b","main");
git("config","user.name","Billing maintainer");
git("config","user.email","billing@example.invalid");
git("config","core.autocrlf","false");
const fixtureDir="billing data";
await fs.mkdir(path.join(repo,fixtureDir));
const records=Array.from({length:80},(_,i)=>"match "+i+" ERROR ORD-42 SQLSTATE 42P01").join("\n")+"\n";
for(const name of [...required.tree,...Array.from({length:24},(_,i)=>"rate catalog "+i+".ts")])
  await fs.writeFile(path.join(repo,fixtureDir,name),records);
git("add","--",fixtureDir);
for(let i=0;i<24;i++)git("commit","-q","--allow-empty","-m","fixes BILL-402 revision "+i,"-m","Preserve SQLSTATE 42P01 for retry");
const result=[];
function compare(kind,exe,args,criteria,{expectPacked=true}={}){
  const raw=checked(exe,args);
  const output=checked(binary,["capture","auto",exe,...args]);
  const receipt=/\nresult=([0-9A-F]{8})\n$/.exec(output);
  if(expectPacked)assert.ok(receipt,kind+" expected a smaller representation");
  if(receipt)assert.equal(checked(binary,["recall",receipt[1],"stdout"]),raw);
  else assert.equal(output,raw);
  for(const s of criteria)assert.ok(output.includes(s),kind+" missing "+s);
  result.push({kind,packed:!!receipt,assertions:criteria.length});
}
const hashes=git("rev-list","HEAD").trim().split(/\r?\n/);
compare("log","git",["log","--max-count=24"],[...required.log,...hashes]);
compare("tree","git",["ls-tree","-r","HEAD"],[...required.tree,...git("ls-tree","-r","HEAD").trimEnd().split("\n").map(line=>line.slice(line.indexOf("\t")+1))]);
for(const exe of ["rg","grep"]){
  const probe=spawnSync(exe,["--version"],{encoding:"utf8",windowsHide:true});
  if(probe.error?.code==="ENOENT"){result.push({kind:exe,available:false});continue;}
  assert.equal(probe.status,0,probe.stderr);
  const file=fixtureDir+"/"+required.tree[0];
  const args=["-nH","-F","--","match",file];
  compare(exe,exe,args,[file,...required.search,...Array.from({length:80},(_,i)=>(i+1)+":match "+i+" ")]);
  await fs.writeFile(path.join(repo,file),"match ambiguous:12:text\nnormal\n");
  compare(exe+"-ambiguous",exe,args,["match ambiguous:12:text"],{expectPacked:false});
  await fs.writeFile(path.join(repo,file),records);
}
for(const args of [["git","log","--format=%s"],["git","ls-tree","-z","HEAD"],["rg","--json","x"]]){
  const r=run(binary,["capture","auto",...args]);
  assert.notEqual(r.status,0);
  assert.match(r.stderr,/unsupported native/);
  assert.equal(r.stdout,"");
}
console.log(JSON.stringify({scopedSession:env.MANA_NATIVE_SESSION,result,declinedFormats:3},null,2));
