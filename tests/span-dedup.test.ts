import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { observe } from "../src/core/execution/observe.js";
import { ResultStore } from "../src/core/storage/store.js";
import { grepResult } from "../src/core/retrieval/read.js";
import { readLineWindow } from "../src/core/retrieval/lines.js";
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

test("describeSpan can refuse a fold or have its note carried in the pointer", () => {
  const body = "listing one\nlisting two\nlisting three\nlisting four";
  const refuse = dedupBlocks(blocks([body, body]), { describeSpan: () => false });
  assert.equal(refuse.blocks[1], body, "a refused span stays verbatim");
  assert.equal(refuse.stats.spansFolded, 0);
  const noted = dedupBlocks(blocks([body, body]), { describeSpan: () => "2 diagnostics" });
  assert.equal(noted.blocks[1], "[↑4L same as msg 1: 'listing one'; 2 diagnostics]");
  // An empty note leaves the pointer exactly as Headroom writes it.
  assert.equal(
    dedupBlocks(blocks([body, body]), { describeSpan: () => "" }).blocks[1],
    dedupBlocks(blocks([body, body])).blocks[1],
  );
});

test("describeSpan sees the lines and the shift it has to judge", () => {
  const a = "10:aaaa line one here\n11:bbbb line two here\n12:cccc line three here";
  const b = "12:aaaa line one here\n13:bbbb line two here\n14:cccc line three here";
  const seen: { lines: number; delta: number }[] = [];
  dedupBlocks(blocks([a, b]), {
    minChars: 10,
    describeSpan: (span, delta) => {
      seen.push({ lines: span.length, delta });
      return "";
    },
  });
  assert.deepEqual(seen, [{ lines: 3, delta: 2 }]);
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

test("a diagnostic becomes a reference only when it was already delivered identically", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-spans-critical-"));
  const previousBudget = process.env.MANA_CONTEXT_BUDGET;
  process.env.MANA_CONTEXT_BUDGET = "16384";
  try {
    const store = new ResultStore(dir);
    const session = "SPANSCRIT";
    const run = (args: string[], stdout: string) =>
      observe(
        {
          executable: "inventory-export", args, stdout, stderr: "",
          exitCode: 1, timedOut: false,
          startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
        },
        dir, session, store,
      );
    const listing = Array.from(
      { length: 120 },
      (_, i) => "component inventory key SKU-" + i + " warehouse north",
    ).join("\n");
    const diagnostic = "SQLSTATE 42P01 relation availability_view does not exist";
    const first = await run(["--all"], listing + "\n" + diagnostic + "\n");
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));

    // Same bytes, same coordinates: the pointer may stand in for the diagnostic and says so.
    const same = await run(["--all", "--verbose"], listing + "\n" + diagnostic + "\n");
    assert.equal(same.delivery?.mode, "spans", JSON.stringify(same.delivery));
    assert.match(same.text, /\[↑\d+L same as result [0-9A-Z]{8}:.*; \d+ diagnostics?\]/);
    assert.ok(same.text.includes(diagnostic), "the critical diagnostic is readable without a recall");

    // A changed diagnostic cannot match, so the run breaks on it and it is read in place.
    const changed = await run(["--all", "--retry"], listing + "\nSQLSTATE 42P01 relation stock_view does not exist\n");
    assert.ok(changed.text.includes("relation stock_view"), "a changed diagnostic stays verbatim");
    assert.ok(!changed.text.includes("relation availability_view"), "the old wording is not resurrected");

    // A new diagnostic appended after a run that does match is likewise kept.
    const added = await run(["--all", "--more"], listing + "\n" + diagnostic + "\nSQLSTATE 23505 duplicate key value\n");
    assert.ok(added.text.includes("SQLSTATE 23505 duplicate key value"), "a new diagnostic stays verbatim");

    // Numbered output renumbered: the text is identical but `mana recall --lines` addresses it by
    // coordinate, so the shift makes it ineligible even though the span itself still matches.
    // Long enough that the plain-raw shortcut does not pre-empt the choice of representation.
    const numbered = Array.from({ length: 160 }, (_, i) => i + 10 + ":component inventory key SKU-" + i + " warehouse north").join("\n");
    const shifted = Array.from({ length: 160 }, (_, i) => i + 12 + ":component inventory key SKU-" + i + " warehouse north").join("\n");
    const before = await run(["--grep"], numbered + "\n180:" + diagnostic + "\n");
    assert.equal(before.delivery?.mode, "full", JSON.stringify(before.delivery));
    const after = await run(["--grep", "--again"], shifted + "\n182:" + diagnostic + "\n");
    assert.ok(after.text.includes(diagnostic), "a renumbered diagnostic stays verbatim: " + after.delivery?.mode);
  } finally {
    if (previousBudget === undefined) delete process.env.MANA_CONTEXT_BUDGET;
    else process.env.MANA_CONTEXT_BUDGET = previousBudget;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("mana recall resolves a Headroom reference back to the folded text", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-spans-recall-"));
  const previousBudget = process.env.MANA_CONTEXT_BUDGET;
  process.env.MANA_CONTEXT_BUDGET = "16384";
  try {
    const store = new ResultStore(dir);
    const session = "SPANSRECALL";
    const run = (args: string[], stdout: string) =>
      observe(
        {
          executable: "inventory-export", args, stdout, stderr: "",
          exitCode: 0, timedOut: false,
          startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
        },
        dir, session, store,
      );
    const lines = Array.from({ length: 120 }, (_, i) => "component inventory key SKU-" + i + " warehouse north");
    const first = await run(["--all"], lines.join("\n") + "\n");
    assert.equal(first.delivery?.mode, "full", JSON.stringify(first.delivery));
    const again = await run(["--all", "--verbose"], lines.join("\n") + "\ncomponent inventory total 120 rows\n");
    assert.equal(again.delivery?.mode, "spans", JSON.stringify(again.delivery));

    // The pointer is self-describing: how many lines it stands for, and which result holds them.
    const pointer = /\[↑(\d+)L same as result ([0-9A-Z]{8})/.exec(again.text);
    assert.ok(pointer, "no Headroom pointer in " + again.text.slice(0, 200));
    const folded = Number(pointer[1]), reference = pointer[2]!;
    assert.equal(reference, first.resultId, "the pointer names the observation that carries the text");

    // `mana result show <id>`: the reduced text the model was shown, which still holds every
    // line the pointer replaced.
    const shown = await store.readReduced(session, reference);
    assert.ok(shown, "the referenced result is still readable");
    const source = shown!.text.split("\n");
    assert.ok(source.length >= folded, "the reference claims more lines than it holds");
    // Substituting the pointer for the lines it names rebuilds a text carrying every original line.
    const restored = source.slice(0, folded);
    const rebuilt = again.text
      .split("\n")
      .flatMap((line) => (line.startsWith("[↑") ? restored : [line]))
      .join("\n");
    for (const sample of [lines[0]!, lines[59]!, lines[119]!]) {
      assert.ok(rebuilt.includes(sample), "recall lost " + sample);
    }
    assert.ok(rebuilt.includes("component inventory total 120 rows"), "the unfolded tail survived");

    // `mana recall <id> --grep` then `--lines`: the same text addressed by coordinate in the RAW
    // stream, which is how a diagnostic inside a folded run is read back.
    const hit = await grepResult(session, reference, "SKU-59 ", 5, store, "cli");
    assert.match(hit, /SKU-59 /);
    const window = await readLineWindow(store, session, reference, "stdout", 60, 3);
    assert.equal(window.text.split("\n")[0], lines[59]);
    assert.ok(window.text.includes(lines[61]!), "the window covers the lines it was asked for");
  } finally {
    if (previousBudget === undefined) delete process.env.MANA_CONTEXT_BUDGET;
    else process.env.MANA_CONTEXT_BUDGET = previousBudget;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
