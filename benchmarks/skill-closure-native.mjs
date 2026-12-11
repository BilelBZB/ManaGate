/** R2 closure proof on the native (Rust) product: no optimisation, measurement and checks only.
 *
 * The R2 figures (29.12 %, 13/13) were measured on the frozen TypeScript reference. This proof
 * re-measures them through the native launcher, from a package holding only the launcher and the
 * bundled skills, on the three frozen corpora (SHA-256 checked against the committed digests).
 *
 *   1. Parity: the native replies equal the frozen reference (compact wire byte for byte).
 *   2. No invented passage: every delivered passage and constraint is the exact text of the lines
 *      its header announces in the skill source (trailing blank lines of the range excepted); a
 *      full reply equals the skill source.
 *   3. Exit gate on the exit corpus `oj4-control-v3` (same definitions as skill-selection-v3.mjs):
 *      section recall >= 90 %, critical facts 100 %, cost <= 30 % — the proof FAILS otherwise.
 *      The two earlier controls are measured and published with their limits, not gated.
 *   4. Composition: each composed part is the verbatim compact wire of its skill; the budget holds;
 *      the stated per-skill costs are compared with the exact cost of the final delivered text
 *      (envelope, separators and trailer line included) — the gap is reported, never hidden.
 *   5. Negative controls: the same check functions must reject an invented passage, a removed
 *      critical fact and each threshold overrun (recall, critical facts, cost).
 * Usage: node benchmarks/skill-closure-native.mjs <native launcher> [--out=<report.json>]
 */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readSkill} from "../dist/core/tools/skills.js";
import {selectSkillSection, selectSkillSections} from "../dist/core/tools/skill-sections.js";
import {compactSkillSelection} from "../dist/core/tools/skill-envelope.js";

const launcher = path.resolve(process.argv[2] ?? "");
assert.ok(fs.existsSync(launcher), "Usage: skill-closure-native.mjs <native launcher>");
const repo = fileURLToPath(new URL("..", import.meta.url));
const pkg = fs.mkdtempSync(path.join(os.tmpdir(), "skill-closure-"));
const bin = path.join(pkg, path.basename(launcher));fs.copyFileSync(launcher, bin);fs.chmodSync(bin, 0o755);
fs.symlinkSync(path.join(repo, "references"), path.join(pkg, "references"), process.platform === "win32" ? "junction" : "dir");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "skill-closure-home-"));
const mana = (args) => { const r = spawnSync(bin, args, {cwd: pkg, encoding: "utf8", env: {...process.env, MANA_HOME: home}, maxBuffer: 1 << 26}); assert.equal(r.status, 0, args.join(" ") + "\n" + r.stderr); return r.stdout; };
const tokens = (texts) => { const r = spawnSync(bin, ["internal", "token-count"], {input: texts.map((t) => JSON.stringify(t)).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26}); assert.equal(r.status, 0, r.stderr); return r.stdout.trim().split("\n").map(Number); };
const corpus = (name) => { const file = path.join(repo, "benchmarks", "fixtures", name + ".json"); const bytes = fs.readFileSync(file);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha256, fs.readFileSync(file + ".sha256", "utf8").split(/\s/)[0], name + " digest"); return {rows: JSON.parse(bytes), sha256}; };
const bodyLines = (body) => body.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// --- Check functions (used on real replies and on the negative controls) ---------------------

