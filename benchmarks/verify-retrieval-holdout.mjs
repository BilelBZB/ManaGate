/**
 * Read-only preflight of an independently annotated retrieval holdout (format
 * mana.retrieval-annotated.v2). Never launches Mana. The developer does not write the corpus: the
 * annotator freezes it and publishes its SHA-256, which this check requires.
 *
 * Checks:
 *   - SHA-256 of the corpus file equals --sha256 (frozen before the run);
 *   - structure: unique ids and queries, language fr|en, non-empty `terms` and `required`,
 *     `source` a declared label or "*" with `expect`, `evidenceSection`;
 *   - every source read at the corpus revision, its Git blob equal to `gitBlob`;
 *   - every required element present in the bytes of its expected source (lines reported);
 *   - no source file and no query shared with the earlier corpora (annotated-v1, tuning-v1,
 *     qualification-gpt-v1), read at the corpus revision when they exist there;
 *   - declared `categories` per question, when the corpus declares a `coverage` list, cover it;
 *   - report only (never a verdict): which query words or expressions of each question are entries
 *     of the bilingual table (native/src/bilingual.rs at the working tree), so a reader can check
 *     that the corpus is not built only from that table.
 * Usage: node benchmarks/verify-retrieval-holdout.mjs <corpus.json> <repo> --sha256=<hex>
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const PRIOR = ["benchmarks/retrieval/annotated-v1.json", "benchmarks/retrieval/tuning-v1.json", "benchmarks/retrieval/qualification-gpt-v1.json"];

function git(repo, args, allowFail = false) {
  const r = spawnSync("git", ["-C", repo, ...args], {maxBuffer: 64 * 1024 * 1024, windowsHide: true});
  if (r.error) throw r.error;
  if (allowFail && r.status !== 0) return null;
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr?.toString("utf8")}`);
  return r.stdout;
}

/** Structural checks; returns counts. */
export function validateStructure(c) {
  assert.equal(c.format, "mana.retrieval-annotated.v2", "format");
  assert.match(String(c.revision ?? ""), /^[0-9a-f]{7,40}$/, "pinned revision");
  assert.ok(c.sources && Object.keys(c.sources).length > 0, "sources");
  for (const [label, s] of Object.entries(c.sources)) {
    assert.match(label, /^[a-z][a-z0-9-]*$/, "source label");
    assert.match(String(s.gitBlob ?? ""), /^[0-9a-f]{40}$/, `gitBlob of ${label}`);
    assert.ok(typeof s.session === "string" && s.session.length > 0, `session of ${label}`);
    assert.ok(typeof s.file === "string" && !path.isAbsolute(s.file) && !s.file.split(/[\\/]/).includes(".."), `file of ${label}`);
  }
  assert.ok(Array.isArray(c.questions) && c.questions.length > 0, "questions");
  const ids = new Set(), queries = new Set(), counts = {questions: 0, singleSource: 0, crossSession: 0, fr: 0, en: 0, requiredElements: 0, categories: {}};
  for (const q of c.questions) {
    assert.ok(typeof q.id === "string" && q.id && !ids.has(q.id), `id ${q.id}`); ids.add(q.id);
    assert.ok(typeof q.query === "string" && q.query.trim() && !queries.has(q.query), `query of ${q.id}`); queries.add(q.query);
    assert.ok(q.language === "fr" || q.language === "en", `language of ${q.id}`); counts[q.language]++;
    for (const k of ["terms", "required"]) {
      assert.ok(Array.isArray(q[k]) && q[k].length > 0 && q[k].every((x) => typeof x === "string" && x.trim()), `${k} of ${q.id}`);
      assert.equal(new Set(q[k]).size, q[k].length, `duplicate ${k} in ${q.id}`);
    }
    assert.ok(typeof q.evidenceSection === "string" && q.evidenceSection, `evidenceSection of ${q.id}`);
    if (q.source === "*") { counts.crossSession++; assert.ok(Object.hasOwn(c.sources, q.expect), `expect of ${q.id}`); }
    else { counts.singleSource++; assert.ok(Object.hasOwn(c.sources, q.source), `source of ${q.id}`); assert.equal(q.expect, undefined, `expect with a designated source: ${q.id}`); }
    for (const cat of q.categories ?? []) counts.categories[cat] = (counts.categories[cat] ?? 0) + 1;
    counts.requiredElements += q.required.length; counts.questions++;
  }
  for (const cat of c.coverage ?? []) assert.ok(counts.categories[cat] > 0, `declared coverage without a question: ${cat}`);
  return counts;
}

