import {createHash} from "node:crypto";
import type {Anchor} from "./delivery.js";
import type {ResultStore} from "../storage/store.js";
import {dedupBlocks, type SpanBlock} from "./span-dedup.js";
import {isCriticalLine} from "./signals.js";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

interface SpanSegment { target: string; source: number; marker: number; length: number; delta: number }
/** Internal receipt. Ranges count LF-separated lines from zero, retaining CR bytes in the text. */
export interface SpanContract {
  version: "mana.span.v1"; session: string; consumer: string; generation: number; expiresAt: number;
  dependencies: {id: string; textSha: string}[]; segments: SpanSegment[]; bodySha: string; expandedSha: string;
}

/** Rebuild the redacted body from authenticated targets. Undefined requests the complete stored observation. */
export function expandSpanBody(contract: SpanContract, body: string, targets: ReadonlyMap<string,string>,
  context: {session: string; consumer: string; generation: number; now: number}): string | undefined {
  if (contract.version !== "mana.span.v1" || context.session !== contract.session || context.consumer !== contract.consumer ||
      context.generation !== contract.generation || context.now >= contract.expiresAt || sha(body) !== contract.bodySha) return;
  const lines = body.split("\n"), byTarget = new Map<string,string[]>();
  for (const dep of contract.dependencies) {
    const target = targets.get(dep.id);
    if (target === undefined || sha(target) !== dep.textSha) return;
    byTarget.set(dep.id,target.split("\n"));
  }
  const expanded: string[] = [];
  let cursor = 0;
  for (const seg of contract.segments) {
    const source = byTarget.get(seg.target);
    if (!source || ![seg.source,seg.marker,seg.length,seg.delta].every(Number.isSafeInteger) ||
        seg.source < 0 || seg.marker < cursor || seg.marker >= lines.length || seg.length < 1 || seg.source+seg.length > source.length) return;
    while (cursor < seg.marker) expanded.push(lines[cursor++]!);
    cursor++;
    for (let i=seg.source; i<seg.source+seg.length; i++) {
      const line=source[i]!;
      expanded.push(seg.delta ? line.replace(/^[1-9]\d{0,17}(?=[:\t])/, n => Number.isSafeInteger(Number(n)) ? String(Number(n)+seg.delta) : n) : line);
    }
  }
  const result=expanded.concat(lines.slice(cursor)).join("\n");
  return sha(result)===contract.expandedSha ? result : undefined;
}
/** Recheck scoped anchors while holding the session lock, before exposing a speculative choice. */
export function targetsStillPresented(contract: SpanContract, history: readonly Anchor[], anchor: Anchor): boolean {
  return Date.now() < contract.expiresAt && contract.dependencies.every(dep => history.some(old =>
    old.id === dep.id && old.presented !== false && old.mode === "full" && old.textSha === dep.textSha &&
    old.consumer === anchor.consumer && old.generation === anchor.generation));
}

/** Earlier observations consulted as fold targets. Bounded so selection stays cheap. */
const SPAN_DEDUP_CORPUS = 8;
/**
 * How long a result named by a pointer is held against size-based eviction.
 *
 * The same window that makes a pointer eligible, below: past it the observation is no longer a
 * fold target, so the promise it carried has lapsed and retention may reclaim it.
 */
export const SPAN_REFERENCE_TTL_MS = 30 * 60 * 1000;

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
  const diagnostics = span.filter(isCriticalLine);
  if (!diagnostics.length) return "";
  // Moving a failure or embedding a long list of errors makes a pointer a worse diagnostic view.
  if (delta !== 0 || diagnostics.length > 3 || diagnostics.some(line => line.length > 240)) return false;
  return diagnostics.join(" | ") + "; " + diagnostics.length + (diagnostics.length === 1 ? " diagnostic" : " diagnostics");
}

/**
 * Replace runs this consumer has already been shown verbatim by a one-line pointer.
 *
 * Only observations delivered in `full` mode are consulted: their complete text is in the model's
 * context, so the pointer names something the model can actually read back. `history` is already
 * restricted to the same consumer, the same compaction generation and the last 30 minutes, so a
 * compaction (generation + 1) invalidates every pointer and the next delivery is complete again.
 * Every target is redacted. A moved diagnostic stays visible at its new coordinates.
 */
export async function foldDeliveredSpans(
  text: string,
  anchor: Anchor,
  history: readonly Anchor[],
  sessionId: string,
  store: ResultStore,
): Promise<{ text: string; base: string; contract: SpanContract } | undefined> {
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
  const segments: SpanSegment[] = [];
  const { blocks, stats } = dedupBlocks([...corpus, { text, label: "result " + anchor.id }], {
    describeSpan: describeFoldedSpan,
    onFold: ({block,source,marker,length,delta}) => segments.push({target:corpus[block]!.label.slice(7),source,marker,length,delta}),
  });
  const folded = blocks.at(-1);
  if (!stats.spansFolded || folded === undefined || folded === text) return undefined;
  const ids = [...new Set(segments.map(segment => segment.target))];
  const dependencies = ids.map(id => ({ id, textSha: targets.find(target => target.id === id)!.textSha! }));
  const contract: SpanContract = {
    version: "mana.span.v1", session: sessionId, consumer: anchor.consumer!, generation: anchor.generation ?? 0,
    expiresAt: anchor.at + SPAN_REFERENCE_TTL_MS, dependencies, segments,
    bodySha: sha(folded), expandedSha: sha(text),
  };
  const targetsById = new Map(corpus.map(block => [block.label.slice(7),block.text]));
  if (expandSpanBody(contract, folded, targetsById, {session:sessionId, consumer:contract.consumer,
      generation:contract.generation, now:Date.now()}) === undefined) return;
  const single=segments.length===1?segments[0]:undefined;
  const commands=ids.map(id=>"mana result show "+id+(single?" "+(single.source+1)+"-"+(single.source+single.length):""));
  return {
    text: folded + "\nrecall: " + commands.join("\nrecall: "),
    base: ids[0]!, contract,
  };
}
