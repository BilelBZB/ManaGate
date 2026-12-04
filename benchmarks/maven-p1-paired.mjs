/** Offline end-to-end wall time in the real Maven path of one frozen stock workspace. */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
const [baselineCli,installed]=process.argv.slice(2);
assert.ok(path.isAbsolute(baselineCli)&&path.isAbsolute(installed),"absolute base CLI and extracted native launcher required");
const prep=spawnSync(process.execPath,["benchmarks/prepare-stock.mjs","--share-deps"],{encoding:"utf8"});
assert.equal(prep.status,0,prep.stderr);
const {trial,revision}=JSON.parse(prep.stdout);
const home=await fs.mkdtemp(path.resolve(".tmp-dist","spring-native-p1-"));
const rows=[];
// Pair -1 prepares the offline compiler and verifies the expected business failure outside timing.
for(let pair=-1;pair<5;pair++)for(const arm of pair%2?["new","base"]:["base","new"]){
  const before=performance.now(),env={...process.env,MANA_HOME:path.join(home,pair+"-"+arm),MANA_RENDERER:arm==="new"?"native":"ts"};
  const bin=arm==="new"?installed:process.execPath;
  const args=[...(arm==="new"?[]:[baselineCli]),"run","--","mvn","-o","-B","test"];
  const child=spawnSync(bin,args,{cwd:trial,env,encoding:"utf8",timeout:120_000,maxBuffer:8*1024*1024,windowsHide:true});
  const ms=performance.now()-before,text=child.stdout+child.stderr;
  assert.equal(child.status,1,text.slice(-2000));
  assert.ok(text.includes("StockControllerTest")&&text.includes("test_status=FAIL")&&text.includes("expected:<0> but was:<-3>"),text.slice(-2600));
  if(pair>=0)rows.push({pair,arm,ms,exit:child.status});
}
const quantile=(values,q)=>values.sort((a,b)=>a-b)[Math.ceil(values.length*q)-1];
const stats=Object.fromEntries(["base","new"].map(arm=>[arm,Object.fromEntries([.5,.95].map(q=>[q,quantile(rows.filter(r=>r.arm===arm).map(r=>r.ms),q)]))]));
const ratios=[.5,.95].map(q=>stats.new[q]/stats.base[q]);
console.log(JSON.stringify({revision,rows,stats,ratios,threshold:1.03,passed:ratios.every(r=>r<=1.03),scope:"Five alternating pairs, base TS CLI and extracted Windows launcher. Maven offline, same checkout and Maven repository."},null,2));
if(!ratios.every(r=>r<=1.03))process.exitCode=1;
