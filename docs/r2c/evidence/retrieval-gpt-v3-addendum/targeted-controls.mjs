/** Targeted controls on a frozen binary (no engine change): (A) 160-character cut of a passage
 * excerpt and exact recovery of the omitted part; (B) integrity failure between a search and the
 * re-read of its hit. Isolated fixtures (temporary MANA_HOME and project).
 * Usage: node targeted-controls.mjs <mana launcher> <work dir> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const launcher = path.resolve(process.argv[2]), base = path.resolve(process.argv[3]);
fs.mkdirSync(base, {recursive: true});
const work = fs.mkdtempSync(path.join(base, "controls-"));
const home = path.join(work, "home"), project = path.join(work, "project");
fs.mkdirSync(home); fs.mkdirSync(project); spawnSync("git", ["init", "-q", project]);
const mana = (args, session) => spawnSync(launcher, args, {cwd: project, encoding: "utf8", env: {PATH: process.env.PATH, HOME: path.join(work, "h"), MANA_HOME: home, MANA_SESSION_ID: session}});
const store = (session, lines) => {
  const now = new Date().toISOString();
  const r = spawnSync(launcher, ["observe", "-"], {cwd: project, encoding: "utf8", input: JSON.stringify({executable: "cat", args: ["notes.md"], stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0, signal: null, timedOut: false, startedAt: now, finishedAt: now}), env: {PATH: process.env.PATH, HOME: path.join(work, "h"), MANA_HOME: home, MANA_SESSION_ID: session}});
  assert.equal(r.status, 0, r.stderr);
};
const results = {binarySha256: createHash("sha256").update(fs.readFileSync(launcher)).digest("hex"), work, controls: {}};
const filler = (t, n) => Array.from({length: n}, (_, i) => `${t} filler ${i}: unrelated words about weather and gardens.`);

// A. 160-character cut and exact recovery.
{
  const head = "Quasarium calibration: the zephyrion offset must be applied before every sampling run, ";
  const tail = "and the residual drift is recorded in kelvatron units together with the operator initials and the batch number for audit.";
  const long = head + tail;
  assert.ok(long.length > 160);
  store("cut-session", [...filler("cut", 8), long, "The zephyrion offset is reset by the quasarium supervisor.", ...filler("cut", 8)]);
  const r = mana(["context", "find", "--sessions", "quasarium zephyrion offset"], "asker-a");
  assert.equal(r.status, 0, r.stderr);
  const answer = JSON.parse(r.stdout);
  const hit = answer.hits.find((h) => h.to > h.from && h.excerpt.includes("Quasarium"));
  assert.ok(hit, "expected a passage hit containing the long line: " + JSON.stringify(answer.hits.map((h) => [h.from, h.line, h.to])));
  const shown = hit.excerpt.split("\n").find((l) => l.startsWith("Quasarium"));
  const expectedCut = [...long].slice(0, 160).join("") + "...";
  assert.equal(shown, expectedCut, "excerpt line is not the first 160 characters followed by ...");
  const back = mana(["recall", hit.result, "--lines", hit.stream, String(hit.from), String(hit.to - hit.from + 1)], hit.session);
  assert.equal(back.status, 0, back.stderr);
  const recalled = JSON.parse(back.stdout).text.split("\n").find((l) => l.startsWith("Quasarium"));
  assert.equal(recalled, long, "re-read line differs from the source line");
  const omitted = [...long].slice(160).join("");
  assert.ok(recalled.endsWith(omitted) && !shown.includes(omitted.slice(5)), "omitted part not recovered exactly");
  results.controls.cut160 = {status: "PASS", passage: [hit.from, hit.line, hit.to], sourceChars: long.length, shownLine: shown, omittedChars: omitted.length, omittedRecoveredExactly: true, recall: ["recall", "<result>", "--lines", hit.stream, String(hit.from), String(hit.to - hit.from + 1)]};
}

// B. Integrity failure between search and re-read.
{
  store("integrity-session", [...filler("int", 8), "Marker vortigan describes the plinthar rotation schedule.", "The plinthar rotation happens weekly.", ...filler("int", 8)]);
  const r = mana(["context", "find", "--sessions", "vortigan plinthar rotation"], "asker-b");
  assert.equal(r.status, 0, r.stderr);
  const hit = JSON.parse(r.stdout).hits.find((h) => h.session.startsWith("integrity-session_"));
  assert.ok(hit, "search did not return the fixture evidence");
  const dir = path.join(home, "sessions", hit.session, "results", hit.result);
  const files = fs.readdirSync(dir);
  const raw = files.find((f) => /^stdout/.test(f));
  assert.ok(raw, "no stored stdout: " + files.join(","));
  const before = fs.readFileSync(path.join(dir, raw));
  // Tamper with the stored RAW between the search and the re-read (fixture file, not the engine).
  fs.writeFileSync(path.join(dir, raw), Buffer.concat([before, Buffer.from("forged plinthar line\n")]));
  const from = hit.to > hit.from ? hit.from : hit.line, count = hit.to > hit.from ? hit.to - hit.from + 1 : 1;
  const back = mana(["recall", hit.result, "--lines", hit.stream, String(from), String(count)], hit.session);
  const servedForged = back.stdout.includes("forged plinthar line");
  const again = mana(["context", "find", "--sessions", "vortigan plinthar rotation"], "asker-b");
  const againHits = again.status === 0 ? JSON.parse(again.stdout).hits.filter((h) => h.result === hit.result).length : null;
  results.controls.integrityBetweenSearchAndReread = {
    status: back.status !== 0 && !servedForged ? "PASS" : "FAIL",
    searchHit: [hit.from, hit.line, hit.to], tamper: `appended one line to ${raw} after the search`,
    recallExit: back.status, recallStderr: back.stderr.trim().slice(0, 300), recallServedForgedText: servedForged,
    recallStdoutPrefix: back.stdout.slice(0, 200), secondSearchExit: again.status, secondSearchHitsFromTampered: againHits};
  fs.writeFileSync(path.join(dir, raw), before);
}
console.log(JSON.stringify(results, null, 2));
