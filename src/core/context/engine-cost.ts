/** Bounded process-local feedback for optional representations. Diagnostic and identity checks never enter this cache. */
const history=new Map<string,{misses:number;skip:number}>();
export async function tryRepresentation(key:string,attempt:()=>Promise<boolean>):Promise<void>{
  const entry=history.get(key)??{misses:0,skip:0};
  if(entry.skip>0){entry.skip--;return;}
  const start=performance.now(),won=await attempt();
  if(won){history.delete(key);return;}
  entry.misses++;
  if(entry.misses>=3&&performance.now()-start>=1){entry.skip=7;entry.misses=0;}
  if(history.size>=64&&!history.has(key))history.delete(history.keys().next().value!);
  history.set(key,entry);
}
