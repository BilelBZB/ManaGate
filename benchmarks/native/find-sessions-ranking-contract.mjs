/** Rust-only cross-session ranking of `mana context find --sessions [--here]` (11 December 2026),
 * functional contract on synthetic evidence only (no retrieval corpus, no TypeScript twin).
 * - An older relevant evidence outranks a more recent, weakly relevant one (recency breaks ties only).
 * - A decisive term after twelve words still counts (function words are dropped before the cap).
 * - French and English queries.
 * - An absent answer gives no hit; the current session's `context find` stays empty when empty.
 * - `--here` keeps only the current project even when another project's evidence ranks first.
 * - Provenance: each hit's session and result re-read the line it shows; a tampered evidence is
 *   never served.
 * - Bounded French/English expansion (second correction): a French technical expression finds
 *   English evidence and the reverse, the expansion is reported, an expression is not split into
 *   unrelated word senses, a negation crosses languages, and an exact match outranks a translation.
 * - Coverage: a line holding more of the question outranks a shorter line holding fewer terms.
 * - Third correction: complementary passages (the first two hits cover different parts of a
 *   question instead of repeating one), passage ranges (`from`/`to`) re-read exactly, compounds
 *   (`A/B` is not the French `a`), opposite constraints (`after` against `before`), and framing
 *   words (`retrouver la preuve`) that cannot outrank content terms.
 * - Fourth correction: a passage hit shows the exact text of its lines (bounded), equal to a
 *   re-read of its range.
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

// 6b. Coverage: more of the question beats a shorter line with fewer (common) terms.
store("coverage-short", here, [...filler("short", 20), "Client profile.", ...Array.from({length: 20}, (_, i) => `client ${i} profile note`)]);
store("coverage-long", here, [...filler("long", 20), "To switch the client profile safely, first deactivate the profile that is currently active, then activate the new one; any managed file edited in the meantime is reported as a conflict and kept, never silently replaced, and the previous bytes are restored exactly as they were before activation."]);
r = find("switch client profile");
assert.equal(prefix(r.hits[0]), "coverage-long");
checks.push("coverage outranks short lines");

// 6c. French expression finds English evidence; reported; exact outranks translation.
store("english-redactor", here, [...filler("redactor", 20), "The redactor uses a private-key state machine so credentials split across chunks never leak."]);
store("english-keys", here, [...filler("keys", 20), "Rotate every public key weekly; the key list is in the vault."]);
r = find("clés privées coupées entre deux fragments");
assert.equal(prefix(r.hits[0]), "english-redactor");
assert.deepEqual(r.expanded.find(([w]) => w === "clés privées"), ["clés privées", ["private key"]]);
store("french-keys", here, [...filler("cles", 20), "Les clés privées coupées entre deux fragments sont reconstituées avant expurgation."]);
r = find("clés privées coupées entre deux fragments");
assert.equal(prefix(r.hits[0]), "french-keys", "an exact match outranks its translation");
checks.push("French expression finds English evidence, exact first");

// 6d. English query finds French evidence; a negation crosses languages.
store("french-archive", here, [...filler("archive", 20), "L'archive native fonctionne sans Node.js : le point d'entrée historique n'est pas copié."]);
r = find("native archive without Node.js where the old entry point is not copied");
assert.equal(prefix(r.hits[0]), "french-archive");
checks.push("English query finds French evidence");

// 6e. Counter-example: `entrée` alone is input, not an entry point.
store("entry-point", here, [...filler("entry", 20), "The legacy entry point of the CLI is not shipped."]);
store("form-input", here, [...filler("input", 20), "Each form input is validated before submission."]);
r = find("validation de chaque entrée du formulaire");
assert.equal(prefix(r.hits[0]), "form-input");
assert.ok(!(r.expanded ?? []).some(([, added]) => added.includes("entry point")), "entrée read as entry point");
checks.push("expressions keep their sense");

// 6f. Complementary passages: two parts of one question, one repeated elsewhere.
store("trials-doc", here, [...filler("trials", 10), "Trials are stored as JSONL lines in the bench folder.", ...filler("trials", 25), "The summarizer requires at least three repetitions per condition.", ...filler("trials", 5)]);
store("trials-echo", here, [...filler("echo", 10), "Stored trials: JSONL trials are stored as JSONL.", "Each JSONL trial is stored once."]);
r = find("how are trials stored as JSONL and how many repetitions per condition are required");
const firstTwo = r.hits.slice(0, 2).map((h) => plain(h.excerpt)).join(" ");
assert.match(firstTwo, /JSONL/); assert.match(firstTwo, /repetitions/, "the second hit should add the missing part");
checks.push("complementary passages");

// 6g. A passage spans close lines answering together, and its range re-reads them.
store("rotation", here, [...filler("rotation", 15), "Rotate the signing key every month.", "Keep the audit trail.", "Then revoke the previous signing certificate.", ...filler("rotation", 15)]);
r = find("rotate the signing key and revoke the previous certificate");
const span = r.hits[0];
assert.equal(prefix(span), "rotation"); assert.ok(span.to > span.from, "a passage range");
const ranged = mana(["recall", span.result, "--lines", span.stream, String(span.from), String(span.to - span.from + 1)], span.session);
assert.equal(ranged.status, 0, ranged.stderr);
assert.match(JSON.parse(ranged.stdout).text, /Rotate the signing key[\s\S]*revoke the previous signing certificate/);
// The passage excerpt is the exact text of its lines (fourth correction), equal to the re-read.
assert.equal(span.excerpt, JSON.parse(ranged.stdout).text.replace(/\n$/, ""), "passage excerpt differs from its source lines");
checks.push("passage range re-read");

// 6h. Compound: `A/B` is not the French auxiliary `a`.
store("french-a", here, [...filler("fra", 10), "Le déploiement a été lancé et le service a redémarré, il a fini."]);
store("ab-test", here, [...filler("abt", 10), "The A/B rollout compares two variants on real traffic."]);
r = find("A/B rollout");
assert.equal(prefix(r.hits[0]), "ab-test");
checks.push("compounds are phrases");

// 6i. Opposite constraints: `after` does not want a line stating `before`.
store("before-backup", here, [...filler("bb", 10), "Run the schema migration before the nightly backup."]);
store("after-backup", here, [...filler("ab", 10), "Run the cleanup migration after the nightly backup completes."]);
r = find("which migration runs after the nightly backup");
assert.equal(prefix(r.hits[0]), "after-backup");
checks.push("opposite constraint down-weighted");

// 6j. Framing words do not outrank content terms.
store("framing-noise", here, [...filler("fn", 10), "Pour retrouver une preuve, relisez la preuve et retrouvez la preuve."]);
store("kestrel-lock", here, [...filler("kl", 10), "Le verrou Kestrel est libéré à la fin de la session."]);
r = find("Retrouver la preuve qui décrit le verrou Kestrel");
assert.equal(prefix(r.hits[0]), "kestrel-lock");
checks.push("framing words stay weak");

// 7. Provenance: re-read every hit through its own session and result.
for (const h of [...everywhere.hits, ...local.hits]) {
  // A session name embeds its project: re-read from that project (a recall is scoped to it).
  // A passage hit is re-read over its whole range, a line hit over its line.
  const [from, count] = h.to > h.from ? [h.from, h.to - h.from + 1] : [h.line, 1];
  assert.ok(!(h.to > h.from) || (h.line >= h.from && h.line <= h.to), "anchor outside its passage");
  const back = mana(["recall", h.result, "--lines", h.stream, String(from), String(count)], h.session, prefix(h) === "other-project" ? elsewhere : here);
  assert.equal(back.status, 0, back.stderr);
  for (const piece of plain(h.excerpt).split(/\.\.\.|\n/).map((x) => x.trim()).filter(Boolean)) assert.ok(JSON.parse(back.stdout).text.includes(piece), `excerpt not in its source lines: ${h.session} ${h.line}`);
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
