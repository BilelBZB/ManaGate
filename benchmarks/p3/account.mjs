/** Read account type, model availability and shared rate limits without starting any thread or turn. */
import {spawn} from "node:child_process";
import readline from "node:readline";
import {pathToFileURL} from "node:url";
import path from "node:path";
import {clientEnv} from "./env.mjs";
/** The installed client reports its own ChatGPT route even without an override. Compare literal strings only. */
export function standardRouting(config){
  if(!config || typeof config!=="object" || config.openai_base_url != null || Object.hasOwn(config.model_providers??{},"openai"))return false;
  const url=config.chatgpt_base_url;
  return url==null || url==="https://chatgpt.com/backend-api/" || url==="https://chatgpt.com/backend-api";
}
export async function inspectAccount(bin,threadId,cellDir){
  const child=spawn(bin,["app-server","--listen","stdio://"],{windowsHide:true,stdio:["pipe","pipe","ignore"],env:clientEnv()});
  const waiters=new Map();let seq=0;
  const lines=readline.createInterface({input:child.stdout});
  function end(e){for(const {reject} of waiters.values())reject(e);waiters.clear();}
  lines.on("line",line=>{try{const m=JSON.parse(line),p=waiters.get(m.id);if(p){waiters.delete(m.id);m.error?p.reject(Error("Account metadata rejected")):p.resolve(m.result);}}catch{end(Error("Invalid account metadata"));}});
  child.on("error",end);child.on("exit",()=>end(Error("Account client closed")));
  const timeout=setTimeout(()=>end(Error("Account metadata timed out")),20000);
  const request=(method,params)=>new Promise((resolve,reject)=>{const id=++seq;waiters.set(id,{resolve,reject});child.stdin.write(JSON.stringify({id,method,params})+"\n");});
  try{
    await request("initialize",{clientInfo:{name:"mana-readiness",version:"1"},capabilities:{experimentalApi:true}});
    child.stdin.write(JSON.stringify({method:"initialized"})+"\n");
    if(threadId!==undefined){
      if(typeof threadId!=="string"||!/^[-0-9a-f]{36}$/i.test(threadId))throw Error("Invalid cell thread");
      const {thread}=await request("thread/read",{threadId,includeTurns:false});
      if(thread?.id!==threadId||typeof thread.path!=="string")throw Error("No bound rollout");
      return thread.path;
    }
    if(cellDir){
      const {config}=await request("config/read",{cwd:cellDir,includeLayers:false});
      if(!standardRouting(config))throw Error("Nonstandard provider routing");
    }
    const account=await request("account/read",{refreshToken:false});
    const limits=await request("account/rateLimits/read",{}),models=await request("model/list",{limit:100});
    const v=limits.rateLimits;
    return {account:account.account?.type??null,plan:account.account?.planType??null,
      windows:[v?.primary,v?.secondary].filter(Boolean).map(w=>({remainingPercent:100-w.usedPercent,resetsAt:w.resetsAt})),
      creditsAvailable:v?.credits?.hasCredits??null,models:models.data?.map(m=>({model:m.model??m.id,efforts:m.supportedReasoningEfforts?.map(x=>x.reasoningEffort)}))??[]};
  }finally{clearTimeout(timeout);lines.close();child.stdin.end();child.kill();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  console.log(JSON.stringify(await inspectAccount(process.env.MANA_P3_CODEX),null,2));
}
