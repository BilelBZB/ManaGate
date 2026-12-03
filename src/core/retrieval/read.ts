import { promises as fs } from "node:fs";
import { ResultStore } from "../storage/store.js";

export interface BoundedRawResult {
  readonly text: string;
  readonly totalLines: number;
  readonly shownLines: number;
  readonly truncated: boolean;
}

async function readCombined(sessionId: string, resultId: string, store: ResultStore): Promise<string> {
  const paths = store.paths(sessionId, resultId);
  const [stdout, stderr] = await Promise.all([
    fs.readFile(paths.stdout, "utf8"),
    fs.readFile(paths.stderr, "utf8"),
  ]);
  return stderr ? `${stdout}${stdout && !stdout.endsWith("\n") ? "\n" : ""}${stderr}` : stdout;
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
  await store.recordRetrieval(sessionId, resultId, "show", source, text);
  return {
    text,
    totalLines: lines.length,
    shownLines: shown.length,
    truncated,
  };
}

/** Returns up to `maxMatches` lines containing an exact literal pattern. */
export async function grepResult(
  sessionId: string,
  requestedId: string,
  pattern: string,
  maxMatches = 200,
  store = new ResultStore(),
  source: "cli" | "mcp" | "internal" = "internal",
): Promise<string> {
  const resultId = await store.resolveResultId(sessionId, requestedId);
  const raw = await readCombined(sessionId, resultId, store);
  const matches = raw.split(/\r?\n/).filter((line) => line.includes(pattern));
  const shown = matches.slice(0, maxMatches);
  const suffix = matches.length > shown.length ? `\n[MANA MATCHES TRUNCATED | shown=${shown.length} | total=${matches.length}]` : "";
  const text = shown.join("\n") + suffix;
  await store.recordRetrieval(sessionId, resultId, "grep", source, text);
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
  await store.recordRetrieval(sessionId, resultId, "around", source, text);
  return text;
}
