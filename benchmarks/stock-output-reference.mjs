import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const project=fileURLToPath(new URL("../",import.meta.url));
const call=(args,options={})=>spawnSync(process.execPath,args,{encoding:"utf8",timeout:120000,windowsHide:true,...options});
let trial,revision;
if(process.argv.includes("--seed")){
  trial=path.join(project,"benchmarks/tasks/stock");
  const files=["check.mjs","availability.sql","src/main/java/bench/StockController.java","src/test/java/bench/StockControllerTest.java","ui/stock.component.ts","ui/acceptance.mjs","ui/sql-acceptance.mjs","pom.xml"];
  const hash=createHash("sha256");
  for(const file of files)hash.update(file+"\0").update(await fs.readFile(path.join(trial,file))).update("\0");
  revision="sha256:"+hash.digest("hex");
  try {await fs.access(path.join(trial,".mana","arm.json"));throw Error("Fixture contains an assigned benchmark arm");}
  catch(e){if(e.code!=="ENOENT")throw e;}
}else{
  const prep=call(["benchmarks/prepare-stock.mjs","--share-deps"],{cwd:project});
  if(prep.status!==0)throw Error(prep.stderr);
  ({trial,revision}=JSON.parse(prep.stdout));
}
const rtk=path.resolve(process.argv[2]);
const logs=await fs.mkdtemp(path.join(project,".tmp-dist","stock-metrics-"));
const rows=[];
for(const [task,signal] of [["spring",/\$\.available|StockControllerTest/],["angular",/Unknown/],["sql",/over/]]){
  for(const arm of ["A","B","C","D"]){
    const storage=path.join(logs,task+arm);await fs.mkdir(storage);
    const env={...process.env,MANA_BENCH_RTK:rtk,MANA_BENCH_CLI:path.join(project,"dist/cli/index.js"),MANA_BENCH_ARM:arm,
      MANA_HOME:storage,RTK_DB_PATH:path.join(storage,"rtk.db"),RTK_RECALL_DB:path.join(storage,"recall.db"),CLAUDE_CONFIG_DIR:path.join(storage,"claude")};
    const start=performance.now(),r=call(["check.mjs",task],{cwd:trial,env});
    const text=r.stdout+"\n"+r.stderr;
    const checks=task==="spring"?[/StockControllerTest/,/expected:<0> but was:<-3>/,/Tests run: 4, Failures: 1/]:task==="angular"?[/Unknown/,/\x270\x27/,/acceptance.mjs/]:[/over/,/-3/,/unknown/,/null/,/expected/i];
    const criticalPreserved=checks.every(check=>check.test(text));
    if((arm==="A"||arm==="D") && (r.status!==1||!criticalPreserved))throw Error(task+" "+arm+" lost fixture diagnostic or exit code");
    rows.push({task,arm,criticalPreserved,exit:r.status,diagnostic:signal.test(text),expectedValue:/expected|Assertion|expected:<0>/i.test(text),
      tokens:await countTokens(text),ms:Math.round(performance.now()-start)});
  }
}
console.log(JSON.stringify({fixture:revision,scope:"warm local output from deliberately failing gate; no model; one sample per cell",
  environment:{node:process.version,platform:process.platform},rows},null,2));
