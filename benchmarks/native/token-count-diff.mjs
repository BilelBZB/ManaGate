/** Targeted tokenizer comparison between two native launchers (before/after a candidate).
 * Same texts, same order, through `mana internal token-count` (exact o200k counts): every fixture
 * output of benchmarks/fixtures, the documentation under docs/, and edge strings (BOM, U+0085,
 * CRLF, CP1252 accents, emoji, empty). Expected: identical counts; every difference is listed.
 * Usage: node benchmarks/native/token-count-diff.mjs <launcher-before> <launcher-after> [--json] */
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const [before, after] = process.argv.slice(2, 4).map((p) => path.resolve(p ?? ""));
assert.ok(fs.existsSync(before) && fs.existsSync(after), "Usage: token-count-diff.mjs <before> <after>");
const walk = (dir) => fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const files = [...walk("benchmarks/fixtures").filter((f) => /raw\.(stdout|stderr)$/.test(f)), ...walk("docs").filter((f) => f.endsWith(".md"))].sort();
const edge = ["", "﻿bom first", "a\u0085b", "line1\r\nline2\r\n", "éàçù ÉÀ", "emoji 🙂👍🏽", "\t\t  spaced  \n", "x".repeat(5000)];
const texts = [...files.map((f) => fs.readFileSync(f, "utf8")), ...edge];
const count = (bin) => { const r = spawnSync(bin, ["internal", "token-count"], {input: texts.map((t) => JSON.stringify(t)).join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26});
  assert.equal(r.status, 0, r.stderr); return r.stdout.trim().split("\n").map(Number); };
const a = count(before), b = count(after);
assert.equal(a.length, texts.length);assert.equal(b.length, texts.length);
const diffs = texts.map((_, i) => ({name: files[i] ?? `edge#${i - files.length}`, before: a[i], after: b[i]})).filter((d) => d.before !== d.after);
const report = {format: "mana.token-count-diff.v1", platform: process.platform, texts: texts.length, totalBefore: a.reduce((n, x) => n + x, 0), totalAfter: b.reduce((n, x) => n + x, 0), differences: diffs};
console.log(JSON.stringify(report));
process.exitCode = diffs.length ? 1 : 0;
