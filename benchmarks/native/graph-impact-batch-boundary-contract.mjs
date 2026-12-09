/** Exercise the opt-in and budgets of the local batch diagnostic on synthetic paths only. */
import assert from "node:assert/strict";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {batchImpact} from "./graph-impact-batch-diagnostic.mjs";
import {impactResult} from "./graph-impact-result.mjs";
const launcher=path.resolve(process.argv[2]??"");assert.ok(fs.existsSync(launcher));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"impact-batch-boundary-")),root=path.join(work,"ws");fs.mkdirSync(root);
fs.writeFileSync(path.join(root,"a.ts"),"export const value = 1;\nvalue;\n");
fs.writeFileSync(path.join(work,"outside.ts"),"export const excluded = 1;\n");
fs.writeFileSync(path.join(root,".gitignore"),"ignored.ts\n");fs.writeFileSync(path.join(root,"ignored.ts"),"export const excluded = 2;\n");
const git=(...args)=>execFileSync("git",["-c","user.email=fixture@example.invalid","-c","user.name=fixture",...args],{cwd:root});
git("init","-q");git("add","-A");git("commit","-qm","fixture");
const call=(queries,enabled=true)=>{const env={...process.env,MANA_IMPACT_BATCH:enabled?"1":"0",MANA_HOME:path.join(work,"home")};return spawnSync(launcher,["internal","graph-impact-batch"],{cwd:root,env,input:JSON.stringify(queries),encoding:"utf8",timeout:30000,windowsHide:true});};
let checks=0;
for(const r of [call([["a.ts",1,14]],false),call([]),call([["a.ts",0,14]]),call(Array(2049).fill(["a.ts",1,14]))]){assert.equal(r.status,1);assert.equal(r.stdout,"");checks++;}
const r=call([["a.ts",1,14],["../outside.ts",1,14],["ignored.ts",1,14]]);assert.equal(r.status,0);const [visible,outside,ignored]=JSON.parse(r.stdout);assert.notEqual(impactResult("native",visible),null);assert.equal(impactResult("native",outside),null);assert.equal(impactResult("native",ignored),null);checks+=3;
const result=await batchImpact(launcher,root,work,[["a.ts",1,14],["a.ts",2,1]]);for(const a of result.answers)assert.equal(a.native,a.oracle);checks+=2;
fs.appendFileSync(path.join(root,"a.ts"),"// changed\n");await assert.rejects(batchImpact(launcher,root,work,[["a.ts",1,14]]),/clean Git corpus/);checks++;
if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
console.log(JSON.stringify({format:"mana.graph-impact-batch-boundary.v1",checks,mismatches:0}));
