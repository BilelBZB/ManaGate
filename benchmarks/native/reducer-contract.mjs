import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {compactPsql} from "../../dist/reducers/psql.js";
import {parse} from "yaml";

const inputs=[],wanted=[];
function check(command,args,stdout,expect,stderr="",exit=0,criteria=[]){
  inputs.push({command,args,stdout,stderr,exit});wanted.push({expect,criteria});
}
const fixture=async name=>fs.readFile("benchmarks/fixtures/"+name+"/raw.stdout","utf8");
const table=await fixture("postgresql-table"),expanded=await fixture("postgresql-expanded");
for(const text of [table,expanded,table+table,expanded+"NOTICE: stock adjustment pending\n","COPY 5\n","",
  "sku | qty\n----+----\nSKU-4 | 12\n(9 rows)\n",
  Array.from({length:28},(_,i)=>"-[ RECORD "+(i+1)+" ]-----\nid | SKU-"+i).join("\n")+"\n"]){
  check("psql",["--list"],text,compactPsql(text)??null);
}
check("psql",["--csv"],table,null);
for(const [command,args,name] of [["npm",["test"],"npm-evidence-01"],["tsc",["--noEmit"],"typescript-evidence-01"],["ng",["build"],"angular-evidence-01"]]){
  const dir="benchmarks/fixtures/"+name;
  const raw=await fixture(name),err=await fs.readFile(dir+"/raw.stderr","utf8");
  const critical=parse(await fs.readFile(dir+"/critical.yaml","utf8"));
  check(command,args,raw,null,err,1);
  const marker=command==="npm"?"npm build":command==="ng"?"NG8001":"TS2322";
  check(command,args,("compiling invoice module\n").repeat(60)+marker+"\n",
    "compiling invoice module [repeated 60 times]\n"+marker+"\n","",0,[marker]);
  for(const evidence of critical.must_include)assert.ok((raw+"\n"+err).includes(evidence),name+": "+evidence);
}
check("cat",["--","Billing.java"],"// shared\n".repeat(12)+"class Billing {}\n","// shared [repeated 12 times]\nclass Billing {}\n");
check("rg",["--files","--","src"],"src/paths with spaces/Échange.java\nsrc/paths with spaces/Taux.java\n",
  "src/paths with spaces/\nÉchange.java\nTaux.java\n");
const p=spawnSync(process.argv[2],["observed-body"],{input:inputs.map(x=>JSON.stringify(x)).join("\n")+"\n",encoding:"utf8",timeout:20000});
assert.equal(p.status,0,p.stderr);
const output=p.stdout.trimEnd().split("\n").map(x=>JSON.parse(x));
assert.equal(output.length,wanted.length);
for(const [i,row] of output.entries()){
  assert.equal(row,wanted[i].expect,inputs[i].command+" case "+i);
  for(const s of wanted[i].criteria)assert.ok(row.includes(s));
}
console.log(JSON.stringify({cases:inputs.length,postgres:9,developer:6,exploration:2,
  scope:"Already-captured streams. Only exact approved argv shapes are selectable. Failures with diagnostics stay raw; no database or project build was launched."},null,2));
