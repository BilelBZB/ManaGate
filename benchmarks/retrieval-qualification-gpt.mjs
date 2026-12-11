/**
 * Qualification adapter for the GPT retrieval holdout (docs/r2c/QUALIF_RETRIEVAL_GPT_V1.md).
 * Native engine only, zero provider call, no change to the product.
 *
 * Two strictly ordered phases:
 *   1. READ: every question runs with a blind view (id, source label or "*", language, query,
 *      terms). The first call is the one of benchmarks/retrieval-eval.mjs; the bounded re-read
 *      plan is fixed and never looks at `required`, `expect` or `evidenceSection`:
 *        - search modes (line, passage, hybrid, find*): re-read the first two valid hits, in
 *          returned order, over their announced range plus one line before and after, capped at
 *          40 lines (a cut is recorded). A valid hit names a stream and a line, and a result id:
 *          its own, the answer's top-level one, or, for a designated source, that source's id.
 *          A cross-session hit is re-read only through the result id and session it returns.
 *        - grep: one `result around <id> <first frozen term> 2`.
 *      Re-reads do not depend on whether the first answer looks complete (that would need the key).
 *      Every call, including useless or failed ones, is kept with its exit code and output.
 *   2. GRADE: the key is opened only after every transcript is written. The grader judges the
 *      reads already made; it decides neither queries nor calls.
 *
 * Verdict per question and mode: `technical-failure` (first call exit != 0 or invalid answer
 * JSON), `incomplete`, `complete`. A failed re-read is recorded separately and contributes
 * nothing. Completeness requires every required element in text from the expected evidence.
 *
 * Retrieval mode: the default parcours, or `--retrieval-mode=hybrid` (MANA_RETRIEVAL_MODE=hybrid
 * for every call). An inherited MANA_RETRIEVAL_MODE is ignored, so the two are never mixed.
 * The `expanded` field of a cross-session answer (bilingual expansion) is reported per row; its
 * tokens are part of the delivered text and therefore of every token count.
 *
 * Usage: node benchmarks/retrieval-qualification-gpt.mjs <mana-launcher> <corpus.json> --out=<dir> [--retrieval-mode=default|hybrid]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

/** Fields the read phase may see. Anything else belongs to the grader. */
export const BLIND_FIELDS = ["id", "source", "language", "query", "terms"];
/** Re-read cap, in lines, for one hit. */
export const MAX_LINES = 40;
/** Hits re-read after a search. */
export const MAX_HITS = 2;

/** A frozen copy of the question restricted to what a searcher may know. */
export function blindView(q) {
  const view = {};
  for (const k of BLIND_FIELDS) if (Object.hasOwn(q, k)) view[k] = Array.isArray(q[k]) ? Object.freeze([...q[k]]) : q[k];
  return Object.freeze(view);
}

/** Command of the first call, identical to benchmarks/retrieval-eval.mjs. */
export function modes(q, ids) {
  return q.source !== "*" ? {
    line: ["context", "search", ids[q.source], q.query],
    passage: ["context", "search", ids[q.source], "--passages", q.query],
    hybrid: ["context", "search", ids[q.source], "--hybrid", q.query],
    grep: ["result", "grep", ids[q.source], ...q.terms],
  } : {
    "find (session)": ["context", "find", q.query],
    "find --sessions": ["context", "find", "--sessions", q.query],
    "find --sessions --here": ["context", "find", "--sessions", "--here", q.query],
  };
}

/** Parse a search answer: `{ok, top, hits}`; `ok` is false for anything but `{hits: [...]}`. */
export function parseSearch(out) {
  try {
    const v = JSON.parse(out);
    if (!v || typeof v !== "object" || !Array.isArray(v.hits)) return {ok: false, top: null, hits: null};
    return {ok: true, top: v, hits: v.hits};
  } catch { return {ok: false, top: null, hits: null}; }
}

/**
 * The fixed re-read plan, from the blind view and the first answer only.
 * Returns `{rereads: [{args, session, target, cut}], skipped: [reason]}`.
 */
