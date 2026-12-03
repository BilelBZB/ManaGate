import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
const installed=fileURLToPath(new URL(process.platform==="win32"?"../../mana.exe":"../../mana",import.meta.url));
/** Pass a bounded observation to the installed native binary without running its original command. */
export async function renderObservation(op:"maven-xml"|"maven-render"|"liquibase-render"|"dev-render"|"age-preview",input:string,binary=installed,persistent=false){
  if(Buffer.byteLength(input)>8*1024*1024)throw Error("Observation exceeds native budget");
  if(persistent){const {renderPersistent}=await import("./native-worker.js");return renderPersistent(binary,op,input);}
  const payload=await new Promise<string>((resolve,reject)=>{
    const child=execFile(binary,["internal",op],{timeout:10000,maxBuffer:12*1024*1024,windowsHide:true},
      (error,out)=>error?reject(error):resolve(out));
    child.stdin!.on("error",reject);
    child.stdin!.end(input);
  });
  return JSON.parse(payload);
}