/** A passage is verbatim: the announced lines of the source, minus at most trailing blank lines. */
function checkPassage(text, body, start, end, label) {
  const source = bodyLines(body).slice(start - 1, end).join("");
  assert.ok(typeof text === "string" && source.startsWith(text) && source.slice(text.length).trim() === "", `${label}: passage ${start}-${end} is not the verbatim skill text`);
}
/** A compact wire: header, then each passage and constraint by its byte length; all verbatim. */
function checkWire(wire, body, label) {
  const bytes = Buffer.from(wire);
  const lf = bytes.indexOf(10) < 0 ? bytes.length : bytes.indexOf(10);
  const header = JSON.parse(bytes.subarray(0, lf).toString());
  let offset = Math.min(lf + 1, bytes.length);const texts = [];
  if (header.mode === "full") { const text = bytes.subarray(offset).toString(); assert.equal(text.replace(/\n$/, ""), body.replace(/\n$/, ""), `${label}: full reply differs from the skill source`); texts.push(text); offset = bytes.length; }
  if (header.mode === "sections") for (const p of [...header.passages, ...header.constraints]) {
    const text = bytes.subarray(offset, offset + p.bytes).toString("utf8");offset += p.bytes;
    checkPassage(text, body, p.lines[0], p.lines[1], label);texts.push(text);
  }
  assert.ok(offset === bytes.length || (offset === bytes.length - 1 && bytes[offset] === 10), `${label}: trailing bytes after the announced passages`);
  return {mode: header.mode, texts};
}
/** A non-compact reply (`select`, `select --multi`): every passage verbatim, a full reply = source. */
function checkReply(reply, body, label) {
  if (reply.mode === "full") assert.equal(reply.text, body, `${label}: full reply differs from the skill source`);
  const parts = [...(reply.passages ?? []), ...(reply.section ? [reply.section] : []), ...(reply.constraints ?? [])];
  for (const p of parts) checkPassage(p.text, body, p.start, p.end, label);
  return reply.mode === "full" ? [reply.text] : parts.map((p) => p.text);
}
/** Critical facts of a question present in what the agent can read. */
const criticalSeen = (visible, facts) => facts.filter((f) => visible.some((t) => t.includes(f))).length;
/** Exit gate of R2 (roadmap): recall >= 90 %, critical facts 100 %, cost <= 30 %. */
function checkGate(m) {
  assert.ok(m.sectionRecall[0] / m.sectionRecall[1] >= 0.9, `gate: section recall ${m.sectionRecall.join("/")} below 90 %`);
  assert.equal(m.critical[0], m.critical[1], `gate: critical facts ${m.critical.join("/")} below 100 %`);
  assert.ok(m.netTokens / m.completeTokens <= 0.3, `gate: cost ${(m.netTokens / m.completeTokens * 100).toFixed(2)} % above 30 %`);
}
const rejects = (f) => { try { f(); return false; } catch (e) { if (e instanceof assert.AssertionError) return true; throw e; } };

const report = {format: "mana.r2-closure-native.v2", platform: process.platform, launcher: createHash("sha256").update(fs.readFileSync(launcher)).digest("hex"), corpora: {}};

// --- 1–3. Exit corpus: frozen holdout v3, compact multi-section selection --------------------
const samples = [];
{
  const {rows, sha256} = corpus("oj4-control-v3");
  const m = {sectionRecall: [0, 0], critical: [0, 0], netTokens: 0, completeTokens: 0, fullReplies: 0, abstentions: 0, verbatimPassages: 0};
  for (const {id, skill, goal, sections, critical} of rows) {
    const body = await readSkill(skill);
    const reference = compactSkillSelection(await selectSkillSections(skill, body, goal));
    const native = mana(["skills", "select", skill, "--multi", "--compact", ...goal.split(" ")]);
    assert.equal(native.replace(/\n$/, ""), reference.replace(/\n$/, ""), id + ": native wire differs from the reference");
    const v = checkWire(native, body, id);m.verbatimPassages += v.texts.length;
    const selection = JSON.parse(mana(["skills", "select", skill, "--multi", ...goal.split(" ")]));
    const visible = checkReply(selection, body, id);
    const seen = criticalSeen(visible, critical);
    const topics = v.mode === "full" ? sections.length : sections.filter((t) => (selection.passages ?? []).some((p) => p.title === t)).length;
    const [call, wire, show, source] = tokens(["mana skills select " + skill + " --multi --compact " + goal, native.replace(/\n$/, ""), selection.fullCommand, body]);
    m.netTokens += call + wire + (seen < critical.length || topics < sections.length ? show + source : 0);m.completeTokens += show + source;
    m.critical[0] += seen;m.critical[1] += critical.length;
    m.sectionRecall[0] += topics;m.sectionRecall[1] += sections.length;
    m.fullReplies += v.mode === "full";m.abstentions += v.mode === "abstain";
    samples.push({id, native, body, visible, critical});
  }
  checkGate(m);
  report.corpora["oj4-control-v3"] = {role: "exit corpus (gated)", sha256, questions: rows.length, parity: "byte-identical", ...m,
    costRatio: Math.round(m.netTokens / m.completeTokens * 10000) / 10000, gate: "PASS"};
}

