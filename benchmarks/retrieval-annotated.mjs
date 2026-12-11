/**
 * Independent retrieval relevance evaluation (R2/R2b), native engine only.
 *
 * The questions and their gold answers are frozen in benchmarks/retrieval/annotated-v1.json
 * (annotated from the corpus before any engine ran on them; the file hash is recorded). Each
 * source is stored as one result through `mana observe -`, then every question is asked to each
 * retrieval mode of the Rust launcher:
 *   line      `mana context search <id> <query>`
 *   passage   `mana context search <id> --passages <query>`
 *   hybrid    `mana context search <id> --hybrid <query>`
 *   grep      `mana result grep <id> <terms…>` (the literal terms an agent would type)
 * A hit means the mode returned the answer: a gold string appears verbatim in what it returns,
 * or (search modes) a returned hit covers a source line holding a gold string. The second rule
 * exists because line excerpts mark matched terms as `[term]`, which breaks verbatim matching
 * without hiding the answer. Both are reported (`verbatim`, `located`). Per mode: hits, returned
 * bytes (exact, no token estimate), latency. Graph search indexes source
 * workspaces, not stored outputs, so it is out of scope here (see graph contracts).
 *
 * Usage: node benchmarks/retrieval-annotated.mjs <mana-launcher> [--out=<report.json>]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: retrieval-annotated.mjs <mana-launcher>");
const setFile = "benchmarks/retrieval/annotated-v1.json";
const setBytes = fs.readFileSync(setFile);
const set = JSON.parse(setBytes);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "retrieval-annotated-"));
const env = {...process.env, MANA_HOME: home};
const mana = (args, input) => {
  const t = process.hrtime.bigint();
  const r = spawnSync(launcher, args, {encoding: "utf8", env, input, maxBuffer: 1 << 26});
  return {status: r.status, out: r.stdout ?? "", err: r.stderr ?? "", ms: Number(process.hrtime.bigint() - t) / 1e6};
};
const ids = {}, corpus = {}, lines = {};
for (const [label, file] of Object.entries(set.sources)) {
  const text = fs.readFileSync(file, "utf8");
  lines[label] = text.split("\n");
  corpus[label] = {file, sha256: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text)};
  const now = new Date().toISOString();
  const r = mana(["observe", "-"], JSON.stringify({executable: "cat", args: [file], stdout: text, stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}));
  assert.equal(r.status, 0, r.err);
  ids[label] = r.out.match(/result=([A-Z0-9]{8})/)?.[1];
  assert.ok(ids[label], "no result id for " + label);
}
const modes = {
  line: (q) => ["context", "search", ids[q.source], q.query],
  passage: (q) => ["context", "search", ids[q.source], "--passages", q.query],
  hybrid: (q) => ["context", "search", ids[q.source], "--hybrid", q.query],
  grep: (q) => ["result", "grep", ids[q.source], ...q.terms],
};
// The JSON modes escape their excerpts; compare against decoded text.
const parsed = (out) => { try { return JSON.parse(out).hits; } catch { return null; } };
const goldLines = (q) => lines[q.source].flatMap((l, i) => q.gold.some((g) => l.includes(g)) ? [i + 1] : []);
const rows = [];
for (const q of set.questions) for (const [mode, args] of Object.entries(modes)) {
  const r = mana(args(q));
  const hits = parsed(r.out);
  const text = hits ? hits.map((h) => h.excerpt).join("\n") : r.out;
  const verbatim = q.gold.some((g) => text.includes(g));
  const gl = goldLines(q);
  const located = !!hits && hits.some((h) => gl.some((n) => n >= (h.from ?? h.line) && n <= (h.to ?? h.line)));
  rows.push({id: q.id, source: q.source, mode, status: r.status, hit: verbatim || located, verbatim, located, bytes: Buffer.byteLength(r.out), ms: Math.round(r.ms)});
}
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
const summary = Object.keys(modes).map((mode) => {
  const m = rows.filter((r) => r.mode === mode);
  return {mode, hits: m.filter((r) => r.hit).length, questions: m.length, totalBytes: m.reduce((n, r) => n + r.bytes, 0),
    medianBytes: median(m.map((r) => r.bytes)), medianMs: median(m.map((r) => r.ms)), misses: m.filter((r) => !r.hit).map((r) => r.id)};
});
const report = {format: "mana.retrieval-annotated-report.v1", platform: process.platform,
  questionSet: {file: setFile, sha256: createHash("sha256").update(setBytes).digest("hex"), questions: set.questions.length},
  corpus, summary, rows};
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(summary));
