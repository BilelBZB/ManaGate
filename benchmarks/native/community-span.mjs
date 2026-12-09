import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { performance } from "node:perf_hooks";
import path from "node:path";

const binary = process.argv[2];
const trials = Number(process.argv[3] ?? 100);
assert.ok(binary, "usage: node benchmarks/native/community-span.mjs <mana> [trials]");
assert.ok(Number.isInteger(trials) && trials > 0 && trials <= 10000);

function fixture(shift, prefix) {
  return Array.from({length: 64}, (_, i) =>
    `${i + shift}:${prefix} component inventory row ${i} with a synthetic evidence marker`).join("\n");
}

const reference = fixture(1, "build");
const repeat = fixture(101, "build");
const unrelated = fixture(101, "test");
const workloads = [
  {name: "repeated", later: repeat, folds: 1},
  {name: "different", later: unrelated, folds: 0},
];
const child = spawn(path.resolve(binary), ["internal", "span-dedup"], {
  stdio: ["pipe", "pipe", "inherit"], windowsHide: true,
});
const exited = once(child, "close");
const responses = createInterface({input: child.stdout})[Symbol.asyncIterator]();
const report = [];
try {
  for (const work of workloads) {
    const request = JSON.stringify({blocks: [
      {label: "result fixtureA", text: reference, protected: true},
      {label: "result fixtureB", text: work.later, protected: false},
    ]}) + "\n";
    const timings = [];
    for (let run = -10; run < trials; run++) {
      const start = performance.now();
      if (!child.stdin.write(request)) await once(child.stdin, "drain");
      const response = await responses.next();
      assert.equal(response.done, false, "native evaluator stopped unexpectedly");
      const result = JSON.parse(response.value);
      assert.equal(result.blocks[0], reference);
      assert.equal(result.stats.spansFolded, work.folds);
      if (work.folds) {
        assert.deepEqual(result.folds, [{block: 0, source: 0, marker: 0, length: 64, delta: 100}]);
      } else {
        assert.equal(result.blocks[1], work.later);
      }
      if (run >= 0) timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    const percentile = fraction => +timings[Math.ceil(fraction * timings.length) - 1].toFixed(3);
    report.push({name: work.name, trials, medianMs: percentile(0.5), p95Ms: percentile(0.95), foldsPerTrial: work.folds});
  }
} finally {
  child.stdin.end();
}
const [exit] = await exited;
assert.equal(exit, 0);
console.log(JSON.stringify({profile: "end-to-end JSONL round trip", node: process.version, platform: process.platform, arch: process.arch, report}));
