/** Paired E3 ablation. Cold is the sole training pass; trained starts a new conversation. */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {workspace} from "./e3-client-corpus.mjs";
import {replay} from "./e3-oracle-p1.mjs";

const [output,surface,scenario,count="5",runtime="dist"]=process.argv.slice(2);
assert.ok(output && ["cli","mcp"].includes(surface) && ["A","B","C"].includes(scenario));
assert.ok(Number.isSafeInteger(+count) && +count>=1 && +count<=20);
await fs.mkdir(output,{recursive:true});
const dir=await workspace("decision-"+surface+"-"+scenario);
for(let pair=0;pair<+count;pair++){
  for(const regime of pair%2?["cold","trained","fixed"]:["fixed","cold","trained"]){
    const home=path.join(dir,"home",String(pair),regime==="fixed"?"control":"learning");
    const trial=await replay(surface,scenario,{dir,runtime:path.resolve(runtime),env:{
      MANA_HOME:home,MANA_CONTEXT_MODE:"adaptive",MANA_SESSION_ID:"E3"+regime,MANA_CONTEXT_ID:"consumer-"+regime,
      MANA_ENGINE_FEEDBACK:regime==="fixed"?"fixed":"adaptive"}});
    const books=await fs.readdir(path.join(home,"workspaces"));
    assert.equal(books.length,1);
    const book=JSON.parse(await fs.readFile(path.join(home,"workspaces",books[0],"engine-cost.json"),"utf8"));
    const bookRecall=book.rows.reduce((n,r)=>n+r.recall,0);
    await fs.writeFile(path.join(output,[surface,scenario,pair,regime].join("-")+".json"),JSON.stringify({pair,regime,bookRecall,...trial}));
  }
}