export function planRereads(blind, mode, first, ctx) {
  assert.ok(Object.isFrozen(blind), "the planner takes a blind view");
  const plan = {rereads: [], skipped: []};
  if (first.status !== 0) { plan.skipped.push("first call failed"); return plan; }
  if (mode === "grep") {
    plan.rereads.push({args: ["result", "around", ctx.ids[blind.source], blind.terms[0], "2"], session: ctx.sessionOfSource[blind.source],
      target: {result: ctx.ids[blind.source], stream: null, from: null, to: null}, cut: false});
    return plan;
  }
  const parsed = parseSearch(first.out);
  if (!parsed.ok) { plan.skipped.push("invalid answer JSON"); return plan; }
  if (parsed.hits.length === 0) { plan.skipped.push("no hit"); return plan; }
  let taken = 0;
  for (const h of parsed.hits) {
    if (taken === MAX_HITS) break;
    const line = Number.isInteger(h?.from) ? h.from : h?.line;
    const to = Number.isInteger(h?.to) ? h.to : line;
    const stream = typeof h?.stream === "string" ? h.stream : null;
    let result = typeof h?.result === "string" ? h.result : (typeof parsed.top.result === "string" ? parsed.top.result : null);
    let session = typeof h?.session === "string" ? h.session : null;
    if (blind.source !== "*") { result ??= ctx.ids[blind.source]; session ??= ctx.sessionOfSource[blind.source]; }
    if (!Number.isInteger(line) || line < 1 || !Number.isInteger(to) || to < line || !stream || !result || !session) {
      plan.skipped.push("hit without a usable target"); continue;
    }
    const start = Math.max(1, line - 1), end = to + 1, wanted = end - start + 1;
    plan.rereads.push({args: ["recall", result, "--lines", stream, String(start), String(Math.min(wanted, MAX_LINES))], session,
      target: {result, stream, from: start, to: start + Math.min(wanted, MAX_LINES) - 1}, cut: wanted > MAX_LINES});
    taken++;
  }
  return plan;
}

/** Text an agent reads from a call: excerpts for a search answer, `text` for a recall, else stdout. */
export function displayed(kind, call) {
  if (call.status !== 0) return null;
  if (kind === "search") { const p = parseSearch(call.out); return p.ok ? p.hits.map((h) => ({result: h.result ?? p.top.result ?? null, text: String(h.excerpt ?? "")})) : null; }
  if (kind === "recall") { try { const v = JSON.parse(call.out); return typeof v.text === "string" ? [{result: null, text: v.text}] : null; } catch { return null; } }
  return [{result: null, text: call.out}];
}

/** Read phase for one question and mode. Never receives the key. */
export function readQuestion(blind, mode, args, ctx, run) {
  const session = blind.source === "*" ? ctx.evalSession : ctx.sessionOfSource[blind.source];
  const first = {args, session, ...run(args, session)};
  const plan = planRereads(blind, mode, first, ctx);
  const rereads = plan.rereads.map((r) => ({...r, ...run(r.args, r.session)}));
  return {id: blind.id, mode, kind: mode === "grep" ? "grep" : "search", designated: blind.source !== "*" ? ctx.ids[blind.source] : null,
    first, rereads, skipped: plan.skipped};
}

// Matched query words come back as `[word]`; the reader sees through that marking (same rule as
// retrieval-eval.mjs: only brackets around a query word, folded, prefix allowed).
const fold = (w) => w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const unmark = (query, text) => { const words = (query.match(/[\p{L}\p{N}_]+/gu) ?? []).map(fold);
  return text.replace(/\[([^\[\]\s]+)\]/g, (m, t) => words.some((w) => fold(t).startsWith(w)) ? t : m); };

/**
 * Grade one transcript with the key. `ctx.ids[label]` is the lab's result id of each source,
 * `ctx.lines[label]` the source lines. Returns the per-question/mode row (tokens added later).
 */
