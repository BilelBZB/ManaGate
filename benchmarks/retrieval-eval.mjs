/**
 * Retrieval relevance benchmark v2 (R2/R2b), native engine only, zero provider call.
 *
 * Corpora (frozen JSON, hash recorded):
 *   - benchmarks/retrieval/annotated-v1.json — non-regression reference (gold = any of);
 *   - benchmarks/retrieval/tuning-v1.json — tuning corpus (required = all of), sources spread
 *     over three sessions, plus questions without a source (`"*"`) answered across evidence.
 *
 * Per question and mode:
 *   exit      the command exits 0 (any other code is a failure, never a hit);
 *   located   a returned hit covers a source line holding a required element, or the text holds one;
 *   complete  every required element is in what the agent has read;
 *   first     after the first call only; `after` after one bounded follow-up the agent can derive
 *             from the first answer alone: `recall <id> --lines <stream> <line-1> 3` on the first
 *             two hits (search modes), `result around <id> <first term> 2` (grep);
 *   tokens    exact o200k tokens of every answer read (`mana internal token-count`), first call
 *             and cumulative after the follow-up.
 * Modes: single-source questions — line, passage, hybrid, grep (`context search`, `result grep`);
 * questions without a source — `context find` (current session only), `context find --sessions`
 * and `context find --sessions --here` (Rust-only, across sessions).
 *
 * Sources are read at a pinned Git revision (`revision` in the corpus, or `--revision=<sha>`), so a
 * later edit of a source file never changes a frozen corpus.
 *
 * Usage: node benchmarks/retrieval-eval.mjs <mana-launcher> <corpus.json> [--revision=<sha>] [--out=<report.json>]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
const corpusFile = process.argv[3];
assert.ok(fs.existsSync(launcher) && corpusFile && fs.existsSync(corpusFile), "Usage: retrieval-eval.mjs <mana-launcher> <corpus.json>");
const corpusBytes = fs.readFileSync(corpusFile);
const corpus = JSON.parse(corpusBytes);
const v2 = corpus.format === "mana.retrieval-annotated.v2";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "retrieval-eval-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "retrieval-project-"));
spawnSync("git", ["init", "--quiet", project]);
const repo = process.cwd();
const mana = (args, session, input) => {
  const t = process.hrtime.bigint();
  const r = spawnSync(launcher, args, {cwd: project, encoding: "utf8", input, maxBuffer: 1 << 26,
    env: {...process.env, MANA_HOME: home, MANA_SESSION_ID: session}});
  return {status: r.status, out: r.stdout ?? "", err: r.stderr ?? "", ms: Number(process.hrtime.bigint() - t) / 1e6};
};
// Sources: v1 = path string in one session; v2 = {file, session}.
const sources = Object.fromEntries(Object.entries(corpus.sources).map(([k, v]) => [k, typeof v === "string" ? {file: v, session: "retrieval-v1"} : v]));
const revision = process.argv.find((a) => a.startsWith("--revision="))?.slice(11) ?? corpus.revision;
assert.ok(revision, "pin the sources: --revision=<sha> or a revision in the corpus");
const show = (file) => { const r = spawnSync("git", ["show", `${revision}:${file}`], {cwd: repo, encoding: "utf8", maxBuffer: 1 << 26}); assert.equal(r.status, 0, r.stderr); return r.stdout; };
const ids = {}, lines = {}, info = {};
for (const [label, src] of Object.entries(sources)) {
  const text = show(src.file);
  lines[label] = text.split("\n");
  info[label] = {file: src.file, session: src.session, sha256: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text)};
  const now = new Date().toISOString();
  const r = mana(["observe", "-"], src.session, JSON.stringify({executable: "cat", args: [src.file], stdout: text, stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}));
  assert.equal(r.status, 0, r.err);
  // Small outputs are delivered raw, without a result line: take the newest stored result.
  const newest = () => fs.readdirSync(path.join(home, "sessions")).filter((d) => d === src.session || d.startsWith(src.session + "_"))
    .flatMap((d) => fs.readdirSync(path.join(home, "sessions", d, "results")).map((id) => [fs.statSync(path.join(home, "sessions", d, "results", id)).mtimeMs, id]))
    .sort((a, b) => b[0] - a[0])[0]?.[1];
  ids[label] = r.out.match(/result=([A-Z0-9]{8})/)?.[1] ?? newest();
  assert.ok(ids[label], "no result id for " + label);
}
const sessionOf = {};
for (const [label, src] of Object.entries(sources)) sessionOf[ids[label]] = src.session;
// Required groups: v2 = every element; v1 = one group, any gold.
const groups = (q) => v2 ? q.required.map((r) => [r]) : [q.gold];
// Excerpts mark matched terms as `[term]`; an agent reads through that marking. Only brackets
// around a word of the query (accent- and case-folded, prefix allowed) are removed; real brackets
// such as `[54,21]` or `[ERREUR]` stay.
const fold = (w) => w.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const unmark = (q, text) => { const words = (q.query.match(/[\p{L}\p{N}_]+/gu) ?? []).map(fold);
  return text.replace(/\[([^\[\]\s]+)\]/g, (m, t) => words.some((w) => fold(t).startsWith(w)) ? t : m); };
const satisfied = (q, text) => { const t = unmark(q, text); return groups(q).every((g) => g.some((x) => t.includes(x))); };
const anyElement = (q, text) => { const t = unmark(q, text); return groups(q).some((g) => g.some((x) => t.includes(x))); };
const goldLines = (label, q) => lines[label].flatMap((l, i) => groups(q).flat().some((x) => l.includes(x)) ? [i + 1] : []);
const parse = (out) => { try { return JSON.parse(out).hits ?? null; } catch { return null; } };
const evalSession = "retrieval-eval";
const modes = (q) => q.source !== "*" ? {
  line: () => ["context", "search", ids[q.source], q.query],
  passage: () => ["context", "search", ids[q.source], "--passages", q.query],
  hybrid: () => ["context", "search", ids[q.source], "--hybrid", q.query],
  grep: () => ["result", "grep", ids[q.source], ...q.terms],
} : {
  "find (session)": () => ["context", "find", q.query],
  "find --sessions": () => ["context", "find", "--sessions", q.query],
  "find --sessions --here": () => ["context", "find", "--sessions", "--here", q.query],
};
const rows = [];
const reads = []; // every text read, for exact token counts
for (const q of corpus.questions) for (const [mode, args] of Object.entries(modes(q))) {
  const session = q.source === "*" ? evalSession : sources[q.source].session;
  const first = mana(args(), session);
  const hits = parse(first.out);
  const label = q.source === "*" ? q.expect : q.source;
  const textFirst = hits ? hits.map((h) => h.excerpt).join("\n") : first.out;
  const gl = goldLines(label, q);
  const onExpected = (h) => !h.result || h.result === ids[label];
  const located = first.status === 0 && (anyElement(q, textFirst) && (!hits || hits.some(onExpected)) ||
    !!hits && hits.some((h) => onExpected(h) && gl.some((n) => n >= (h.from ?? h.line) && n <= (h.to ?? h.line))));
  const completeFirst = first.status === 0 && satisfied(q, textFirst);
  const readTexts = [first.out];
  let after = textFirst, calls = 1;
  if (first.status === 0 && !completeFirst) {
    if (hits) for (const h of hits.slice(0, 2)) {
      const id = h.result ?? ids[label];
      const line = h.from ?? h.line;
      if (!line) continue;
      const f = mana(["recall", id, "--lines", h.stream ?? "stdout", String(Math.max(1, line - 1)), String((h.to ? h.to - line : 0) + 3)], sessionOf[id] ?? session);
      calls++; readTexts.push(f.out);
      if (f.status === 0) after += "\n" + f.out;
    } else if (mode === "grep") {
      const f = mana(["result", "around", ids[label], q.terms[0], "2"], session);
      calls++; readTexts.push(f.out);
      if (f.status === 0) after += "\n" + f.out;
    }
  }
  const completeAfter = first.status === 0 && satisfied(q, after);
  rows.push({id: q.id, source: q.source, mode, status: first.status, exitOk: first.status === 0, located, completeFirst, completeAfter, calls,
    readIndex: [reads.length, reads.length + readTexts.length], ms: Math.round(first.ms)});
  reads.push(...readTexts);
}
// Exact token counts, one batch.
const counted = spawnSync(launcher, ["internal", "token-count"], {input: reads.map((t) => JSON.stringify(t)).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26});
assert.equal(counted.status, 0, counted.stderr);
const tokens = counted.stdout.trim().split("\n").map(Number);
assert.equal(tokens.length, reads.length);
for (const r of rows) {
  const [a, b] = r.readIndex;
  r.tokensFirst = tokens[a];
  r.tokensCumulative = tokens.slice(a, b).reduce((n, x) => n + x, 0);
  delete r.readIndex;
}
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const summary = [...new Set(rows.map((r) => r.mode))].map((mode) => {
  const m = rows.filter((r) => r.mode === mode);
  const count = (k) => m.filter((r) => r[k]).length;
  return {mode, questions: m.length, exitOk: count("exitOk"), located: count("located"), completeFirst: count("completeFirst"), completeAfter: count("completeAfter"),
    tokensFirst: m.reduce((n, r) => n + r.tokensFirst, 0), tokensCumulative: m.reduce((n, r) => n + r.tokensCumulative, 0),
    medianMs: median(m.map((r) => r.ms)), incomplete: m.filter((r) => !r.completeAfter).map((r) => r.id)};
});
const report = {format: "mana.retrieval-eval-report.v2", platform: process.platform,
  corpus: {file: corpusFile, role: corpus.role ?? "non-regression", revision, sha256: createHash("sha256").update(corpusBytes).digest("hex"), questions: corpus.questions.length},
  sources: info, summary, rows};
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
for (const s of summary) console.log(`${s.mode.padEnd(24)} exit ${s.exitOk}/${s.questions} located ${s.located} complete ${s.completeFirst}->${s.completeAfter} tokens ${s.tokensFirst}->${s.tokensCumulative} ms ${s.medianMs} missing ${s.incomplete.join(",")}`);
