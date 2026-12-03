import {performance} from "node:perf_hooks";
import {appendFileSync} from "node:fs";
const file=process.env.MANA_PROFILE_FILE;
let writeProfile=!!file;
/** The no-storage CLI may still inherit a profiler environment from its parent. */
export function disableProfileFile(){writeProfile=false;}
const stages:Record<string,{calls:number;ms:number}>={};
export function recordTime(stage:string,ms:number){
  if(!writeProfile)return;
  const entry=stages[stage]??={calls:0,ms:0};entry.calls++;entry.ms+=ms;
}
/** Opt-in timings are inclusive wall time. Nested stages must not be added together. */
export async function timed<T>(stage:string,operation:()=>Promise<T>):Promise<T>{
  if(!writeProfile)return operation();
  const start=performance.now();try{return await operation();}finally{recordTime(stage,performance.now()-start);}
}
if(file)process.once("beforeExit",()=>{if(!writeProfile)return;try{appendFileSync(file,JSON.stringify({pid:process.pid,
  bootstrapMs:performance.nodeTiming.bootstrapComplete,uptimeMs:performance.now(),stages})+"\n");}catch{process.stderr.write("Mana profile unavailable\n");}});
