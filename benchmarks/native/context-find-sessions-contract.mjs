/** Rust-only retrieval improvements of 11 December 2026 (functional contract, no TypeScript twin).
 * - Line search ignores stop words and lowercase single letters when a meaningful term remains:
 *   an English "a" (folded to the French "à") no longer outranks real terms; a capital single
 *   letter (drive "C") is kept.
 * - `mana context find --sessions [--here] <query>` searches the recent evidence of other sessions,
 *   names the session of each hit, filters `--here` to results produced inside the current project,
 *   reads other sessions without writing to them and records one retrieval in the current session.
 * Usage: node benchmarks/native/context-find-sessions-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: context-find-sessions-contract.mjs <launcher>");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "find-sessions-"));
const home = path.join(work, "home"), here = path.join(work, "project"), elsewhere = path.join(work, "other");
for (const d of [here, elsewhere]) { fs.mkdirSync(d); spawnSync("git", ["init", "--quiet", d]); }
const mana = (args, session, cwd = here, input) => spawnSync(launcher, args, {cwd, input, encoding: "utf8",
  env: {...process.env, MANA_HOME: home, MANA_SESSION_ID: session}});
const capture = (text) => JSON.stringify({executable: "cat", args: ["x"], stdout: text, stderr: "", exitCode: 0, signal: null, timedOut: false,
  startedAt: new Date().toISOString(), finishedAt: new Date().toISOString()});
const filler = Array.from({length: 60}, (_, i) => `Ligne ${i} : à vérifier à côté, mise à jour à prévoir.`).join("\n");
const store = (session, cwd, text) => { const r = mana(["observe", "-"], session, cwd, capture(text)); assert.equal(r.status, 0, r.stderr); };
store("alpha", here, filler + "\nThe rollback restores the previous installed version.\nDisque C: alerte sous 30 Gio libres.\n" + filler);
store("beta", elsewhere, filler + "\nLe rollback de la base se fait par Liquibase.\n" + filler);
const sessionFiles = (s) => fs.readdirSync(path.join(home, "sessions")).filter((d) => d.startsWith(s + "_") || d === s)
  .flatMap((d) => fs.readdirSync(path.join(home, "sessions", d)).map((f) => f + ":" + fs.statSync(path.join(home, "sessions", d, f)).size));
const id = fs.readdirSync(path.join(home, "sessions")).filter((d) => d.startsWith("alpha")).flatMap((d) => fs.readdirSync(path.join(home, "sessions", d, "results")))[0];
// Line search: the English article does not drown the answer; the drive letter is kept.
const line = JSON.parse(mana(["context", "search", id, "is a rollback of a version"], "alpha").stdout);
assert.match(line.hits[0].excerpt, /rollback/i);assert.equal(Number(line.hits[0].allTerms), 1);
assert.ok(line.hits.every((h) => !/\[à\]/.test(h.excerpt)), "the article a matched à");
const drive = JSON.parse(mana(["context", "search", id, "C alerte"], "alpha").stdout);
assert.match(drive.hits[0].excerpt, /\[C\]: \[alerte\]/);assert.equal(Number(drive.hits[0].allTerms), 1);
// Across sessions.
const before = {alpha: sessionFiles("alpha"), beta: sessionFiles("beta")};
const all = JSON.parse(mana(["context", "find", "--sessions", "rollback"], "gamma").stdout);
assert.equal(all.scope, "sessions");assert.equal(all.sessions, 2);
const sessions = new Set(all.hits.filter((h) => /rollback/i.test(h.excerpt)).map((h) => h.session.split("_")[0]));
assert.deepEqual([...sessions].sort(), ["alpha", "beta"]);
const local = JSON.parse(mana(["context", "find", "--sessions", "--here", "rollback"], "gamma").stdout);
assert.equal(local.scope, "sessions-here");assert.ok(local.outsideProject >= 1);
assert.ok(local.hits.length > 0 && local.hits.every((h) => h.session.startsWith("alpha")), "--here kept another project");
assert.deepEqual({alpha: sessionFiles("alpha"), beta: sessionFiles("beta")}, before, "another session was written");
const gamma = fs.readdirSync(path.join(home, "sessions")).find((d) => d.startsWith("gamma"));
const recorded = fs.readFileSync(path.join(home, "sessions", gamma, "retrievals.jsonl"), "utf8").trim().split("\n");
assert.equal(recorded.length, 2, "one retrieval per search in the current session");
assert.equal(mana(["context", "find", "--sessions", " "], "gamma").status, 1);
console.log(JSON.stringify({format: "mana.context-find-sessions.v1", platform: process.platform, sessions: all.sessions, hits: all.hits.length, result: "PASS"}));
