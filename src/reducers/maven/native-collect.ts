import {startRenderWorker,type RenderWorker} from "../native-worker.js";
import path from "node:path";
import {fileURLToPath} from "node:url";
import type {Suite} from "./reports.js";

const installed=fileURLToPath(new URL(process.platform==="win32"?"../../../mana.exe":"../../../mana",import.meta.url));
export interface CapturedReport {path:string;size:number;modifiedNs:string;changedNs:string|null;xmlSha256:string|null;suites:Suite[]|null}

/** Read the redacted projection from one bounded child. Its cwd is the approved Maven working directory. */
export function openMavenWorker(root:string,binary=installed){return startRenderWorker(binary,root);}

/** Decode the worker inventory before any path can be used by the evidence writer. */
export async function collectNativeReports(root:string,worker:RenderWorker){
  const inventory=await worker.request("inventory","{}") as {reports:CapturedReport[];unreadable:number};
  if(!Array.isArray(inventory.reports)||inventory.reports.length>4096||!Number.isSafeInteger(inventory.unreadable)||inventory.unreadable<0)throw Error("Invalid report inventory");
  const files=new Map<string,CapturedReport>();
  for(const entry of inventory.reports){
    const parts=entry.path.split("/");
    if(path.isAbsolute(entry.path)||parts.some(p=>!p||p===".."||p===".")||!/(^|\/)target\/(surefire|failsafe)-reports\/TEST-[^/]+\.xml$/i.test(entry.path)||
        !Number.isSafeInteger(entry.size)||entry.size<0 || (entry.xmlSha256!==null&&!/^[a-f0-9]{64}$/.test(entry.xmlSha256))||
        (entry.suites!==null&&!Array.isArray(entry.suites)))throw Error("Invalid report receipt");
    const file=path.resolve(root,...parts);
    if(files.has(file)||path.relative(root,file).split(path.sep).includes(".."))throw Error("Invalid report path");
    files.set(file,entry);
  }
  return {files,unreadable:inventory.unreadable};
}
