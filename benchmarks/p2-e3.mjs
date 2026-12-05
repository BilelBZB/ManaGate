/** Compare grouped and historical oracle-assisted recalls on the same six-command fixture. */
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import {workspace} from "./e3-client-corpus.mjs";
import {replay} from "./e3-oracle-p1.mjs";
const dir=await workspace("p2-group"),report=[];
const evidence=await fs.mkdtemp(path.resolve(".mana-validation/p2-e3-"));
for(const surface of ["cli","mcp"])for(const scenario of ["A","B","C"]){
  const treatments=surface==="cli"&&scenario==="B"?[false,true]:[false];
  for(const grouped of treatments){
    const tag=[surface,scenario,grouped?"group":"single"].join("-");
    const {rows,...metrics}=await replay(surface,scenario,{grouped,dir,runtime:path.resolve("dist"),env:{MANA_HOME:path.join(evidence,tag)}});
    if(scenario!=="A")assert.equal(metrics.oracleHits,metrics.oracleTotal);
    report.push({...metrics,grouped,calls:rows.flatMap(r=>r.recallCalls).length});
    await fs.writeFile(path.join(evidence,"aggregate.json"),JSON.stringify(report,null,2));
    console.log(tag,metrics.oracleHits,metrics.oracleTotal,metrics.saving);
  }
}
console.log("Receipt",path.basename(evidence));
