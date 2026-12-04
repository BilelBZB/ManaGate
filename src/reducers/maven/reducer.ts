import type {RenderWorker} from "../native-worker.js";
import type {CommandExecution,ManaResult,ResultStatus} from "../../domain/types.js";
import {countTokens} from "../../core/metrics/tokenizer.js";
import {readExecutionOutput} from "../../core/process/runner.js";
import {redactSensitiveText} from "../../core/redaction/value.js";
import {causeLines,collectReports,type reportFiles} from "./reports.js";

const framework=/^\s*at (?:org\.(?:springframework|junit|apache\.maven)\.|java\.|jdk\.|sun\.|org\.gradle\.)/;
function usefulStack(detail:string){
  const frames=detail.split(/\r?\n/).map(x=>x.trim()).filter(x=>/^at\s/.test(x));
  const project=frames.filter(s=>!framework.test(s));
  const selected=new Set([...causeLines(detail),...(project.length?project:frames).slice(0,6)]);
  const omitted=frames.filter(frame=>!selected.has(frame)).length;
  return omitted?[...selected,"stack_frames_omitted="+omitted]:[...selected];
}
function fallback(raw:string){
  const lines=raw.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g,"").split(/\r?\n/);
  const selected=new Set<string>(),critical=new Set<string>();
  for(let i=0;i<lines.length;i++){
    const line=lines[i]!;
    if(!/\b(?:ERROR|ERREUR|FATAL|FAILURE|ÉCHEC|ECHEC|SQLSTATE|Exception)\b|Exception:|Caused by:|Causé par\s*:|\.java:\[?\d+/i.test(line)||!line.trim())continue;
    critical.add(line);
    for(const s of lines.slice(i,i+3))if(s.trim())selected.add(s);
  }
  return [...(critical.size>40?["diagnostics_total="+critical.size]:[]),...selected];
}
/** Report process, explicit Maven build markers and fresh test evidence independently. */
export async function reduceMaven(execution:CommandExecution,before?:Awaited<ReturnType<typeof reportFiles>>,qualificationBinary?:string):Promise<ManaResult>{
  const native=qualificationBinary || (process.env.MANA_RENDERER??process.env.MANA_MAVEN_RENDERER)==="native";
  const worker=native && execution.captureOrigin!=="client" ? (await import("./native-collect.js")).openMavenWorker(execution.cwd,qualificationBinary) : undefined;
  try{return await reduceCapturedMaven(execution,before,qualificationBinary,worker);}
  finally{await worker?.stop();}
}

