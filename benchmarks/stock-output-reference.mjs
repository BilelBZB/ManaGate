import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const project=fileURLToPath(new URL("../",import.meta.url));
const call=(args,options={})=>spawnSync(process.execPath,args,{encoding:"utf8",timeout:120000,windowsHide:true,...options});
const prep=call(["benchmarks/prepare-stock.mjs","--share-deps"],{cwd:project});
if(prep.status!==0)throw Error(prep.stderr);
const {trial,revision}=JSON.parse(prep.stdout);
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
    rows.push({task,arm,exit:r.status,diagnostic:signal.test(text),expectedValue:/expected|Assertion|expected:<0>/i.test(text),
      tokens:await countTokens(text),ms:Math.round(performance.now()-start)});
  }
}
console.log(JSON.stringify({fixture:revision,scope:"warm local output from deliberately failing gate; no model; one sample per cell",
  environment:{node:process.version,platform:process.platform},rows},null,2));
