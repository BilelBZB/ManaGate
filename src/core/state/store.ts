import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ManaResult, ManaState } from "../../domain/types.js";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "../storage/paths.js";
import { redactSensitiveText } from "../redaction/value.js";
import { revisionEvidence } from "./checkpoint.js";
import { missionHash, type MissionDocument } from "../bridge/mission.js";
import type { CommandExecution } from "../../domain/types.js";
import type { Anchor } from "../context/delivery.js";
import type { ResultStore } from "../storage/store.js";

interface StoredState extends ManaState {
  readonly observations?: Anchor[];
  readonly deliveredState?: string;
  readonly presentations?: import("../context/pack.js").PresentationHistory;
  readonly missions?: MissionDocument[];
  readonly emission: {
    readonly lastHash?: string;
    readonly sinceFull: number;
  };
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

  /** Recent unique evidence handles for retrieval; hashes and mission contents stay in the ledger. */
  public async recentEvidence(sessionId:string){
    const state=await this.readStored(sessionId);
    const hashes=new Set<string>();
    return (state.observations??[]).flatMap(anchor=>{
      if(hashes.has(anchor.raw))return [];
      hashes.add(anchor.raw);return [anchor.id];
    });
  }

  /** Commit the canonical result before exposing its handle to another concurrent command. */
  public async deliver(result:ManaResult,execution:CommandExecution,store:ResultStore) {
    const {makeAnchor,chooseDelivery}=await import("../context/delivery.js");
    const {countTokens}=await import("../metrics/tokenizer.js");
    const anchor=await makeAnchor(result,execution);
    const snapshot=await this.readStored(result.sessionId);
    const initial=await chooseDelivery(result,execution,anchor,snapshot.observations??[],snapshot.goal??"",store);
    return withFileLock(this.lockPath(result.sessionId),async()=>{
      const state=await this.readStored(result.sessionId);
      const history=state.observations??[];
      const chosen=snapshot.goal===state.goal && snapshot.observations?.[0]?.id===history[0]?.id ? initial : await chooseDelivery(result,execution,anchor,history,state.goal??"",store);
      const build=result.kind==="MAVEN" ? {status:result.status,resultId:result.resultId,updatedAt:execution.finishedAt} : state.lastBuild;
      const signature=createHash("sha256").update(JSON.stringify([state.goal,build?.status,state.changedFiles])).digest("hex");
      const header=state.deliveredState!==signature
        ? [state.goal && "goal="+state.goal,build && result.kind!=="MAVEN" && "last_build="+build.status+" result="+build.resultId].filter(Boolean).join("\n") : "";
      const text=header ? header+"\n"+chosen.text : chosen.text;
      const tokens=await countTokens(text);
      const delivery={mode:chosen.mode,rawSha256:anchor.raw,base:chosen.base,budget:chosen.budget,tokens,
        headerTokens:tokens-await countTokens(chosen.text),fullTokens:chosen.fullTokens};
      await store.writeJson(store.paths(result.sessionId,result.resultId).reduced,{...result,delivery});
      await this.writeStored({...state,lastBuild:build,deliveredState:signature,
        revision:state.revision+(result.kind==="MAVEN"?1:0),observations:[anchor,...history].slice(0,128)});
      return {...result,text,returnedTokenEstimate:tokens,delivery,lossy:result.lossy || chosen.mode!=="full"};
    });
  }

  /** Persist stable presentation decisions with the same per-session lock as all ledger updates. */
  public async pack(sessionId:string,results:ManaResult[],budget:number) {
    if(results.some(r=>r.sessionId!==sessionId)) throw new Error("Observation belongs to another session");
    const {packObservations}=await import("../context/pack.js");
    return withFileLock(this.lockPath(sessionId),async()=>{
      const state=await this.readStored(sessionId);
      const {choices,text,metrics}=await packObservations(results,budget,state.presentations??{});
      await this.writeStored({...state,presentations:choices});
      return {text,metrics};
    });
  }

  /** Serialize spec updates with the same lock used by goals, execution facts and checkpoints. */
  public async putMission(sessionId: string, doc: MissionDocument, expected?: string) {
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

  /** Save a deterministic snapshot of explicit facts in the existing session ledger. */
  public async checkpoint(sessionId: string, cwd: string, files: readonly string[]) {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const checkpoint = {createdAt:new Date().toISOString(), goal:current.goal, lastBuild:current.lastBuild,
        evidence:await revisionEvidence(cwd,files)};
      await this.writeStored({...current, revision:current.revision+1, checkpoint});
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
    return {checkpoint, stale:saved.branch!==now.branch || saved.commit!==now.commit || changedFiles.length>0, changedFiles};
  }

  /** Stores an optional human-supplied goal. No agent inference is persisted here. */
  public async setGoal(sessionId: string, goal: string | undefined): Promise<ManaState> {
    return withFileLock(this.lockPath(sessionId), async () => {
      const current = await this.readStored(sessionId);
      const next: StoredState = {
        ...current,
        goal: goal?.trim() ? redactSensitiveText(goal.trim()) : undefined,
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
        observations: parsed.observations,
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
