import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { deriveHookSessionId } from "../state/hook-session.js";
import { SessionStateStore } from "../state/store.js";
import { ResultStore } from "../storage/store.js";
import { queryGraph } from "../graph/validate.js";
import { applyDelta, missionDelta, missionHash, missionId, parseMission, serializeMission, transferMetrics } from "./mission.js";
import type { CommandExecution } from "../../domain/types.js";

/** Scope a mission and its ordinary Mana executions to the canonical workspace path. */
export async function missionSession(cwd:string,id:string) {
  return deriveHookSessionId(await fs.realpath(cwd),"bridge:"+missionId.parse(id));
}

/** Transfer specs and resolve source references using the existing ledger, graph and result store. */
export class ManaBridge {
  private readonly memory:SessionStateStore;
  constructor(private readonly cwd:string,private readonly store=new ResultStore()) {
    this.memory=new SessionStateStore(store.getHome());
  }

  async import(input:unknown) {
    if (input && typeof input==="object" && "schema" in input && input.schema==="mana.mission.delta.v1") {
      const transfer=input as {id?:string;from?:number;base?:string;target?:string};
      const session=await missionSession(this.cwd,missionId.parse(transfer.id));
      const history=await this.memory.missionHistory(session);
      const base=history.find(d=>d.version===transfer.from);
      if(!base) throw new Error("Requested mission base is unavailable in this project");
      const doc=applyDelta(base,input);
      return {id:doc.id,...await this.memory.putMission(session,doc,transfer.base)};
    }
    const doc=parseMission(input);
    return {id:doc.id,...await this.memory.putMission(await missionSession(this.cwd,doc.id),doc)};
  }

  async revision(id:string,version?:number) {
    const history=await this.memory.missionHistory(await missionSession(this.cwd,id));
    const doc=version===undefined ? history.at(-1) : history.find(d=>d.version===version);
    if(!doc) throw new Error("Mission or version unavailable in this project");
    return doc;
  }

  async diff(id:string,from:number,to?:number) {
    const [base,target]=await Promise.all([this.revision(id,from),this.revision(id,to)]);
    const payload=JSON.stringify(missionDelta(base,target))+"\n";
    return {payload,metrics:await transferMetrics(serializeMission(target,"json"),payload)};
  }

  async context(id:string,query:string) {
    const doc=await this.revision(id), session=await missionSession(this.cwd,id);
    if(!query.trim() || query.length>256) throw new Error("Supply 1..256 characters for context search");
    const {workspaceGraph}=await import("../graph/index.js");
    const graph=await workspaceGraph(this.cwd,this.store.getHome()).then(g=>queryGraph(g,query,6))
      .catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT") return {status:"index_missing"};throw e;});
    const memory=await this.memory.read(session);
    const matches=Object.entries(doc.spec).flatMap(([field,values])=>
      (Array.isArray(values)?values:[values]).filter(v=>v.toLowerCase().includes(query.toLowerCase())).map(value=>({field,value})));
    const checkpoint=memory.checkpoint ? await this.memory.resume(session,this.cwd) : undefined;
    return {id,version:doc.version,matches:matches.slice(0,8),omitted:Math.max(0,matches.length-8),graph,
      memory:{goal:memory.goal,lastBuild:memory.lastBuild,checkpointAt:checkpoint?.checkpoint.createdAt,stale:checkpoint?.stale}};
  }

  async report(id:string,requested:string[]) {
    if(requested.length>12) throw new Error("Specify at most 12 result references");
    const doc=await this.revision(id), session=await missionSession(this.cwd,id);
    const evidence=[];
    for(const ref of requested) {
      const result=await this.store.resolveResultId(session,ref);
      const paths=this.store.paths(session,result);
      const raw=await fs.readFile(paths.metadata);
      const meta=JSON.parse(raw.toString("utf8")) as CommandExecution;
      if(meta.sessionId!==session || meta.id!==result || await fs.realpath(meta.cwd)!==await fs.realpath(this.cwd)) throw new Error("Result evidence outside mission");
      evidence.push({result,exitCode:meta.exitCode,timedOut:meta.timedOut,signal:meta.signal,finishedAt:meta.finishedAt,
        metadataSha256:createHash("sha256").update(raw).digest("hex"),source:"mana result show "+result});
    }
    return {id,version:doc.version,title:doc.spec.title,specSha256:missionHash(doc),evidence,
      acceptance:doc.spec.acceptance.map(criterion=>({criterion,status:"unassessed"}))};
  }
}
