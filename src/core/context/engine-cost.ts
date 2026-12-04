import path from "node:path";
import {promises as fs} from "node:fs";
import type {CommandExecution,ManaResult} from "../../domain/types.js";
import type {DeliveryMode} from "./delivery.js";
import {withFileLock} from "../locking/file-lock.js";
import {workspaceKey} from "../state/session.js";
import type {ResultStore} from "../storage/store.js";

export const ENGINE_POLICY="engine1.policy3.span1";
const CAPACITY=128, WINDOW=4, EXPLORE_PERIOD=8, MAX_AGE=14*86400_000;
interface Sample {id:string; raw:number; delivered:number; recall:number; envelope:number}
interface Row {key:string; observations:number; raw:number; delivered:number; recall:number; envelope:number; at:number; recent:Sample[]}
interface Book {version:string; rows:Row[]}
export interface Attribution {project:string; group:string; engine:DeliveryMode; version:string}
export interface Decision extends Attribution {observations:number; estimatedNet:number; exploring:boolean}
interface Scope {project:string; group:string; rows:Row[]; exploring:boolean; fixed?:boolean}
const empty=():Book=>({version:ENGINE_POLICY,rows:[]});
const rowKey=(group:string,engine:DeliveryMode)=>group+"/"+engine;
const natural=(x:unknown)=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const validSample=(s:Sample)=>s && typeof s.id==="string" && [s.raw,s.delivered,s.recall,s.envelope].every(natural);
const fileOf=(home:string,project:string)=>path.join(home,"workspaces",project,"engine-cost.json");

/** Invalid or obsolete feedback starts with the existing cold-start policy. Never use partial rows. */
async function readBook(file:string):Promise<Book> {
  const stat=await fs.stat(file).catch(()=>undefined);
  if(!stat || stat.size>512*1024)return empty();
  const data=JSON.parse(await fs.readFile(file,"utf8")) as Book;
  if(data?.version!==ENGINE_POLICY || !Array.isArray(data.rows) || data.rows.length>CAPACITY)return empty();
  const cutoff=Date.now()-MAX_AGE;
  const rows=data.rows.filter(r=>r && typeof r.key==="string" && r.key.length<160 &&
    [r.observations,r.raw,r.delivered,r.recall,r.envelope,r.at].every(natural) && r.observations>0 && r.at>cutoff &&
    Array.isArray(r.recent)&&r.recent.length<=WINDOW&&r.recent.every(validSample));
  return {version:ENGINE_POLICY,rows};
}

/** The workspace is the Git working tree when present, otherwise the invoking directory. */
async function projectKey(cwd:string) {
  let directory=path.resolve(cwd);
  while(true){
    if(await fs.stat(path.join(directory,".git")).then(s=>s.isFile()||s.isDirectory(),()=>false))return workspaceKey(directory);
    const parent=path.dirname(directory);
    if(parent===directory)return workspaceKey(cwd);
    directory=parent;
  }
}

/** Open feedback only when Adaptive has a genuine choice. Tiny commands pay no filesystem cost. */
export async function engineScope(store:ResultStore,result:ManaResult,execution:CommandExecution):Promise<Scope|undefined> {
  if((result.kind==="MAVEN" && result.integrity?.structured) || (result.returnedTokenEstimate<64 && result.rawTokenEstimate<256) || execution.source==="internal" ||
     process.env.MANA_CONTEXT_MODE==="reduce" || process.env.MANA_CONTEXT_MODE==="minimal" ||
     (result.kind==="GIT" && execution.args[0]==="status"))return;
  try {
    const project=await projectKey(execution.cwd);
    const group=[result.kind,Math.floor(Math.log2(1+result.rawTokenEstimate)),execution.source].join(":");
    // Fixed-policy control for local ablation. Presentations and actual recalls remain metered.
    if(process.env.MANA_ENGINE_FEEDBACK==="fixed")return {project,group,rows:[],exploring:false,fixed:true};
    const rows=(await readBook(fileOf(store.getHome(),project)).catch(empty)).rows.filter(r=>r.key.startsWith(group+"/"));
    const count=rows.reduce((n,r)=>n+r.observations,0);
    return {project,group,rows,exploring:(count+1)%EXPLORE_PERIOD===0};
  }catch{return;}
}

