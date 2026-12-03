import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import {createInterface} from "node:readline";
import {createHash} from "node:crypto";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {transcriptMetrics} from "../dist/core/metrics/transcript.js";

const sha=value=>createHash("sha256").update(value).digest("hex");

export function trialFingerprint(cwd) {
  let value=path.resolve(cwd);
  if(process.platform==="win32"){
    if(value.startsWith("\\\\?\\UNC\\"))value="\\\\"+value.slice(8);
    else if(value.startsWith("\\\\?\\"))value=value.slice(4);
    value=value.replace(/^[a-z]:/i,drive=>drive.toUpperCase());
  }
  return sha(value);
}

/** Bind an explicitly selected rollout to the interactive trial that created it. */
export async function attachRollout(resultFile,rollout) {
  const lines=(await fs.readFile(resultFile,"utf8")).trim().split(/\r?\n/);
  if(lines.length!==1)throw Error("Select the results.jsonl of one interactive cell");
  const trial=JSON.parse(lines[0]);
  if(trial.mode!=="interactive" || !trial.trialSha || !trial.promptSha)throw Error("Missing interactive trial identity");
  let session=false,prompt=false;
  const identityDigest=createHash("sha256");
  const stream=createReadStream(rollout);
  stream.on("data",chunk=>identityDigest.update(chunk));
  try{
    for await(const line of createInterface({input:stream,crlfDelay:Infinity})){
      if(!line.trim())continue;
      const {type,payload,timestamp}=JSON.parse(line.replace(/^\uFEFF/,""));
      if(type==="session_meta"){
        const start=Date.parse(timestamp);
        if(session || typeof payload?.cwd!=="string" || trialFingerprint(payload.cwd)!==trial.trialSha ||
           !(start>=Date.parse(trial.startedAt)-1000 && start<=Date.parse(trial.endedAt)+1000))throw Error("Rollout does not belong to this trial");
        session=true;
      }
      if(type==="response_item" && payload?.role==="user" && Array.isArray(payload.content)){
        prompt ||= payload.content.some(part=>typeof part.text==="string" && sha(part.text)===trial.promptSha);
      }
    }
  }finally{stream.destroy();}
  if(!session||!prompt)throw Error("Rollout session or mission prompt is missing");
  const metrics=await transcriptMetrics(rollout);
  if(metrics.transcriptSha256!==identityDigest.digest("hex"))throw Error("Rollout changed while reading");
  if(metrics.scope!=="rollout-usage-events" || !(metrics.providerTotal>0) ||
     metrics.models.length!==1 || metrics.models[0]!==trial.model ||
     metrics.efforts.length!==1 || metrics.efforts[0]!==trial.effort)throw Error("Unconfirmed provider counters, model or reasoning effort");
  const record={...trial,providerTotal:metrics.providerTotal,traceSha:metrics.transcriptSha256,metrics};
  const output=path.join(path.dirname(resultFile),"results.metered.jsonl"),data=JSON.stringify(record)+"\n";
  try{await fs.writeFile(output,data,{flag:"wx",mode:0o600});}
  catch(error){if(error.code!=="EEXIST" || await fs.readFile(output,"utf8")!==data)throw error;}
  return output;
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  if(process.argv.length!==4)throw Error("Usage: node benchmarks/attach-stock-rollout.mjs <results.jsonl> <rollout.jsonl>");
  console.log(await attachRollout(...process.argv.slice(2)));
}
