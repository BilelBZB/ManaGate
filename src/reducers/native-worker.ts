import {spawn} from "node:child_process";

/** Start a private bounded worker. A Maven worker is scoped to the invoking build and explicitly closed. */
export function startRenderWorker(binary:string,cwd?:string) {
  const child=spawn(binary,["internal",cwd?"maven-stream":"render-stream"],{cwd,stdio:["pipe","pipe","ignore"],windowsHide:true});
  type Pending={resolve:(value:unknown)=>void;reject:(error:Error)=>void};
  const exited=new Promise<void>(resolve=>child.once("close",()=>resolve()));
  let pending:Pending|undefined,bytes=0,chunks:Buffer[]=[];
  let closed=false;
  const close=()=>{if(!closed)child.kill();};
  let timer:NodeJS.Timeout;
  const arm=(ms:number)=>{clearTimeout(timer);timer=setTimeout(close,ms);timer.unref();};
  const failed=(e:Error)=>{
    if(closed)return;
    closed=true;clearTimeout(timer);pending?.reject(e);pending=undefined;chunks=[];
    process.stdin.off("end",close);process.off("exit",close);
    if(!child.killed)child.kill();
  };
  child.on("error",failed);child.stdin.on("error",failed);
  child.once("close",()=>failed(Error("Native observation worker closed")));
  if(!cwd)process.stdin.once("end",close);
  process.once("exit",close);
  child.stdout.on("data",(chunk:Buffer)=>{
    if(!pending || (bytes+=chunk.length)>12*1024*1024){failed(Error("Invalid native response size"));return;}
    chunks.push(chunk);
    if(chunk[chunk.length-1]!==10)return;
    try{
      const data=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if(data.error)throw Error("Native observation rejected");
      pending.resolve(data);
    }catch(error){pending.reject(error instanceof Error?error:Error("Invalid native response"));}
    pending=undefined;chunks=[];bytes=0;arm(5000);
  });
  return {async stop(){close();await exited;},get closed(){return closed;},request(op:string,input:string){
    if(Buffer.byteLength(input)>8*1024*1024)return Promise.reject(Error("Observation exceeds native budget"));
    if(closed||pending)return Promise.reject(Error("Native renderer unavailable or busy"));
    return new Promise<unknown>((resolve,reject)=>{
      pending={resolve,reject};arm(10000);child.stdin.write(op+"\t"+input+"\n");
    });
  }};
}
export type RenderWorker=ReturnType<typeof startRenderWorker>;
let current:RenderWorker|undefined;
/** Concurrent saturation lets the caller render its own frozen observation locally. */
export function renderPersistent(binary:string,op:string,input:string){
  if(!current||current.closed)current=startRenderWorker(binary);
  return current.request(op,input);
}
