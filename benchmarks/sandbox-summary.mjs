import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {classifyInvocation} from "../dist/core/execution/registry.js";
import {countTokens} from "../dist/core/metrics/tokenizer.js";
const [sandbox,root,exitCode]=process.argv.slice(2);
const b=await fs.readFile(path.join(root,"events.jsonl"));
const text=b.toString(b[0]===255?"utf16le":"utf8").replace(/^\uFEFF/,"");
const rows=text.split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
const items=rows.filter(r=>r.type==="item.completed").map(r=>r.item);
const calls=items.filter(i=>i.type==="command_execution").map(i=>{
  const c=classifyInvocation(i.command);
  return {mana:c?.used??false,memoryFlag:/\s--memory\s/.test(i.command),route:c?.route?.reason??"ambiguous",exit:i.exit_code,
    denied:/EPERM|permission denied|access is denied/i.test(i.aggregated_output??"")};
});
const response=items.filter(i=>i.type==="agent_message").at(-1)?.text??"";
const proofDir=sandbox==="historical-read-only"?path.join(root,"proofs"):path.join(root,"project",".mana-cache");
const manifests=(await fs.readdir(path.join(proofDir,"sessions"),{recursive:true}).catch(()=>[])).filter(p=>path.basename(p)==="metadata.json");
const guide=await fs.readFile(path.join(root,"project","AGENTS.md"),"utf8");
console.log(JSON.stringify({sandbox,model:"gpt-6.2-sol",effort:"low",exit:Number(exitCode),eventsSha256:createHash("sha256").update(b).digest("hex"),instructionTokens:await countTokens(guide),calls,retainedResults:manifests.length,correctAnswer:["smoke","OrderSummary.java","invoiceDraft"].every(s=>response.includes(s)),provider:rows.findLast(r=>r.type==="turn.completed")?.usage??null},null,2));
