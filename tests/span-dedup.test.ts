import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observe } from "../src/core/execution/observe.js";
import { ResultStore } from "../src/core/storage/store.js";
import {
  DEFAULT_MIN_CHARS,
  DEFAULT_MIN_LINES,
  dedupBlocks,
  isPrefixMonotonic,
  type SpanBlock,
} from "../src/core/context/span-dedup.js";

const blocks = (texts: readonly string[]): SpanBlock[] =>
  texts.map((text, i) => ({ text, label: "msg " + (i + 1) }));

const FILE =
  'fn main() {\n    let total = compute_total(&orders);\n    println!("{total}");\n    persist(total).expect("saved");\n}\n';

test("a repeated file is folded into one pointer", () => {
  const { blocks: out, stats } = dedupBlocks(blocks([FILE, FILE]));
  assert.equal(out[0], FILE);
  // Byte-for-byte the pointer Headroom's Python produces.
  assert.equal(out[1], "[↑6L same as msg 1: 'fn main() {']");
  assert.equal(stats.spansFolded, 1);
});

test("a uniform line-number shift folds and states the offset", () => {
  const a = '10:    let total = compute_total(&orders);\n11:    println!("{total}");\n12:    persist(total).expect("saved");';
  const b = '12:    let total = compute_total(&orders);\n13:    println!("{total}");\n14:    persist(total).expect("saved");';
  const { blocks: out } = dedupBlocks(blocks([a, b]));
  assert.equal(out[1], "[↑3L same as msg 1 +2L: 'let total = compu...']");
});

test("a non-uniform shift and timestamp-like prefixes do not fold", () => {
  const a = "10:aaaa line one\n11:bbbb line two\n12:cccc line three";
  const b = "12:aaaa line one\n14:bbbb line two\n15:cccc line three";
  assert.equal(dedupBlocks(blocks([a, b]), { minLines: 3, minChars: 10 }).blocks[1], b);
  const c = "08:00:01 first event line\n08:00:02 second event line\n08:00:03 third event line";
  const d = "09:00:01 first event line\n09:00:02 second event line\n09:00:03 third event line";
  assert.equal(dedupBlocks(blocks([c, d]), { minLines: 3, minChars: 10 }).blocks[1], d);
});

test("small or unprofitable spans stay verbatim", () => {
  const a = "a\nbb\nccc";
  assert.equal(dedupBlocks(blocks([a, a])).blocks[1], a);
});

test("folded spans are never reference targets and the order is prefix-monotonic", () => {
  const three = blocks([FILE, FILE, FILE]);
  const { blocks: out } = dedupBlocks(three);
  assert.ok(out[2]!.includes("same as msg 1"));
  assert.ok(isPrefixMonotonic(three));
});

test("protected blocks are kept verbatim but stay referenceable", () => {
  const keep = blocks([FILE, FILE]);
  keep[1] = { ...keep[1]!, protected: true };
  assert.equal(dedupBlocks(keep).blocks[1], FILE);
  const target = blocks([FILE, FILE]);
  target[0] = { ...target[0]!, protected: true };
  assert.ok(dedupBlocks(target).blocks[1]!.includes("same as msg 1"));
});

test("a unicode anchor is cut on characters and quoted like Python", () => {
  const f = "é".repeat(24) + " l'été\nsecond line of text here\nthird line of text here";
  const { blocks: out } = dedupBlocks(blocks([f, f]), { minLines: 3, minChars: 10 });
  assert.equal(out[1], "[↑3L same as msg 1: '" + "é".repeat(17) + "...']");
});

test("a span holding a critical line is never folded", () => {
  const clean = "listing one\nlisting two\nlisting three\nlisting four";
  const withError = "listing one\nlisting two\nSQLSTATE 42P01 relation absent\nlisting four";
  const isProtectedLine = (line: string) => /SQLSTATE/.test(line);
  assert.ok(dedupBlocks(blocks([clean, clean]), { isProtectedLine }).blocks[1]!.includes("same as msg 1"));
  assert.equal(dedupBlocks(blocks([withError, withError]), { isProtectedLine }).blocks[1], withError);
});

test("the recorded agent sequence matches Headroom fd5e1f5 byte for byte", async () => {
  // Resolved from the repository root: the compiled test does not sit next to the fixture.
  const dir = path.resolve("tests/fixtures/span-dedup");
  const texts = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((n) => readFile(path.join(dir, "b" + n + ".txt"), "utf8")),
  );
  const expected = JSON.parse(
    await readFile(path.join(dir, "expected_headroom_fd5e1f5.json"), "utf8"),
  ) as string[];
  const recorded = blocks(texts);
  const { blocks: out, stats } = dedupBlocks(recorded, {
    minLines: DEFAULT_MIN_LINES,
    minChars: DEFAULT_MIN_CHARS,
  });
  assert.deepEqual(out, expected);
  assert.equal(stats.spansFolded, 4);
  assert.equal(stats.linesRemoved, 398);
  assert.ok(isPrefixMonotonic(recorded));
});

test("a repeated listing is delivered as span pointers instead of a byte delta", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-spans-"));
  const previousBudget = process.env.MANA_CONTEXT_BUDGET;
  process.env.MANA_CONTEXT_BUDGET = "16384";
  try {
    const store = new ResultStore(dir);
    const session = "SPANS";
    const run = (args: string[], stdout: string) =>
      observe(
        {
          executable: "inventory-export",
          args,
          stdout,
          stderr: "",
          exitCode: 0,
          timedOut: false,
          startedAt: "2026-01-01T10:00:00Z",
          finishedAt: "2026-01-01T10:00:01Z",
        },
        dir,
        session,
        store,
      );
    const listing = Array.from(
      { length: 120 },
      (_, i) => "component inventory key SKU-" + i + " warehouse north available " + (i % 7),
    ).join("\n");
    const first = await run(["--all"], listing);
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));
    // A different invocation, so nothing matches by scope: only the shared lines can save tokens.
    const again = await run(["--all", "--verbose"], listing + "\ncomponent inventory total 120 rows");
    assert.equal(again.delivery?.mode, "spans", JSON.stringify(again.delivery));
    assert.match(again.text, /\[↑\d+L same as result [0-9A-Z]{8}: /);
    assert.ok(again.text.includes("recall: mana result show"));
    assert.ok(again.text.includes("component inventory total 120 rows"), "the new line is kept verbatim");
    assert.ok(!/"version":\s*[12]/.test(again.text), "no byte delta is delivered");
    assert.ok(
      again.delivery!.tokens <= Math.floor(again.delivery!.fullTokens * 0.85),
      "span delivery saved " + again.delivery!.tokens + " of " + again.delivery!.fullTokens,
    );
  } finally {
    if (previousBudget === undefined) delete process.env.MANA_CONTEXT_BUDGET;
    else process.env.MANA_CONTEXT_BUDGET = previousBudget;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
