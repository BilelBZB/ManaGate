/**
 * Diagnostic (not a qualification) of cross-session `context find` on a corpus's `"*"` questions.
 * It uses the answer key ON PURPOSE, to explain where the expected evidence is lost:
 *   - terms kept after the 12-word cut and the stop-word filter (mirror of native query_words /
 *     the line-mode filter, for display only);
 *   - the same query on every source with `context search` (line mode): rank of the first hit
 *     covering an expected line, `allTerms` of that hit;
 *   - `context find --sessions`: order, source and allTerms of the returned hits, session
 *     recency order;
 *   - environment variables that change the mode.
 * Usage: node benchmarks/retrieval-find-sessions-diagnostic.mjs <mana> <corpus.json> [--out=<file>]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
const corpus = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "find-diag-"));
const home = path.join(work, "home"), project = path.join(work, "project");
fs.mkdirSync(home); fs.mkdirSync(project); spawnSync("git", ["init", "-q", project]);
const env = {...process.env, MANA_HOME: home};
delete env.MANA_RETRIEVAL_MODE;
const run = (args, session) => { const r = spawnSync(launcher, args, {cwd: project, encoding: "utf8", maxBuffer: 1 << 26, env: {...env, MANA_SESSION_ID: session}}); return {status: r.status, out: r.stdout, err: r.stderr}; };
const ids = {}, lines = {}, label = {};
for (const [k, src] of Object.entries(corpus.sources)) {
  const text = spawnSync("git", ["show", `${corpus.revision}:${src.file}`], {encoding: "utf8", maxBuffer: 1 << 26}).stdout;
  lines[k] = text.split("\n");
  // Stored id = the result directory this observation created (never read from the delivered
  // text, which may itself contain `result=XXXXXXXX`).
  const stored = () => new Set(fs.existsSync(path.join(home, "sessions")) ? fs.readdirSync(path.join(home, "sessions")).filter((d) => d.startsWith(src.session + "_"))
    .flatMap((d) => fs.existsSync(path.join(home, "sessions", d, "results")) ? fs.readdirSync(path.join(home, "sessions", d, "results")) : []) : []);
  const before = stored();
  const now = new Date().toISOString();
  const r = spawnSync(launcher, ["observe", "-"], {cwd: project, encoding: "utf8", input: JSON.stringify({executable: "cat", args: [src.file], stdout: text, stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}), env: {...env, MANA_SESSION_ID: src.session}});
  assert.equal(r.status, 0, r.stderr);
  const created = [...stored()].filter((id) => !before.has(id));
  assert.equal(created.length, 1, "one stored result per source");
  ids[k] = created[0];
  label[ids[k]] = k;
}
const recency = [...new Set(fs.readdirSync(path.join(home, "sessions")).map((d) => [fs.statSync(path.join(home, "sessions", d, "results")).mtimeMs, d]).sort((a, b) => b[0] - a[0]).map(([, d]) => d.replace(/_[0-9a-f]+$/, "")))];
const STOP = "a an the and or of to in on at by is be it as do i for are but not you all can how its who did with this that from have which where what does when les des une pour dans avec".split(" ");
const words = (q) => (q.match(/[\p{L}\p{N}_]+/gu) ?? []);
const kept = (ws) => ws.filter((w) => { const l = w.toLowerCase(); const single = [...l].length === 1; return !(single && w === l || !single && STOP.includes(l)); });
const report = {env: {MANA_RETRIEVAL_MODE: process.env.MANA_RETRIEVAL_MODE ?? null, effectiveMode: "line (MANA_RETRIEVAL_MODE unset)"}, sessionRecency: recency, questions: []};
for (const q of corpus.questions.filter((x) => x.source === "*")) {
  const all = words(q.query), first12 = all.slice(0, 12);
  const gold = (k) => lines[k].flatMap((l, i) => q.required.some((x) => l.includes(x)) ? [i + 1] : []);
  const perSource = {};
  for (const k of Object.keys(ids)) {
    const r = run(["context", "search", ids[k], q.query], corpus.sources[k].session);
    const hits = JSON.parse(r.out).hits;
    const g = gold(k);
    const at = hits.findIndex((h) => g.includes(h.line));
    perSource[k] = {hits: hits.length, allTermsHits: hits.filter((h) => h.allTerms === 1).length, firstExpectedRank: at < 0 ? null : at + 1,
      firstExpectedAllTerms: at < 0 ? null : hits[at].allTerms, topRank: hits[0]?.rank ?? null, top: hits.slice(0, 2).map((h) => `${h.line}:${h.excerpt.slice(0, 60)}`)};
  }
  const f = JSON.parse(run(["context", "find", "--sessions", q.query], "diag-eval").out);
  report.questions.push({id: q.id, language: q.language, expect: q.expect, words: all.length, cutAt12: all.slice(12), keptOf12: kept(first12), droppedStop: first12.filter((w) => !kept([w]).length),
    keptIfNoCut: kept(all), expectedLines: gold(q.expect), perSource,
    findSessions: f.hits.map((h, i) => ({rank: i + 1, source: label[h.result], line: h.line, allTerms: h.allTerms, score: +h.score.toFixed(5), expectedLine: label[h.result] === q.expect && gold(q.expect).includes(h.line)}))});
}
const text = JSON.stringify(report, null, 1);
if (out) fs.writeFileSync(out, text + "\n");
console.log(text);
