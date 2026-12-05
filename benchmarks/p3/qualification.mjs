/** Offline P3 decisions. BenchmarkGate and Pareto provenance is in research.lock.json. */
import {isDeepStrictEqual} from "node:util";

const commonFields=["client","clientVersion","model","effort","mission","fixture","commonConfig","product","verifier","pair","repetition"];
const count=value=>Number.isSafeInteger(value)&&value>=0;
const named=value=>typeof value==="string"&&value.trim().length>0;

/** Comparable identity excludes the arm, while requiring its own version to be known. */
export function pairKey(identity){
  if(!identity||!named(identity.treatmentVersion)||!commonFields.every(k=>k==="repetition"
    ?Number.isSafeInteger(identity[k])&&identity[k]>=1:named(identity[k])))return null;
  return JSON.stringify(commonFields.map(k=>identity[k]));
}

export function coherent(u){
  if(!u||![u.input,u.output,u.total].every(count)||u.input+u.output!==u.total)return false;
  if(u.cached!=null&&(!count(u.cached)||u.cached>u.input))return false;
  if(u.uncached!=null&&(!count(u.uncached)||u.uncached>u.input||u.cached==null||u.uncached+u.cached!==u.input))return false;
  return u.reasoning==null||count(u.reasoning)&&u.reasoning<=u.output;
}

/** Charge reservations independently of quality. Missing receipts or consumption stay visible. */
export function reconcile(records,launches=[]){
  const slots=new Map();
  for(const entry of launches){
    if(!entry.id||slots.has(entry.id))throw Error("Duplicate ledger slot");
    slots.set(entry.id,{id:entry.id,ledger:entry});
  }
  for(const r of records){
    if(r.kind!=="provider"||!r.id||slots.get(r.id)?.receipt)throw Error("Invalid provider receipt");
    const slot=slots.get(r.id)??{id:r.id};
    slot.receipt=r;slots.set(r.id,slot);
  }
  return [...slots.values()].map(({id,ledger,receipt:r})=>{
    const u=r?.metrics?.provider;
    const charged=count(ledger?.tokens)?ledger.tokens:count(u?.total)?u.total:null;
    const issue=!r?"receipt-missing":!ledger?"reservation-missing":ledger.state!=="finished"?"reservation-unsettled":
      ledger.arm!==r.arm||ledger.mission!==r.mission?"reservation-treatment-mismatch":
      count(ledger.tokens)&&count(u?.total)&&ledger.tokens!==u.total?"ledger-disagreement":null;
    const key=pairKey(r?.identity);
    let status="UNKNOWN";
    if(r?.access?.status==="INVALID_ACCESS")status="INVALID_ACCESS";
    else if(r?.timedOut===true)status="TIMEOUT";
    else if(issue||r?.verification?.environmentFailure)status="HARNESS_ERROR";
    else if(r?.complete===true&&r.access?.status==="OK"&&key&&coherent(u)&&
      isDeepStrictEqual(u.models,[r.identity.model])&&isDeepStrictEqual(u.efforts,[r.identity.effort])&&
      r.identity.mission===r.mission&&r.identity.fixture===r.revision&&r.identity.clientVersion===r.version&&
      r.result?.valid===true&&ledger?.valid===true&&typeof r.verification?.passed==="boolean"&&
      r.result.functionalSuccess===r.verification.passed)status=r.verification.passed?"OK":"FAIL";
    return {id,status,arm:r?.arm??ledger?.arm,charged,issue,key,adopted:r?.result?.observed??null,
      usage:u??null,latencyMs:r?.wallMs??null,verification:r?.verification??null,access:r?.access??null};
  });
}

const numeric=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
/** A missing evaluator, changed cohort or lost critical criterion vetoes promotion. */
export function benchmarkGate(stable,last,candidate){
  const all=[stable,last,candidate];
  if(all.some(s=>!s||!named(s.cohort)||!named(s.evaluator)||!numeric(s.score)||s.score>1||
    !s.critical||!Object.keys(s.critical).length||!Object.values(s.critical).every(v=>typeof v==="boolean")))
    return {accepted:false,reason:"missing-evaluation"};
  for(const baseline of [stable,last]){
    if(candidate.cohort!==baseline.cohort||candidate.evaluator!==baseline.evaluator)return {accepted:false,reason:"not-comparable"};
    if(Object.keys(baseline.critical).some(k=>!Object.hasOwn(candidate.critical,k)||baseline.critical[k]&&!candidate.critical[k]))
      return {accepted:false,reason:"critical-regression"};
    if(candidate.score<=baseline.score)return {accepted:false,reason:"no-improvement"};
  }
  return {accepted:true,reason:"improved"};
}

/** Only fully measured adequate candidates in the same pair can dominate each other. */
export function pareto(rows){
  const keys=["tokens","latencyMs","localCost","permanentTokens"];
  const eligible=rows.filter(r=>r.status==="OK"&&r.critical===true&&named(r.key)&&numeric(r.quality)&&r.quality<=1&&keys.every(k=>numeric(r[k])));
  return eligible.filter(r=>!eligible.some(s=>s.key===r.key&&s.quality>=r.quality&&keys.every(k=>s[k]<=r[k])&&
    (s.quality>r.quality||keys.some(k=>s[k]<r[k])))).map(r=>r.id);
}
