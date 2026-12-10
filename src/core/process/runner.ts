import { gitIndexFingerprint } from "../storage/git-index.js";
import path from "node:path";
import {createRequire} from "node:module";
import { execFile,spawn } from "node:child_process";
import {CaptureSink} from "./capture-sink.js";
import {beforeSpawn,storageDenied,UnpublishedExecution} from "./evidence-error.js";
import {recordTime} from "../metrics/profile.js";
import { promises as fs } from "node:fs";
import {pipeline, finished } from "node:stream/promises";
import type { CommandExecution, ExecutionSource, ParsedCommand } from "../../domain/types.js";
import { createShortId } from "../storage/ids.js";
import { ResultStore } from "../storage/store.js";
import { normalizeEnvironment } from "../environment/normalize.js";
import { classifyCommand } from "../security/classifier.js";
import { StreamingRedactor } from "../redaction/stream-redactor.js";
import { redactCommandArgs } from "../redaction/value.js";

const requireModule=createRequire(import.meta.url);
/** Resolve Windows developer shims only for explicit CLI execution. MCP continues to use native argv spawning. */
function launcher(command:ParsedCommand,source:ExecutionSource="cli"):typeof spawn {
  const shim=/^(?:mvn[wd]?|npm|npx|tsc|ng|gradlew?|liquibase)(?:\.cmd|\.bat)?$/i;
  if(process.platform==="win32" && source==="cli" && shim.test(path.basename(command.executable))) {
    return requireModule("cross-spawn").spawn as typeof spawn;
  }
  return spawn;
}

/** Bound an owned subprocess and its Windows descendants, returning its timeout receipt on close. */
export function processTimeout(child:import("node:child_process").ChildProcess,timeoutMs?:number,killGraceMs=5000){
  let timedOut = false,treeKillFailed=false;
  let escalationTimer: NodeJS.Timeout | undefined;
  const timeout = timeoutMs
    ? setTimeout(() => {
        timedOut = true;
        if(process.platform==="win32" && child.pid && child.exitCode===null && !child.signalCode){
          // Kill the owned tree before its root vanishes. Use the OS binary and argument vector.
          const binary=path.join(process.env.SystemRoot??"C:\\Windows","System32","taskkill.exe");
          execFile(binary,["/PID",String(child.pid),"/T","/F"],{windowsHide:true,timeout:5000},error=>{
            if(error && child.exitCode===null && !child.signalCode){treeKillFailed=true;child.kill("SIGKILL");}
          });
          return;
        }
        child.kill("SIGTERM");
        escalationTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }, killGraceMs);
        escalationTimer.unref();
      }, timeoutMs)
    : undefined;
  timeout?.unref();

  return ()=>{
    if(timeout)clearTimeout(timeout);
    if(escalationTimer)clearTimeout(escalationTimer);
    return {timedOut,treeKillFailed};
  };
}

export interface RunOptions {
  readonly sessionId: string;
  readonly source?: ExecutionSource;
  readonly timeoutMs?: number;
  readonly killGraceMs?: number;
  readonly store?: ResultStore;
}

/**
 * Executes a finite child process while preserving exit code, signal, stdout and stderr.
 * Redacted output is streamed directly to disk, so large logs do not have to live in memory.
 */
