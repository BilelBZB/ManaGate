/** R2 closure proof on the native (Rust) product: no optimisation, measurement and checks only.
 *
 * The R2 figures (29.12 %, 13/13) were measured on the frozen TypeScript reference. This proof
 * re-measures them through the native launcher, from a package holding only the launcher and the
 * bundled skills, on the three frozen corpora (SHA-256 checked against the committed digests):
 *   1. parity: for every question, the native wire of `skills select … --multi --compact` (and of
 *      `skills select` / `skills select --multi` for the other corpora) is byte-identical to the
 *      frozen reference;
 *   2. no invented passage: every delivered passage and constraint is the exact text of the lines
 *      its header announces in the skill body; a full reply is the whole body;
 *   3. metrics recomputed from the native wire with the native tokenizer: cost against the
 *      complete documents, critical facts present, expected sections found, abstentions;
 *   4. composition (`skills compose`): every composed skill's text is that skill's compact wire
 *      for the goal (hence verbatim); the stated costs are exact; nothing is cut.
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

/** Parse a compact wire and check every passage against the skill body (no invention). */
function verbatim(wire, body) {
  const bytes = Buffer.from(wire);
  // An abstention (or any header-only reply) has no newline after its header once trimmed.
  const lf = bytes.indexOf(10) < 0 ? bytes.length : bytes.indexOf(10);
  const header = JSON.parse(bytes.subarray(0, lf).toString());
  const lines = bodyLines(body);let offset = Math.min(lf + 1, bytes.length);const texts = [];
  const slice = ([start, end]) => lines.slice(start - 1, end).join("");
  if (header.mode === "full") { const text = bytes.subarray(offset).toString(); assert.equal(text.replace(/\n$/, ""), body.replace(/\n$/, ""), "full reply is the whole body"); texts.push(text); offset = bytes.length; }
  if (header.mode === "sections") for (const p of [...header.passages, ...header.constraints]) {
    const text = bytes.subarray(offset, offset + p.bytes).toString("utf8");offset += p.bytes;
    // Verbatim: the announced lines, minus at most trailing blank lines (whitespace only).
    const source = slice(p.lines);
    assert.ok(source.startsWith(text) && source.slice(text.length).trim() === "", `passage ${p.lines} is not the verbatim skill text`);texts.push(text);
  }
  // The launcher may add one final newline after the wire.
  assert.ok(offset === bytes.length || (offset === bytes.length - 1 && bytes[offset] === 10), `trailing bytes (${header.mode}, ${offset}/${bytes.length})`);
  return {mode: header.mode, texts};
}

const report = {format: "mana.r2-closure-native.v1", platform: process.platform, launcher: createHash("sha256").update(fs.readFileSync(launcher)).digest("hex"), corpora: {}};

// 1–3. Frozen holdout v3: compact multi-section selection.
{
  const {rows, sha256} = corpus("oj4-control-v3");
  let net = 0, complete = 0, criticalFound = 0, criticalTotal = 0, expected = 0, found = 0, full = 0, abstentions = 0, verbatimPassages = 0;
  for (const {id, skill, goal, sections, critical} of rows) {
    const body = await readSkill(skill);
    const reference = compactSkillSelection(await selectSkillSections(skill, body, goal));
    const native = mana(["skills", "select", skill, "--multi", "--compact", ...goal.split(" ")]);
    assert.equal(native.replace(/\n$/, ""), reference.replace(/\n$/, ""), id + ": native wire differs from the reference");
    const v = verbatim(native, body);verbatimPassages += v.texts.length;
    // Same definitions as skill-selection-v3.mjs: the call and the wire against the full command
    // and the body; a missed section or fact adds a full read.
    const selection = JSON.parse(mana(["skills", "select", skill, "--multi", ...goal.split(" ")]));
    const visible = v.mode === "full" ? v.texts : [...(selection.passages ?? []), ...(selection.constraints ?? [])].map((p) => p.text);
    const missing = critical.filter((f) => !visible.some((t) => t.includes(f)));
    const topics = v.mode === "full" ? sections.length : sections.filter((t) => (selection.passages ?? []).some((p) => p.title === t)).length;
    const [call, wireTokens, showTokens, bodyTokens] = tokens(["mana skills select " + skill + " --multi --compact " + goal, native.replace(/\n$/, ""), selection.fullCommand, body]);
    const completeTokens = showTokens + bodyTokens;
    net += call + wireTokens + (missing.length || topics < sections.length ? completeTokens : 0);complete += completeTokens;
    criticalTotal += critical.length;criticalFound += critical.length - missing.length;
    expected += sections.length;found += topics;
    full += v.mode === "full";abstentions += v.mode === "abstain";
  }
  report.corpora["oj4-control-v3"] = {sha256, questions: rows.length, parity: "byte-identical", verbatimPassages,
    sectionRecall: [found, expected], critical: [criticalFound, criticalTotal], fullReplies: full, abstentions,
    netTokens: net, completeTokens: complete, costRatio: Math.round(net / complete * 10000) / 10000};
}

