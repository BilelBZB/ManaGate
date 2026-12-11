/**
 * Contract: native `graph impact` (native/src/graph_impact.rs, `MANA_EXPERIMENTAL_GRAPH_IMPACT=1`)
 * against `symbolImpact` (TypeScript language service) on a Git corpus. Positions are sampled on
 * identifiers (60 % member accesses and member declarations). A native answer must equal the
 * oracle's references exactly (positions, write flags, tests); the native side may refuse where
 * its declared-type analysis cannot prove completeness, never answer where the oracle refuses or
 * answer differently. Reported: same, bothRefused, nativeRefused (functional gap),
 * oracleRefused and different (both failures).
 *
 * Usage: node benchmarks/native/graph-impact-parity.mjs <mana-launcher> <git-corpus> [samples] [--accuracy-only]
 */
import {impactResult} from "./graph-impact-result.mjs";
import {fileURLToPath} from "node:url";
import ts from "typescript";
import fs from "node:fs";import os from "node:os";import path from "node:path";import {execFileSync,spawnSync} from "node:child_process";
const positional=process.argv.slice(2).filter(a=>!a.startsWith("--"));
const [launcher,root,limit]=[path.resolve(positional[0]),positional[1],Number(positional[2]??150)];
const repo=fileURLToPath(new URL("../..",import.meta.url));
const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"graph-impact-"));
const files=execFileSync("git",["-C",root,"ls-files","*.ts"],{encoding:"utf8"}).split("\n").filter(f=>f&&!f.endsWith(".d.ts")&&!f.includes("fixtures"));
const pos=[];let seed=Number(process.env.MANA_IMPACT_SEED??11);const r=()=>((seed=(seed*1103515245+12345)>>>0)/2**32);
for(const f of files){const src=ts.createSourceFile(f,fs.readFileSync(path.join(root,f),"utf8"),ts.ScriptTarget.ESNext,true);
 const visit=n=>{if(ts.isIdentifier(n)){const lc=src.getLineAndCharacterOfPosition(n.getStart());pos.push([f,lc.line+1,lc.character+1,ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n?"member":(ts.isMethodDeclaration(n.parent)||ts.isPropertyDeclaration(n.parent))?"decl":"id"]);}ts.forEachChild(n,visit);};visit(src);}
const sample=[];const members=pos.filter(p=>p[3]!=="id"),ids=pos.filter(p=>p[3]==="id");
while(sample.length<limit){const pool=r()<0.6?members:ids;sample.push(pool[Math.floor(r()*pool.length)]);}
const batch=process.argv.includes("--batch-diagnostic")?await (await import("./graph-impact-batch-diagnostic.mjs")).batchImpact(launcher,root,work,sample):null;
const stats={same:0,nativeRefused:0,oracleRefused:0,bothRefused:0,different:0};const diffs=[];const refusedList=[];
// Optional per-position record (MANA_IMPACT_DUMP=<file.jsonl>) for graph-impact-diff.mjs between
// candidates on the same corpus and seed; it does not change any assertion.
const dump=process.env.MANA_IMPACT_DUMP?new Map():null;
for(const [i,[f,l,c,k]] of sample.entries()){
 const a=batch?batch.natives[i]:spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0",MANA_HOME:path.join(work,"native")}});
 const b=batch?batch.oracles[i]:spawnSync(process.execPath,[path.join(repo,"dist","cli","index.js"),"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"oracle")}});
 const x=impactResult("native",a)??"ERROR",y=impactResult("oracle",b)??"ERROR";
 dump?.set(f+":"+l+":"+c,JSON.stringify({key:f+":"+l+":"+c,id:k,oracle:y,native:x}));
 if(x===y)stats[a.status?"bothRefused":"same"]++;else if(a.status){stats.nativeRefused++;refusedList.push([f,l,c,k,a.stderr.trim()]);}else if(b.status){stats.oracleRefused++;refusedList.push(["ORACLE",f,l,c,k,b.stderr.trim().slice(0,300)]);}else{stats.different++;diffs.push([f,l,c,k,x.slice(0,300),y.slice(0,300)]);}
}
// Correctness and coverage are separate verdicts. A native refusal where the oracle answers is a
// missing capability, never a pass: the contract fails on any divergence and on any such refusal.
// `--accuracy-only` keeps only the correctness verdict, for diagnosis while gaps remain.
const distinct=new Set(sample.map(([f,l,c])=>f+":"+l+":"+c)).size;
const oracleAnswers=stats.same+stats.nativeRefused+stats.different;
const report={format:"mana.graph-impact-parity.v2",platform:process.platform,root,samples:limit,...(batch?batch.receipt:{}),distinctPositions:distinct,
  identical:stats.same,bothRefused:stats.bothRefused,nativeRefusedOracleAnswered:stats.nativeRefused,
  divergent:stats.different,nativeAnsweredOracleRefused:stats.oracleRefused,
  coverageOfOracleAnswers:oracleAnswers?+(100*stats.same/oracleAnswers).toFixed(2):null,
  accuracy:stats.different+stats.oracleRefused===0?"PASS":"FAIL",
  coverage:stats.nativeRefused===0?"PASS":"GAP"};
if(dump)fs.writeFileSync(process.env.MANA_IMPACT_DUMP,[...dump.values()].join("\n")+"\n");
console.log(JSON.stringify(report));
const accuracyOnly=process.argv.includes("--accuracy-only");
process.exitCode=Number(report.accuracy==="FAIL"||(!accuracyOnly&&report.coverage!=="PASS"));
for(const d of diffs.slice(0,6))console.log(JSON.stringify(d));
if(process.env.REFUSED)for(const q of refusedList.slice(0,Number(process.env.REFUSED)||25))console.log(JSON.stringify(q));
