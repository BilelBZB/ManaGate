/**
 * Synthetic self-test of benchmarks/retrieval-qualification-gpt.mjs. Never runs Mana, never
 * reads the holdout corpus: every question, source and engine answer below is invented.
 * Usage: node benchmarks/retrieval-qualification-gpt-selftest.mjs
 */
import assert from "node:assert/strict";
import {blindView, planRereads, readQuestion, grade, attachTokens, deliveredTexts, summarize, modes, MAX_LINES} from "./retrieval-qualification-gpt.mjs";

const lines = {alpha: ["intro", "the gate stays closed", "filler", "keys are rotated weekly", ...Array.from({length: 60}, (_, i) => `pad ${i}`)], beta: ["the gate stays closed", "other"]};
const ids = {alpha: "AAAA1111", beta: "BBBB2222"};
const ctx = {ids, sessionOfSource: {alpha: "syn-alpha", beta: "syn-beta"}, evalSession: "syn-eval"};
const gctx = {ids, lines};
const single = {id: "syn01", source: "alpha", language: "en", query: "gate keys", terms: ["gate"], required: ["the gate stays closed", "keys are rotated weekly"], evidenceSection: "S"};
const cross = {id: "syn02", source: "*", language: "fr", query: "gate", terms: ["gate"], required: ["the gate stays closed"], evidenceSection: "S", expect: "alpha"};
const ok = (out) => ({status: 0, out, err: "", ms: 1});
const fake = (answers) => { const calls = []; const run = (args, session) => { calls.push({args, session}); const a = answers(args, calls.length); return typeof a === "function" ? a() : a; }; run.calls = calls; return run; };
const recallOf = (from, count) => ok(JSON.stringify({stream: "stdout", start: from, text: lines.alpha.slice(from - 1, from - 1 + count).join("\n")}));
const recallRun = (first) => fake((args, n) => n === 1 ? first : recallOf(Number(args[4]), Number(args[5])));
const results = [];
const check = (name, fn) => { fn(); results.push(name); };

check("blind view drops the key", () => {
  const b = blindView(cross);
  assert.deepEqual(Object.keys(b).sort(), ["id", "language", "query", "source", "terms"]);
  assert.ok(Object.isFrozen(b) && Object.isFrozen(b.terms));
  assert.throws(() => planRereads({...b}, "line", ok("{}"), ctx), /blind view/);
});

