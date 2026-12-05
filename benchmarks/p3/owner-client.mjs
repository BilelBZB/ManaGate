/** One reserved client, fed a ticket only after Windows has assigned this worker to a finite job. */
import fs from "node:fs/promises";
import readline from "node:readline";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";

async function worker(){
  const control=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  const [line]=await Array.fromAsync(control);
  const {bin,args,cwd,env,journal}=JSON.parse(line);
  const file=await fs.open(journal,"wx",0o600);
  try{
    const child=spawn(bin,args,{cwd,env,stdio:["ignore","pipe","ignore"],windowsHide:true});
    const done=new Promise((ok,fail)=>{child.once("error",fail);child.once("close",ok);});
    done.catch(()=>{});
    let tokens=0,bytes=0;
    for await(const line of readline.createInterface({input:child.stdout,crlfDelay:Infinity})){
      bytes+=Buffer.byteLength(line);
      if(bytes>32*1024**2){child.kill();throw Error("Client journal exceeded its limit");}
      let row;
      try{row=JSON.parse(line);}catch{row={type:"malformed-client-event"};}
      const clean=JSON.stringify(row,(_k,v)=>typeof v==="string"?redactSensitiveText(v):v);
      await file.writeFile(clean+"\n");
      if(row.type==="turn.completed"){
        tokens+=(row.usage?.input_tokens??0)+(row.usage?.output_tokens??0);
        if(tokens>=400000)child.kill();
      }
    }
    return (await done)??1;
  }finally{await file.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)process.exitCode=await worker();
