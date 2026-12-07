/** One reserved client, fed a ticket only after Windows has assigned this worker to a finite job. */
import fs from "node:fs/promises";
import readline from "node:readline";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import path from "node:path";
import {createHash} from "node:crypto";
import {repo} from "./storage.mjs";
import {providerLedger} from "./budget.mjs";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";

/** A worker cannot start a real client using an old receipt or an arbitrary ticket on stdin. */
async function admitted({slot,controller,bin,args,journal}){
  if(slot===undefined){
    if(bin!==process.execPath||args.length!==3||args[0]!=="-e"||args[1]!=="process.stdout.write(process.argv[1])")
      throw Error("Unreserved worker only replays fixed synthetic stdout");
    return;
  }
  if(!/^(?:[ABCDV][1-3]|Q[1-4]|S[12])$/.test(slot)||process.env.MANA_PROVIDER_APPROVED_CELL!==slot||
    process.env.MANA_P3_SUBSCRIPTION!=="included"||bin!==process.env.MANA_P3_CODEX||args[0]!=="exec"||
    path.resolve(journal)!==path.join(slot.startsWith("V")?String.raw`C:\ManaGate-P3\evidence\comprehension-v3`:path.join(repo,".mana-validation","p3"),"journal-codex-"+slot+".jsonl"))
    throw Error("Unapproved worker ticket");
  const ledger=JSON.parse(await fs.readFile(providerLedger(),"utf8"));
  const pending=ledger.launches.filter(r=>r.state==="reserved");
  if(pending.length!==1||pending[0].client!=="codex"||pending[0].id!==slot||
    pending[0].pid!==controller||!["post-access-v1","comprehension-v2","comprehension-standard-v2","comprehension-external-v3"].includes(pending[0].protocol)||(slot.startsWith("V")!==(pending[0].protocol==="comprehension-external-v3")))
    throw Error("Worker has no matching funded reservation");
}

async function worker(){
  const control=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  const [line]=await Array.fromAsync(control);
  const ticket=JSON.parse(line);
  await admitted(ticket);
  const {bin,args,cwd,env,journal}=ticket;
  const file=await fs.open(journal,"wx",0o600);
  try{
    const child=spawn(bin,args,{cwd,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
    const done=new Promise((ok,fail)=>{child.once("error",fail);child.once("close",ok);});
    done.catch(()=>{});
    let diagnostic="";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data",chunk=>{diagnostic=(diagnostic+chunk).slice(-4096);});
    let tokens=0,bytes=0;
    for await(const line of readline.createInterface({input:child.stdout,crlfDelay:Infinity})){
      bytes+=Buffer.byteLength(line);
      if(bytes>32*1024**2){child.kill();throw Error("Client journal exceeded its limit");}
      let row;
      try{row=JSON.parse(line);}catch{row={type:"malformed-client-event"};}
      if(row.type==="item.completed"&&row.item?.type==="agent_message"&&typeof row.item.text==="string"){
        row.originalAnswerSha256=createHash("sha256").update(row.item.text).digest("hex");
      }
      const clean=JSON.stringify(row,(_k,v)=>typeof v==="string"?redactSensitiveText(v):v);
      await file.writeFile(clean+"\n");
      if(row.type==="turn.completed"){
        tokens+=(row.usage?.input_tokens??0)+(row.usage?.output_tokens??0);
        if(tokens>=400000)child.kill();
      }
    }
    const exit=(await done)??1;
    if(exit!==0&&bytes===0){
      // Private journal only. A startup diagnostic is not provider usage or a tool observation.
      await file.writeFile(JSON.stringify({type:"client-start-failed",exit,diagnostic:redactSensitiveText(diagnostic)})+"\n");
    }
    return exit;
  }finally{await file.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)process.exitCode=await worker();
