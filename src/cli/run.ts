import type {ParsedCommand} from "../domain/types.js";
import {createReadStream} from "node:fs";
import {pipeline} from "node:stream/promises";
import {EvidenceUnavailable,storageDenied,UnpublishedExecution} from "../core/process/evidence-error.js";
import {resolveSessionId} from "../core/state/session.js";
import {classifyCommand} from "../core/security/classifier.js";
import {disableProfileFile,recordTime} from "../core/metrics/profile.js";

export async function runCli(command:ParsedCommand,reduce:boolean,memory:boolean,observeOnly=false){
  if(reduce)process.env.MANA_CONTEXT_MODE="minimal";
  const security=classifyCommand(command);
  if(security==="DESTRUCTIVE")console.error("[MANA WARNING] destructive command: CLI execution is explicit and remains the user's responsibility.");
  async function stream(){
    disableProfileFile();
    const {runInMemory}=await import("../core/process/runner.js");
    process.exitCode=await runInMemory(command);
  }
  if(memory)return stream();
  if(reduce && security==="NORMAL"){
    const {commandRoute}=await import("../core/execution/registry.js");
    const route=commandRoute(command);
    if(route.recognized && route.mode==="native")return stream();
  }
  let sessionId:string;
  try{sessionId=await resolveSessionId(command.cwd);}
  catch(error){if(reduce&&storageDenied(error))return stream();throw error;}
  const start=performance.now();
  const {executeManaCommand}=await import("../core/execution/execute.js");
  recordTime("esm.execution",performance.now()-start);
  try{
    const outcome=await executeManaCommand(command,{sessionId,source:"cli",allowPassthrough:true,observeOnly});
    const result=outcome.result;
    if(outcome.observedStreams){
      await Promise.all([pipeline(createReadStream(outcome.observedStreams.stdout),process.stdout,{end:false}),
        pipeline(createReadStream(outcome.observedStreams.stderr),process.stderr,{end:false})]);
    }else if(result?.rawStreams){process.stdout.write(result.rawStreams.stdout);process.stderr.write(result.rawStreams.stderr);}
    else if(result)console.log(result.text);
    if(outcome.passthrough&&!reduce&&!observeOnly)console.error("[MANA passthrough] interactive/streaming command was not reduced.");
    process.exitCode=outcome.exitCode??1;
  }catch(error){
    if(reduce && error instanceof EvidenceUnavailable)return stream();
    if(error instanceof UnpublishedExecution){
      disableProfileFile();
      const e=error.execution;
      await Promise.all([error.streamed.stdout?undefined:pipeline(createReadStream(e.stdoutPath),process.stdout,{end:false}),
        error.streamed.stderr?undefined:pipeline(createReadStream(e.stderrPath),process.stderr,{end:false})]);
      process.exitCode=e.exitCode??1;
      return;
    }
    throw error;
  }
}
