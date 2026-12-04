import type {RecallSelection} from "../context/recall-origin.js";
import {recordTime,timed} from "../metrics/profile.js";
import {createHash} from "node:crypto";
import {createReadStream, promises as fs } from "node:fs";
import {countTokens,countHookTokens} from "../metrics/tokenizer.js";
import path from "node:path";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { withFileLock } from "../locking/file-lock.js";
import { getManaHome } from "./paths.js";
import { pruneManaStore, type RetentionPolicy } from "./retention.js";

export interface ResultPaths {
  readonly directory: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly metadata: string;
  readonly reduced: string;
}

const DEFAULT_RETENTION: RetentionPolicy = {
  maxAgeDays: 14,
  maxSizeBytes: 2 * 1024 * 1024 * 1024,
};

/** Local result store, isolated by session to prevent cross-agent collisions. */
export class ResultStore {
  public constructor(
    private readonly home = getManaHome(),
    private readonly retention = DEFAULT_RETENTION,
  ) {}

  public getHome(): string {
    return this.home;
  }

  public paths(sessionId: string, resultId: string): ResultPaths {
    const directory = path.join(this.home, "sessions", sessionId, "results", resultId);
    return {
      directory,
      stdout: path.join(directory, "stdout.log"),
      stderr: path.join(directory, "stderr.log"),
      metadata: path.join(directory, "metadata.json"),
      reduced: path.join(directory, "reduced.json"),
    };
  }

  /** Creates a result directory exclusively so an ID collision can never overwrite evidence. */
  public async create(sessionId: string, resultId: string): Promise<ResultPaths> {
    const resultPaths = this.paths(sessionId, resultId);
    await fs.mkdir(path.dirname(resultPaths.directory), { recursive: true });
    await fs.mkdir(resultPaths.directory);
    return resultPaths;
  }

