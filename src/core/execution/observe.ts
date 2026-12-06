import { constants } from "node:os";
import { z } from "zod";
import type { CommandExecution } from "../../domain/types.js";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StreamingRedactor } from "../redaction/stream-redactor.js";
import { redactCommandArgs, redactSensitiveText } from "../redaction/value.js";
import { createShortId } from "../storage/ids.js";
import { ResultStore } from "../storage/store.js";
import { classifyCommand } from "../security/classifier.js";
import { reduceExecution } from "./execute.js";

const capture=z.object({executable:z.string().min(1).max(1024),args:z.array(z.string().max(4096)).max(256),
  stdout:z.string(),stderr:z.string(),exitCode:z.number().int().nullable(),timedOut:z.boolean(),
  signal:z.string().nullable().default(null),startedAt:z.string().datetime({offset:true}),finishedAt:z.string().datetime({offset:true})}).strict();

/** Accept results from an already approved client shell. Inputs never become commands or path selections. */
export async function observe(input:unknown,cwd:string,sessionId:string,store=new ResultStore(),consumerId?:string,observeOnly=false) {
  const d=capture.parse(input);
  const durationMs=Date.parse(d.finishedAt)-Date.parse(d.startedAt);
  if(durationMs<0 || (d.signal!==null && (!Object.hasOwn(constants.signals,d.signal) || d.exitCode!==null))) throw new Error("Invalid client process state");
  const id=createShortId(), paths=await store.create(sessionId,id);
  const save=(value:string,file:string)=>pipeline(Readable.from([value]),new StreamingRedactor(),createWriteStream(file,{flags:"wx",mode:0o600}));
  await Promise.all([save(d.stdout,paths.stdout),save(d.stderr,paths.stderr)]);
  const parsed={executable:redactSensitiveText(d.executable),args:redactCommandArgs(d.args),cwd};
  const execution:CommandExecution={...parsed,id,sessionId,consumerId,captureOrigin:"client",source:"cli",signal:d.signal as NodeJS.Signals|null,
    exitCode:d.exitCode,timedOut:d.timedOut,startedAt:d.startedAt,finishedAt:d.finishedAt,durationMs,
    stdoutPath:paths.stdout,stderrPath:paths.stderr,normalizedEnvironment:{},securityClass:classifyCommand(parsed)};
  await store.writeJson(paths.metadata,execution);
  const result=await reduceExecution(execution,store,undefined,observeOnly);
  // Housekeeping only: the observation is already reduced and stored.
  await store.pruneIfDueBestEffort();
  return result;
}
