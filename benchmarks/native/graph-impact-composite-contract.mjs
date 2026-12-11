/** Differential regression for composite reference identities, isolated from the frozen corpora. */
import assert from "node:assert/strict";
import {spawnSync, execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {impactResult} from "./graph-impact-result.mjs";

const launcher=path.resolve(process.argv[2]??"");
assert.ok(fs.existsSync(launcher),"usage: graph-impact-composite-contract.mjs <mana-launcher>");
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
// + requires a native answer; ? allows a conservative semantic refusal, but never a false answer.
const cases=[
  {name:"index-parameter-typeof",files:{"src/a.ts":`
export const /*+*/key = "outer";
export type A = { [/*+*/key: string]: typeof /*+*/key };
export type B = { [/*+*/key: number]: typeof /*+*/key };
export type C = { [/*?*/key: string]: typeof /*+*/other };
export const /*+*/other = 1;
export type D = { [/*+*/undefined: string]: typeof /*+*/undefined };
export const /*+*/outer = key;
`}},
  {name:"intersection-and-index",files:{"src/a.ts":`
interface Left { /*+*/shared: number; left: string }
interface Right { /*+*/shared: number; right: boolean }
interface Other { /*+*/shared: string }
export function read(x: Left & Right, y: Other, dict: {[k:string]:number}) {
  return x./*+*/shared + y./*+*/shared + dict./*?*/shared;
}
`}},
  {name:"impossible-intersection",files:{"src/a.ts":`
interface Left { tag:"left"; /*?*/shared:number }
interface Right { tag:"right"; /*?*/shared:number }
export function read(x:Left & Right) { return x./*?*/shared; }
`}},
  {name:"heterogeneous-table",files:{"src/a.ts":`
interface Left { /*+*/value:number }
interface Right { /*+*/value:string }
interface Other { /*+*/value:boolean }
const left: Left = {/*+*/value:1};
const right: Right = {/*+*/value:"x"};
const table={left,right};
type Key=keyof typeof table;
export function read(key:Key, other:Other) { return table[key]./*+*/value + other./*+*/value; }
`}},
  {name:"narrowed-table-key",files:{"src/a.ts":`
interface Left { /*?*/value:number }
interface Right { /*?*/value:string }
const left: Left = {value:1};
const right: Right = {value:"x"};
const table={left,right};
type Key=keyof typeof table;
export function read(key:Key) { if(key==="left") return table[key]./*?*/value; return table[key]./*?*/value; }
`}},
  {name:"qualified-errors",files:{"src/a.ts":`
import { p } from "missing-one";
export type A=p./*+*/Unknown;
export type B=/*+*/Missing./*+*/Leaf;
export type C=/*+*/Other./*+*/Leaf;
export type D=/*+*/Missing./*+*/Nested./*+*/Leaf;
export type E=/*+*/Missing;
`,"src/b.ts":`
import { different as p } from "missing-two";
import * as actual from "./c.js";
export type A=p./*+*/Unknown;
export type B=/*+*/Missing./*+*/Leaf;
export type C=/*+*/Missing./*+*/Nested./*+*/Leaf;
export type D=actual./*+*/Leaf;
`,"src/c.ts":"export interface /*+*/Leaf { own:number }\n"}},
  {name:"tuple-length",files:{"src/a.ts":`
export function read(a:[number,string], b:[boolean,number], c:[number,string,boolean], other:{length:number}) {
  a./*+*/length=2;
  return a./*+*/length+b./*+*/length+c./*+*/length+other./*+*/length;
}
`}},
  {name:"opaque-tuple-shapes",files:{"src/a.ts":`
export function read(a:[number,string], b:[number?], c:readonly [number,string], d:[number,...string[]]) {
  return a./*?*/length+b./*?*/length+c./*?*/length+d./*?*/length;
}
`}},
];
let positions=0, identical=0, refused=0, required=0;
// Optional per-position record (MANA_IMPACT_DUMP=<file.jsonl>) for graph-impact-diff.mjs between
// candidates; it does not change any assertion. A refusal is recorded as REFUSED.
const dump=process.env.MANA_IMPACT_DUMP?[]:null;
for(const scenario of cases){
  const work=fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR??os.tmpdir(),"impact-composite-"));
  const root=path.join(work,"ws");fs.mkdirSync(root,{recursive:true});
  const queries=[];
  for(const [name,marked] of Object.entries(scenario.files)){
    let source="",start=0;
    for(const match of marked.matchAll(/\/\*([+?])\*\//g)){
      source+=marked.slice(start,match.index);
      const lines=source.split("\n");queries.push([name,lines.length,lines.at(-1).length+1,match[1]==="+"]);
      start=match.index+match[0].length;
    }
    source+=marked.slice(start);
    const dest=path.join(root,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,source);
  }
  const git=(...args)=>execFileSync("git",["-c","user.email=fixture@example.invalid","-c","user.name=fixture",...args],{cwd:root});
  git("init","-q");git("add","-A");git("commit","-qm","fixture");
  for(const [f,l,c,mustAnswer] of queries){
    const ask=engine=>impactResult(engine,engine==="native"
      ?spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"n"),MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0"}})
      :spawnSync(process.execPath,[cli,"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"o")}}));
    const oracle=ask("oracle"),native=ask("native"),label=`${scenario.name}:${f}:${l}:${c}`;
    positions++;
    dump?.push(JSON.stringify({key:label,oracle:oracle??"REFUSED",native:native??"REFUSED"}));
    if(mustAnswer){required++;assert.notEqual(oracle,null,`${label}: positive oracle`);assert.notEqual(native,null,`${label}: missing native answer`);}
    if(native===null&&oracle!==null){refused++;continue;}
    assert.equal(native,oracle,`${label}: divergent answer`);
    identical++;
  }
  // The caller can preserve synthetic receipts for independent inspection.
  if(!process.env.MANA_KEEP_BENCH_EVIDENCE)fs.rmSync(work,{recursive:true,force:true});
}
if(dump)fs.writeFileSync(process.env.MANA_IMPACT_DUMP,dump.join("\n")+"\n");
console.log(JSON.stringify({format:"mana.graph-impact-composite.v1",platform:process.platform,positions,required,identical,refused,divergent:0}));
