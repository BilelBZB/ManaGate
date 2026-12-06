import {promises as fs} from "node:fs";
import type {CommandExecution,ManaResult} from "../../domain/types.js";

/** Only the shell conveys a numeric exit independently. Structured report facts always travel in-band. */
export async function minimalDelivery(r:ManaResult,e:CommandExecution,alternativeTokens=r.returnedTokenEstimate){
  if(e.source!=="cli"||e.exitCode===null||e.signal||e.timedOut||r.status==="UNKNOWN"||r.integrity||r.kind==="LIQUIBASE"||r.rawTokenEstimate>alternativeTokens)return;
  const [a,b]=await Promise.all([fs.stat(e.stdoutPath),fs.stat(e.stderrPath)]);
  if(a.size+b.size>256*1024)return;
  const [stdout,stderr]=await Promise.all([fs.readFile(e.stdoutPath,"utf8"),fs.readFile(e.stderrPath,"utf8")]);
  return {stdout,stderr};
}
