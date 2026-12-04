import {recordEngineCost} from "../context/engine-cost.js";
import {SPAN_REFERENCE_TTL_MS,targetsStillPresented} from "../context/span-contract.js";
import {timed} from "../metrics/profile.js";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ManaResult, ManaState } from "../../domain/types.js";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "../storage/paths.js";
import { redactSensitiveText } from "../redaction/value.js";
import {checkpointReceipts,verifyReceipts} from "./checkpoint-receipts.js";
import { revisionEvidence } from "./checkpoint.js";
import type { MissionDocument } from "../bridge/mission.js";
import type { CommandExecution } from "../../domain/types.js";
import type { Anchor } from "../context/delivery.js";
import type { ResultStore } from "../storage/store.js";

type SpanOwner=Pick<Anchor,"id"|"mode"|"at"|"consumer"|"generation"|"presented"|"textSha">;
interface RecallHistory { generation:number; older:SpanOwner[]; unknownUntil:number }
interface StoredState extends ManaState {
  readonly recallRevision?:number;
  readonly recallHistory?:RecallHistory;
  readonly observations?: Anchor[];
  readonly generation?: number;
  readonly hookCounts?:Record<string,number>;
  readonly presentationConsumer?:string;
  readonly deliveredState?: string;
  readonly presentations?: import("../context/pack.js").PresentationHistory;
  readonly missions?: MissionDocument[];
  readonly emission: {
    readonly lastHash?: string;
    readonly sinceFull: number;
  };
}

/** Keep live referral owners independent of the last 128 observations used for model context.
 * If older candidates cannot be ruled out (legacy or overflow), suppress attribution until expiry.
 */
function recallHistory(state:StoredState, evicted?:Anchor):RecallHistory {
  const generation=state.generation??0, prior=state.recallHistory, now=Date.now();
  const older=prior?.generation===generation ? prior.older.filter(a=>a.at+SPAN_REFERENCE_TTL_MS>now) : [];
  const oldest=state.observations?.[127];
  let unknownUntil=prior ? (prior.generation===generation?prior.unknownUntil:0)
    : oldest && oldest.generation===generation ? oldest.at+SPAN_REFERENCE_TTL_MS : 0;
  if(evicted?.mode==="spans" && evicted.presented!==false && evicted.generation===generation && evicted.at+SPAN_REFERENCE_TTL_MS>now){
    const {id,mode,at,consumer}=evicted;
    older.unshift({id,mode,at,consumer,generation});
  }
  for(const removed of older.splice(512))unknownUntil=Math.max(unknownUntil,removed.at+SPAN_REFERENCE_TTL_MS);
  return {generation,older,unknownUntil:unknownUntil>now?unknownUntil:0};
}

function emptyState(sessionId: string): StoredState {
  return {
    sessionId,
    changedFiles: [],
    revision: 0,
    emission: { sinceFull: 0 },
  };
}

function semanticHash(state: StoredState): string {
  const payload = JSON.stringify({
    goal: state.goal,
    changedFiles: state.changedFiles,
    lastBuild: state.lastBuild,
    revision: state.revision,
  });
  return createHash("sha256").update(payload).digest("hex");
}

/**
 * Persistent deterministic session state.
 *
 * State mutation is protected by a per-session file lock because the ephemeral CLI
 * and the persistent MCP process may update the same session concurrently.
 */
export class SessionStateStore {
  public constructor(private readonly home = getManaHome()) {}

  private statePath(sessionId: string): string {
    return path.join(this.home, "sessions", sessionId, "state.json");
  }

  private lockPath(sessionId: string): string {
    return path.join(this.home, "sessions", sessionId, ".state.lock");
  }

  public async read(sessionId: string): Promise<ManaState> {
    const stored = await this.readStored(sessionId);
    return this.publicState(stored);
  }

  /** One mission per workspace-scoped ledger. General state reads exclude its specifications. */
  public async missionHistory(sessionId: string) {
    return (await this.readStored(sessionId)).missions ?? [];
  }

