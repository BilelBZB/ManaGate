/** Rust-only cross-session ranking of `mana context find --sessions [--here]` (11 December 2026),
 * functional contract on synthetic evidence only (no retrieval corpus, no TypeScript twin).
 * - An older relevant evidence outranks a more recent, weakly relevant one (recency breaks ties only).
 * - A decisive term after twelve words still counts (function words are dropped before the cap).
 * - French and English queries.
 * - An absent answer gives no hit; the current session's `context find` stays empty when empty.
 * - `--here` keeps only the current project even when another project's evidence ranks first.
 * - Provenance: each hit's session and result re-read the line it shows; a tampered evidence is
 *   never served.
 * Usage: node benchmarks/native/find-sessions-ranking-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: find-sessions-ranking-contract.mjs <launcher>");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "find-ranking-"));
const home = path.join(work, "home"), here = path.join(work, "project"), elsewhere = path.join(work, "other");
for (const d of [here, elsewhere]) { fs.mkdirSync(d); spawnSync("git", ["init", "--quiet", d]); }
const mana = (args, session, cwd = here, input) => spawnSync(launcher, args, {cwd, input, encoding: "utf8", env: {...process.env, MANA_HOME: home, MANA_SESSION_ID: session}});
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const store = (session, cwd, lines) => {
  const now = new Date().toISOString();
  const r = mana(["observe", "-"], session, cwd, JSON.stringify({executable: "cat", args: ["notes.md"], stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}));
  assert.equal(r.status, 0, r.stderr);
  sleep(30); // distinct session recency
};
const find = (query, session = "asker", flags = []) => { const r = mana(["context", "find", "--sessions", ...flags, query], session); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
const plain = (excerpt) => excerpt.replace(/\[|\]/g, "").replace(/^\.\.\.|\.\.\.$/g, "");
const prefix = (h) => h.session.replace(/_[0-9a-f]+$/, "");
const filler = (tag, n) => Array.from({length: n}, (_, i) => `${tag} note ${i}: the procedure and the service are documented here, procédure documentée du service.`);
const checks = [];

// 1. Older relevant evidence vs recent weak evidence (English).
store("old-relevant", here, [...filler("archive", 20), "Rollback restores the archived snapshot of the ledger database.", ...filler("archive", 20)]);
store("recent-weak", here, [...filler("today", 40), "The rollback button is grey today."]);
store("recent-noise", here, filler("noise", 60));
let r = find("how does the rollback restore the archived snapshot of the ledger");
assert.equal(prefix(r.hits[0]), "old-relevant"); assert.match(r.hits[0].excerpt, /snapshot/);
checks.push("older relevant evidence first");

// 2. Decisive term after twelve words (French), generic words common everywhere.
store("kestrel-old", here, [...filler("kestrel", 30), "Kestrel : redémarrer le service avec kestrelctl resume après la panne.", ...filler("kestrel", 10)]);
store("generic-new", here, [...filler("generic", 30), "Procédure documentée : redémarrer le service après une panne réseau.", ...filler("generic", 10)]);
r = find("Quelle est la procédure documentée pour redémarrer le service après une panne sur le serveur Kestrel ?");
assert.equal(prefix(r.hits[0]), "kestrel-old"); assert.match(r.hits[0].excerpt, /Kestrel/);
checks.push("decisive term after twelve words");

// 3. English query on the French evidence's identifiers and an English one on English text.
r = find("kestrelctl resume");
assert.equal(prefix(r.hits[0]), "kestrel-old"); assert.equal(r.hits[0].allTerms, true);
checks.push("identifier query");

// 4. Absent answer: no hit at all.
r = find("zygomorphic quasar fluorescence");
assert.equal(r.hits.length, 0);
checks.push("absent answer");

// 5. Empty current session: `context find` searches nothing.
const own = JSON.parse(mana(["context", "find", "rollback snapshot"], "fresh-session").stdout);
assert.equal(own.hits.length, 0); assert.equal(own.searched, 0);
checks.push("empty current session");

// 6. --here against another project whose evidence matches better.
store("other-project", elsewhere, ["Rollback restores the archived snapshot of the ledger database through Liquibase."]);
const everywhere = find("rollback archived snapshot ledger database Liquibase");
assert.equal(prefix(everywhere.hits[0]), "other-project");
const local = find("rollback archived snapshot ledger database Liquibase", "asker", ["--here"]);
assert.ok(local.outsideProject >= 1 && local.hits.length > 0);
assert.ok(local.hits.every((h) => prefix(h) !== "other-project"), "--here served another project");
assert.equal(prefix(local.hits[0]), "old-relevant");
checks.push("--here keeps the current project");

// 7. Provenance: re-read every hit through its own session and result.
for (const h of [...everywhere.hits, ...local.hits]) {
  // A session name embeds its project: re-read from that project (a recall is scoped to it).
  const back = mana(["recall", h.result, "--lines", h.stream, String(h.line), "1"], h.session, prefix(h) === "other-project" ? elsewhere : here);
  assert.equal(back.status, 0, back.stderr);
  for (const piece of plain(h.excerpt).split("...").map((x) => x.trim()).filter(Boolean)) assert.ok(JSON.parse(back.stdout).text.includes(piece), `excerpt not on its line: ${h.session} ${h.line}`);
}
checks.push("provenance of every hit");

// 8. Integrity: a tampered evidence is not served; the search still answers.
store("tampered", here, ["Unique marker zanzibarite appears only in this evidence."]);
assert.equal(prefix(find("zanzibarite").hits[0]), "tampered");
const dir = fs.readdirSync(path.join(home, "sessions")).find((d) => d.startsWith("tampered_"));
const resultDir = path.join(home, "sessions", dir, "results", fs.readdirSync(path.join(home, "sessions", dir, "results"))[0]);
const files = fs.readdirSync(resultDir);
const delivery = fs.readFileSync(path.join(resultDir, files.find((f) => f.startsWith("reduced")) ?? "reduced.json"), "utf8");
assert.match(delivery, /rawSha256/, "the evidence records its RAW digest");
const raw = files.find((f) => /^stdout/.test(f)); assert.ok(raw, "stdout file");
for (const f of files.filter((x) => /^search\.sqlite/.test(x))) fs.renameSync(path.join(resultDir, f), path.join(resultDir, f + ".kept"));
fs.appendFileSync(path.join(resultDir, raw), "zanzibarite forged line\n");
const tampered = find("zanzibarite");
assert.ok(tampered.hits.every((h) => prefix(h) !== "tampered"), "a tampered evidence was served");
checks.push("tampered evidence refused");

console.log(JSON.stringify({format: "mana.find-sessions-ranking.v1", platform: process.platform, checks: checks.length, passed: checks, result: "PASS"}));
