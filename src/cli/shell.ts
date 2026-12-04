import {spawn} from "node:child_process";
import {constants} from "node:os";
import {fileURLToPath} from "node:url";

/** The platform binary owns capture, signal handling and byte-level redaction. Never retry a shell. */
export function nativeShell(args:string[]):Promise<number> {
  const name=process.platform==="win32"?"mana.exe":"mana";
  const binary=fileURLToPath(new URL("../../"+name,import.meta.url));
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,["reduce",...args],{stdio:"inherit",windowsHide:true});
    child.once("error",error=>reject(Object.assign(new Error("Native pipeline capture unavailable. Install the Mana platform archive."),{cause:error})));
    child.once("close",(code,signal)=>resolve(code??(signal?128+constants.signals[signal]:1)));
  });
}