/** Render the one completed build using the same Rust process that collected its reports. */
async function reduceCapturedMaven(execution:CommandExecution,before:Awaited<ReturnType<typeof reportFiles>>|undefined,
  qualificationBinary:string|undefined,worker:RenderWorker|undefined):Promise<ManaResult>{
  const [evidence,{stdout,stderr}]=await Promise.all([collectReports(execution,before,qualificationBinary,worker),readExecutionOutput(execution)]);
  const raw=stdout+(stdout&&stderr&&!stdout.endsWith("\n")?"\n":"")+stderr;
  if(qualificationBinary || (process.env.MANA_RENDERER??process.env.MANA_MAVEN_RENDERER)==="native"){
    const {renderNative}=await import("./native.js");
    const native=await renderNative(execution,stdout,stderr,evidence,qualificationBinary,worker).catch(error=>{if(qualificationBinary)throw error;return null;});
    if(native){
      const text=redactSensitiveText(native.text);
      const rawTokenEstimate=native.rawTokens;
      const returnedTokenEstimate=text===native.text ? native.sentTokens : await countTokens(text);
      return {resultId:execution.id,sessionId:execution.sessionId,kind:"MAVEN",status:native.status,text,rawTokenEstimate,returnedTokenEstimate,
        integrity:{facts:native.facts,structured:evidence.index.length>0,uncertain:native.uncertain,indexHash:evidence.indexHash,reportHashes:evidence.index.map(r=>r.sha256??"")},lossy:true,retrievable:true};
    }
  }
  const {tests,failures,errors,skipped}=evidence.total;
  const incomplete=evidence.invalid+evidence.partial+evidence.unreadable>0;
  const buildFailure=/^\s*(?:\[(?:INFO|ERROR)\]\s*)?BUILD FAILURE\s*$/m.test(raw);
  const buildSuccess=/^\s*(?:\[INFO\]\s*)?BUILD SUCCESS\s*$/m.test(raw);
  const build=buildFailure?"FAIL":buildSuccess?"PASS":"UNVERIFIED";
  const interrupted=execution.timedOut||!!execution.signal||execution.exitCode===null;
  const testStatus=failures+errors?"FAIL":!evidence.valid?"UNVERIFIED":incomplete||interrupted?"PARTIAL":!tests?"EMPTY":skipped===tests?"SKIPPED":"PASS";
  const status:ResultStatus=interrupted?"UNKNOWN":execution.exitCode!==0||buildFailure||testStatus==="FAIL"?"FAIL":
    testStatus==="PASS"||build==="PASS"?"PASS":"UNKNOWN";
  const facts="process_exit="+(execution.exitCode??"unknown")+" build="+build+" test_status="+testStatus;
  const lines=["[MAVEN]",status,facts];
  if(execution.timedOut)lines.push("timed_out=true");
  if(evidence.stale)lines.push("reports_stale="+evidence.stale);
  if(evidence.partial)lines.push("suites_partial="+evidence.partial);
  if(incomplete)lines.push("reports_unusable="+evidence.invalid+" directories_unreadable="+evidence.unreadable);
  if(execution.signal)lines.push("signal="+execution.signal);
  if(execution.treeKillFailed)lines.push("process_tree_termination=unconfirmed");
  if(evidence.valid)lines.push("tests="+tests+" failed="+(failures+errors)+" skipped="+skipped);
  else lines.push("structured_reports=none_fresh");
  if(evidence.index.length)lines.push("reports="+evidence.index.length+"; mana result report "+execution.id);
  if(status!=="PASS"||!evidence.valid)lines.push(...fallback(raw));
  const warnings=new Map<string,number>();
  for(const line of raw.split(/\r?\n/).map(s=>s.trim())){
    if(/^\[(?:WARNING|WARN)\]/.test(line))warnings.set(line,(warnings.get(line)??0)+1);
  }
  const listed=new Map(lines.map((line,i)=>[line,i]));
  for(const [line,count] of warnings){
    const index=listed.get(line), label=count>1?line+" (x"+count+")":line;
    if(index===undefined)lines.push(label);
    else lines[index]=label;
  }
  for(const [i,c] of evidence.failed.entries()){
    const details=i<10?usefulStack(c.detail):causeLines(c.detail);
    lines.push(c.id,[c.type,c.message].filter(Boolean).join(": "),...details);
  }
  if(evidence.failed.length>10)lines.push("test_details_omitted="+(evidence.failed.length-10)+"; mana result report "+execution.id);
  if(failures+errors>evidence.failed.length)lines.push("failure_ids_unavailable="+(failures+errors-evidence.failed.length));
  lines.push("result="+execution.id);
  const text=redactSensitiveText(lines.filter(Boolean).join("\n"));
  const [rawTokenEstimate,returnedTokenEstimate]=await Promise.all([countTokens(raw),countTokens(text)]);
  return {resultId:execution.id,sessionId:execution.sessionId,kind:"MAVEN",status,text,rawTokenEstimate,returnedTokenEstimate,
    integrity:{facts,structured:evidence.index.length>0,uncertain:testStatus!=="PASS",indexHash:evidence.indexHash,reportHashes:evidence.index.map(r=>r.sha256??"")},lossy:true,retrievable:true};
}
