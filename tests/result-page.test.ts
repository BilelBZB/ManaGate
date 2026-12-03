import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readResultPage } from "../src/core/retrieval/page.js";
import { ResultStore } from "../src/core/storage/store.js";

test("redacted result pages recover UTF-8 exactly across newlines and long lines", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-pages-"));
  try {
    const store = new ResultStore(dir);
    const id = "ABCDEF22";
    const files = await store.create("S1", id);
    const raw = "1234\n🦊é🦊a\nfin";
    await fs.writeFile(files.stdout, raw);
    await fs.writeFile(files.stderr, "");
    let cursor: number | null = 0;
    let recovered = "";
    do {
      const page = await readResultPage("S1", id, "stdout", cursor, 6, store);
      assert.ok(Buffer.byteLength(page.text) <= 6);
      assert.ok(page.nextOffset === null || page.nextOffset > cursor);
      recovered += page.text;
      cursor = page.nextOffset;
    } while (cursor !== null);
    assert.equal(recovered, raw);
    assert.equal((await readResultPage("S1", id, "stderr", 0, 4, store)).nextOffset, null);
    await assert.rejects(readResultPage("S1", id, "stdout", 6, 4, store), /UTF-8/);
  } finally { await fs.rm(dir, {recursive: true, force: true}); }
});