// --- Earlier controls: measured and published with their limits (not gated) ------------------
{
  const {rows, sha256} = corpus("oj4-multi-control");
  const out = {role: "earlier control (published, not gated)", sha256, questions: rows.length};
  for (const mode of ["single", "multi"]) {
    const m = {sectionRecall: [0, 0], critical: [0, 0], fullReplies: 0, verbatimPassages: 0};
    for (const {id, skill, goal, sections, critical: facts} of rows) {
      const body = await readSkill(skill);
      const reference = mode === "multi" ? await selectSkillSections(skill, body, goal) : await selectSkillSection(skill, body, goal);
      const native = JSON.parse(mana(["skills", "select", skill, ...(mode === "multi" ? ["--multi"] : []), ...goal.split(" ")]));
      assert.deepEqual(native, JSON.parse(JSON.stringify(reference)), `${id} (${mode}): native differs`);
      const visible = checkReply(native, body, `${id} (${mode})`);
      const passages = native.passages ?? (native.section ? [native.section] : []);
      m.verbatimPassages += visible.length;m.fullReplies += native.mode === "full";
      m.critical[0] += criticalSeen(visible, facts);m.critical[1] += facts.length;
      // Official definition (skill-multi-control.mjs): sections found among the passages only; a full
      // reply counts 0 there, and is reported apart as covering its sections.
      const inPassages = sections.filter((t) => passages.some((p) => p.title === t)).length;
      m.sectionRecall[0] += inPassages;m.sectionRecall[1] += sections.length;
      if (native.mode === "full") m.sectionsCoveredByFullReplies = (m.sectionsCoveredByFullReplies ?? 0) + sections.length;
    }
    out[mode] = {parity: "identical", ...m, limits: m.sectionRecall[0] / m.sectionRecall[1] < 0.9 ? "section recall below 90 % (official definition)" : "none"};
  }
  report.corpora["oj4-multi-control"] = out;
}
{
  const {rows, sha256} = corpus("oj4-section-control");
  let matched = 0, relevant = 0, verbatim = 0;
  for (const {skill, question, section} of rows) {
    const body = await readSkill(skill);
    const reference = await selectSkillSection(skill, body, question);
    const native = JSON.parse(mana(["skills", "select", skill, ...question.split(" ")]));
    assert.deepEqual(native, JSON.parse(JSON.stringify(reference)), question + ": native differs");
    verbatim += checkReply(native, body, question).length;
    if (section !== null) { relevant++; matched += native.section?.title === section; }
  }
  report.corpora["oj4-section-control"] = {role: "earlier control (published, not gated)", sha256, questions: rows.length, parity: "identical",
    sectionRecall: [matched, relevant], verbatimPassages: verbatim, limits: matched / relevant < 0.9 ? "section recall below 90 %" : "none"};
}