export function grade(q, t, ctx) {
  const label = q.source === "*" ? q.expect : q.source;
  const expectedId = ctx.ids[label];
  const goldLines = ctx.lines[label].flatMap((l, i) => q.required.some((x) => l.includes(x)) ? [i + 1] : []);
  const firstKind = t.kind === "grep" ? "grep" : "search";
  const firstParsed = firstKind === "search" ? parseSearch(t.first.out) : null;
  const firstTechnical = t.first.status !== 0 ? `exit ${t.first.status}` : (firstParsed && !firstParsed.ok ? "invalid answer JSON" : null);
  // Pieces with provenance: [{text, from: resultId|null, call}]
  const pieces = [];
  const firstShown = firstTechnical ? null : displayed(firstKind, t.first);
  for (const p of firstShown ?? []) pieces.push({text: unmark(q.query, p.text), from: p.result ?? t.designated, call: 0});
  const firstPieces = pieces.length;
  const rereadVerdicts = t.rereads.map((r, i) => {
    const shown = displayed(t.kind === "grep" ? "grep" : "recall", r);
    if (r.status !== 0) return {call: i + 1, args: r.args, status: r.status, verdict: "technical-failure", cut: r.cut};
    if (!shown) return {call: i + 1, args: r.args, status: r.status, verdict: "invalid recall JSON", cut: r.cut};
    for (const p of shown) pieces.push({text: p.text, from: r.target.result, call: i + 1});
    return {call: i + 1, args: r.args, status: r.status, verdict: "ok", cut: r.cut};
  });
  const elementsIn = (list) => q.required.map((x) => {
    const where = list.filter((p) => p.text.includes(x));
    return {required: x, found: where.length > 0, correctProvenance: where.some((p) => p.from === expectedId),
      provenance: [...new Set(where.map((p) => p.from === expectedId ? "expected" : `other:${p.from}`))]};
  });
  const firstElements = elementsIn(pieces.slice(0, firstPieces));
  const afterElements = elementsIn(pieces);
  const completeFirst = !firstTechnical && firstElements.every((e) => e.correctProvenance);
  const completeAfter = !firstTechnical && afterElements.every((e) => e.correctProvenance);
  // Located: a valid hit on the expected evidence covers a source line holding a required element.
  let located = false;
  if (!firstTechnical && firstParsed?.ok) {
    located = firstParsed.hits.some((h) => (h.result ?? firstParsed.top.result ?? t.designated) === expectedId &&
      goldLines.some((n) => n >= (h.from ?? h.line) && n <= (h.to ?? h.line)));
  } else if (!firstTechnical && t.kind === "grep") {
    located = firstElements.some((e) => e.correctProvenance);
  }
  const expanded = firstParsed?.ok && Array.isArray(firstParsed.top.expanded) ? firstParsed.top.expanded : null;
  return {id: q.id, language: q.language, source: q.source, expect: q.expect ?? null, mode: t.mode, expanded,
    verdict: firstTechnical ? "technical-failure" : (completeAfter ? "complete" : "incomplete"),
    firstCall: {args: t.first.args, status: t.first.status, technical: firstTechnical},
    located, completeFirst, completeAfter,
    requiredFoundFirst: firstElements.filter((e) => e.correctProvenance).length,
    requiredFound: afterElements.filter((e) => e.correctProvenance).length,
    requiredExpected: q.required.length,
    elements: afterElements, rereads: rereadVerdicts, skipped: t.skipped,
    calls: 1 + t.rereads.length, ms: Math.round(t.first.ms + t.rereads.reduce((n, r) => n + r.ms, 0))};
}

/** Every text delivered by a transcript, in call order: stdout, then stderr when non-empty. */
export const deliveredTexts = (t) => [t.first, ...t.rereads].map((c) => c.out + (c.err ? c.err : ""));

/**
 * Attach exact token counts. `counts` holds one number per delivered text, in order. A missing or
 * non-numeric count makes the row's cost incomplete (null), never zero.
 */
export function attachTokens(rows, transcripts, counts) {
  let k = 0;
  rows.forEach((row, i) => {
    const n = deliveredTexts(transcripts[i]).length;
    const slice = counts.slice(k, k + n); k += n;
    const complete = slice.length === n && slice.every((x) => Number.isInteger(x) && x >= 0);
    row.costComplete = complete;
    row.tokensFirst = complete ? slice[0] : null;
    row.tokensCumulative = complete ? slice.reduce((a, b) => a + b, 0) : null;
  });
  return rows;
}

/** Aggregates by mode and by language; tokens only over rows with a complete cost. */
export function summarize(rows) {
  const by = (key) => [...new Set(rows.map(key))].map((value) => {
    const m = rows.filter((r) => key(r) === value);
    const count = (f) => m.filter(f).length;
    return {value, rows: m.length, technicalFailures: count((r) => r.verdict === "technical-failure"), located: count((r) => r.located),
      completeFirst: count((r) => r.completeFirst), completeAfter: count((r) => r.completeAfter),
      requiredFound: m.reduce((n, r) => n + r.requiredFound, 0), requiredExpected: m.reduce((n, r) => n + r.requiredExpected, 0),
      calls: m.reduce((n, r) => n + r.calls, 0), costIncomplete: count((r) => !r.costComplete),
      tokensFirst: m.reduce((n, r) => n + (r.tokensFirst ?? 0), 0), tokensCumulative: m.reduce((n, r) => n + (r.tokensCumulative ?? 0), 0)};
  });
  return {byMode: by((r) => r.mode), byModeAndLanguage: by((r) => `${r.mode} | ${r.language}`)};
}