export async function runCommand(command: ParsedCommand, options: RunOptions): Promise<CommandExecution> {
  const store = options.store ?? new ResultStore();
  let resultId = "";
  let resultPaths: Awaited<ReturnType<ResultStore["create"]>> | undefined;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    resultId = createShortId();
    try {
      resultPaths = await store.create(options.sessionId, resultId);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") beforeSpawn(error);
    }
  }
  if (!resultPaths) throw new Error("Unable to allocate a unique Mana result ID after 10 attempts.");
  const normalized = normalizeEnvironment(command);
  const securityClass = classifyCommand(command);
  const startedAt = new Date();
  const startedMs = performance.now();

  const canStream=options.source==="cli"&&process.env.MANA_CONTEXT_MODE==="minimal";
  const access=canStream?"wx+":"wx";
  const stdoutHandle=await fs.open(resultPaths.stdout,access,0o600).catch(beforeSpawn);
  const stderrHandle=await fs.open(resultPaths.stderr,access,0o600).catch(async error=>{await stdoutHandle.close();return beforeSpawn(error);});
  const child = launcher(command,options.source)(command.executable, [...command.args], {
    cwd: command.cwd,
    env: normalized.env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });

  const stdoutFile=canStream?new CaptureSink(stdoutHandle,process.stdout):stdoutHandle.createWriteStream();
  const stderrFile=canStream?new CaptureSink(stderrHandle,process.stderr):stderrHandle.createWriteStream();
  const writes=Promise.allSettled([finished(stdoutFile),finished(stderrFile)]);
  const stdoutRedactor = new StreamingRedactor();
  const stderrRedactor = new StreamingRedactor();

  // Drain the child on masking failure; neither the stream nor a storage fallback may receive its input.
  for(const [input,mask,sink] of [[child.stdout,stdoutRedactor,stdoutFile],[child.stderr,stderrRedactor,stderrFile]] as const){
    mask.once("error",()=>{input.unpipe(mask);input.resume();sink.destroy(new Error("Output redaction failed"));});
  }
  child.stdout.pipe(stdoutRedactor).pipe(stdoutFile);
  child.stderr.pipe(stderrRedactor).pipe(stderrFile);
  stdoutFile.once("error",()=>stdoutRedactor.resume());
  stderrFile.once("error",()=>stderrRedactor.resume());

  const stopTimer=processTimeout(child,options.timeoutMs,options.killGraceMs);

  let spawnError: Error | undefined;
  const completion = await new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("error", (error) => {
      spawnError = error;
      resolve({ exitCode: null, signal: null });
    });
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });

  recordTime("child.spawnToClose",performance.now()-startedMs);
  const {timedOut,treeKillFailed}=stopTimer();

  // If spawn failed there may be no data, but the streams still need to close cleanly.
  if (spawnError) {
    stderrRedactor.end(`${spawnError.name}: ${spawnError.message}\n`);
    stdoutRedactor.end();
  }
  const writtenStreams=await writes;
  if(canStream)await Promise.all([stdoutHandle.close(),stderrHandle.close()]);
  for(const written of writtenStreams)if(written.status==="rejected")throw written.reason;

  const execution: CommandExecution = {
    id: resultId,
    sessionId: options.sessionId,
    source: options.source ?? "internal",
    executable: command.executable,
    args: redactCommandArgs(command.args),
    cwd: command.cwd,
    exitCode: completion.exitCode,
    signal: completion.signal,
    durationMs: Math.round(performance.now() - startedMs),
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    stdoutPath: resultPaths.stdout,
    stderrPath: resultPaths.stderr,
    normalizedEnvironment: normalized.applied,
    securityClass,
    timedOut,treeKillFailed:treeKillFailed||undefined,
  };

  const streamed={stdout:stdoutFile instanceof CaptureSink&&stdoutFile.streamed,stderr:stderrFile instanceof CaptureSink&&stderrFile.streamed};
  if(streamed.stdout||streamed.stderr)throw new UnpublishedExecution(execution,"stream storage unavailable",streamed);
  try{
    await store.writeJson(resultPaths.metadata,execution);
  }catch(error){
    if(storageDenied(error))throw new UnpublishedExecution(execution,error);
    throw error;
  }
  // Best effort: the Git index fingerprint for reuse advice (never fails the run).
  const fingerprint=gitIndexFingerprint(execution.cwd);
  if(fingerprint)await store.writeJson(path.join(resultPaths.directory,"git-index.json"),fingerprint).catch(()=>undefined);
  // The command has run and its metadata is committed. Tidying the store is housekeeping from here
  // on: a failure is reported, never raised, so the caller cannot mistake it for unpublished
  // evidence and answer by running the command a second time.
  await store.pruneIfDueBestEffort();
  return execution;
}

/**
 * Runs an interactive or non-terminating command with inherited stdio.
 * No output reduction is attempted; only process metadata is returned.
 */
export async function runPassthroughCommand(command: ParsedCommand, options: RunOptions): Promise<CommandExecution> {
  const store = options.store ?? new ResultStore();
  let resultId = "";
  let resultPaths: Awaited<ReturnType<ResultStore["create"]>> | undefined;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    resultId = createShortId();
    try {
      resultPaths = await store.create(options.sessionId, resultId);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") beforeSpawn(error);
    }
  }
  if (!resultPaths) throw new Error("Unable to allocate a unique Mana result ID after 10 attempts.");
  const normalized = normalizeEnvironment(command);
  const startedAt = new Date();
  const startedMs = performance.now();

  const child = launcher(command,options.source)(command.executable, [...command.args], {
    cwd: command.cwd,
    env: normalized.env,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
  });

  const completion = await new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode, signal) => resolve({ exitCode, signal }));
  });

  await Promise.all([
    fs.writeFile(resultPaths.stdout, "", "utf8"),
    fs.writeFile(resultPaths.stderr, "", "utf8"),
  ]);

  const execution: CommandExecution = {
    id: resultId,
    sessionId: options.sessionId,
    source: options.source ?? "cli",
    executable: command.executable,
    args: redactCommandArgs(command.args),
    cwd: command.cwd,
    exitCode: completion.exitCode,
    signal: completion.signal,
    durationMs: Math.round(performance.now() - startedMs),
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    stdoutPath: resultPaths.stdout,
    stderrPath: resultPaths.stderr,
    normalizedEnvironment: normalized.applied,
    securityClass: classifyCommand(command),
    timedOut: false,
  };

  await store.writeJson(resultPaths.metadata, execution);
  return execution;
}

/** Reads both redacted result streams for reducer/CLI use. */
export async function readExecutionOutput(execution: CommandExecution): Promise<{ stdout: string; stderr: string }> {
  const [stdout, stderr] = await Promise.all([
    fs.readFile(execution.stdoutPath, "utf8"),
    fs.readFile(execution.stderrPath, "utf8"),
  ]);
  return { stdout, stderr };
}

/** Without a durable proof only the redacted original streams are deliverable. Never relaunch the child. */
export async function runInMemory(command:ParsedCommand,stdout=process.stdout as NodeJS.WritableStream,stderr=process.stderr as NodeJS.WritableStream,timeoutMs=30*60*1000){
  const child=launcher(command,"cli")(command.executable,[...command.args],{cwd:command.cwd,env:process.env,stdio:["inherit","pipe","pipe"],shell:false,windowsHide:true});
  const completion=new Promise<number>((resolve,reject)=>{child.once("error",reject);child.once("close",code=>resolve(code??1));});
  const policy=classifyCommand(command);
  const stopTimer=processTimeout(child,policy==="INTERACTIVE"||policy==="STREAMING"?undefined:timeoutMs);
  try{
    const [code]=await Promise.all([completion,pipeline(child.stdout!,new StreamingRedactor(),stdout,{end:false}),pipeline(child.stderr!,new StreamingRedactor(),stderr,{end:false})]);
    return code;
  }finally{stopTimer();}
}