check("read phase never touches the key", () => {
  const trap = new Proxy(blindView(single), {get(t, k) { if (["required", "expect", "evidenceSection"].includes(k)) throw new Error("key read: " + String(k)); return t[k]; }});
  // A proxy of a frozen object is reported frozen; reads of key fields would throw.
  for (const [mode, args] of Object.entries(modes(trap, ids))) readQuestion(trap, mode, args, ctx, recallRun(ok(JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", line: 2, excerpt: "the gate"}]}))));
});

check("plan does not depend on the key", () => {
  const first = {status: 0, out: JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", line: 2, excerpt: "x"}, {stream: "stdout", from: 3, to: 4, excerpt: "y"}, {stream: "stdout", line: 9, excerpt: "z"}]})};
  const p1 = planRereads(blindView(single), "line", first, ctx);
  const p2 = planRereads(blindView({...single, required: ["something else"]}), "line", first, ctx);
  assert.deepEqual(p1, p2);
  assert.equal(p1.rereads.length, 2, "first two valid hits only");
  assert.deepEqual(p1.rereads[0].args, ["recall", ids.alpha, "--lines", "stdout", "1", "3"]);
  assert.deepEqual(p1.rereads[1].args, ["recall", ids.alpha, "--lines", "stdout", "2", "4"]);
});

check("complete answer after the bounded re-read", () => {
  const t = readQuestion(blindView(single), "line", modes(single, ids).line, ctx, recallRun(ok(JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", line: 2, excerpt: "the [gate] stays closed"}, {stream: "stdout", line: 4, excerpt: "[keys] are"}]}))));
  const r = grade(single, t, gctx);
  assert.equal(r.verdict, "complete"); assert.equal(r.completeFirst, false); assert.equal(r.completeAfter, true);
  assert.equal(r.requiredFoundFirst, 1); assert.equal(r.requiredFound, 2); assert.equal(r.calls, 3); assert.equal(r.located, true);
});

check("answer from the wrong evidence is not complete", () => {
  const run = fake((args, n) => n === 1 ? ok(JSON.stringify({hits: [{session: "syn-beta_x", result: ids.beta, stream: "stdout", line: 1, excerpt: "the gate stays closed"}]}))
    : ok(JSON.stringify({stream: "stdout", start: 1, text: lines.beta.slice(0, 2).join("\n")})));
  const t = readQuestion(blindView(cross), "find --sessions", modes(cross, ids)["find --sessions"], ctx, run);
  assert.equal(run.calls[1].session, "syn-beta_x", "re-read through the returned session only");
  const r = grade(cross, t, gctx);
  assert.equal(r.verdict, "incomplete"); assert.equal(r.located, false);
  assert.equal(r.elements[0].found, true); assert.equal(r.elements[0].correctProvenance, false);
  assert.deepEqual(r.elements[0].provenance, ["other:" + ids.beta]);
});

check("required element absent", () => {
  const t = readQuestion(blindView(single), "passage", modes(single, ids).passage, ctx, recallRun(ok(JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", from: 1, to: 2, excerpt: "intro\nthe gate stays closed"}]}))));
  const r = grade(single, t, gctx);
  assert.equal(r.verdict, "incomplete"); assert.equal(r.requiredFound, 1); assert.equal(r.requiredExpected, 2);
});

check("empty search: no invented target", () => {
  const run = fake(() => ok(JSON.stringify({searched: 0, hits: []})));
  const t = readQuestion(blindView(cross), "find (session)", modes(cross, ids)["find (session)"], ctx, run);
  assert.equal(run.calls.length, 1); assert.deepEqual(t.skipped, ["no hit"]);
  const r = grade(cross, t, gctx); assert.equal(r.verdict, "incomplete"); assert.equal(r.calls, 1);
});

check("cross-session hit without result id is not re-read", () => {
  const run = fake(() => ok(JSON.stringify({hits: [{stream: "stdout", line: 2, excerpt: "x"}]})));
  const t = readQuestion(blindView(cross), "find --sessions", modes(cross, ids)["find --sessions"], ctx, run);
  assert.equal(run.calls.length, 1); assert.deepEqual(t.skipped, ["hit without a usable target"]);
});

check("non-zero exit is a technical failure even with the fact in its output", () => {
  const run = fake(() => ({status: 2, out: "the gate stays closed\nkeys are rotated weekly", err: "Error: boom", ms: 1}));
  const t = readQuestion(blindView(single), "line", modes(single, ids).line, ctx, run);
  const r = grade(single, t, gctx);
  assert.equal(run.calls.length, 1); assert.equal(r.verdict, "technical-failure"); assert.equal(r.requiredFound, 0); assert.equal(r.located, false);
});

check("invalid answer JSON is a technical failure", () => {
  const run = fake(() => ok("the gate stays closed {not json"));
  const t = readQuestion(blindView(single), "hybrid", modes(single, ids).hybrid, ctx, run);
  const r = grade(single, t, gctx);
  assert.equal(r.verdict, "technical-failure"); assert.equal(r.firstCall.technical, "invalid answer JSON"); assert.equal(r.requiredFound, 0);
});

check("failed re-read is recorded and contributes nothing", () => {
  const run = fake((args, n) => n === 1 ? ok(JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", line: 4, excerpt: "the [gate] stays closed"}]}))
    : {status: 1, out: "", err: "Error: Unknown or expired result ID: keys are rotated weekly", ms: 1});
  const t = readQuestion(blindView(single), "line", modes(single, ids).line, ctx, run);
  const r = grade(single, t, gctx);
  assert.equal(r.verdict, "incomplete"); assert.equal(r.rereads[0].verdict, "technical-failure"); assert.equal(r.calls, 2); assert.equal(r.requiredFound, 1);
});

check("grep re-reads around the first frozen term", () => {
  const run = fake((args, n) => n === 1 ? ok("the gate stays closed\n") : ok("filler\nkeys are rotated weekly\n"));
  const t = readQuestion(blindView(single), "grep", modes(single, ids).grep, ctx, run);
  assert.deepEqual(run.calls[1].args, ["result", "around", ids.alpha, "gate", "2"]);
  assert.equal(grade(single, t, gctx).verdict, "complete");
});

check("range above the cap is cut and flagged", () => {
  const first = {status: 0, out: JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", from: 5, to: 60, excerpt: "pad"}]})};
  const p = planRereads(blindView(single), "passage", first, ctx);
  assert.equal(p.rereads[0].cut, true); assert.equal(p.rereads[0].args[5], String(MAX_LINES));
});

check("incomplete cost is never zero", () => {
  const t = readQuestion(blindView(single), "line", modes(single, ids).line, ctx, recallRun(ok(JSON.stringify({result: ids.alpha, hits: [{stream: "stdout", line: 2, excerpt: "a"}]}))));
  const rows = [grade(single, t, gctx), grade(single, t, gctx)];
  const n = deliveredTexts(t).length;
  attachTokens(rows, [t, t], [5, 7, 3]); // second row lacks counts
  assert.equal(n, 2); assert.equal(rows[0].costComplete, true); assert.equal(rows[0].tokensCumulative, 12);
  assert.equal(rows[1].costComplete, false); assert.equal(rows[1].tokensCumulative, null);
  assert.equal(summarize(rows).byMode[0].costIncomplete, 1);
  attachTokens(rows, [t, t], [5, "x", 3, 4].map(Number)); assert.equal(rows[0].costComplete, false);
});

check("expanded is reported and counted in the delivered text", () => {
  const out = JSON.stringify({scope: "sessions", expanded: [["clés", ["key"]]], hits: [{session: "syn-alpha_x", result: ids.alpha, stream: "stdout", line: 2, excerpt: "the gate stays closed"}]});
  const t = readQuestion(blindView(cross), "find --sessions", modes(cross, ids)["find --sessions"], ctx, recallRun(ok(out)));
  const r = grade(cross, t, gctx);
  assert.deepEqual(r.expanded, [["clés", ["key"]]]);
  assert.ok(deliveredTexts(t)[0].includes('"expanded"'), "expanded is part of what is counted");
  const plain = readQuestion(blindView(cross), "find --sessions", modes(cross, ids)["find --sessions"], ctx, recallRun(ok(JSON.stringify({hits: []}))));
  assert.equal(grade(cross, plain, gctx).expanded, null);
});

console.log(JSON.stringify({format: "mana.retrieval-qualification-gpt-selftest.v1", cases: results.length, passed: results}));
