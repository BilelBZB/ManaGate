import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";

const project=fileURLToPath(new URL("../",import.meta.url));
/** Readiness, outside provider measurement. Run the exact native checks on the untouched business inputs. */
export async function stockPreflight(trial,env=process.env) {
  const seed=path.join(project,"benchmarks/tasks/stock");
  for(const name of ["availability.sql","ui/stock.component.ts","src/main/java/bench/StockController.java","src/test/java/bench/StockControllerTest.java","ui/acceptance.mjs","ui/sql-acceptance.mjs","pom.xml"]){
    if(!(await fs.readFile(path.join(trial,name))).equals(await fs.readFile(path.join(seed,name))))throw Error("Readiness requires initial source: "+name);
  }
  try{await fs.access(path.join(trial,".mana","arm.json"));throw Error("Readiness requires an unassigned trial");}
  catch(e){if(e.code!=="ENOENT")throw e;}
  const checks=[
    ["spring",/StockControllerTest\.exposesNonNegativeAvailability/,/expected:?\s*<?0>?.*(?:was|but).*<?-3/i],
    ["angular",/AssertionError/,/Unknown[\s\S]{1,60}['"]0['"]/],
    ["sql",/AssertionError/,/['"]over['"][\s\S]{1,70}-3/]
  ];
  const rows=[];
  for(const [task,test,reason] of checks){
    const r=spawnSync(process.execPath,["check.mjs",task],{cwd:trial,env:{...env,MANA_BENCH_ARM:"A"},encoding:"utf8",timeout:120000,windowsHide:true,maxBuffer:12*1024*1024});
    const output=(r.stdout??"")+"\n"+(r.stderr??"");
    const ok=r.status!==null && r.status!==0 && test.test(output) && reason.test(output);
    rows.push({task,exit:r.status,expectedFailure:ok,evidenceSha256:createHash("sha256").update(output).digest("hex")});
  }
  return {ready:rows.every(r=>r.expectedFailure),rows};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const r=await stockPreflight(path.resolve(process.argv[2]));console.log(JSON.stringify(r,null,2));
  if(!r.ready)process.exitCode=1;
}
