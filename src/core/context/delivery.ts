import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { countTokens } from "../metrics/tokenizer.js";
import type { ResultStore } from "../storage/store.js";
import { evidenceHash } from "./raw-delta.js";
import { excerpt } from "./excerpt.js";
import { tableCandidates } from "./codec.js";
import { noveltyPreview } from "./novelty.js";
import { isCriticalLine, scanSignals } from "./signals.js";
import { dedupBlocks, type SpanBlock } from "./span-dedup.js";

import {preservesIntegrity} from "../coverage/integrity.js";
import {neededSupplement} from "./diagnostic-policy.js";
import {tryRepresentation} from "./engine-cost.js";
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
}
export type DeliveryMode =
  | "full"
  | "reference"
  | "delta"
  | "spans"
  | "unchanged"
  | "table" | "raw" | "diagnostics" | "pack";
export interface DeliveryInfo {
  mode: DeliveryMode;
  rawSha256: string;
  base?: string;
  budget: number;
  tokens: number;
  headerTokens: number;
  representationPreserved?:boolean;
  fullTokens: number;
}

/** A span pointer must save at least this share of the delivered tokens to be worth resolving. */
const SPAN_DEDUP_MIN_GAIN = 0.15;
/** Earlier observations consulted as fold targets. Bounded so selection stays cheap. */
const SPAN_DEDUP_CORPUS = 8;
/**
 * How long a result named by a pointer is held against size-based eviction.
 *
 * The same window that makes a pointer eligible, below: past it the observation is no longer a
 * fold target, so the promise it carried has lapsed and retention may reclaim it.
 */
const SPAN_REFERENCE_TTL_MS = 30 * 60 * 1000;

/**
 * Decide whether a matched run may become a pointer, and what the pointer should disclose.
 *
 * A diagnostic keeps its right to be read in place unless the model has already been shown that
 * exact text at those exact coordinates. `dedupBlocks` only ever offers a run that matched an
 * earlier block line for line, and only blocks of the same consumer and the same compaction
 * generation reach it, so a diagnostic that is new or whose text changed can never be folded: the
 * match breaks on it. What remains possible is a run that moved, which the uniform line-number
 * shift allows; for a diagnostic that is refused too, because `mana recall --lines` addresses it by
 * coordinate. An accepted run states how many diagnostics the pointer stands in for, so the count
 * is never silently lost.
 */
function describeFoldedSpan(span: readonly string[], delta: number): string | false {
  const diagnostics = span.filter(isCriticalLine).length;
  if (!diagnostics) return "";
  if (delta !== 0) return false;
  return diagnostics + (diagnostics === 1 ? " diagnostic" : " diagnostics");
}

/**
 * Replace runs this consumer has already been shown verbatim by a one-line pointer.
 *
 * Only observations delivered in `full` mode are consulted: their complete text is in the model's
 * context, so the pointer names something the model can actually read back. `history` is already
 * restricted to the same consumer, the same compaction generation and the last 30 minutes, so a
 * compaction (generation + 1) invalidates every pointer and the next delivery is complete again.
 * The texts folded here are the redacted ones, and a run holding a diagnostic is never folded.
 */
