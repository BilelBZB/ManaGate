import {explorationOf,explorationTotals} from "./exploration.mjs";
import {hash} from "./transcript.mjs";
import {commandRoute,executableName} from "../../dist/core/execution/registry.js";
import {shellCategory} from "../../dist/core/metrics/exec-usage.js";
import {countTokens} from "../../dist/core/metrics/tokenizer.js";
import {isCriticalLine} from "../../dist/core/context/signals.js";

const words=s=>s.match(/"(?:[^"]*)"|'(?:[^']*)'|[^\s]+/g)?.map(v=>v.replace(/^(["'])(.*)\1$/,"$2"))??[];
function details(e){
  let argv=Array.isArray(e.cmd)?e.cmd:null,cmd=argv?argv.join(" "):e.cmd||"";
  if(argv && /^(powershell|pwsh|bash|sh)$/.test(executableName(argv[0]??"")) && ["-c","-lc","-command"].includes(argv.at(-2)?.toLowerCase())){cmd=argv.at(-1);argv=null;}
  const compound=!argv && /[;|&\n`$()<>]/.test(cmd);
  const a=argv??words(cmd),exe=executableName(a[0]??""),args=a.slice(1);
  const category=shellCategory(cmd),direct=e.shell&&!compound;
  const match=explorationOf(e),explore=match?.certainty==="certain"?match.type:null;
  const target=match?.target;
  const route=direct&&exe?commandRoute({executable:exe,args,cwd:""}):null;
  const family=!e.shell?"other-tool":/\b(?:mvnw?|mvnd)(?:\.cmd)?\b/i.test(cmd)?"maven":/\b(?:psql|liquibase)\b/i.test(cmd)?"postgresql-liquibase":
    /\b(?:ng|angular)\b/i.test(cmd)?"angular":/\b(?:spring|javac?|gradlew?)\b|\.java\b/i.test(cmd)?"java-spring":explore||["read","search"].includes(category)?"exploration":
    exe==="git"||category==="git"?"git":compound?"compound":"other-shell";
  return {exe:direct?exe:"opaque-shell",args:direct?args:[hash(cmd)],family,explore,target,route,
    eligible:e.bound!==false && !!(e.shell&&e.cmd?.length&&typeof e.body==="string"&&!e.partial)};
}

/** Historical facts guide targeted recalls. The separate positional sample never uses the critical classifier. */
export function factsOf(text){
  const lines=text.split(/\r?\n/),facts=new Map(),critical=new Set(),nonempty=[];
  for(const [i,l] of lines.entries())if(l.trim()){nonempty.push(i);if(isCriticalLine(l)){critical.add(l);facts.set(l,i);}}
  for(const i of [nonempty[0],nonempty[Math.floor(nonempty.length/2)],nonempty.at(-1)])if(i!==undefined)facts.set(lines[i],i);
  const neutral=new Set();
  const samples=Math.min(10,nonempty.length);
  for(let i=0;i<samples;i++)neutral.add(lines[nonempty[Math.round(i*(nonempty.length-1)/Math.max(1,samples-1))]]);
  // Historical middle can fall between two deciles. Include it independently of the critical rule.
  if(nonempty.length)neutral.add(lines[nonempty[Math.floor(nonempty.length/2)]]);
  return {facts,critical,neutral};
}

/** Map the physical observation's historical oracle to its independent evidence streams. */
export function bindTargetFacts(parts,facts){
  let first=0;
  const locations=[...facts].sort((a,b)=>a[1]-b[1]);
  let cursor=0;
  for(const part of parts){
    const end=first+part.body.split(/\r?\n/).length;
    part.targetFacts=new Map();
    while(cursor<locations.length&&locations[cursor][1]<end){
      const [line,index]=locations[cursor++];part.targetFacts.set(line,index-first);
    }
    first=end;
  }
  if(cursor!==locations.length)throw Error("Oracle outside bound evidence streams");
}

export const observationText=e=>e.parts&&e.eligible?e.parts.map(p=>p.body).join("\n"):e.body??e.wire;

/** Future recorded requests in this compaction generation. Prorated cache shares are estimates. */
export async function prepare(s){
  const obs=s.events.filter(e=>e.type==="observation"),compactions=s.events.filter(e=>e.type==="compaction").map(e=>e.at);
  const requests=s.requests.length?s.requests:s.events.filter(e=>e.type==="turn");
  const totals={families:{},routes:{},tools:{},categories:{},toolTypes:{},eligibility:{},access:{},cross:{},split:0,splitUnits:0,compound:0,compoundTokens:0,truncated:0,truncatedTokens:0,continuations:0,boundContinuations:0,repeatReadTokens:0,explorationTokens:0,eligible:0,shellCalls:0,
    textTokens:0,bodyTokens:0,critical:0,observations:obs.length,partial:s.counts.partial,multimedia:s.counts.multimedia};
  for(const e of obs){
    Object.assign(e,details(e));
    if(e.parts){
      e.eligible=e.bound&&!e.partial;e.family="compound";
      if(e.eligible){totals.split++;totals.splitUnits+=e.parts.length;}
      for(const p of e.parts){
        Object.assign(p,details(p),factsOf(p.body));p.sourceTokens=await countTokens(p.body);p.at=e.at;p.time=e.time;
      }
    }
    const text=observationText(e);e.rawTokens=await countTokens(e.wire);e.sourceTokens=await countTokens(text);
    const bound=compactions.find(i=>i>e.at)??Infinity;
    e.exposure={turns:0,cached:0,unknown:0};
    for(const r of requests)if(r.at>e.at&&r.at<bound){
      e.exposure.turns++;if(r.input>0&&Number.isInteger(r.cached)&&r.cached>=0&&r.cached<=r.input)e.exposure.cached+=r.cached/r.input;
      else e.exposure.unknown++;
    }

    Object.assign(e,factsOf(text));
    if(e.eligible&&e.parts)bindTargetFacts(e.parts,e.facts);
    totals.textTokens+=e.rawTokens;totals.bodyTokens+=e.sourceTokens;totals.critical+=e.critical.size;
    totals.eligible+=Number(e.eligible);totals.shellCalls+=Number(e.shell&&!!e.cmd?.length);

    const mode=!e.eligible?"unbound-or-incomplete":e.route?.mode??"generic";
    totals.routes[mode]=(totals.routes[mode]??0)+1;
    const bucket=totals.families[e.family]??={observations:0,tokens:0,eligible:0,exposureTokens:0,repeatReadTokens:0};
    bucket.observations++;bucket.tokens+=e.rawTokens;bucket.exposureTokens+=e.rawTokens*e.exposure.turns;bucket.eligible+=Number(e.eligible);
    const reason=e.multimedia?"multimedia":e.truncated?"truncated":e.pending?"pending-cell":e.partial?"incomplete":e.eligible?"comparable":
      e.codeMode&&e.staticCalls?(e.plan?.length?(e.plan.length>1?"ambiguous-multi-output":"unsupported-output-format"):"unproven-execution"):
      e.category==="unknown"?"unassociated":e.shell?"unsupported-format":"non-shell";
    const access=e.multimedia?"unavailable":e.category==="mcp-mana"?"mana-mcp":
      e.eligible?"bound-shell":e.category==="shell-direct"||e.staticCalls?"potential-shell":
      ["read-tool","search-tool"].includes(e.category)?"supplement-only":"unavailable";
    if(e.continuation){totals.continuations++;totals.boundContinuations+=Number(e.eligible);}
    if(e.truncated){totals.truncated++;totals.truncatedTokens+=e.rawTokens;}
    if(e.family==="compound"||e.exe==="opaque-shell"&&e.shell||e.category==="cell-multi-shell"){totals.compound++;totals.compoundTokens+=e.rawTokens;}
    const tool=e.tool??"unknown",cat=e.category??"unknown";
    for(const [table,key] of [[totals.tools,tool],[totals.categories,cat],[totals.toolTypes,e.toolType??"unknown"],[totals.eligibility,reason],
      [totals.access,access],[totals.cross,[tool,cat,e.family,access,reason].join("|")]]){
      const b=table[key]??={observations:0,tokens:0,bodyTokens:0,eligible:0};b.observations++;b.tokens+=e.rawTokens;b.bodyTokens+=e.sourceTokens;b.eligible+=Number(e.eligible);
    }
  }
  const exploration=explorationTotals(s);totals.repeatReadTokens=exploration.repeatedTokens;totals.explorationTokens=exploration.tokens;
  return {...totals,exploration,requests:requests.length,compactions:compactions.length,requestBasis:s.requests.length?"usage-boundaries":"observed-turns"};
}
export function armTotals(){return {observations:0,bodyTokens:0,envelopeTokens:0,delivered:0,recallRequest:0,recallResponse:0,recalls:0,
  attributed:0,unattributed:0,ledgerPayload:0,criticalPresent:0,criticalTotal:0,criticalAfter:0,factsVisible:0,neutralVisible:0,neutralAfter:0,neutralTotal:0,missingReasons:{},factsAfterRecall:0,factsTotal:0,cumulative:0,
  estimatedCached:0,unknownCache:0,instructions:0,schemas:0,decisions:{},explorations:0,estimatedNet:0,byFamily:{}};}
export function charge(t,n,exposure){
  t.cumulative+=n*exposure.turns;t.estimatedCached+=n*exposure.cached;t.unknownCache+=n*exposure.unknown;
}

/** Score the recorded source against delivery and actual retrieval responses separately. */
export function scoreFacts(t,e,text,extra=[]){
  const visible=line=>text.includes(line),after=line=>visible(line)||extra.some(x=>x.includes(line));
  const count=(set,fn)=>[...set].filter(fn).length;
  t.criticalTotal+=e.critical.size;t.criticalPresent+=count(e.critical,visible);t.criticalAfter+=count(e.critical,after);
  t.factsTotal+=e.facts.size;t.factsVisible+=count(e.facts.keys(),visible);t.factsAfterRecall+=count(e.facts.keys(),after);
  t.neutralTotal+=e.neutral.size;t.neutralVisible+=count(e.neutral,visible);t.neutralAfter+=count(e.neutral,after);
}