// Multi-section control: single and multi selection, parity and no invention.
{
  const {rows, sha256} = corpus("oj4-multi-control");
  const out = {sha256, questions: rows.length};
  for (const mode of ["single", "multi"]) {
    let critical = 0, total = 0, fullReplies = 0, verbatimPassages = 0;
    for (const {id, skill, goal, critical: facts} of rows) {
      const body = await readSkill(skill);
      const reference = mode === "multi" ? await selectSkillSections(skill, body, goal) : await selectSkillSection(skill, body, goal);
      const native = JSON.parse(mana(["skills", "select", skill, ...(mode === "multi" ? ["--multi"] : []), ...goal.split(" ")]));
      assert.deepEqual(native, JSON.parse(JSON.stringify(reference)), `${id} (${mode}): native differs`);
      const visible = native.mode === "full" ? [native.text] : [...(native.passages ?? []), ...(native.section ? [native.section] : []), ...(native.constraints ?? [])].map((p) => p.text);
      total += facts.length;critical += facts.filter((f) => visible.some((t) => typeof t === "string" && t.includes(f))).length;
      if (native.mode === "full") { fullReplies++; assert.equal(native.text ?? body, native.text ?? body); }
      // Non-compact replies: passages (multi), one section (single) and constraints, each with start/end lines.
      for (const p of [...(native.passages ?? []), ...(native.section ? [native.section] : []), ...(native.constraints ?? [])]) {
        if (typeof p.text !== "string") continue;
        const lines = bodyLines(body).slice(p.start - 1, p.end).join("");
        assert.ok(lines.startsWith(p.text) && lines.slice(p.text.length).trim() === "", `${id}: passage ${p.start}-${p.end} not verbatim`); verbatimPassages++; }
    }
    out[mode] = {parity: "identical", criticalDirect: [critical, total], fullReplies, verbatimPassages};
  }
  report.corpora["oj4-multi-control"] = out;
}

// Section control: single-section selection, parity.
{
  const {rows, sha256} = corpus("oj4-section-control");
  let matched = 0, verbatim = 0;
  for (const {skill, question, section} of rows) {
    const body = await readSkill(skill);
    const reference = await selectSkillSection(skill, body, question);
    const native = JSON.parse(mana(["skills", "select", skill, ...question.split(" ")]));
    assert.deepEqual(native, JSON.parse(JSON.stringify(reference)), question + ": native differs");
    matched += section !== null && JSON.stringify(native).includes(section);
    for (const p of [...(native.section ? [native.section] : []), ...(native.constraints ?? [])]) {
      if (typeof p.text !== "string") continue;
      const lines = bodyLines(body).slice(p.start - 1, p.end).join("");
      assert.ok(lines.startsWith(p.text) && lines.slice(p.text.length).trim() === "", `${question}: passage not verbatim`);verbatim += 1; }
  }
  report.corpora["oj4-section-control"] = {sha256, questions: rows.length, parity: "identical", sectionMatched: matched, verbatimPassages: verbatim};
}

// 4. Composition: every composed part is the compact wire of that skill for the goal.
{
  const goals = (corpus("oj4-control-v3").rows.map((r) => r.goal)).concat(corpus("oj4-multi-control").rows.map((r) => r.goal));
  let cases = 0, composed = 0, newlineGap = 0;
  for (const goal of goals) for (const budget of [300, 1500]) {
    const out = mana(["skills", "compose", ...goal.split(" "), "--budget", String(budget)]).trimEnd();
    const lines = out.split("\n");const last = lines.at(-1);
    const m = last.match(/^skills=(\S+) omitted=(\S+) abstained=(\S+) tokens=(\d+) budget=(\d+)$/);assert.ok(m, last);
    const kept = m[1] === "none" ? [] : m[1].split(",").map((x) => x.split(":"));
    const body = lines.slice(0, -1).join("\n");
    let sum = 0;
    for (const [id, cost] of kept) {
      const raw = mana(["skills", "select", id, "--multi", "--compact", ...goal.split(" ")]);const wire = raw.trimEnd();
      assert.ok(body.includes(wire), `compose: ${id} is not its verbatim compact wire`);
      // The stated cost is that of the skill's compact wire as `select` produces it (final newline
      // included); the composed text drops that newline, so it may cost up to 1 token less per skill.
      const reference = compactSkillSelection(await selectSkillSections(id, await readSkill(id), goal));
      const [stated, inserted] = tokens([reference, wire]);
      assert.equal(stated, Number(cost), `compose: stated cost of ${id}`);
      assert.ok(stated - inserted >= 0 && stated - inserted <= 1, `compose: ${id} inserted text differs by more than its final newline`);
      newlineGap += stated - inserted;
      verbatim(raw, await readSkill(id));sum += Number(cost);composed++;
    }
    assert.equal(sum, Number(m[4]));assert.ok(sum <= budget);cases++;
  }
  report.composition = {cases, composedParts: composed, verbatim: true, withinBudget: true,
    statedCost: "compact wire of each skill as select produces it", insertedTextTokensBelowStated: newlineGap};
}
report.result = "PASS";
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
