/** Development helper: the rules contract comparison (oracle vs native `graph impact`) on the
 * identifiers of selected fixture files only, for fast iteration. Not a qualification: the full
 * `graph-impact-rules-contract.mjs` stays the gate.
 * Usage: node benchmarks/native/graph-impact-subset.mjs <native launcher> <file-substring>... */
import {impactResult} from "./graph-impact-result.mjs";
import {spawnSync,execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import ts from "typescript";
const launcher=path.resolve(process.argv[2]??"");const filters=process.argv.slice(3);
const fixture=fileURLToPath(new URL("fixtures/impact-rules",import.meta.url));
const cli=fileURLToPath(new URL("../../dist/cli/index.js",import.meta.url));
const work=fs.mkdtempSync(path.join(os.tmpdir(),"impact-subset-"));const root=path.join(work,"ws");
fs.cpSync(fixture,root,{recursive:true});
const g=(...a)=>execFileSync("git",["-c","user.email=a@b","-c","user.name=a",...a],{cwd:root});g("init","-q");g("add","-A");g("commit","-qm","fixture");
const ask=(engine,f,l,c)=>{const r=engine==="native"
  ?spawnSync(launcher,["graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"n"),MANA_EXPERIMENTAL_GRAPH_IMPACT:"1",MANA_EXPERIMENTAL_GRAPH_AST:"0"}})
  :spawnSync(process.execPath,[cli,"graph","impact",f,String(l),String(c)],{cwd:root,encoding:"utf8",env:{...process.env,MANA_HOME:path.join(work,"o")}});
  return impactResult(engine,r)??"REFUSED";};
const counts={identical:0,refused:0,divergent:0,oracleRefused:0};
for(const f of fs.readdirSync(path.join(root,"src")).sort().filter(f=>filters.some(x=>f.includes(x)))){
  const name="src/"+f,src=ts.createSourceFile(name,fs.readFileSync(path.join(root,name),"utf8"),ts.ScriptTarget.ESNext,true);
  const pos=[];const visit=n=>{if(ts.isIdentifier(n)){const lc=src.getLineAndCharacterOfPosition(n.getStart());pos.push([lc.line+1,lc.character+1,n.text]);}ts.forEachChild(n,visit);};visit(src);
  for(const [l,c,id] of pos){const o=ask("oracle",name,l,c),n=ask("native",name,l,c);
    if(o==="REFUSED"){counts.oracleRefused++;if(n!=="REFUSED"){counts.divergent++;console.log("DIVERGENT(oracle refused)",name,l,c,id);}continue;}
    if(n==="REFUSED"){counts.refused++;console.log("REFUSED",name,l,c,id);continue;}
    if(n===o)counts.identical++;else{counts.divergent++;console.log("DIVERGENT",name,l,c,id,"\n  native:",n.slice(0,300),"\n  oracle:",o.slice(0,300));}}
}
console.log(JSON.stringify(counts));