  /** Fixed reason codes only. No shell text or captured output is written to these counters. */
  public async countHook(sessionId:string,reason:string){
    await withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId),counts={...state.hookCounts};
      counts[reason]=(counts[reason]??0)+1;
      await this.writeStored({...state,hookCounts:counts});
    });
  }
  public async hookCounts(sessionId:string){return (await this.readStored(sessionId)).hookCounts??{};}

  /** Read one immutable ledger snapshot for recall attribution, including its compaction generation. */
  public async presentationScope(sessionId:string){
    const state=await this.readStored(sessionId);
    const history=recallHistory(state);
    return {generation:history.generation,complete:history.unknownUntil===0,observations:[...(state.observations??[]),...history.older]};
  }

  /** Recent unique evidence handles for retrieval; hashes and mission contents stay in the ledger. */
  public async recentEvidence(sessionId:string){
    const state=await this.readStored(sessionId);
    const entries=[...(state.observations??[]).map(a=>({id:a.id,hash:a.raw,at:a.at})),
      ...(state.checkpoint?.native?.receipts??[]).map(r=>({id:r.id,hash:r.sha256,at:Date.parse(r.finishedAt)}))];
    entries.sort((a,b)=>b.at-a.at);
    const groups=new Map<string,string[]>(),seen=new Set<string>();
    for (const e of entries) {
      if(seen.has(e.id))continue;
      seen.add(e.id);
      const ids=groups.get(e.hash)??[];ids.push(e.id);groups.set(e.hash,ids);
    }
    return [...groups.values()];
  }

  /** Commit the canonical result before exposing its handle to another concurrent command. */
  public async deliver(result:ManaResult,execution:CommandExecution,store:ResultStore) {
    const {makeAnchor,chooseDelivery}=await import("../context/delivery.js");
    const {countTokens}=await import("../metrics/tokenizer.js");
    const [identity,snapshot]=await Promise.all([timed("hash",()=>makeAnchor(result,execution)),this.readStored(result.sessionId)]);
    const anchor={...identity,generation:snapshot.generation??0};
    const initial=await timed("selection",()=>chooseDelivery(result,execution,anchor,snapshot.observations??[],snapshot.goal??"",store));
    return withFileLock(this.lockPath(result.sessionId),async()=>{
      const state=await this.readStored(result.sessionId);
      const history=state.observations??[];
      anchor.generation=state.generation??0;
      const chosen=snapshot.generation===state.generation && snapshot.goal===state.goal && snapshot.recallRevision===state.recallRevision && snapshot.observations?.[0]?.id===history[0]?.id && (!initial.span || targetsStillPresented(initial.span,history,anchor)) ? initial : await chooseDelivery(result,execution,anchor,history,state.goal??"",store);
      const build=result.kind==="MAVEN" ? {status:result.status,resultId:result.resultId,updatedAt:execution.finishedAt} : state.lastBuild;
      const signature=createHash("sha256").update(JSON.stringify([anchor.consumer,anchor.generation,state.goal,build?.status,state.changedFiles])).digest("hex");
      const header=state.deliveredState!==signature
        ? [state.goal && "goal="+state.goal,build && result.kind!=="MAVEN" && "last_build="+build.status+" result="+build.resultId].filter(Boolean).join("\n") : "";
      const text=header ? header+"\n"+chosen.text : chosen.text;
      const tokens=header?await countTokens(text):chosen.cost;
      const engine=chosen.engine && {...chosen.engine,estimatedNet:chosen.engine.estimatedNet-(tokens-chosen.cost)};
      const canonical=chosen.canonical ?? (chosen.mode==="full"?chosen.text:result.text);
      const canonicalSha256=createHash("sha256").update(canonical).digest("hex");
      const delivery={canonicalSha256,mode:chosen.mode,engine,span:chosen.span,rawSha256:anchor.raw,base:chosen.base,budget:chosen.budget,tokens,
        headerTokens:tokens-chosen.cost,fullTokens:chosen.fullTokens,
        representationPreserved:result.integrity?(await import("../coverage/integrity.js")).preservesIntegrity(result,text):undefined};
      await timed("disk.reduced",()=>store.writeJson(store.paths(result.sessionId,result.resultId).reduced,{...result,text:canonical,delivery}));
      // `textSha` digests exactly what `reduced.json` now holds, so a later delivery can check the
      // stored copy still is what the model was shown before it points at it.
      await this.writeStored({...state,lastBuild:build,deliveredState:signature,recallHistory:recallHistory(state,history[127]),
        revision:state.revision+(result.kind==="MAVEN"?1:0),
        observations:[{...anchor,presented:chosen.mode!=="raw",mode:chosen.mode,
          textSha:chosen.text===canonical?canonicalSha256:createHash("sha256").update(chosen.text).digest("hex")},...history].slice(0,128)});
      if(engine){
        const encoded=execution.source==="mcp" ? JSON.stringify({content:[{type:"text",text}]}) : chosen.rawStreams ? text : text+"\n";
        const envelope=Math.max(0,await countTokens(encoded)-tokens);
        await recordEngineCost(store,engine,result.sessionId+"/"+result.resultId,{raw:result.rawTokenEstimate,delivered:tokens,envelope});
      }
      return {...result,text,rawStreams:chosen.rawStreams && {stdout:(header?header+"\n":"")+chosen.rawStreams.stdout,stderr:chosen.rawStreams.stderr},returnedTokenEstimate:tokens,delivery,lossy:chosen.mode==="raw" || chosen.mode==="table" ? false : result.lossy || chosen.mode!=="full"};
    });
  }

  /** A verified full recall is a presentation fact. Never carry it across consumers or compaction. */
  public async markRecalled(sessionId:string,id:string,sha:string,consumer:string){
    await withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId),generation=state.generation??0;
      const target=state.observations?.find(a=>a.id===id && a.mode==="full" && a.presented!==false &&
        a.consumer===consumer && a.generation===generation && a.textSha===sha && a.at+SPAN_REFERENCE_TTL_MS>Date.now());
      if(!target || target.recalledSha===sha)return;
      await this.writeStored({...state,recallRevision:(state.recallRevision??0)+1,
        observations:state.observations?.map(a=>a===target?{...a,recalledSha:sha}:a)});
    });
  }

  /** A client can keep the original output instead of the proposed presentation. */
  public async markNotPresented(sessionId:string,id:string){
    await withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId);
      const history=recallHistory(state);
      await this.writeStored({...state,deliveredState:undefined,recallHistory:{...history,older:history.older.filter(a=>a.id!==id)},observations:state.observations?.map(a=>a.id===id?{...a,presented:false}:a)});
    });
  }

  /** Persist stable presentation decisions with the same per-session lock as all ledger updates. */
  public async pack(sessionId:string,results:ManaResult[],budget:number) {
    if(results.some(r=>r.sessionId!==sessionId)) throw new Error("Observation belongs to another session");
    const {packObservations}=await import("../context/pack.js");
    const {consumerKey}=await import("../context/delivery.js");
    const consumer=consumerKey();
    return withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId);
      const {choices,text,metrics}=await packObservations(results,budget,state.presentationConsumer===consumer?state.presentations??{}:{},state.goal);
      await this.writeStored({...state,presentationConsumer:consumer,presentations:choices});
      return {text,metrics};
    });
  }

  /** Serialize spec updates with the same lock used by goals, execution facts and checkpoints. */
  public async putMission(sessionId: string, doc: MissionDocument, expected?: string) {
    const {missionHash}=await import("../bridge/mission.js");
    return withFileLock(this.lockPath(sessionId), async () => {
      const state=await this.readStored(sessionId);
      const history=state.missions ?? [];
      const last=history.at(-1);
      const hash=missionHash(doc);
      if (last && missionHash(last)===hash) return {version:last.version,hash,created:false};
      if (last) {
        if (last.id!==doc.id || missionHash(last)!==(expected??doc.parent) || doc.version<=last.version
          || (!expected && doc.version!==last.version+1)) throw new Error("Mission conflict: reload the latest revision");
      } else if (expected || (doc.version===1 && doc.parent) || (doc.version>1 && !doc.parent)) {
        throw new Error("Import a complete mission snapshot first");
      }
      if(history.length>=256) throw new Error("Mission revision limit reached");
      await this.writeStored({...state,missions:[...history,doc],revision:state.revision+1});
      return {version:doc.version,hash,created:true};
    });
  }

  /** Invalidate assumptions about model history even in a workspace without a Git revision. */
  public async forgetPresentations(sessionId:string){
    await withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId);
      await this.writeStored({...state,generation:(state.generation??0)+1,presentations:{},deliveredState:undefined});
    });
  }

  /** Save a deterministic snapshot of explicit facts in the existing session ledger. */
  public async checkpoint(sessionId: string, cwd: string, files: readonly string[]) {
    // The session lock protects the state commit. Git, workspace files and native receipts
    // have independent writers and are sampled before taking that lock.
    const [evidence,native]=await Promise.all([revisionEvidence(cwd,files),checkpointReceipts(this.home,sessionId)]);
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const checkpoint = {createdAt:new Date().toISOString(), goal:current.goal, lastBuild:current.lastBuild,
        native,evidence};
      await this.writeStored({...current, revision:current.revision+1, generation:(current.generation??0)+1,presentations:{},deliveredState:undefined, checkpoint});
      return checkpoint;
    });
  }

  /** Report branch, commit and selected file drift before reusing saved facts. */
  public async resume(sessionId: string, cwd: string) {
    const {checkpoint} = await this.readStored(sessionId);
    if (!checkpoint) throw new Error("No checkpoint in this session");
    const saved=checkpoint.evidence;
    const now=await revisionEvidence(cwd,Object.keys(saved.files));
    const changedFiles=Object.keys(saved.files).filter(file=>saved.files[file]!==now.files[file]);
    const receipts=await verifyReceipts(this.home,sessionId,checkpoint.native?.receipts??[]);
    const unavailableEvidence=receipts.filter(r=>!r.available).map(r=>r.id);
    return {checkpoint,receipts,...(unavailableEvidence.length?{unavailableEvidence}:{}), stale:saved.branch!==now.branch || saved.commit!==now.commit || changedFiles.length>0, changedFiles};
  }

  /** Stores an optional human-supplied goal. No agent inference is persisted here. */
  public async setGoal(sessionId: string, goal: string | undefined): Promise<ManaState> {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const updatedGoal=goal?.trim()?redactSensitiveText(goal.trim()):undefined;
      const changed=updatedGoal!==current.goal;
      const next: StoredState = {
        ...current,
        generation:(current.generation??0)+(changed?1:0),
        presentations:changed?{}:current.presentations,
        goal:updatedGoal,
        revision: current.revision + 1,
      };
      await this.writeStored(next);
      return this.publicState(next);
    });
  }

  /** Updates the latest build/test status from deterministic reducer evidence. */
  public async recordResult(result: ManaResult): Promise<ManaState> {
    if (result.kind !== "MAVEN") return this.read(result.sessionId);

    return withFileLock(this.lockPath(result.sessionId), async () => {
      const current = await this.readStored(result.sessionId);
      const next: StoredState = {
        ...current,
        lastBuild: {
          status: result.status,
          resultId: result.resultId,
          updatedAt: new Date().toISOString(),
        },
        revision: current.revision + 1,
      };
      await this.writeStored(next);
      return this.publicState(next);
    });
  }

  /**
   * Renders a compact re-anchoring header. Full state is emitted only when changed
   * or every `fullEvery` unchanged results, avoiding a constant token tax.
   */
  public async renderHeader(sessionId: string, fullEvery = 10): Promise<string> {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const hash = semanticHash(current);
      const changed = current.emission.lastHash !== hash;
      const forceFull = current.emission.sinceFull >= Math.max(fullEvery - 1, 0);
      const hasUsefulState = Boolean(current.goal || current.lastBuild || current.changedFiles.length > 0);

      if (!hasUsefulState) return "";

      let header: string;
      let emission: StoredState["emission"];
      if (changed || forceFull) {
        const lines = ["[MANA STATE]"];
        if (current.goal) lines.push(`goal=${current.goal}`);
        if (current.lastBuild) lines.push(`build=${current.lastBuild.status} result=${current.lastBuild.resultId}`);
        if (current.changedFiles.length > 0) lines.push(`changed_files=${current.changedFiles.length}`);
        header = lines.join("\n");
        emission = { lastHash: hash, sinceFull: 0 };
      } else {
        const bits = ["[MANA STATE unchanged"];
        if (current.lastBuild) bits.push(`build=${current.lastBuild.status}`);
        if (current.changedFiles.length > 0) bits.push(`changed_files=${current.changedFiles.length}`);
        header = `${bits.join(" | ")}]`;
        emission = { lastHash: hash, sinceFull: current.emission.sinceFull + 1 };
      }

      await this.writeStored({ ...current, emission });
      return header;
    });
  }

  private async readStored(sessionId: string): Promise<StoredState> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.statePath(sessionId), "utf8")) as Partial<StoredState>;
      return {
        sessionId,
        goal: parsed.goal,
        checkpoint: parsed.checkpoint,
        missions: parsed.missions,
        presentations: parsed.presentations,
        generation: parsed.generation,
        hookCounts:parsed.hookCounts,
        presentationConsumer:parsed.presentationConsumer,
        observations: parsed.observations,
        recallHistory: parsed.recallHistory,
        recallRevision: parsed.recallRevision,
        deliveredState: parsed.deliveredState,
        changedFiles: Array.isArray(parsed.changedFiles) ? parsed.changedFiles : [],
        lastBuild: parsed.lastBuild,
        revision: typeof parsed.revision === "number" ? parsed.revision : 0,
        emission: parsed.emission ?? { sinceFull: 0 },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return emptyState(sessionId);
    }
  }

  private async writeStored(state: StoredState): Promise<void> {
    const file = this.statePath(state.sessionId);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, {encoding:"utf8",mode:0o600});
    await fs.rename(temp, file);
  }

  private publicState(state: StoredState): ManaState {
    return {
      sessionId: state.sessionId,
      goal: state.goal,
      checkpoint: state.checkpoint,
      changedFiles: state.changedFiles,
      lastBuild: state.lastBuild,
      revision: state.revision,
    };
  }
}
