import {spawn} from "node:child_process";

/** A private renderer owned by one MCP process. Only bounded observations cross the pipe. */
function start(binary:string) {
  const child=spawn(binary,["internal","render-stream"],{stdio:["pipe","pipe","ignore"],windowsHide:true});
  type Pending={resolve:(value:unknown)=>void;reject:(error:Error)=>void};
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
  process.stdin.once("end",close);process.once("exit",close);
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
  return {get closed(){return closed;},request(op:string,input:string){
    if(closed||pending)return Promise.reject(Error("Native renderer unavailable or busy"));
    return new Promise<unknown>((resolve,reject)=>{
      pending={resolve,reject};arm(10000);child.stdin.write(op+"\t"+input+"\n");
    });
  }};
}
let current:ReturnType<typeof start>|undefined;
/** Concurrent saturation lets the caller render its own frozen observation locally. */
export function renderPersistent(binary:string,op:string,input:string){
  if(!current||current.closed)current=start(binary);
  return current.request(op,input);
}