/** Score only candidates the caller has found eligible. Four recent deliveries bound adaptation time. */
export function expectedCost(scope:Scope|undefined,engine:DeliveryMode,body:number,coldPenalty:number,recalled=false):number {
  const row=scope?.rows.find(r=>r.key===rowKey(scope.group,engine));
  if(!row?.recent.length)return body+(recalled && !scope?.fixed?0:coldPenalty);
  if(scope?.exploring)return body;
  return body+row.recent.reduce((n,r)=>n+(recalled?0:r.recall)+r.envelope,0)/row.recent.length;
}

/** Record the policy decision on the immutable result for attribution across consumers and restarts. */
export function decisionFor(scope:Scope|undefined,engine:DeliveryMode,raw:number,score:number):Decision|undefined {
  if(!scope)return;
  return {project:scope.project,group:scope.group,engine,version:ENGINE_POLICY,exploring:scope.exploring,
    estimatedNet:Math.round(raw-score),observations:scope.rows.find(r=>r.key===rowKey(scope.group,engine))?.observations??0};
}

/** Merge under the workspace lock; identity fields are validated even when read from stored evidence. */
export async function recordEngineCost(store:ResultStore,receipt:Attribution|undefined,id:string,
  event:{raw:number;delivered:number;envelope:number}|{recall:number}):Promise<void> {
  if(!receipt || receipt.version!==ENGINE_POLICY || !/^[0-9a-f]{16}$/.test(receipt.project) ||
    !/^[\w.-]{1,48}:\d{1,2}:(cli|mcp)$/i.test(receipt.group) ||
    !/^(full|reference|delta|spans|unchanged|table|raw|diagnostics|pack)$/.test(receipt.engine) ||
    !Object.values(event).every(natural))return;
  const file=fileOf(store.getHome(),receipt.project),key=rowKey(receipt.group,receipt.engine);
  try{
    await withFileLock(file+".lock",async()=>{
      const book=await readBook(file).catch(empty);
      let row=book.rows.find(r=>r.key===key);
      if(!row){
        if("recall" in event)return;
        row={key,raw:0,delivered:0,recall:0,envelope:0,observations:0,recent:[],at:Date.now()};
        book.rows.push(row);
      }
      const sample=row.recent.find(s=>s.id===id);
      if("recall" in event){
        row.recall+=event.recall;
        if(sample)sample.recall+=event.recall;
      }else{
        if(sample)return;
        row.observations++;
        row.raw+=event.raw;
        row.delivered+=event.delivered;
        row.envelope+=event.envelope;
        row.recent.unshift({id,...event,recall:0});
        row.recent.length=Math.min(row.recent.length,WINDOW);
      }
      row.at=Date.now();
      book.rows.sort((a,b)=>b.at-a.at || a.key.localeCompare(b.key));
      book.rows.length=Math.min(CAPACITY,book.rows.length);
      await store.writeJson(file,book);
    },{timeoutMs:60_000,retryMs:5});
  }catch{/* Evidence and command status do not depend on learning being writable. */}
}

/** Remove expired project feedback via the same lock used by concurrently active processes. */
export async function pruneEngineCosts(storeHome:string):Promise<void>{
  const root=path.join(storeHome,"workspaces");
  for(const name of await fs.readdir(root).catch(()=>[])){
    if(!/^[a-f0-9]{16}$/.test(name))continue;
    const file=fileOf(storeHome,name);
    if(!await fs.stat(file).then(s=>Date.now()-s.mtimeMs>=MAX_AGE,()=>false))continue;
    await withFileLock(file+".lock",async()=>{
      if(await fs.stat(file).then(s=>Date.now()-s.mtimeMs>=MAX_AGE,()=>false))await fs.unlink(file);
    }).catch(()=>undefined);
  }
}
