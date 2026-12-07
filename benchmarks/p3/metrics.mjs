import {usageFromRows} from "../../dist/core/metrics/transcript.js";
import path from "node:path";
import {displayedPowerShell} from "./access-command.mjs";
import {tokenize,explorationOf} from "../replay/exploration.mjs";

/** Count a direct RTK command or a literal invocation of the identified executable. */
function literalRtk(display){
  const cmd=(displayedPowerShell(display)??display).trim();
  const invocation=/^&\s+/.test(cmd);
  const source=invocation?cmd.replace(/^&\s+/,""):cmd;
  if(!invocation&&!/^rtk(?:\.exe|\.cmd)?\s/i.test(source))return false;
  const segments=tokenize(source,true),s=segments[0];
  if(segments.length!==1||s.uncertain||s.sep||!/^[a-z][a-z-]*$/i.test(s.args[1]??""))return false;
  const exe=s.args[0];
  if(/^rtk(?:\.exe|\.cmd)?$/i.test(exe))return true;
  const pinned=process.env.MANA_P3_RTK;
  return Boolean(invocation&&pinned&&path.win32.isAbsolute(exe)&&path.win32.isAbsolute(pinned)&&
    path.win32.relative(exe,pinned)===""&&/^rtk(?:\.exe|\.cmd)$/i.test(path.win32.basename(exe)));
}

/** Aggregate events from one fresh exec stream. Only tool invocation fields can establish adoption. */
export async function measure(rows,cwd,synthetic=false){
  const activity={shell:0,mcp:0,mana:0,rtk:0,graph:0,passages:0,skill:0,recallTargeted:0,recallFull:0,recallGrouped:0,resume:0,
    fileEdits:0,reads:0,windowed:0,repeatedReads:0,searches:0,unclassified:0,toolErrors:0,retries:0,
    repeatedCommands:0,manaSucceeded:0,rtkSucceeded:0,byTool:{}};
  const paths=new Set(),commands=new Map(),ids=new Set();
  for(const row of rows){
    if(row.type!=="item.completed")continue;
    const i=row.item??{};
    if(i.id){if(ids.has(i.id))return {activity,provider:null,syntheticUsage:null,reason:"duplicate-item"};ids.add(i.id);}
    if(i.type==="file_change"){activity.fileEdits++;continue;}
    if(i.type==="mcp_tool_call"){
      const failed=i.status==="failed"||i.result?.isError===true||i.error!=null;
      activity.mcp++;if(failed)activity.toolErrors++;
      if(i.server!=="mana")continue;
      const kind=i.arguments?.kind,tool=i.tool;
      if(!["mana_run","mana_lookup","mana_result_grep","mana_result_around","mana_state"].includes(tool)){activity.unclassified++;continue;}
      const counts=activity.byTool[tool]??={observed:0,succeeded:0};
      counts.observed++;activity.mana++;
      if(!failed&&i.status==="completed"){counts.succeeded++;activity.manaSucceeded++;}
      if(tool==="mana_lookup"&&kind==="graph")activity.graph++;
      if(tool==="mana_lookup"&&kind==="skill")activity.skill++;
      if(tool==="mana_lookup"&&(kind==="evidence"||String(i.arguments?.query).startsWith("select:")))activity.passages++;
      if(["mana_result_grep","mana_result_around"].includes(tool))activity.recallTargeted++;
      continue;
    }
    if(i.type!=="command_execution")continue;
    activity.shell++;if(i.exit_code)activity.toolErrors++;
    const cmd=i.command??"";
    if(commands.has(cmd))activity.repeatedCommands++;
    if(commands.get(cmd)==="failed")activity.retries++;
    commands.set(cmd,i.exit_code==null?"unknown":i.exit_code===0?"ok":"failed");
    const e=explorationOf({shell:true,cmd,cwd});
    if(e?.type==="read"){activity.reads++;if(e.range)activity.windowed++;
      if(e.target&&paths.has(e.target))activity.repeatedReads++;if(e.target)paths.add(e.target);}
    if(e?.type==="search")activity.searches++;
    // A shell wrapper containing dynamic or compound code is deliberately unattributed.
    const normalized=cmd.replace(/^(?:"[^"]*(?:powershell|pwsh)(?:\.exe)?"|\S*(?:powershell|pwsh)(?:\.exe)?)\s+(?:-NoProfile\s+)?-Command\s+"([^"]+)"$/i,"$1").trim();
    if(literalRtk(cmd)){
      activity.rtk++;if(i.exit_code===0)activity.rtkSucceeded++;
      continue;
    }
    if(/[;&|$\r\n]/.test(normalized)){activity.unclassified++;continue;}
    const match=normalized.match(/^(mana)(?:\.exe|\.cmd)?\s+([a-z-]+)\b(.*)$/i);
    if(!match){if(!e)activity.unclassified++;continue;}
    const name=match[1].toLowerCase(),op=match[2].toLowerCase(),rest=match[3];activity[name]++;
    if(i.exit_code===0)activity[name+"Succeeded"]++;
    if(name!=="mana")continue;
    if(op==="graph")activity.graph++;
    if(op==="skill"||op==="skills")activity.skill++;
    if(op==="resume"||op==="bridge")activity.resume++;
    if(op==="recall"||op==="result"&&/^\s+show\b/.test(rest)){
      if(/(?:^|\s)--ranges(?:\s|$)/.test(rest))activity.recallGrouped++;
      else if(/--(?:lines|around|grep|preview)\b/.test(rest)||/^\s+\S+\s+(stdout|stderr)\b/.test(rest))activity.recallTargeted++;
      else activity.recallFull++;
    }
  }
  let u;try{u=await usageFromRows(rows);}catch(e){return {activity,provider:null,syntheticUsage:null,reason:/no cumulative/.test(e.message)?"missing-counters":"inconsistent-counters"};}
  const usage={input:u.input,cached:u.cached,uncached:u.uncached,output:u.output,reasoning:u.reasoning,total:u.providerTotal,
    turns:u.turns,requests:u.usageEvents.length&&u.usageEvents.every(e=>e.singleRequest)?u.usageEvents.length:null,
    compactions:u.compactionMarkers,models:u.models,efforts:u.efforts,localOutputTokens:u.execCoverage?.localOutputTokens??null};
  return {activity,provider:synthetic?null:usage,syntheticUsage:synthetic?usage:null,reason:null};
}

/** Treat a valid agent's refusal to use an available treatment as data. */
export function verdict(arm,{metrics,verification,available,activated,interrupted=false,denied=false,cacheIntact=true}){
  const reason=!available?"dependency-unavailable":!activated?"activation-failed":!cacheIntact?"cache-changed":interrupted?"interrupted":denied?"permission-denied":metrics.reason??verification.environmentFailure??null;
  return {available,activated,observed:arm==="N"?null:metrics.activity[arm==="R"?"rtk":"mana"]>0,
    functionalSuccess:verification.passed??null,valid:!reason,reason,verification};
}