/** Source and overlap checks at the corpus revision. */
export function verifySources(c, repo) {
  const texts = {}, sources = {};
  for (const [label, s] of Object.entries(c.sources)) {
    const bytes = git(repo, ["show", `${c.revision}:${s.file}`]);
    const blob = crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    assert.equal(blob, s.gitBlob, `source blob changed: ${s.file}`);
    texts[label] = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    sources[label] = {file: s.file, gitBlob: blob, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length};
  }
  const evidence = [];
  for (const q of c.questions) {
    const label = q.source === "*" ? q.expect : q.source;
    const lines = texts[label].split("\n");
    for (const fact of q.required) {
      assert.ok(texts[label].includes(fact), `${q.id}: required element absent from its source: ${fact}`);
      evidence.push({id: q.id, source: label, required: fact, sourceLines: lines.flatMap((l, i) => l.includes(fact) ? [i + 1] : [])});
    }
  }
  const overlap = {};
  for (const p of PRIOR) {
    const raw = git(repo, ["show", `${c.revision}:${p}`], true) ?? (fs.existsSync(path.join(repo, p)) ? fs.readFileSync(path.join(repo, p)) : null);
    if (!raw) { overlap[p] = "absent"; continue; }
    const old = JSON.parse(raw.toString("utf8"));
    const files = new Set(Object.values(old.sources).map((s) => typeof s === "string" ? s : s.file));
    const oldQueries = new Set(old.questions.map((q) => q.query));
    const sharedFiles = Object.values(c.sources).filter((s) => files.has(s.file)).map((s) => s.file);
    const sharedQueries = c.questions.filter((q) => oldQueries.has(q.query)).map((q) => q.id);
    assert.deepEqual(sharedFiles, [], `source shared with ${p}`);
    assert.deepEqual(sharedQueries, [], `query shared with ${p}`);
    overlap[p] = "none";
  }
  return {sources, evidence, overlap};
}

/** Folding of native/src/bilingual.rs (`fold`), for the report only. */
const fold = (w) => { let o = w.toLowerCase().replace(/['’]/g, "").replace(/[àâä]/g, "a").replace(/[éèêë]/g, "e").replace(/[îï]/g, "i").replace(/[ôö]/g, "o").replace(/[ùûü]/g, "u").replace(/ç/g, "c").replace(/ÿ/g, "y");
  if ([...o].length > 3 && /[sx]$/.test(o)) o = o.slice(0, -1); while ([...o].length > 4 && o.endsWith("e")) o = o.slice(0, -1); return o; };
const words = (t) => (t.match(/[\p{L}\p{N}_]+/gu) ?? []).map(fold);

/** Per question: table entries (both sides) present in the query. Report only. */
export function glossaryOverlap(c, bilingualSource) {
  const pairs = [...bilingualSource.matchAll(/^\s*\("([^"]+)",\s*"([^"]+)"\),/gm)].flatMap((m) => [m[1], m[2]]);
  const entries = [...new Set(pairs)].map((e) => ({text: e, words: words(e)}));
  return Object.fromEntries(c.questions.map((q) => {
    const qw = words(q.query);
    const hits = entries.filter((e) => qw.some((_, i) => e.words.every((w, k) => qw[i + k] === w))).map((e) => e.text);
    return [q.id, {categories: q.categories ?? [], tableEntries: hits, queryWords: qw.length}];
  }));
}

function main() {
  const args = process.argv.slice(2);
  const sha = args.find((a) => a.startsWith("--sha256="))?.slice(9);
  const [corpusFile, repo] = args.filter((a) => !a.startsWith("--"));
  assert.ok(corpusFile && repo && /^[0-9a-f]{64}$/.test(sha ?? ""), "usage: verify-retrieval-holdout.mjs <corpus.json> <repo> --sha256=<hex>");
  const bytes = fs.readFileSync(corpusFile);
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), sha, "corpus digest differs from the frozen one");
  const c = JSON.parse(bytes.toString("utf8"));
  const table = path.join(path.resolve(repo), "native/src/bilingual.rs");
  const overlap = fs.existsSync(table) ? glossaryOverlap(c, fs.readFileSync(table, "utf8")) : "bilingual.rs absent";
  console.log(JSON.stringify({format: "mana.retrieval-holdout-preflight.v1", corpusSha256: sha, structure: validateStructure(c), sourceDetails: verifySources(c, path.resolve(repo)), glossaryOverlapReport: overlap, engineRuns: 0}, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(`preflight failed: ${e.message}`); process.exitCode = 1; }
}
