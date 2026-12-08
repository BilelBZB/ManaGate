/**
 * Contract: native `graph impact` (native/src/graph_impact.rs, `MANA_EXPERIMENTAL_GRAPH_IMPACT=1`)
 * against `symbolImpact` (TypeScript language service) on a Git corpus. Positions are sampled on
 * identifiers (60 % member accesses and member declarations). A native answer must equal the
 * oracle's references exactly (positions, write flags, tests); the native side may refuse where
 * its declared-type analysis cannot prove completeness, never answer where the oracle refuses or
 * answer differently. Reported: same, bothRefused, nativeRefused (functional gap),
 * oracleRefused and different (both failures).
 *
 * Usage: node benchmarks/native/graph-impact-parity.mjs <mana-launcher> <git-corpus> [samples]
 */
import ts from "typescript";
import fs from "node:fs";import os from "node:os";import path from "node:path";import {execFileSync,spawnSync} from "node:child_process";
const [launcher,root,limit]=[path.resolve(process.argv[2]),process.argv[3],Number(process.argv[4]??150)];
const repo=path.resolve(path.dirname(new URL(import.meta.url).pathname),"..","..");
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"graph-impact-"));
const files=execFileSync("git",["-C",root,"ls-files","*.ts"],{encoding:"utf8"}).split("\n").filter(f=>f&&!f.endsWith(".d.ts")&&!f.includes("fixtures"));
const pos=[];let seed=11;const r=()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
for(const f of files){const src=ts.createSourceFile(f,fs.readFileSync(path.join(root,f),"utf8"),ts.ScriptTarget.ESNext,true);
 const visit=n=>{if(ts.isIdentifier(n)){const lc=src.getLineAndCharacterOfPosition(n.getStart());pos.push([f,lc.line+1,lc.character+1,ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n?"member":(ts.isMethodDeclaration(n.parent)||ts.isPropertyDeclaration(n.parent))?"decl":"id"]);}ts.forEachChild(n,visit);};visit(src);}
const sample=[];const members=pos.filter(p=>p[3]!=="id"),ids=pos.filter(p=>p[3]==="id");
while(sample.length<limit){const pool=r()<0.6?members:ids;sample.push(pool[Math.floor(r()*pool.length)]);}
const strip=s=>s.replace(/"backend":"[^"]*","scope":"[^"]*"/,"").replace(/^Error: .*/,"ERROR");
const stats={same:0,nativeRefused:0,oracleRefused:0,bothRefused:0,different:0};const diffs=[];const refusedList=[];
for(const [f,l,c,k] of sample){
 const a=spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0",MANA_HOME:path.join(work,"native")}});
 const b=spawnSync("node",[path.join(repo,"dist","cli","index.js"),"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"oracle")}});
 const x=a.status?"ERROR":strip(a.stdout.trim()),y=b.status?"ERROR":strip(b.stdout.trim());
 if(x===y)stats[a.status?"bothRefused":"same"]++;else if(a.status){stats.nativeRefused++;refusedList.push([f,l,c,k,a.stderr.trim()]);}else if(b.status){stats.oracleRefused++;refusedList.push(["ORACLE",f,l,c,k]);}else{stats.different++;diffs.push([f,l,c,k,x.slice(0,300),y.slice(0,300)]);}
}
console.log(JSON.stringify({format:"mana.graph-impact-parity.v1",platform:process.platform,root,samples:limit,...stats}));
process.exitCode=Number(stats.different+stats.oracleRefused>0);for(const d of diffs.slice(0,6))console.log(JSON.stringify(d));if(process.env.REFUSED)for(const q of refusedList.slice(0,25))console.log(JSON.stringify(q));
