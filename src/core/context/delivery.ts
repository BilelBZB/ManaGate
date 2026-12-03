import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { CommandExecution, ManaResult } from "../../domain/types.js";
import { countTokens } from "../metrics/tokenizer.js";
import type { ResultStore } from "../storage/store.js";
import {
  deltaInput,
  evidenceHash,
  makeRawDelta,
  restoreRawDelta,
} from "./raw-delta.js";
import { generatePreview } from "./claude-result-budget.js";
import { encodeTable } from "./codec.js";
import { noveltyPreview } from "./novelty.js";
import { scanSignals } from "./signals.js";

const sha = (str: string) => createHash("sha256").update(str).digest("hex");
export interface Anchor {
  id: string;
  scope: string;
  raw: string;
  semantic: string;
  at: number;
}
export type DeliveryMode =
  | "full"
  | "reference"
  | "delta"
  | "unchanged"
  | "table";
export interface DeliveryInfo {
  mode: DeliveryMode;
  rawSha256: string;
  base?: string;
  budget: number;
  tokens: number;
  headerTokens: number;
  fullTokens: number;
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
        semanticText,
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
  const fullTokens = await countTokens(text);
  let cost = fullTokens;
  const requested = Number(process.env.MANA_CONTEXT_BUDGET ?? 768);
  if (!Number.isInteger(requested) || requested < 64 || requested > 65536)
    throw new Error("MANA_CONTEXT_BUDGET must be 64..65536");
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
  const offer = async (
    candidate: string,
    kind: DeliveryMode,
    baseId?: string,
  ) => {
    const tokens = await countTokens(candidate);
    if (tokens < cost) {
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
    (fullTokens >= 64 || result.rawTokenEstimate >= 256) &&
    process.env.MANA_CONTEXT_MODE !== "reduce"
  ) {
    const equal = history.find(
      (old) =>
        old.scope === anchor.scope &&
        old.raw === anchor.raw &&
        old.semantic === anchor.semantic,
    );
    const previous = equal ?? prior;
    const paths = store.paths(execution.sessionId, anchor.id);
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
    if (equal && available) {
      await offer(
        lead + " unchanged=" + equal.id + " sha256=" + anchor.raw,
        "unchanged",
        equal.id,
      );
    } else {
      const normalize=(line:string)=>line.replace(/^\s*\[(?:ERROR|WARNING|WARN)\]\s*/,"").trim();
      const known=new Set(text.split(/\r?\n/).map(normalize));
      const missing:string[]=[];
      const inventory = await scanSignals(paths, goal,0,24,(line,stream,n)=>{
        const key=normalize(line);
        if(!key || known.has(key))return;
        known.add(key);
        if(!result.text.includes(key))missing.push(stream+":"+n+" "+line);
      });
      // A client may supply a completed text result without a numeric exit code.
      // Its reference keeps UNKNOWN explicit and both redacted streams remain retrievable.
      const clientStatusUnknown=result.status==="UNKNOWN" && execution.captureOrigin==="client" && execution.exitCode===null && !execution.timedOut && !execution.signal;
      const critical =
        inventory.total > 0 ||
        (result.status !== "PASS" && !clientStatusUnknown) ||
        !!result.diagnostics?.length;
      // Never replace a first failure with a preview. Include missing critical samples and a cursor when needed.
      if (critical) {
        if (missing.length) {
          text +=
            "\n" +
            missing.join("\n") +
            "\ncritical_lines=" +
            inventory.total +
            "; mana result diagnostics " +
            anchor.id +
            " 0";
          cost = await countTokens(text);
        }
      } else {
        if (
          result.kind !== "MAVEN" &&
          result.kind !== "LIQUIBASE" &&
          (await fs.stat(paths.stdout)).size <= 2 * 1024 * 1024 &&
          (await fs.stat(paths.stderr)).size === 0
        ) {
          const table = encodeTable(await fs.readFile(paths.stdout, "utf8"));
          if (table) await offer(lead + "\n" + table, "table");
        }
        if (
          prior &&
          available &&
          result.kind !== "MAVEN" &&
          result.kind !== "LIQUIBASE"
        ) {
          const [old, now] = await Promise.all([
            deltaInput(oldPaths!).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return undefined;throw e;}),
            deltaInput(paths),
          ]);
          if (old && now) {
            const patch = makeRawDelta(old, now);
            if (patch.base === prior.raw && patch.target === anchor.raw) {
              restoreRawDelta(old, patch);
              await offer(
                lead +
                  " base_result=" +
                  prior.id +
                  "\n" +
                  JSON.stringify(patch),
                "delta",
                prior.id,
              );
            }
          }
        }
        if (cost > budget && !base) {
          const prefix = noveltyPreview(
            generatePreview(result.text, Math.min(640, budget)).preview,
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
        }
      }
    }
  }
  return { text, mode, base, budget, fullTokens };
}
