/** `mana memory` contract (Rust-only, functional; no TypeScript twin).
 * Two projects, four sessions. Checked:
 * - resume: earlier sessions of the same project with a related goal come back with their open
 *   failures and the evidence relevant to the goal; another project never does;
 * - every item carries its exact token cost; the total equals their sum and stays within the
 *   budget; a smaller budget counts the remainder as omitted instead of dropping it silently;
 * - handoff ends with `tokens=<n>`, its exact cost;
 * - workflows: the sequence repeated in two sessions of this project is found, not the other's;
 * - other sessions are never written; outputs never contain a secret written in a command.
 * Usage: node benchmarks/native/memory-contract.mjs <native launcher> */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: memory-contract.mjs <launcher>");
const work = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), "memory-"));
const home = path.join(work, "home"), here = path.join(work, "stock"), other = path.join(work, "billing");
for (const d of [here, other]) { fs.mkdirSync(d); spawnSync("git", ["init", "--quiet", d]); }
const fail = path.join(work, "fail.js"), ok = path.join(work, "ok.js");
fs.writeFileSync(fail, 'console.error("ERROR available stock negative for SKU-42 token=ghp_SECRETSECRETSECRETSECRET1234");process.exit(1)\n');
fs.writeFileSync(ok, 'console.log("stock report ok")\n');
const mana = (args, session, cwd = here) => spawnSync(launcher, args, {cwd, encoding: "utf8", env: {...process.env, MANA_HOME: home, MANA_SESSION_ID: session}});
const steps = (session, cwd, goal, scripts) => { assert.equal(mana(["state", "goal", goal], session, cwd).status, 0);
  for (const s of scripts) mana(["run", "--", process.execPath, s], session, cwd); };
steps("s1", here, "fix stock availability", [ok, fail]);
steps("s2", here, "stock availability report", [ok, fail]);
steps("s3", here, "rename the logger", [ok]);
steps("b1", other, "fix stock availability in billing", [ok, fail]);
const snapshot = () => fs.readdirSync(path.join(home, "sessions")).filter((d) => !d.startsWith("s4")).sort()
  .map((d) => d + ":" + fs.readdirSync(path.join(home, "sessions", d)).map((f) => f + "=" + fs.statSync(path.join(home, "sessions", d, f)).size).join(","));
const before = snapshot();
assert.equal(mana(["state", "goal", "stock availability"], "s4").status, 0);
const r = JSON.parse(mana(["memory", "resume"], "s4").stdout);
assert.equal(r.format, "mana.memory-resume.v1");
const related = r.related.map((x) => x.session.split("_")[0]);
assert.deepEqual(related.sort(), ["s1", "s2"], "related sessions of this project with a related goal");
assert.ok(r.related.every((x) => x.relevance > 0 && x.openFailures.some((f) => f.status === "FAIL")));
assert.ok(r.evidence.length > 0 && r.evidence.every((e) => !e.session.startsWith("b1")), "evidence from another project");
assert.ok(r.evidence.some((e) => /SKU-42/.test(e.excerpt)));
const items = [r.current, ...r.related, ...r.evidence];
assert.ok(items.every((i) => Number.isInteger(i.tokens) && i.tokens > 0));
assert.equal(items.reduce((n, i) => n + i.tokens, 0), r.tokens);assert.ok(r.tokens <= r.budget);
const small = JSON.parse(mana(["memory", "resume", "--budget", "120"], "s4").stdout);
assert.ok(small.tokens <= 120);assert.ok(small.omitted.related + small.omitted.evidence > 0, "omitted items are counted");
const h = mana(["memory", "handoff"], "s4").stdout;
const body = h.trimEnd().split("\n");const last = body.pop();
assert.match(last, /^tokens=\d+$/);
const counted = spawnSync(launcher, ["internal", "token-count"], {input: JSON.stringify(body.join("\n")) + "\n", encoding: "utf8"}).stdout.trim();
assert.equal(last, "tokens=" + counted);
assert.match(h, /échec ouvert/);
const w = JSON.parse(mana(["memory", "workflows"], "s4").stdout);
assert.ok(w.workflows.some((x) => x.sessions >= 2 && x.sequence.length === 2), JSON.stringify(w.workflows));
const wo = JSON.parse(mana(["memory", "workflows", "--min", "5"], "s4").stdout);assert.equal(wo.workflows.length, 0);
for (const out of [JSON.stringify(r), h, JSON.stringify(w)]) assert.ok(!out.includes("ghp_SECRET"), "secret leaked");
assert.deepEqual(snapshot(), before, "another session was written");
for (const bad of [["memory"], ["memory", "resume", "--budget", "10"], ["memory", "workflows", "--min", "1"], ["memory", "nope"]]) assert.equal(mana(bad, "s4").status, 2, bad.join(" "));
console.log(JSON.stringify({format: "mana.memory-contract.v1", platform: process.platform, related: related.length, evidence: r.evidence.length, tokens: r.tokens, workflows: w.workflows.length, result: "PASS"}));