async function foldDeliveredSpans(
  text: string,
  anchor: Anchor,
  history: readonly Anchor[],
  sessionId: string,
  store: ResultStore,
): Promise<{ text: string; base: string; referenced: string[] } | undefined> {
  // Unverifiable targets are excluded: without the digest of what was delivered there is no way to
  // tell the stored copy is still that text, and a pointer would be an unchecked claim.
  const targets = history
    .filter((old) => old.mode === "full" && old.id !== anchor.id && old.textSha)
    .slice(0, SPAN_DEDUP_CORPUS);
  if (!targets.length) return undefined;
  const stored = await Promise.all(
    targets.map(async (old): Promise<SpanBlock | undefined> => {
      const reduced = await store.readReduced(sessionId, old.id).catch(() => undefined);
      if (!reduced?.text || sha(reduced.text) !== old.textSha) return undefined;
      return { text: reduced.text, label: "result " + old.id, protected: true };
    }),
  );
  // Oldest first, so a pointer always names the earliest occurrence and the order stays monotonic.
  const corpus = stored.filter((block): block is SpanBlock => block !== undefined).reverse();
  if (!corpus.length) return undefined;
  const { blocks, stats } = dedupBlocks([...corpus, { text, label: "result " + anchor.id }], {
    describeSpan: describeFoldedSpan,
  });
  const folded = blocks.at(-1);
  if (!stats.spansFolded || folded === undefined || folded === text) return undefined;
  // Which results the pointers name, so the caller can hold them for as long as the promise stands.
  const referenced = [...new Set(
    [...folded.matchAll(/same as result ([0-9A-Z]{8})/g)].map((match) => match[1]!),
  )];
  return {
    text: folded + "\nspans folded=" + stats.spansFolded + " lines=" + stats.linesRemoved + "; recall: mana result show <result>",
    base: corpus.at(-1)!.label.slice("result ".length),
    referenced,
  };
}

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
  const bucket=result.kind+":"+Math.floor(Math.log2(1+result.rawTokenEstimate));
  const minimal=process.env.MANA_CONTEXT_MODE==="minimal";
  if(minimal){
    const {minimalDelivery}=await import("./minimal.js");
    const streams=await minimalDelivery(result,execution);
    if(streams)return {text:streams.stdout+(streams.stdout&&streams.stderr&&!streams.stdout.endsWith("\n")?"\n":"")+streams.stderr,mode:"raw" as DeliveryMode,base,budget,fullTokens,cost:result.rawTokenEstimate,rawStreams:streams};
  }
  let score=cost;
  const offer = async (
    candidate: string,
    kind: DeliveryMode,
    baseId?: string,
  ) => {
    if(!preservesIntegrity(result,candidate))return;
    const tokens = await timed("candidate."+kind,()=>countTokens(candidate));
    const retrievalPenalty=kind==="reference" || kind==="pack" ? Math.min(fullTokens,256)*(relevant?0.65:0.20) : kind==="spans"?8:0;
    if (tokens+retrievalPenalty < score) {
      score=tokens+retrievalPenalty;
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
      if(raw && rawCost<=fullTokens && !prior && !structured){
        return {text:raw,mode:"raw" as DeliveryMode,base,budget,fullTokens,cost:rawCost,rawStreams:{stdout,stderr}};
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
        lead + " unchanged=" + equal.id + " sha256=" + anchor.raw,
        "unchanged",
        equal.id,
      );
    } else {
      const normalize=(line:string)=>line.replace(/^\s*\[(?:ERROR|WARNING|WARN)\]\s*/,"").trim();
      const known=new Set(text.split(/\r?\n/).map(normalize));
      const missing:string[]=[];
      const diagnosticLines=new Set<string>();
      let firstFrameworkFrame:string|undefined;
      const inventory = await timed("signals",()=>scanSignals(paths, goal,0,24,(line,stream,n)=>{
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
      const critical = result.integrity?.structured || result.integrity?.uncertain ||
        inventory.total > 0 ||
        (result.status !== "PASS" && !clientStatusUnknown) ||
        !!result.diagnostics?.length;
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
          score=cost = await countTokens(text);
          foldSource = text;
        }
        if(firstFrameworkFrame && ![...diagnosticLines].some(line=>/^at /.test(line)))diagnosticLines.add(firstFrameworkFrame);
        if(!execution.timedOut && !execution.signal && execution.exitCode!==null && result.kind==="MAVEN" && result.text.includes("structured_reports=none_fresh") && diagnosticLines.size){
          await offer([lead,result.integrity?.facts,"structured_reports=none_fresh",...result.text.split("\n").filter(s=>/^(reports_|suites_partial=|diagnostics_total=)/.test(s)),...diagnosticLines].filter(Boolean).join("\n"),"diagnostics");
        }
      } else if(!minimal) {
        if (
          result.kind !== "MAVEN" &&
          result.kind !== "LIQUIBASE" &&
          (await fs.stat(paths.stdout)).size <= 2 * 1024 * 1024 &&
          (await fs.stat(paths.stderr)).size === 0
        ) {
          await tryRepresentation("codec:"+bucket,async()=>{
            const tables=await timed("codec",async()=>tableCandidates(await fs.readFile(paths.stdout,"utf8")));
            for(const table of tables??[])await offer(lead+"\n"+table,"table");
            return (mode as DeliveryMode)==="table";
          });
        }
        if (cost > budget && !base) {
          const prefix = noveltyPreview(
            excerpt(result.text, Math.min(640, budget)),
            Math.min(640, budget),
          ).replace(/[\uD800-\uDBFF]$/, "");
          const compact = [
            lead + " sha256=" + anchor.raw,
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
            await tryRepresentation("pack:"+bucket,async()=>{
              const packed=await timed("pack",()=>packObservations([result],budget,{},goal));
              if(packed.metrics.referenced.length)await offer(lead+" sha256="+anchor.raw+"\n"+packed.text,"pack");
              return (mode as DeliveryMode)==="pack";
            });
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
          if(tokens<=Math.floor(cost*(1-SPAN_DEDUP_MIN_GAIN)))await offer(folded.text,"spans",folded.base);
          // Hold every result the winning pointers name for as long as a pointer stays valid.
          // Eviction removes the oldest first, which is exactly what a pointer tends to name.
          if((mode as DeliveryMode)==="spans"){
            for(const id of folded.referenced)await store.lease(execution.sessionId,id,SPAN_REFERENCE_TTL_MS);
          }
        }
        recordTime("spans",performance.now()-spanStart);
      }
    }
  }
  return { text, mode, base, budget, fullTokens,cost,rawStreams:(mode as DeliveryMode)==="raw"?rawStreams:undefined };
}