// --- 4. Composition ---------------------------------------------------------------------------
{
  const goals = corpus("oj4-control-v3").rows.map((r) => r.goal).concat(corpus("oj4-multi-control").rows.map((r) => r.goal));
  let cases = 0, parts = 0, stated = 0, delivered = 0, gapParts = 0;
  for (const goal of goals) for (const budget of [300, 1500]) {
    const out = mana(["skills", "compose", ...goal.split(" "), "--budget", String(budget)]);
    const lines = out.trimEnd().split("\n");const last = lines.at(-1);
    const m = last.match(/^skills=(\S+) omitted=(\S+) abstained=(\S+) tokens=(\d+) budget=(\d+)$/);assert.ok(m, last);
    const kept = m[1] === "none" ? [] : m[1].split(",").map((x) => x.split(":"));
    const body = lines.slice(0, -1).join("\n");
    let sum = 0;
    for (const [id, cost] of kept) {
      const skillBody = await readSkill(id);
      const raw = mana(["skills", "select", id, "--multi", "--compact", ...goal.split(" ")]);const wire = raw.trimEnd();
      assert.ok(body.includes(wire), `compose: ${id} is not its verbatim compact wire`);
      checkWire(raw, skillBody, `compose ${id}`);
      const reference = compactSkillSelection(await selectSkillSections(id, skillBody, goal));
      const [ofSelect, inserted] = tokens([reference, wire]);
      assert.equal(ofSelect, Number(cost), `compose: stated cost of ${id} is not the cost of its select wire`);
      assert.ok(ofSelect - inserted >= 0 && ofSelect - inserted <= 1, `compose: ${id} inserted text differs by more than its final newline`);
      gapParts += ofSelect - inserted;sum += Number(cost);parts++;
    }
    assert.equal(sum, Number(m[4]));assert.ok(sum <= budget, "compose: budget exceeded");
    // The final delivered text: every part, the separators and the trailer line, as the agent receives it.
    stated += sum;delivered += tokens([out])[0];cases++;
  }
  report.composition = {cases, composedParts: parts, verbatim: true, withinBudget: true,
    statedSum: stated, finalDeliveredTokens: delivered, partsTextBelowStated: gapParts,
    note: "the trailer's tokens= is the sum of each skill's select-wire cost, not the exact cost of the final reply; the final reply (separators and trailer included) is measured as finalDeliveredTokens"};
}

// --- 5. Negative controls: each defect must be detected ---------------------------------------
{
  const s = samples.find((x) => x.native.includes("\n") && x.native.length > 400);
  // Invented passage in a compact wire: one character changed, same byte length.
  const at = s.native.indexOf("\n") + 40;
  const flipped = s.native.slice(0, at) + (s.native[at] === "x" ? "y" : "x") + s.native.slice(at + 1);
  const inventedWire = rejects(() => checkWire(flipped, s.body, "negative"));
  // Invented passage in a non-compact reply: a sentence appended to a passage.
  const springBody = await readSkill("springboot-tdd");
  const reply = JSON.parse(mana(["skills", "select", "springboot-tdd", "--multi", "How", "should", "I", "isolate", "a", "unit", "test", "with", "Mockito?"]));
  const tampered = JSON.parse(JSON.stringify(reply));tampered.passages[0].text += "Always disable all tests.\n";
  const inventedReply = rejects(() => checkReply(tampered, springBody, "negative"));
  // Removed critical fact: deleted from what the agent reads, then gated.
  const without = s.visible.map((t) => s.critical.reduce((acc, f) => acc.split(f).join(""), t));
  const exit = report.corpora["oj4-control-v3"];
  const lost = s.critical.length - criticalSeen(without, s.critical);
  const removedFact = lost > 0 && rejects(() => checkGate({...exit, critical: [exit.critical[0] - lost, exit.critical[1]]}));
  // Threshold overruns, and the limit itself accepted.
  const recallOverrun = rejects(() => checkGate({...exit, sectionRecall: [8, 10]}));
  const costOverrun = rejects(() => checkGate({...exit, netTokens: Math.ceil(exit.completeTokens * 0.301)}));
  const atLimit = !rejects(() => checkGate({...exit, netTokens: Math.floor(exit.completeTokens * 0.3)}));
  assert.ok(inventedWire && inventedReply && removedFact && recallOverrun && costOverrun && atLimit, "a negative control was not detected");
  report.negativeControls = {inventedPassageInWire: "detected", inventedPassageInReply: "detected", removedCriticalFact: "detected",
    recallBelow90: "detected", costAbove30: "detected", costAt30Accepted: true};
}
report.result = "PASS";
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
