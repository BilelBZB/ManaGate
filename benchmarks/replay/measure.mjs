import path from "node:path";
import {hash} from "./transcript.mjs";
import {commandRoute,executableName} from "../../dist/core/execution/registry.js";
import {shellCategory} from "../../dist/core/metrics/exec-usage.js";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {isCriticalLine} from "../../dist/core/context/signals.js";

const reads=new Set(["cat","type","get-content","gc","read_file","read"]),searches=new Set(["rg","grep","find","ls","get-childitem","select-string"]);
const words=s=>s.match(/"(?:[^"]*)"|'(?:[^']*)'|[^\s]+/g)?.map(v=>v.replace(/^(["'])(.*)\1$/,"$2"))??[];
/** Resolve literal path identity lexically only. Trace operands can never become filesystem accesses. */
function pathKey(s,cwd){
  const os=/^[a-z]:|\\/i.test(cwd+s)?path.win32:path.posix;
  const normalized=os.resolve(cwd||os.sep,s);
  return hash(os===path.win32?normalized.toLowerCase():normalized);
}
function details(e){
  let argv=Array.isArray(e.cmd)?e.cmd:null,cmd=argv?argv.join(" "):e.cmd||"";
  if(argv && /^(powershell|pwsh|bash|sh)$/.test(executableName(argv[0]??"")) && ["-c","-lc","-command"].includes(argv.at(-2)?.toLowerCase())){cmd=argv.at(-1);argv=null;}
  const compound=!argv && /[;|&\n`$()<>]/.test(cmd);
  const a=argv??words(cmd),exe=executableName(a[0]??""),args=a.slice(1);
  const category=shellCategory(cmd),direct=e.shell&&!compound;
  const explore=direct&&(reads.has(exe)?"read":searches.has(exe)?"search":null);
  const operands=args.filter(v=>!v.startsWith("-")&&v!==""),target=explore==="read"&&operands.length===1?pathKey(operands[0],e.cwd):null;
  const route=direct&&exe?commandRoute({executable:exe,args,cwd:""}):null;
  const family=!e.shell?"other-tool":/\b(?:mvnw?|mvnd)(?:\.cmd)?\b/i.test(cmd)?"maven":/\b(?:psql|liquibase)\b/i.test(cmd)?"postgresql-liquibase":
    /\b(?:ng|angular)\b/i.test(cmd)?"angular":/\b(?:spring|javac?|gradlew?)\b|\.java\b/i.test(cmd)?"java-spring":explore||["read","search"].includes(category)?"exploration":
    exe==="git"||category==="git"?"git":compound?"compound":"other-shell";
  return {exe:direct?exe:"opaque-shell",args:direct?args:[hash(cmd)],family,explore,target,route,
    eligible:!!(e.shell&&e.cmd?.length&&typeof e.body==="string"&&!e.partial)};
}

/** Independent source facts: every unique critical line, plus first/middle/last nonblank line for targeted retrieval. */
export function factsOf(text){
  const lines=text.split(/\r?\n/),facts=new Map(),critical=new Set(),nonempty=[];
  for(const [i,l] of lines.entries())if(l.trim()){nonempty.push(i);if(isCriticalLine(l)){critical.add(l);facts.set(l,i);}}
  for(const i of [nonempty[0],nonempty[Math.floor(nonempty.length/2)],nonempty.at(-1)])if(i!==undefined)facts.set(lines[i],i);
  return {facts,critical};
}

/** Future recorded requests in this compaction generation. Prorated cache shares are estimates. */
export async function prepare(s){
  const obs=s.events.filter(e=>e.type==="observation"),compactions=s.events.filter(e=>e.type==="compaction").map(e=>e.at);
  const requests=s.requests.length?s.requests:s.events.filter(e=>e.type==="turn");
  const seen=new Set(),totals={families:{},routes:{},repeatReadTokens:0,explorationTokens:0,eligible:0,shellCalls:0,
    textTokens:0,bodyTokens:0,critical:0,observations:obs.length,partial:s.counts.partial,multimedia:s.counts.multimedia};
  for(const e of obs){
    Object.assign(e,details(e));
    const text=e.body??e.wire;e.rawTokens=await countTokens(e.wire);e.sourceTokens=await countTokens(text);
    const bound=compactions.find(i=>i>e.at)??Infinity;
    e.exposure={turns:0,cached:0,unknown:0};
    for(const r of requests)if(r.at>e.at&&r.at<bound){
      e.exposure.turns++;if(r.input>0&&Number.isInteger(r.cached)&&r.cached>=0&&r.cached<=r.input)e.exposure.cached+=r.cached/r.input;
      else e.exposure.unknown++;
    }
    const reread=e.target&&seen.has(e.target);if(e.target)seen.add(e.target);
    Object.assign(e,factsOf(text));
    totals.textTokens+=e.rawTokens;totals.bodyTokens+=e.sourceTokens;totals.critical+=e.critical.size;
    totals.eligible+=Number(e.eligible);totals.shellCalls+=Number(e.shell&&!!e.cmd?.length);
    if(e.explore)totals.explorationTokens+=e.sourceTokens;if(reread)totals.repeatReadTokens+=e.sourceTokens;
    const mode=!e.eligible?"unbound-or-incomplete":e.route?.mode??"generic";
    totals.routes[mode]=(totals.routes[mode]??0)+1;
    const bucket=totals.families[e.family]??={observations:0,tokens:0,eligible:0,exposureTokens:0,repeatReadTokens:0};
    bucket.observations++;bucket.tokens+=e.rawTokens;bucket.exposureTokens+=e.rawTokens*e.exposure.turns;bucket.eligible+=Number(e.eligible);
    if(reread)bucket.repeatReadTokens+=e.sourceTokens;
  }
  return {...totals,requests:requests.length,compactions:compactions.length,requestBasis:s.requests.length?"usage-boundaries":"observed-turns"};
}
export function armTotals(){return {observations:0,bodyTokens:0,envelopeTokens:0,delivered:0,recallRequest:0,recallResponse:0,recalls:0,
  attributed:0,unattributed:0,ledgerPayload:0,criticalPresent:0,criticalTotal:0,factsAfterRecall:0,factsTotal:0,cumulative:0,
  estimatedCached:0,unknownCache:0,instructions:0,schemas:0,decisions:{},explorations:0,estimatedNet:0,byFamily:{}};}
export function charge(t,n,exposure){
  t.cumulative+=n*exposure.turns;t.estimatedCached+=n*exposure.cached;t.unknownCache+=n*exposure.unknown;
}