function main() {
  const launcher = path.resolve(process.argv[2] ?? "");
  const corpusFile = process.argv[3];
  const outDir = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
  assert.ok(fs.existsSync(launcher) && corpusFile && fs.existsSync(corpusFile) && outDir, "Usage: retrieval-qualification-gpt.mjs <mana> <corpus.json> --out=<dir>");
  fs.mkdirSync(outDir, {recursive: true});
  const retrievalMode = process.argv.find((a) => a.startsWith("--retrieval-mode="))?.slice(17) ?? "default";
  assert.ok(["default", "hybrid"].includes(retrievalMode), "--retrieval-mode=default|hybrid");
  const baseEnv = {...process.env};
  delete baseEnv.MANA_RETRIEVAL_MODE;
  if (retrievalMode === "hybrid") baseEnv.MANA_RETRIEVAL_MODE = "hybrid";
  const corpusBytes = fs.readFileSync(corpusFile);
  const corpus = JSON.parse(corpusBytes);
  const repo = process.cwd();
  const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "retrieval-qualif-"));
  const home = path.join(work, "home"), project = path.join(work, "project");
  fs.mkdirSync(home); fs.mkdirSync(project);
  spawnSync("git", ["init", "--quiet", project]);
  const run = (args, session, input) => {
    const t = process.hrtime.bigint();
    const r = spawnSync(launcher, args, {cwd: project, encoding: "utf8", input, maxBuffer: 1 << 26, env: {...baseEnv, MANA_HOME: home, MANA_SESSION_ID: session}});
    return {status: r.status, out: r.stdout ?? "", err: r.stderr ?? "", ms: Number(process.hrtime.bigint() - t) / 1e6};
  };
  // Lab setup: one observed `cat` per source, in its own session (as retrieval-eval.mjs).
  const ids = {}, lines = {}, sessionOfSource = {}, sources = {};
  for (const [label, src] of Object.entries(corpus.sources)) {
    const r0 = spawnSync("git", ["show", `${corpus.revision}:${src.file}`], {cwd: repo, encoding: "utf8", maxBuffer: 1 << 26});
    assert.equal(r0.status, 0, r0.stderr);
    const text = r0.stdout;
    lines[label] = text.split("\n");
    sources[label] = {file: src.file, session: src.session, sha256: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text)};
    // The stored result id is the one result directory this observation created. It is never
    // read from the delivered text: a small output is delivered raw, and its own content may
    // contain `result=XXXXXXXX` (README examples did; corrected 11 December 2026).
    const stored = () => new Set(fs.existsSync(path.join(home, "sessions")) ? fs.readdirSync(path.join(home, "sessions"))
      .filter((d) => d === src.session || d.startsWith(src.session + "_"))
      .flatMap((d) => fs.existsSync(path.join(home, "sessions", d, "results")) ? fs.readdirSync(path.join(home, "sessions", d, "results")) : []) : []);
    const before = stored();
    const now = new Date().toISOString();
    const r = run(["observe", "-"], src.session, JSON.stringify({executable: "cat", args: [src.file], stdout: text, stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}));
    assert.equal(r.status, 0, r.err);
    const created = [...stored()].filter((id) => !before.has(id));
    assert.equal(created.length, 1, `expected one stored result for ${label}, got ${created.length}`);
    ids[label] = created[0];
    assert.ok(ids[label], "no result id for " + label);
    sessionOfSource[label] = src.session;
    sources[label].resultId = ids[label];
  }
  const ctx = {ids, sessionOfSource, evalSession: "gpt-qual-eval"};
  // Phase 1: blind reads only.
  const transcripts = [];
  for (const q of corpus.questions) {
    const blind = blindView(q);
    for (const [mode, args] of Object.entries(modes(blind, ids))) transcripts.push(readQuestion(blind, mode, args, ctx, run));
  }
  fs.writeFileSync(path.join(outDir, "transcripts.json"), JSON.stringify(transcripts, null, 1) + "\n");
  // Phase 2: grade with the key.
  const rows = transcripts.map((t) => grade(corpus.questions.find((q) => q.id === t.id), t, {ids, lines}));
  const texts = transcripts.flatMap(deliveredTexts);
  const counted = spawnSync(launcher, ["internal", "token-count"], {input: texts.map((t) => JSON.stringify(t)).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26});
  const counts = counted.status === 0 ? counted.stdout.trim().split("\n").map(Number) : [];
  attachTokens(rows, transcripts, counts.length === texts.length ? counts : []);
  const launcherSha = createHash("sha256").update(fs.readFileSync(launcher)).digest("hex");
  const benchSha = createHash("sha256").update(fs.readFileSync(fileURLToPath(import.meta.url))).digest("hex");
  const report = {format: "mana.retrieval-qualification-gpt.v1", platform: process.platform, retrievalMode, launcher, launcherSha256: launcherSha, adapterSha256: benchSha,
    corpus: {file: corpusFile, role: corpus.role, revision: corpus.revision, sha256: createHash("sha256").update(corpusBytes).digest("hex"), questions: corpus.questions.length},
    plan: {maxHits: MAX_HITS, maxLines: MAX_LINES, blindFields: BLIND_FIELDS}, tokenCount: {status: counted.status, texts: texts.length, counts: counts.length},
    sources, work, summary: summarize(rows), rows};
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
  for (const s of report.summary.byMode) console.log(`${s.value.padEnd(24)} tech-fail ${s.technicalFailures} located ${s.located}/${s.rows} complete ${s.completeFirst}->${s.completeAfter} elements ${s.requiredFound}/${s.requiredExpected} calls ${s.calls} tokens ${s.tokensFirst}->${s.tokensCumulative}${s.costIncomplete ? ` cost-incomplete ${s.costIncomplete}` : ""}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