  /** Atomically replaces a JSON metadata file. */
  public async writeJson(file: string, data: unknown): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    const start=performance.now(),payload=JSON.stringify(data,null,2)+"\n";
    recordTime("serialize",performance.now()-start);
    await timed("disk.write",()=>fs.writeFile(temp,payload,"utf8"));
    await fs.rename(temp, file);
  }

  public async readReduced(sessionId: string, resultId: string): Promise<ManaResult | undefined> {
    const file = this.paths(sessionId, resultId).reduced;
    try {
      return JSON.parse(await fs.readFile(file, "utf8")) as ManaResult;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Forces retention now. Primarily useful for tests/maintenance commands. */
  public async prune(): Promise<void> {
    await pruneManaStore(this.home, this.retention);
  }

  /**
   * Runs retention at most once per interval so normal commands do not repeatedly
   * scan the whole cache and violate Mana's latency budget.
   *
   * Call `pruneIfDueBestEffort` from anywhere a command has already run: retention is housekeeping,
   * and its failure must never be mistaken for a failure to capture evidence.
   */
  /**
   * Hold a result against size-based eviction for `ttlMs`.
   *
   * Eviction removes the oldest results first, which is exactly what a cross-turn pointer names,
   * so anything a delivery told the model it could read back has to be held for as long as that
   * promise stands. The marker is the same one the native capture writes,
   * `leases/<result>.<expiry in ms>`, and retention drops it once it has expired. Best effort: a
   * store that cannot take the lease must not fail the delivery that asked for it.
   */
  public async lease(sessionId: string, resultId: string, ttlMs: number): Promise<void> {
    if (!/^[0-9A-Z]{8}$/.test(resultId) || !Number.isFinite(ttlMs) || ttlMs <= 0) return;
    const directory = path.join(this.home, "sessions", sessionId, "leases");
    const expiry = Date.now() + ttlMs;
    try {
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, resultId + "." + expiry), "", { flag: "w" });
    } catch (error) {
      process.stderr.write("[MANA storage] lease skipped for " + resultId + ": " + (error as Error).message + "\n");
    }
  }

  /** Pin verified targets atomically with respect to the eviction scan. Fail closed on I/O errors. */
  public async holdTargets(session: string, deps: readonly {id:string;textSha:string}[], expiresAt:number):Promise<boolean> {
    try {
      return await withFileLock(path.join(this.home,".proof-retention.lock"), async()=>{
        if (expiresAt<=Date.now() || !Number.isSafeInteger(expiresAt)) return false;
        const dir=path.join(this.home,"sessions",session,"leases");
        await fs.mkdir(dir,{recursive:true});
        for (const dep of deps) {
          if (!/^[0-9A-Z]{8}$/.test(dep.id)) return false;
          const target=await this.readReduced(session,dep.id);
          if (!target || createHash("sha256").update(target.text).digest("hex")!==dep.textSha) return false;
          await fs.writeFile(path.join(dir,dep.id+"."+expiresAt),"");
        }
        return expiresAt>Date.now();
      });
    } catch {return false;}
  }

  public async pruneIfDueBestEffort(intervalMs?: number): Promise<Error | undefined> {
    try {
      await this.pruneIfDue(intervalMs);
      return undefined;
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      process.stderr.write("[MANA storage] retention skipped: " + cause.message + "\n");
      return cause;
    }
  }

  public async pruneIfDue(intervalMs = 60 * 60 * 1000): Promise<void> {
    const marker = path.join(this.home, ".last-prune");
    const lock = path.join(this.home, ".prune.lock");
    let last = 0;
    try {
      last = Number.parseInt((await fs.readFile(marker, "utf8")).trim(), 10);
    } catch {
      last = 0;
    }
    if (Number.isFinite(last) && Date.now() - last < intervalMs) return;

    await withFileLock(lock, async () => {
      let lockedLast = 0;
      try {
        lockedLast = Number.parseInt((await fs.readFile(marker, "utf8")).trim(), 10);
      } catch {
        lockedLast = 0;
      }
      if (Number.isFinite(lockedLast) && Date.now() - lockedLast < intervalMs) return;
      await this.prune();
      await fs.mkdir(this.home, { recursive: true });
      await fs.writeFile(marker, `${Date.now()}\n`, "utf8");
    });
  }

  /** Records an agent-facing targeted retrieval for session-level retrieval-rate metrics. */
  public async recordRetrieval(
    sessionId: string,
    resultId: string | undefined,
    operation: "preview" | "report" | "show" | "grep" | "around" | "page" | "diagnostics" | "schema" | "state" | "pack" | "raw" | "search" | "delta" | "restore" | "skill" | "catalog" | "graph" | "bridge" | "continuity",
    source: "cli" | "mcp" | "internal" = "internal",
    payload?: string,
    schemaIncludesRun?: boolean,
    selection?: RecallSelection,
  ): Promise<void> {
    const sessionDir = path.join(this.home, "sessions", sessionId);
    const count=operation==="continuity"?countHookTokens:countTokens;
    const tokens = payload === undefined ? undefined : await count(payload);
    const feedback=source!=="internal" && (resultId || selection) ?
      await import("../context/recall-origin.js").then(m=>m.recallOrigin(this,sessionId,resultId,selection)).catch(()=>({origin:undefined,candidates:undefined})) : undefined;
    const origin=feedback?.origin;
    const file = path.join(sessionDir, "retrievals.jsonl");
    const lock = path.join(sessionDir, ".retrievals.lock");
    await withFileLock(lock, async () => {
      await fs.mkdir(sessionDir, { recursive: true });
      await fs.appendFile(
        file,
        `${JSON.stringify({ resultId, operation, source, tokens, schemaIncludesRun, candidates:feedback?.candidates,
          attribution:feedback?(origin?.engine.engine??"unattributed"):undefined,chargedTo:origin?.id, at: new Date().toISOString() })}\n`,
        "utf8",
      );
    });
    if(origin && tokens!==undefined){
      const {recordEngineCost}=await import("../context/engine-cost.js");
      const recall=source==="mcp" ? await countTokens(JSON.stringify({content:[{type:"text",text:payload}]})) : tokens;
      await recordEngineCost(this,origin.engine,sessionId+"/"+origin.id,{recall});
    }
  }

  /** Resolves an exact or unique-prefix result ID, including the `last` alias. */
  public async resolveResultId(sessionId: string, requested: string): Promise<string> {
    const dir = path.join(this.home, "sessions", sessionId, "results");
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const resultIds = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

    if (requested.toLowerCase() === "last") {
      const candidates = await Promise.all(resultIds.map(async (id) => {
        const paths = this.paths(sessionId, id);
        let completedAt = 0;
        try {
          const metadata = JSON.parse(await fs.readFile(paths.metadata, "utf8")) as CommandExecution;
          completedAt = Date.parse(metadata.finishedAt ?? metadata.startedAt);
        } catch {
          completedAt = (await fs.stat(paths.directory)).birthtimeMs;
        }
        return { id, completedAt };
      }));
      candidates.sort((a, b) => b.completedAt - a.completedAt);
      const id = candidates[0]?.id;
      if (!id) throw new Error("No Mana result exists for this session.");
      await this.touchResult(sessionId, id);
      return id;
    }

    const normalized = requested.toUpperCase();
    if (resultIds.includes(normalized)) {
      await this.touchResult(sessionId, normalized);
      return normalized;
    }
    const matches = resultIds.filter((id) => id.startsWith(normalized));
    if (matches.length === 1) {
      await this.touchResult(sessionId, matches[0]!);
      return matches[0]!;
    }
    if (matches.length === 0) throw new Error(`Unknown or expired result ID: ${requested}`);
    throw new Error(`Ambiguous result prefix: ${requested}`);
  }

  /** Touches the result directory so size eviction behaves approximately like LRU. */
  public async touchResult(sessionId: string, resultId: string): Promise<void> {
    const paths=this.paths(sessionId,resultId);
    const metadata=await fs.readFile(paths.metadata,"utf8").catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return "";throw e;});
    if(metadata){
      const m=JSON.parse(metadata);
      if(m.nativeSchema===1){
        if(m.id!==resultId||m.sessionId!==sessionId)throw Error("Native evidence scope mismatch");
        const hashes=[];
        for(const channel of ["stdout","stderr"] as const){
          const hash=createHash("sha256");let size=0;
          for await(const chunk of createReadStream(paths[channel])){size+=chunk.length;if(size>64*1024*1024)throw Error("Native evidence exceeds limit");hash.update(chunk);}
          const digest=hash.digest("hex");if(digest!==m.streamHashes?.[channel])throw Error("Native evidence integrity mismatch");hashes.push(digest);
        }
        if(createHash("sha256").update(hashes.join(":")).digest("hex")!==m.rawSha256)throw Error("Native evidence pair mismatch");
      }
    }
    const now = new Date();
    await fs.utimes(this.paths(sessionId, resultId).directory, now, now).catch(() => undefined);
  }
}
