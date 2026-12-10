import {compactPsql} from "./psql.js";
import {foldTreeListing} from "./git-tree.js";
import {compactGitStatus} from "./git-status.js";
import {commandRoute,type Route} from "../core/execution/registry.js";
import {gitExploration} from "./git-explore.js";
import {groupMatches,groupPaths} from "./exploration.js";
import { filterStreams } from "./filter-pipeline.js";
import { stripVTControlCharacters } from "node:util";
import type { CommandExecution, ManaResult, ParsedCommand } from "../domain/types.js";
import { countTokens } from "../core/metrics/tokenizer.js";
import { readExecutionOutput } from "../core/process/runner.js";

export function developerTool(command:ParsedCommand):string|undefined {
  const route=commandRoute(command);return route.recognized?route.family:undefined;
}

// RTK src/cmds/js/tsc_cmd.rs: default, --pretty and fileless diagnostics.
const compilerFormats = [
  /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$/i,
  /^(.+?):(\d+):(\d+)\s+-\s+(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$/i,
];

/** Keep exact diagnostic IDs, compiler locations and redacted RAW line references. */
export function compilerDiagnostics(raw: string, stream: "stdout" | "stderr") {
  type Diagnostic = NonNullable<ManaResult["diagnostics"]>[number];
  return stripVTControlCharacters(raw).split(/\r?\n/).flatMap<Diagnostic>((line, index) => {
    for (const format of compilerFormats) {
      const m = format.exec(line);
      if (m) return [{file: m[1], line: Number(m[2]), column: Number(m[3]), id: m[5]!, stream, rawLine: index + 1}];
    }
    const global = /^(error|warning)\s+((?:TS|NG)\d+):\s+(.+)$/i.exec(line);
    return global ? [{file: undefined, line: undefined, column: undefined, id: global[2]!, stream, rawLine: index + 1}] : [];
  });
}

/** Parse git status --porcelain=v1 -z. Rename/copy records have a second raw pathname. */
export function porcelainEntries(raw: string) {
  const entries: {xy: string; path: string; original?: string}[] = [];
  if (!raw) return entries;
  const parts = raw.split("\0");
  if (parts.pop() !== "") return undefined;
  for (let i = 0; i < parts.length; i++) {
    const record = parts[i]!;
    if (!/^[ MADRCUT?!]{2} [\s\S]+$/.test(record)) return undefined;
    const xy = record.slice(0, 2);
    const original = /[RC]/.test(xy) ? parts[++i] : undefined;
    if (/[RC]/.test(xy) && !original) return undefined;
    entries.push({xy, path: record.slice(3), original});
  }
  return entries;
}

function compactRuns(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const compact: string[] = [];
  for (let start = 0; start < lines.length;) {
    let end = start + 1;
    while (end < lines.length && lines[end] === lines[start]) end++;
    compact.push(end === start + 1 ? lines[start]! : lines[start] + " [repeated " + (end - start) + " times]");
    start = end;
  }
  return compact.join("\n");
}

/** Fold adjacent identical output only when the encoded observation becomes smaller. */
export async function reduceDeveloperTool(execution: CommandExecution, kind: string, route:Route=commandRoute(execution),qualificationBinary?:string): Promise<ManaResult> {
  const {stdout, stderr} = await readExecutionOutput(execution);
  const status = execution.timedOut || execution.exitCode === null ? "UNKNOWN" : execution.exitCode ? "FAIL" : "PASS";
  if((qualificationBinary||process.env.MANA_RENDERER==="native") && !route.profile && ["NPM","ANGULAR","TYPESCRIPT","POSTGRESQL"].includes(kind)){
    const {renderObservation}=await import("./native-render.js");
    const table=!execution.args.some(arg=>/^--(?:csv|html|no-align|tuples-only|field-separator|pset)|^-[a-zA-Z]*[AHtFPRz0]/.test(arg));
    const input=JSON.stringify({kind,id:execution.id,stdout,stderr,exit:execution.exitCode,timedOut:execution.timedOut,table});
    const r=await renderObservation("dev-render",input,qualificationBinary,execution.source==="mcp").catch(error=>{if(qualificationBinary)throw error;return null;});
    if(r && r.status===status && typeof r.text==="string" && r.text.endsWith("result="+execution.id) && Number.isSafeInteger(r.rawTokens) && Number.isSafeInteger(r.sentTokens))return {kind,status,sessionId:execution.sessionId,resultId:execution.id,text:r.text,rawTokenEstimate:r.rawTokens,returnedTokenEstimate:r.sentTokens,lossy:r.lossy,retrievable:true,diagnostics:r.diagnostics,parseStatus:r.parseStatus};
    if(qualificationBinary)throw Error("Invalid native developer observation");
  }
  const compiler = kind === "TYPESCRIPT" || kind === "ANGULAR";
  const diagnostics = compiler ? [...compilerDiagnostics(stdout, "stdout"), ...compilerDiagnostics(stderr, "stderr")] : undefined;
  const porcelain = kind === "GIT" && execution.args[0] === "status" && execution.args.includes("-z")
    && !execution.args.some(arg => arg.startsWith("--porcelain=v2"));
  const entries = porcelain ? porcelainEntries(stdout) : undefined;
  const framed = (out: string, err: string) => [
    // PASS means exit code 0 without timeout, so both fields would only repeat it.
    "[" + kind + "] process_status=" + status + (status === "PASS" ? "" : " exit_code=" + (execution.exitCode ?? "unknown") + " timed_out=" + execution.timedOut),
    out, err && "stderr:\n" + err, "result=" + execution.id,
  ].filter(Boolean).join("\n");
  const printable = porcelain ? JSON.stringify(stdout) : stdout;
  const full = framed(printable, stderr);
  const profile=route.profile;
  const gitStatus=kind==="GIT" && route.args[0]==="status" && status==="PASS" ? compactGitStatus(stdout) : undefined;
  const tree=kind==="GIT" && route.args[0]==="ls-tree" && status==="PASS" && !stderr ? foldTreeListing(route.args.slice(1),stdout):undefined;
  const psql=kind==="POSTGRESQL" && status==="PASS" && !stderr && !execution.args.some(arg=>/^--(?:csv|html|no-align|tuples-only|field-separator|pset)|^-[a-zA-Z]*[AHtFPRz0]/.test(arg))?compactPsql(stdout):undefined;
  const streams=profile?filterStreams(printable,stderr,profile,status==="PASS"):{stdout:printable,stderr};
  const extra=status==="PASS"&&route.mode==="specialized"?(kind==="GIT"?gitExploration(route.args[0]??"",stdout):route.reason==="matches"?groupMatches(stdout):["paths","find-listing","ls-format"].includes(route.reason)?groupPaths(stdout):undefined):undefined;
  const filtered = psql ?? tree ?? gitStatus ?? extra ?? streams.stdout;
  const compact = framed(entries ? entries.map(e => JSON.stringify(e)).join("\n") : profile && status!=="PASS" ? printable : compactRuns(filtered), streams.stderr);
  const fullCost=countTokens(full);
  const [fullTokens, compactTokens, rawTokenEstimate] = await Promise.all([fullCost, full===compact?fullCost:countTokens(compact), countTokens(stdout + (stdout && stderr && !stdout.endsWith("\n") ? "\n" : "") + stderr)]);
  const useCompact = compactTokens < fullTokens;
  return {kind, status, resultId: execution.id, sessionId: execution.sessionId, text: useCompact ? compact : full,
    rawTokenEstimate, returnedTokenEstimate: useCompact ? compactTokens : fullTokens, lossy: useCompact, retrievable: true,
    diagnostics, parseStatus: entries || diagnostics?.length ? "parsed" : "raw", gitEntries: entries };
}
