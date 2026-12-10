import { createHash } from "node:crypto";
import { promises as fs, statSync } from "node:fs";
import path from "node:path";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { countTokens } from "../metrics/tokenizer.js";
import type { ResultStore } from "../storage/store.js";
import { evidenceHash } from "./raw-delta.js";
import { excerpt } from "./excerpt.js";
import { tableCandidates } from "./codec.js";
import { noveltyPreview } from "./novelty.js";
import { scanSignals } from "./signals.js";
import { searchInventory } from "./search-inventory.js";

/**
 * Displayed digest of the raw evidence: the first 16 hex characters of its SHA-256, for the reader
 * only. The full digest stays in the anchor, the metadata and every integrity check; this prefix
 * is never an identifier, a cache key or a proof (`result=<id>` names the result).
 */
export function shortSha(full: string): string {
  return full.slice(0, 16);
}
import {foldDeliveredSpans, type SpanContract} from "./span-contract.js";

import {preservesIntegrity} from "../coverage/integrity.js";
import {neededSupplement} from "./diagnostic-policy.js";
import {engineScope,expectedCost,decisionFor,type Decision} from "./engine-cost.js";
import {timed,recordTime} from "../metrics/profile.js";
import {packObservations} from "./pack.js";
import {randomUUID} from "node:crypto";
const processConsumer=randomUUID();
const sha = (str: string) => createHash("sha256").update(str).digest("hex");
/** Knowledge of a delivered observation is private to the client conversation. */
export const consumerKey=(id?:string)=>sha(id ?? process.env.MANA_CONTEXT_ID ?? process.env.CODEX_THREAD_ID ?? process.env.CLAUDE_CODE_SESSION_ID ?? processConsumer);
export interface Anchor {
  id: string;
  scope: string;
  raw: string;
  semantic: string;
  at: number;
  consumer?:string;
  generation?:number;
  presented?:boolean;
  /** How this observation reached the model. Only `full` puts its complete text in the context,
   * which is what makes it a sound target for a cross-turn span pointer. Absent on older state. */
  mode?:DeliveryMode;
  /**
   * Digest of the text actually delivered, so a pointer can be checked before it is issued.
   *
   * A pointer is a claim about what the model has already seen. If the stored copy no longer
   * hashes to this, the claim cannot be verified and the observation is delivered in full.
   * Absent on state written before this field existed, which is also treated as unverifiable.
   */
  textSha?:string;
  /** Digest verified on a complete canonical recall by this consumer in this generation. */
  recalledSha?:string;
}
export type DeliveryMode =
  | "full"
  | "reference"
  | "delta"
  | "spans"
  | "unchanged"
  | "table" | "raw" | "diagnostics" | "pack";
export interface DeliveryInfo {
  span?: SpanContract;
  engine?: Decision;
  mode: DeliveryMode;
  rawSha256: string;
  /** Digest of canonical text retained under this result handle. */
  canonicalSha256?:string;
  base?: string;
  budget: number;
  tokens: number;
  headerTokens: number;
  representationPreserved?:boolean;
  fullTokens: number;
}

/** A span pointer must save at least this share of the delivered tokens to be worth resolving. */
const SPAN_DEDUP_MIN_GAIN = 0.15;
/** Compute identity before taking the ledger lock. Volatile result handles do not form part of the content hash. */
export async function makeAnchor(
  result: ManaResult,
  execution: CommandExecution,
) {
  const semanticText = result.text.replace(
    new RegExp("(^|\\n)result=" + result.resultId + "(?=\\n|$)", "g"),
    "$1result=<handle>",
  );
  return {
    id: result.resultId,
    consumer:consumerKey(execution.consumerId),
    scope: sha(
      JSON.stringify([
        execution.cwd,
        execution.source,
        execution.executable,
        execution.args,
      ]),
    ),
    raw: await evidenceHash({
      stdout: execution.stdoutPath,
      stderr: execution.stderrPath,
    }),
    semantic: sha(
      JSON.stringify([
        result.kind,
        result.status,
        execution.captureOrigin,
        execution.exitCode,
        execution.signal,
        execution.timedOut,
        semanticText,result.integrity?.reportHashes,
      ]),
    ),
    at: Date.now(),
  };
}

