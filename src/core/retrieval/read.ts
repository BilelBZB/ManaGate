import {readCombined} from "./verified-raw.js";
import type {Range} from "../context/recall-origin.js";
import { ResultStore } from "../storage/store.js";

export interface BoundedRawResult {
  readonly text: string;
  readonly totalLines: number;
  readonly shownLines: number;
  readonly truncated: boolean;
}

/** Returns a bounded raw view suitable for an agent-facing tool. */
export async function boundedRaw(
  sessionId: string,
  requestedId: string,
  maxLines = 500,
  store = new ResultStore(),
  source: "cli" | "mcp" | "internal" = "internal",
): Promise<BoundedRawResult> {
  const resultId = await store.resolveResultId(sessionId, requestedId);
  const raw = await readCombined(sessionId, resultId, store);
  const lines = raw.split(/\r?\n/);
  const shown = lines.slice(0, Math.max(1, maxLines));
  const truncated = lines.length > shown.length;
  const suffix = truncated
    ? `\n[MANA RAW VIEW TRUNCATED | shown=${shown.length} | total=${lines.length} | use grep/around for targeted retrieval]`
    : "";
  const text = shown.join("\n") + suffix;
  await store.recordRetrieval(sessionId, resultId, "show", source, text,undefined,truncated?{kind:"raw",stream:"combined",ranges:[[0,shown.length]],text:raw}:{kind:"full"});
  return {
    text,
    totalLines: lines.length,
    shownLines: shown.length,
    truncated,
  };
}

/** Returns up to `maxMatches` lines containing an exact literal pattern. */
/** Match limit of one grep call: 200 per pattern, at most 1 000 (native `Store::grep_limit`). */
export function grepLimit(patterns: number): number {
  return Math.min(200 * Math.max(patterns, 1), 1000);
}

/**
 * Lines of the stored evidence that contain the literal pattern, or any of several patterns
 * (each line once, in stored order, exact text). With several patterns, those that match
 * nothing are named on a last line, so a miss is never silent.
 */
export async function grepResult(
  sessionId: string,
  requestedId: string,
  pattern: string | readonly string[],
  maxMatches = 200,
  store = new ResultStore(),
  source: "cli" | "mcp" | "internal" = "internal",
): Promise<string> {
  const resultId = await store.resolveResultId(sessionId, requestedId);
  const raw = await readCombined(sessionId, resultId, store);
  const patterns = typeof pattern === "string" ? [pattern] : [...pattern];
  const hit = patterns.map(() => false);
  const ranges:Range[]=[];
  const matches = raw.split(/\r?\n/).filter((line,i) => {
    let any=false;
    patterns.forEach((p,k)=>{if(line.includes(p)){hit[k]=true;any=true;}});
    if(!any)return false;
    if(ranges.length<maxMatches)ranges.push([i,i+1]);
    return true;
  });
  const shown = matches.slice(0, maxMatches);
  const suffix = matches.length > shown.length ? `\n[MANA MATCHES TRUNCATED | shown=${shown.length} | total=${matches.length}]` : "";
  const missed = patterns.length > 1 ? patterns.filter((_, k) => !hit[k]) : [];
  const text = shown.join("\n") + suffix + (missed.length ? `\n[MANA NO MATCH | ${missed.join(" | ")}]` : "");
  await store.recordRetrieval(sessionId, resultId, "grep", source, text,undefined,{kind:"raw",stream:"combined",ranges,text:raw});
  return text;
}

/** Returns a bounded context window around the first exact literal match. */
export async function aroundResult(
  sessionId: string,
  requestedId: string,
  pattern: string,
  radius = 20,
  store = new ResultStore(),
  source: "cli" | "mcp" | "internal" = "internal",
): Promise<string> {
  const resultId = await store.resolveResultId(sessionId, requestedId);
  const raw = await readCombined(sessionId, resultId, store);
  const lines = raw.split(/\r?\n/);
  const index = lines.findIndex((line) => line.includes(pattern));
  if (index < 0) throw new Error(`Pattern not found: ${pattern}`);
  const safeRadius = Math.min(Math.max(radius, 1), 100);
  const text = lines.slice(Math.max(0, index - safeRadius), index + safeRadius + 1).join("\n");
  await store.recordRetrieval(sessionId, resultId, "around", source, text,undefined,{kind:"raw",stream:"combined",ranges:[[Math.max(0,index-safeRadius),index+safeRadius+1]],text:raw});
  return text;
}
