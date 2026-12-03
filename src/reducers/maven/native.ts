import {renderObservation} from "../native-render.js";
import type {CommandExecution,ResultStatus} from "../../domain/types.js";
import type {collectReports} from "./reports.js";

/** Rendering is pure. A failed renderer can always reuse the same frozen reports and streams. */
export async function renderNative(execution:CommandExecution,stdout:string,stderr:string,
  evidence:Awaited<ReturnType<typeof collectReports>>,binary?:string) {
  const {index,indexHash:_,...summary}=evidence;
  const input=JSON.stringify({id:execution.id,args:execution.args,daemon:/\bmvnd(?:\.cmd|\.exe)?$/i.test(execution.executable),
    stdout,stderr,exitCode:execution.exitCode,timedOut:execution.timedOut,signal:execution.signal,treeKillFailed:!!execution.treeKillFailed,
    evidence:{...summary,reports:index.length}});
  const result=await renderObservation("maven-render",input,binary,execution.source==="mcp");
  if(!["PASS","FAIL","UNKNOWN"].includes(result.status)||typeof result.text!=="string"||typeof result.facts!=="string"||
    typeof result.uncertain!=="boolean"||!result.text.endsWith("result="+execution.id))throw Error("Invalid native Maven observation");
  return result as {text:string;facts:string;status:ResultStatus;uncertain:boolean};
}