/** Choose the cheapest truthful presentation, keeping the complete redacted streams under the current handle. */
export async function chooseDelivery(
  result: ManaResult,
  execution: CommandExecution,
  anchor: Anchor,
  history: Anchor[],
  goal: string,
  store: ResultStore,
) {
  let text = result.text,
    mode: DeliveryMode = "full",
    base: string | undefined;
  const fullTokens = result.returnedTokenEstimate;
  let rawStreams:{stdout:string;stderr:string}|undefined;
  let cost = fullTokens;
  const requested = Number(process.env.MANA_CONTEXT_BUDGET ?? 768);
  if (!Number.isInteger(requested) || requested < 64 || requested > 65536)
    throw new Error("MANA_CONTEXT_BUDGET must be 64..65536");
  history=history.filter(old=>old.presented!==false && old.consumer===anchor.consumer && old.generation===anchor.generation && anchor.at-old.at<30*60*1000);
  const prior = history.find((old) => old.scope === anchor.scope);
  // A new task, relevant result or resumed session receives more initial context than a rapid repeat.
  const relevant = goal
    .toLowerCase()
    .split(/\s+/)
    .some((t) => t.length >= 4 && text.toLowerCase().includes(t));
  const recent = prior && anchor.at - prior.at < 30 * 60 * 1000;
  const budget = Math.max(
    64,
    Math.floor(requested * (relevant ? 1 : recent ? 0.65 : 0.85)),
  );
  const lead =
    result.kind +
    " " +
    result.status +
    " exit=" +
    (execution.exitCode ?? "unknown") +
    " result=" +
    anchor.id;
  const minimal=process.env.MANA_CONTEXT_MODE==="minimal";
  if(minimal || (result.kind==="GIT" && execution.args[0]==="status" && result.rawTokenEstimate<=fullTokens)){
    const {minimalDelivery}=await import("./minimal.js");
    const streams=await minimalDelivery(result,execution);
    if(streams)return {text:streams.stdout+(streams.stdout&&streams.stderr&&!streams.stdout.endsWith("\n")?"\n":"")+streams.stderr,mode:"raw" as DeliveryMode,base,budget,fullTokens,cost:result.rawTokenEstimate,rawStreams:streams};
  }
  let span:SpanContract|undefined, canonical:string|undefined;
  const scope=await engineScope(store,result,execution);
  let score=expectedCost(scope,mode,cost,0);
  const offer = async (
    candidate: string,
    kind: DeliveryMode,
    baseId?: string,
    recalled = false,
  ) => {
    if(!preservesIntegrity(result,candidate))return;
    const tokens = await timed("candidate."+kind,()=>countTokens(candidate));
    const retrievalPenalty=kind==="reference" || kind==="pack" ? Math.min(fullTokens,256)*(relevant?0.65:0.20) : kind==="spans"?8:0;
    const predicted=expectedCost(scope,kind,tokens,retrievalPenalty,recalled);
    if (predicted < score) {
      score=predicted;
      text = candidate;
      cost = tokens;
      mode = kind;
      base = baseId;
    }
  };
  // A Git status includes branch/merge state and paths needing action. Preserve that inventory on every call.
  const protectedStatus =
    result.kind === "GIT" && execution.args[0] === "status";
  if (
    !protectedStatus &&
    (fullTokens >= 64 || result.rawTokenEstimate >= 256 || execution.source==="cli") &&
    process.env.MANA_CONTEXT_MODE !== "reduce"
  ) {
    const paths = store.paths(execution.sessionId, anchor.id);
    const plainEligible=execution.source==="cli" && execution.exitCode!==null && !execution.signal && !execution.timedOut && result.status!=="UNKNOWN" && !["MAVEN","LIQUIBASE"].includes(result.kind);
    if(plainEligible && result.rawTokenEstimate<=fullTokens && result.rawTokenEstimate<=768 && (await fs.stat(paths.stdout)).size+(await fs.stat(paths.stderr)).size<=32768){
      const [stdout,stderr]=await timed("disk.raw",()=>Promise.all([fs.readFile(paths.stdout,"utf8"),fs.readFile(paths.stderr,"utf8")]));
      const raw=stdout+(stdout && stderr && !stdout.endsWith("\n")?"\n":"")+stderr;
      const rawCost=await countTokens(raw);
      const structured=raw.length>512 && raw.trimStart().startsWith("[");
      if(rawCost<=fullTokens && (!raw || (!prior && !structured && !scope?.rows.length)) && preservesIntegrity(result,raw)){
        return {text:raw,mode:"raw" as DeliveryMode,base,budget,fullTokens,cost:rawCost,engine:decisionFor(scope,"raw",result.rawTokenEstimate,rawCost),rawStreams:{stdout,stderr}};
      }
      if(raw){await offer(raw,"raw");rawStreams={stdout,stderr};}
    }
    if(fullTokens<64 && result.rawTokenEstimate<256)return {text,mode,base,budget,fullTokens,cost,rawStreams:(mode as DeliveryMode)==="raw"?rawStreams:undefined};
    const equal = history.find(
      (old) =>
        old.scope === anchor.scope &&
        old.raw === anchor.raw &&
        old.semantic === anchor.semantic,
    );
    const previous = equal ?? prior;
    const oldPaths = previous && store.paths(execution.sessionId, previous.id);
    const available =
      oldPaths &&
      (await Promise.all(
        [oldPaths.stdout, oldPaths.stderr, oldPaths.reduced].map((p) =>
          fs.access(p),
        ),
      )
        .then(() => true)
        .catch(() => false));
    if (!minimal && equal && available && result.status==="PASS" && !result.diagnostics?.length && !(await scanSignals(paths,"",0,1)).total) {
      await offer(
        lead + " unchanged=" + equal.id + " sha256_16=" + shortSha(anchor.raw),
        "unchanged",
        equal.id,
      );
    } else {
      const normalize=(line:string)=>line.replace(/^\s*\[(?:ERROR|WARNING|WARN)\]\s*/,"").trim();
      const known=new Set(text.split(/\r?\n/).map(normalize));
      const missing:string[]=[];
      const diagnosticLines=new Set<string>();
      let firstFrameworkFrame:string|undefined;
      let stderrSignals=0;
      const criticalAt:[string,number][]=[];
      const inventory = await timed("signals",()=>scanSignals(paths, goal,0,24,(line,stream,n)=>{
        if(stream==="stderr")stderrSignals++;
        criticalAt.push([stream,n]);
        if(!neededSupplement(line,result.kind,goal)){
          if(/^at /.test(normalize(line)))firstFrameworkFrame??=normalize(line);
          return;
        }
        if(result.kind==="MAVEN" && line.trim())diagnosticLines.add(normalize(line));
        const key=normalize(line);
        if(!key || known.has(key))return;
        known.add(key);
        if(!result.text.includes(key))missing.push(stream+":"+n+" "+line);
      }));
      // A client may supply a completed text result without a numeric exit code.
      // Its reference keeps UNKNOWN explicit and both redacted streams remain retrievable.
      const clientStatusUnknown=result.status==="UNKNOWN" && execution.captureOrigin==="client" && execution.exitCode===null && !execution.timedOut && !execution.signal;
      // A large search listing (raw output over 4x the budget and over 4 096 tokens, exit 0,
      // nothing on stderr): every file and matching line number, the matched text left in the
      // evidence (`mana result grep|around|show`). It replaces both a raw delivery (matched source
      // lines that merely contain "error" are data, not diagnostics) and a preview, which would
      // drop files silently. Smaller listings keep the usual choice.
      let listing:string|undefined;
      if(result.kind==="SEARCH" && result.status==="PASS" && stderrSignals===0 && !base && !result.integrity?.structured &&
        result.rawTokenEstimate > Math.max(4*budget,4096)){
        const inv=searchInventory(await fs.readFile(paths.stdout,"utf8"),file=>{try{return statSync(path.resolve(execution.cwd,file)).isFile();}catch{return false;}});
        if(inv)for(const candidate of [inv.detailed,inv.counts])if(await countTokens(candidate)<=3*budget){listing=candidate;break;}
      }
      if(listing){
        text=[lead+" sha256_16="+shortSha(anchor.raw),listing,...inventory.relevant,
          "lines: mana result grep "+anchor.id+" <pattern> [pattern...] | mana result around "+anchor.id+" <pattern> | full: mana result show "+anchor.id].join("\n");
        cost=await countTokens(text);mode="reference";base=undefined;
        score=expectedCost(scope,mode,cost,Math.min(fullTokens,256)*(relevant?0.65:0.20));
      }
      // A large critical output (raw over 8x the budget and over 8 192 tokens): every critical
      // line with 3 lines of context and the first and last 3 lines of each stream, omitted
      // stretches counted and retrievable by line. Used only when it fits in 4x the budget;
      // otherwise the usual critical delivery stands. Maven and Liquibase keep their reducers.
      const wouldBeCritical = !!(result.integrity?.structured || result.integrity?.uncertain ||
        inventory.total > 0 ||
        (result.status !== "PASS" && !clientStatusUnknown) ||
        !!result.diagnostics?.length);
      let digest:string|undefined;
      if(wouldBeCritical && !listing && result.kind!=="MAVEN" && result.kind!=="LIQUIBASE" && !base && criticalAt.length &&
        !result.integrity?.structured && result.rawTokenEstimate > Math.max(8*budget,8192)){
        const {criticalDigest,readlineLines}=await import("./critical-digest.js");
        const out=await fs.readFile(paths.stdout,"utf8"),err=await fs.readFile(paths.stderr,"utf8");
        const {text:body,kept}=criticalDigest(out,err,criticalAt);
        const total=readlineLines(out).length+readlineLines(err).length;
        const {NUMBERS_NOTE}=await import("./critical-digest.js");
        const candidate=lead+" sha256_16="+shortSha(anchor.raw)+"\ncritical_lines="+criticalAt.length+"; kept "+kept+" of "+total+
          " lines (critical lines with 3 lines of context and their next frames, first and last 3 lines of each stream; other lines by shape)\n"+NUMBERS_NOTE+"\n"+body+
          "\nmore: mana recall "+anchor.id+" --lines <stream> <start> <count> | mana result grep "+anchor.id+" <pattern> [pattern...]";
        if(await countTokens(candidate)<=4*budget)digest=candidate;
      }
      if(digest){text=digest;cost=await countTokens(text);mode="diagnostics";base=undefined;score=expectedCost(scope,mode,cost,0);}
      // A large output without diagnostics (same size rule): every distinct line shape once,
      // digits normalized, with counts, so one odd line among thousands of routine ones stays
      // visible (a preview would show only the beginning). Search listings keep their inventory;
      // Maven and Liquibase their reducers.
      let shaped:string|undefined;
      if(!wouldBeCritical && !listing && !["MAVEN","LIQUIBASE","SEARCH"].includes(result.kind) && !base &&
        !result.integrity?.structured && (result.rawTokenEstimate > Math.max(8*budget,8192) || (result.kind==="GIT" && result.rawTokenEstimate > 2*budget))){
        // A diff gets its structured digest from 2x the budget (a preview would drop later files);
        // other outputs only past 8x the budget and 8 192 tokens.
        const large=result.rawTokenEstimate > Math.max(8*budget,8192);
        const {shapeDigest,diffDigest,NUMBERS_NOTE}=await import("./critical-digest.js");
        const out=await fs.readFile(paths.stdout,"utf8"),err=await fs.readFile(paths.stderr,"utf8");
        const more="\nmore: mana recall "+anchor.id+" --lines <stream> <start> <count> | mana result grep "+anchor.id+" <pattern> [pattern...]";
        // A unified diff gets the structured digest (per file and hunk); any other output the shape digest.
        const diff=result.kind==="GIT"&&!err?diffDigest(out):undefined;
        let candidate:string|undefined;
        if(diff!==undefined)candidate=lead+" sha256_16="+shortSha(anchor.raw)+"\n"+diff+more;
        else if(large){const folded=shapeDigest(out,err);
          if(folded)candidate=lead+" sha256_16="+shortSha(anchor.raw)+"\ndistinct_shapes="+folded.distinct+
            " (each distinct line once, digits normalized; repeats counted)\n"+NUMBERS_NOTE+"\n"+folded.text+more;}
        if(candidate!==undefined&&await countTokens(candidate)<=4*budget)shaped=candidate;
      }
      if(shaped){text=shaped;cost=await countTokens(text);mode="reference";base=undefined;
        score=expectedCost(scope,mode,cost,Math.min(fullTokens,256)*(relevant?0.65:0.20));}
      const critical = !listing && !digest && !shaped && (result.integrity?.structured || result.integrity?.uncertain ||
        inventory.total > 0 ||
        (result.status !== "PASS" && !clientStatusUnknown) ||
        !!result.diagnostics?.length);
      // Never replace a first failure with a preview. Include missing critical samples and a cursor when needed.
      // `foldSource` is the canonical text a span pointer may shorten: the reducer output plus any
      // critical line added below, never one of the alternative representations offered after it.
      let foldSource = text;
      if (critical) {
        if (missing.length && (mode as DeliveryMode)!=="raw") {
          text +=
            "\n" +
            missing.join("\n") +
            "\ncritical_lines=" +
            inventory.total +
            "; mana result diagnostics " +
            anchor.id +
            " 0";
          cost=await countTokens(text);
          score=expectedCost(scope,mode,cost,0);
          foldSource = text;
        }
        if(firstFrameworkFrame && ![...diagnosticLines].some(line=>/^at /.test(line)))diagnosticLines.add(firstFrameworkFrame);
        if(!execution.timedOut && !execution.signal && execution.exitCode!==null && result.kind==="MAVEN" && result.text.includes("structured_reports=none_fresh") && diagnosticLines.size){
          await offer([lead,result.integrity?.facts,"structured_reports=none_fresh",...result.text.split("\n").filter(s=>/^(reports_|suites_partial=|diagnostics_total=)/.test(s)),...diagnosticLines].filter(Boolean).join("\n"),"diagnostics");
        }
      } else if(!minimal && !listing && !digest && !shaped) {
        if (
          result.kind !== "MAVEN" &&
          result.kind !== "LIQUIBASE" &&
          (await fs.stat(paths.stdout)).size <= 2 * 1024 * 1024 &&
          (await fs.stat(paths.stderr)).size === 0
        ) {
          const tables=await timed("codec",async()=>tableCandidates(await fs.readFile(paths.stdout,"utf8")));
          for(const table of tables??[])await offer(lead+"\n"+table,"table");
        }
        if (cost > budget && !base) {
          const prefix = noveltyPreview(
            excerpt(result.text, Math.min(640, budget)),
            Math.min(640, budget),
          ).replace(/[\uD800-\uDBFF]$/, "");
          const compact = [
            lead + " sha256_16=" + shortSha(anchor.raw),
            prefix,
            ...inventory.relevant,
            "full: mana result show " +
              anchor.id +
              " | raw: mana result page " +
              anchor.id +
              " stdout",
          ].join("\n");
          await offer(compact, "reference");
          if(!inventory.relevant.length && result.status==="PASS"){
            const packed=await timed("pack",()=>packObservations([result],budget,{},goal));
            if(packed.metrics.referenced.length)await offer(lead+" sha256_16="+shortSha(anchor.raw)+"\n"+packed.text,"pack");
          }
        }
      }
      // Cross-turn span folding applies to a failure as well as a success. A diagnostic only
      // becomes a reference when it was already delivered at the same coordinates in this
      // generation, see `describeFoldedSpan`, and `preservesIntegrity` still rejects a candidate
      // that dropped a required fact.
      if (result.kind !== "MAVEN" && result.kind !== "LIQUIBASE") {
        const spanStart=performance.now();
        const folded=await foldDeliveredSpans(foldSource,anchor,history,execution.sessionId,store);
        if(folded){
          const tokens=await timed("candidate.spans",()=>countTokens(folded.text));
          // Only worth a pointer the model has to resolve when it saves a real share of the turn.
          if(tokens<=Math.floor(cost*(1-SPAN_DEDUP_MIN_GAIN))){
            const recalled=folded.contract.dependencies.every(dep=>
              history.some(old=>old.id===dep.id && old.recalledSha===dep.textSha));
            await offer(folded.text,"spans",folded.base,recalled);
          }
          // Hold every result the winning pointers name for as long as a pointer stays valid.
          // Eviction removes the oldest first, which is exactly what a pointer tends to name.
          if((mode as DeliveryMode)==="spans"){
            if(await store.holdTargets(execution.sessionId, folded.contract.dependencies, folded.contract.expiresAt)) {
              span=folded.contract;canonical=foldSource;
            } else {text=foldSource;cost=await countTokens(text);mode="full";base=undefined;score=expectedCost(scope,mode,cost,0);}
          }
        }
        recordTime("spans",performance.now()-spanStart);
      }
    }
  }
  // These developer-tool renderers can expand verbatim lines. Other canonical inventories can seed span recalls.
  const expandsNativeLines=["SEARCH","NPM","TYPESCRIPT","ANGULAR"].includes(result.kind);
  if (expandsNativeLines && (mode as DeliveryMode)==="full" && !minimal && process.env.MANA_CONTEXT_MODE!=="reduce" && cost>=result.rawTokenEstimate) {
    const {minimalDelivery}=await import("./minimal.js");
    const streams=await minimalDelivery(result,execution,cost);
    if(streams){
      const tokens=await countTokens(streams.stdout)+await countTokens(streams.stderr);
      if(tokens<=cost)return {text:streams.stdout+(streams.stdout && streams.stderr && !streams.stdout.endsWith("\n")?"\n":"")+streams.stderr,
        mode:"raw" as DeliveryMode,budget,fullTokens,cost:tokens,rawStreams:streams,engine:decisionFor(scope,"raw",result.rawTokenEstimate,tokens)};
    }
  }
  return { text, mode, base, budget, fullTokens,cost,span,canonical,engine:decisionFor(scope,mode,result.rawTokenEstimate,score),rawStreams:(mode as DeliveryMode)==="raw"?rawStreams:undefined };
}
