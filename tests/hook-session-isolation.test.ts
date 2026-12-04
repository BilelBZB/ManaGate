import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { nativeHook } from "../src/core/context/native-hook.js";
import { resolveSessionId } from "../src/core/state/session.js";
import { deriveHookSessionId } from "../src/core/state/hook-session.js";
import { ResultStore } from "../src/core/storage/store.js";

async function workspace() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mana-hook-iso-")));
  const root = path.join(dir, "project"), home = path.join(dir, "home");
  await fs.mkdir(root);
  await fs.mkdir(home);
  const { execFileSync } = await import("node:child_process");
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig") };
  await fs.writeFile(path.join(root, "README.md"), "stock\n");
  for (const args of [["init", "-b", "main"], ["-c", "core.autocrlf=false", "add", "."],
    ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-m", "seed"]]) {
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
  }
  return { dir, root, home, store: new ResultStore(home) };
}

/** A Bash PostToolUse event whose output is long enough for Mana to take an interest. */
function bashEvent(root: string, sessionId: string, marker: string) {
  const stdout = Array.from({ length: 400 }, (_, i) => "image component build " + i + " " + marker).join("\n");
  return {
    cwd: root, session_id: sessionId, hook_event_name: "PostToolUse", tool_name: "Bash",
    tool_input: { command: "docker images" },
    tool_response: { stdout, stderr: "", isImage: false, interrupted: false, exitCode: 0 },
  };
}

const sessions = async (home: string) =>
  (await fs.readdir(path.join(home, "sessions"), { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

const generation = async (home: string, session: string) => {
  const raw = await fs.readFile(path.join(home, "sessions", session, "state.json"), "utf8");
  return (JSON.parse(raw) as { generation?: number }).generation ?? 0;
};

/**
 * Two conversations open on one project must not share a Mana session.
 *
 * The hook received the client's `session_id` and used it as the consumer key, but resolved the
 * Mana session from the workspace pointer alone. Two concurrent conversations in the same checkout
 * therefore wrote into one session: each could see the other's evidence, and a compaction in one
 * invalidated the other's span pointers.
 */
test("two conversations on the same project get two sessions, and a resume rejoins its own", async () => {
  const { dir, root, home, store } = await workspace();
  try {
    const first = await nativeHook("claude", bashEvent(root, "conversation-A", "alpha"), root, store);
    const second = await nativeHook("claude", bashEvent(root, "conversation-B", "beta"), root, store);
    assert.ok("hookSpecificOutput" in first, "A produced no observation");
    assert.ok("hookSpecificOutput" in second, "B produced no observation");

    const names = await sessions(home);
    assert.equal(names.length, 2, "expected one session per conversation, got " + names.join(", "));
    assert.deepEqual(names, [deriveHookSessionId(root, "conversation-A"), deriveHookSessionId(root, "conversation-B")].sort());

    // Each session holds only its own evidence.
    for (const [conversation, marker] of [["conversation-A", "alpha"], ["conversation-B", "beta"]] as const) {
      const session = deriveHookSessionId(root, conversation);
      const results = path.join(home, "sessions", session, "results");
      const ids = await fs.readdir(results);
      assert.equal(ids.length, 1, conversation + " holds " + ids.length + " results");
      const stdout = await fs.readFile(path.join(results, ids[0]!, "stdout.log"), "utf8");
      assert.ok(stdout.includes(marker), conversation + " lost its own evidence");
      assert.ok(!stdout.includes(marker === "alpha" ? "beta" : "alpha"), conversation + " can see the other conversation");
    }

    // A resume carries the same client session id, so it rejoins the same Mana session.
    assert.equal(
      await resolveSessionId(root, home, undefined, JSON.stringify({ session_id: "conversation-A" })),
      deriveHookSessionId(root, "conversation-A"),
    );

    // A compaction advances only the generation of the conversation that compacted.
    const [a, b] = [deriveHookSessionId(root, "conversation-A"), deriveHookSessionId(root, "conversation-B")];
    const before = { a: await generation(home, a), b: await generation(home, b) };
    await nativeHook("claude", { cwd: root, session_id: "conversation-A", hook_event_name: "PreCompact" }, root, store);
    assert.equal(await generation(home, a), before.a + 1, "the compacting conversation did not advance");
    assert.equal(await generation(home, b), before.b, "the other conversation was invalidated");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/** A Bridge mission is shared on purpose, and only when the operator names one. */
test("a Bridge mission is shared only when MANA_MISSION_ID is set", async () => {
  const { dir, root, home } = await workspace();
  const previous = process.env.MANA_MISSION_ID;
  try {
    const hookInput = (id: string) => JSON.stringify({ session_id: id });
    delete process.env.MANA_MISSION_ID;
    const a = await resolveSessionId(root, home, undefined, hookInput("conversation-A"));
    const b = await resolveSessionId(root, home, undefined, hookInput("conversation-B"));
    assert.notEqual(a, b, "without a mission, two conversations must stay apart");

    process.env.MANA_MISSION_ID = "11111111-2222-3333-4444-555555555555";
    const shared = await resolveSessionId(root, home, undefined, hookInput("conversation-A"));
    const alsoShared = await resolveSessionId(root, home, undefined, hookInput("conversation-B"));
    assert.equal(shared, alsoShared, "a named mission is the one case where a session is shared");
    assert.notEqual(shared, a);
  } finally {
    if (previous === undefined) delete process.env.MANA_MISSION_ID;
    else process.env.MANA_MISSION_ID = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("Claude Bash retains both streams of compound observations with the current client shape", async () => {
  const {root, store, home}=await workspace();
  const event=bashEvent(root,"compound-fixture","SYNTH");
  const tool_response={...event.tool_response,stderr:"fixture diagnostic",noOutputExpected:false};
  const compound={...event,tool_input:{command:"cat fixture | cat"},tool_response};
  assert.deepEqual(await nativeHook("claude",compound,root,store),{});
  assert.deepEqual(await nativeHook("claude",{...event,tool_response},root,store),{});
  const [session]=await sessions(home);
  const state=await fs.readFile(path.join(home,"sessions",session!,"state.json"),"utf8");
  assert.match(state,/claude\.pipeline-preserve-source/);
  assert.match(state,/claude\.nonempty-stderr/);
});
