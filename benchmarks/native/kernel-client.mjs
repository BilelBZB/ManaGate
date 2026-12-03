import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {appendFileSync} from "node:fs";
let child,calls=0;
const pending=[];
function refs(enabled){
  const method=enabled?"ref":"unref";
  for(const handle of [child,child.stdin,child.stdout])handle[method]();
}
function start(){
  child=spawn(process.env.MANA_LAB_KERNEL,["count"],{stdio:["pipe","pipe","inherit"]});
  function fail(error){while(pending.length)pending.shift().reject(error);}
  child.once("error",fail);child.stdin.on("error",fail);
  child.once("close",()=>fail(Error("Native encoder closed")));
  createInterface({input:child.stdout}).on("line",line=>{
    const current=pending.shift(),tokens=Number(line);
    if(!current)throw Error("Unsolicited kernel response");
    if(Number.isSafeInteger(tokens)&&tokens>=0)current.resolve(tokens);
    else current.reject(Error("Invalid count"));
    if(!pending.length)refs(false);
  });
  process.once("exit",()=>{
    if(process.env.MANA_LAB_COUNTER)appendFileSync(process.env.MANA_LAB_COUNTER,String(calls)+"\n");
    child.stdin.destroy();
  });
}
export function countTokens(text){
  if(!child)start();
  calls++;refs(true);
  return new Promise((resolve,reject)=>{
    pending.push({resolve,reject});
    child.stdin.write(JSON.stringify(text)+"\n");
  });
}
