/**
 * Bench test (11 December 2026): the blind adapter's lab setup must take the stored result id
 * from the store, never from a `result=XXXXXXXX` literal inside a raw-delivered source (the
 * GPT v2 README defect). Synthetic repository and corpus; runs the given Mana launcher.
 * Usage: node benchmarks/test-retrieval-adapter-labsetup.mjs <mana launcher>
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: test-retrieval-adapter-labsetup.mjs <launcher>");
const adapter = path.join(path.dirname(fileURLToPath(import.meta.url)), "retrieval-qualification-gpt.mjs");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "adapter-labsetup-"));
const repo = path.join(work, "repo");
fs.mkdirSync(repo);
const git = (...args) => { const r = spawnSync("git", ["-C", repo, ...args], {encoding: "utf8"}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
git("init", "--quiet");
const text = ["# Guide", "", "Example output: `[mana] result=AB7KQ92M` then recall it.", "", "The rollback restores the archived snapshot.", "Another fake: result=ZZ99ZZ99.", ""].join("\n");
fs.writeFileSync(path.join(repo, "guide.md"), text);
git("add", "guide.md");
spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "fixture"]);
const revision = git("rev-parse", "HEAD");
const blob = git("rev-parse", `HEAD:guide.md`);
const corpus = {format: "mana.retrieval-annotated.v2", role: "synthetic", revision,
  sources: {guide: {file: "guide.md", session: "labsetup-guide", gitBlob: blob}},
  questions: [
    {id: "s1", source: "guide", language: "en", query: "rollback archived snapshot", terms: ["rollback"], required: ["The rollback restores the archived snapshot."], evidenceSection: "Guide"},
    {id: "s2", source: "*", expect: "guide", language: "en", query: "rollback archived snapshot", terms: ["rollback"], required: ["The rollback restores the archived snapshot."], evidenceSection: "Guide"},
  ]};
const corpusFile = path.join(work, "corpus.json");
fs.writeFileSync(corpusFile, JSON.stringify(corpus, null, 2));
const out = path.join(work, "out");
const r = spawnSync(process.execPath, [adapter, launcher, corpusFile, `--out=${out}`, "--retrieval-mode=default"], {cwd: repo, encoding: "utf8", env: {...process.env, MANA_VALIDATION_DIR: work}});
assert.equal(r.status, 0, r.stderr);
const report = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
const id = report.sources.guide.resultId;
assert.ok(id && id !== "AB7KQ92M" && id !== "ZZ99ZZ99", `stored id taken from the text: ${id}`);
assert.ok(report.rows.every((row) => row.verdict !== "technical-failure"), "technical failure in the synthetic lab");
for (const mode of ["line", "passage", "hybrid", "grep"]) assert.equal(report.rows.find((row) => row.id === "s1" && row.mode === mode).verdict, "complete", mode);
console.log(JSON.stringify({format: "mana.retrieval-adapter-labsetup-test.v1", storedId: id, rows: report.rows.length,
  adapterSha256: createHash("sha256").update(fs.readFileSync(adapter)).digest("hex"), result: "PASS"}));
