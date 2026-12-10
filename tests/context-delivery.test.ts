import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import { observe } from "../src/core/execution/observe.js";
import { ResultStore } from "../src/core/storage/store.js";
import { collectSessionStats } from "../src/core/metrics/stats.js";
import { grepResult } from "../src/core/retrieval/read.js";
import { searchEvidence } from "../src/core/retrieval/search.js";
import {
  makeRawDelta,
  restoreRawDelta,
} from "../src/core/context/raw-delta.js";
import { encodeTable, decodeTable } from "../src/core/context/codec.js";
import { countTokens } from "../src/core/metrics/tokenizer.js";
import { nativeHook } from "../src/core/context/native-hook.js";
import { parse } from "smol-toml";
import {
  filterProfile,filteredBody,type Profile,
  filterStdout,
} from "../src/reducers/filter-pipeline.js";

test("pinned RTK TOML examples run through Mana's internal filter pipeline", async () => {
  for(const file of (await fs.readdir("references/upstream/snapshots/rtk/src/filters")).filter(f=>f.endsWith(".toml"))){
    const name=file.slice(0,-5) as Profile;
    const raw = await fs.readFile(
      "references/upstream/snapshots/rtk/src/filters/" + name + ".toml",
      "utf8",
    );
    const fixtures = (
      parse(raw).tests as Record<
        string,
        { input: string; expected: string; name: string }[]
      >
    )[name]!;
    for (const f of fixtures)
      assert.equal(
        filteredBody(f.input,name).trimEnd(),
        f.expected.trimEnd(),
        name + " " + f.name,
      );
  }
});
test("command routing and protected fallbacks retain a late error after an RTK success marker",()=>{
  assert.equal(filterProfile("brew",["list"]),undefined);
  assert.equal(filterProfile("brew",["upgrade","sample"]),"brew-install");
  assert.equal(filterProfile("pnpm.cmd",["nx","build"]),"nx");
  assert.match(filterStdout("already installed\nERROR E412: corrupted manifest","brew-install"),/E412/);
});
test("lossless Unicode deltas validate both stream boundaries and target digest", () => {
  const base = {
    stdout: Buffer.from("one\r\n🌱 alpha\r\n"),
    stderr: Buffer.from("é"),
  };
  const next = {
    stdout: Buffer.from("one\r\n🌲 alpha\r\n"),
    stderr: Buffer.from("à la fin"),
  };
  const delta = makeRawDelta(base, next);
  assert.deepEqual(restoreRawDelta(base, delta), next);
  assert.throws(() => restoreRawDelta(base, { ...delta, target: "other" }));
});
test("table codec preserves nulls, keys, whitespace and rejects rounded integers or duplicate keys", () => {
  const raw = ' [{"__proto__":8,"value":null},{"__proto__":3,"value":0}]\n';
  assert.equal(decodeTable(encodeTable(raw)!), raw);
  for (const s of [
    '[{"x":9007199254740993},{"x":4}]',
    '[{"x":1,"x":2},{"x":4}]',
  ])
    assert.equal(encodeTable(s), undefined);
});
test("context chooses references and span pointers, BM25 and repeated recall consume measured tokens", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-delivery-"));
  try {
    const store = new ResultStore(dir),
      sid = "DELIVERY";
    const run = (stdout: string) =>
      observe(
        {
          executable: "docker",
          args: ["images"],
          stdout,
          stderr: "",
          exitCode: 0,
          timedOut: false,
          startedAt: "2026-01-01T10:00:00Z",
          finishedAt: "2026-01-01T10:00:01Z",
        },
        dir,
        sid,
        store,
      );
    const raw = Array.from(
      { length: 400 },
      (_, i) => "image component build " + i + " architecture stable",
    ).join("\n");
    const first = await run(raw),
      next = await run(raw),
      changed = await run(raw.replace("build 230", "build unusual"));
    assert.ok(first.delivery?.mode==="reference" || first.delivery?.mode==="pack");
    assert.ok(first.text.includes("mana result show "+first.resultId));
    // The reader sees a 16-character prefix; the full SHA-256 stays in the delivery record.
    assert.match(first.delivery.rawSha256, /^[0-9a-f]{64}$/);
    assert.ok(first.text.includes("sha256_16=" + first.delivery.rawSha256.slice(0, 16)));
    assert.ok(!first.text.includes(first.delivery.rawSha256));
    assert.equal(next.delivery?.mode, "unchanged");
    // A byte delta is no longer delivered (D7): it survives only as an explicit recall format.
    assert.notEqual(changed.delivery?.mode, "delta");
    assert.ok(!/"version":\s*[12]\s*,\s*"base"/.test(changed.text), changed.text.slice(0, 200));
    const hits = await searchEvidence(store, sid, changed.resultId, "unusual");
    assert.equal(hits.hits[0]?.line, 231);
    const {findEvidence}=await import("../src/core/retrieval/find.js");
    const found=await findEvidence(store,sid,"unusual architecture","cli");
    assert.equal(found.searched,2);assert.equal(found.hits[0]?.result,changed.resultId);assert.equal(found.hits[0]?.allTerms,true);
    const expiredDir=store.paths(sid,next.resultId).directory;
    const parked=path.join(dir,"expired-test-copy");
    await fs.rename(expiredDir,parked);
    try {
      const fallback=await findEvidence(store,sid,"architecture","cli");
      assert.equal(fallback.searched,2);
      assert.equal(fallback.expiredCopies,1);
      assert.ok(fallback.hits.some(h=>h.result===first.resultId));
    } finally {await fs.rename(parked,expiredDir);}
    const before = await collectSessionStats(sid, store);
    for (let i = 0; i < 2; i++)
      await grepResult(sid, changed.resultId, "unusual", 1, store, "cli");
    const after = await collectSessionStats(sid, store);
    assert.equal(
      before.savedTokens - after.savedTokens,
      2 *
        (await countTokens(
          "image component build unusual architecture stable",
        )),
    );
    const critical = await run(raw + "\nSQLSTATE 42P01 missing table");
    assert.match(critical.text, /42P01/);
    const event = {
      cwd: dir,
      session_id: "provider-id",
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: "docker images" },
      tool_response: {
        stdout: raw,
        stderr: "",
        isImage: false,
        interrupted: false,
        exitCode: 0,
      },
    };
    const noExit=await nativeHook("claude",{...event,tool_response:{stdout:raw,stderr:"",interrupted:false}},dir,store);
    assert.match(JSON.stringify(noExit),/UNKNOWN/);
    assert.deepEqual(await nativeHook("codex", event, dir, store), {});
    assert.ok(
      "hookSpecificOutput" in (await nativeHook("claude", event, dir, store)),
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("dispersed UTF-8 edits retain shared lines, coordinates and both stream hashes",()=>{
  const body=Array.from({length:360},(_,i)=>"Trace 🌱 "+i+" secteur en cours").join("\r\n");
  const base={stdout:Buffer.from(body),stderr:Buffer.from("one")};
  const next={stdout:Buffer.from(body.replace("🌱 18 ","😺 premier ").replace("🌱 312 ","⚙ dernier ")),stderr:Buffer.from("two")};
  const patch=makeRawDelta(base,next);
  assert.equal(patch.version,2);
  if(patch.version!==2)throw Error("Expected multi-splice delta");
  assert.equal(patch.stdout?.length,2);
  assert.ok(JSON.stringify(patch).length<body.length/8);
  assert.deepEqual(restoreRawDelta(base,patch),next);
  assert.throws(()=>restoreRawDelta(base,{...patch,stdout:patch.stdout!.slice().reverse()}),/range/);
});
