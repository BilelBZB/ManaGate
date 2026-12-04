import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

import { GoalAnchors } from "./goal-anchors.js";

const signature =
  /\b(?:ERROR|ERREUR|FATAL|WARN(?:ING)?|SQLSTATE|ORA-\d+|TS\d{3,}|NG\d{3,}|assertion|traceback|permission denied|access denied|not found|refused|cannot|invalid|failed(?![=:]0)|failure|exception|caused by)\b|\w+(?:Exception|Error)\b|\.(?:java|ts):\[?\d+/i;

/**
 * Whether a line carries a diagnostic, by the same rule `scanSignals` uses to select evidence.
 *
 * Shared so a representation that rewrites ordinary lines, such as cross-turn span folding,
 * can refuse to touch the lines a developer is actually looking for.
 */
export function isCriticalLine(line: string): boolean {
  return signature.test(stripVTControlCharacters(line));
}

/** Select redacted RAW lines with original stream/line provenance. Include stderr and diagnostic continuations. */
export async function scanSignals(
  paths: { stdout: string; stderr: string },
  goal: string,
  offset = 0,
  limit = 24,
  onCritical?: (line:string,stream:"stdout"|"stderr",lineNo:number)=>void,
) {
  const anchors = new GoalAnchors(goal);
  const signals: string[] = [];
  let total = 0,
    chars = 0,
    clipped = 0;
  for (const stream of ["stdout", "stderr"] as const) {
    const handle = createReadStream(paths[stream], { encoding: "utf8" });
    let lineNo = 0,
      continuation = 0;
    try {
      for await (const line of createInterface({
        input: handle,
        crlfDelay: Infinity,
      })) {
        lineNo++;
        const clean = stripVTControlCharacters(line);
        if (!clean.trim()) {
          continuation = 0;
          continue;
        }
        const critical = stream === "stderr" || signature.test(clean);
        if (critical || continuation > 0) {
          onCritical?.(clean,stream,lineNo);
          if (total >= offset && signals.length < limit && chars < 24000) {
            const preview = clean.slice(0, 1600);
            if (preview.length < clean.length) clipped++;
            const entry = stream + ":" + lineNo + " " + preview;
            signals.push(entry);
            chars += entry.length;
          }
          total++;
          continuation = critical ? 1 : 0;
        } else {
          anchors.add(clean, lineNo);
        }
      }
    } finally {
      handle.destroy();
    }
  }
  return {
    total,
    signals,
    relevant: anchors.render(),
    clipped,
    nextOffset:
      offset + signals.length < total ? offset + signals.length : null,
  };
}
