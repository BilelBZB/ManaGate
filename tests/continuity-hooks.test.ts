import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { observe } from "../src/core/execution/observe.js";
import { nativeHook } from "../src/core/context/native-hook.js";
import { promptPack, resumePack, PROMPT_PACK_BUDGET, RESUME_PACK_BUDGET } from "../src/core/context/resume-pack.js";
import { configureClient, activeClient, continuityHooks, continuitySupport } from "../src/core/integration/activate.js";
import { countTokens } from "../src/core/metrics/tokenizer.js";
import { resolveSessionId } from "../src/core/state/session.js";
import { SessionStateStore } from "../src/core/state/store.js";
import { ResultStore } from "../src/core/storage/store.js";

/** A project with a real Git history, which the checkpoint needs, and a private Mana home. */
async function workspace() {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mana-continuity-")));
  const root = path.join(dir, "project"), home = path.join(dir, "home");
  await fs.mkdir(root);
  await fs.mkdir(home);
  const { execFileSync } = await import("node:child_process");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig") },
    });
  await fs.writeFile(path.join(root, "README.md"), "stock\n");
  git("init", "-b", "main");
  git("-c", "core.autocrlf=false", "add", ".");
  git("-c", "user.name=Mana test", "-c", "user.email=test@example.invalid", "commit", "-m", "seed");
  return { dir, root, store: new ResultStore(home) };
}

test("the continuity table only claims events the pinned client contracts define", () => {
  assert.deepEqual(continuitySupport("claude"), ["SessionStart", "UserPromptSubmit"]);
  assert.deepEqual(continuitySupport("codex"), ["SessionStart", "UserPromptSubmit"]);
  // Gemini CLI 0.67.0 defines neither event, so Mana installs nothing for it.
  assert.deepEqual(continuitySupport("gemini"), []);
  assert.deepEqual(continuitySupport("unknown"), []);
  assert.equal(continuityHooks.claude[0]!.matcher, "compact|resume");
});

test("activation installs the continuity hooks and deactivation removes every trace", async () => {
  const { dir, root } = await workspace();
  try {
    const cli = path.join(root, "mana.js");
    for (const client of ["claude", "codex", "gemini"] as const) {
      const before = new Map<string, string | null>();
      const files = client === "claude"
        ? [".mcp.json", ".claude/settings.local.json"]
        : client === "codex" ? [".codex/config.toml", ".codex/hooks.json"] : [".gemini/settings.json"];
      for (const file of files) {
        before.set(file, await fs.readFile(path.join(root, file), "utf8").catch(() => null));
      }
      assert.equal(await configureClient(root, client, true, cli), "active");
      assert.equal(await activeClient(root, client), "active");
      const hookFile = client === "claude" ? ".claude/settings.local.json" : client === "codex" ? ".codex/hooks.json" : ".gemini/settings.json";
      const installed = JSON.parse(await fs.readFile(path.join(root, hookFile), "utf8")) as {hooks?: Record<string, unknown[]>};
      for (const hook of continuityHooks[client]) {
        assert.ok(installed.hooks?.[hook.event]?.length, client + " is missing " + hook.event);
      }
      if (!continuityHooks[client].length) {
        assert.equal(installed.hooks?.SessionStart, undefined, client + " must not gain SessionStart");
        assert.equal(installed.hooks?.UserPromptSubmit, undefined, client + " must not gain UserPromptSubmit");
      }
      assert.equal(await configureClient(root, client, false, cli), "inactive");
      for (const file of files) {
        assert.equal(
          await fs.readFile(path.join(root, file), "utf8").catch(() => null),
          before.get(file),
          client + " did not restore " + file,
        );
      }
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a resume pack restates the session inside its budget and a prompt pack only answers its own terms", async () => {
  const { dir, root, store } = await workspace();
  try {
    const session = await resolveSessionId(root, store.getHome());
    const ledger = new SessionStateStore(store.getHome());
    // Nothing recorded yet: no pack rather than an empty shell.
    assert.equal(await resumePack(session, store), "");
    await ledger.setGoal(session, "restore the stock availability gate");
    const observation = await observe(
      {
        executable: "inventory-export", args: ["--all"],
        stdout: Array.from({ length: 80 }, (_, i) => "component inventory key SKU-" + i + " warehouse north").join("\n")
          + "\nSQLSTATE 42P01 relation availability_view does not exist\n",
        stderr: "", exitCode: 1, timedOut: false,
        startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
      },
      root, session, store,
    );
    await ledger.checkpoint(session, root, ["README.md"]);

    const pack = await resumePack(session, store);
    assert.match(pack, /^mana session=/);
    assert.match(pack, /goal=restore the stock availability gate/);
    assert.match(pack, /checkpoint_branch=main commit=[0-9a-f]{12}/);
    assert.match(pack, /checkpoint_files=README\.md/);
    assert.match(pack, /recall: mana result show /);
    assert.match(pack, /drift against the working tree: mana resume/);
    assert.ok((await countTokens(pack)) <= RESUME_PACK_BUDGET, "resume pack over budget");

    const matched = await promptPack(session, store, "why does availability_view fail?");
    assert.match(matched, /availability_view/);
    assert.ok((await countTokens(matched)) <= PROMPT_PACK_BUDGET, "prompt pack over budget");
    assert.ok(matched.includes(observation.resultId), "the pack names its evidence handle");
    // An unrelated prompt earns nothing: no term of it appears in the session's evidence.
    assert.equal(await promptPack(session, store, "rename the quarterly invoice template"), "");
    assert.equal(await promptPack(session, store, "a"), "");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the hook answers only compact and resume, stays inside the project, and holds its latency budget", async () => {
  const { dir, root, store } = await workspace();
  try {
    const session = await resolveSessionId(root, store.getHome());
    const ledger = new SessionStateStore(store.getHome());
    await ledger.setGoal(session, "restore the stock availability gate");
    await observe(
      {
        executable: "inventory-export", args: ["--all"],
        stdout: "component inventory key SKU-1 warehouse north\nSQLSTATE 42P01 relation availability_view does not exist\n",
        stderr: "", exitCode: 1, timedOut: false,
        startedAt: "2026-01-01T10:00:00Z", finishedAt: "2026-01-01T10:00:01Z",
      },
      root, session, store,
    );
    await ledger.checkpoint(session, root, ["README.md"]);
    const base = { cwd: root, session_id: "provider-session" };

    for (const source of ["compact", "resume"]) {
      const answer = await nativeHook("claude", { ...base, hook_event_name: "SessionStart", source }, root, store);
      assert.ok("hookSpecificOutput" in answer, source + " produced no pack");
      const output = (answer as { hookSpecificOutput: { hookEventName: string; additionalContext: string } }).hookSpecificOutput;
      assert.equal(output.hookEventName, "SessionStart");
      assert.match(output.additionalContext, /goal=restore the stock availability gate/);
    }
    // A fresh start has nothing to restore, and a client without the event gets nothing at all.
    for (const source of ["startup", "clear", "fork", undefined]) {
      assert.deepEqual(await nativeHook("claude", { ...base, hook_event_name: "SessionStart", source }, root, store), {});
    }
    assert.deepEqual(await nativeHook("gemini", { ...base, hook_event_name: "SessionStart", source: "compact" }, root, store), {});
    assert.deepEqual(await nativeHook("gemini", { ...base, hook_event_name: "UserPromptSubmit", prompt: "availability_view" }, root, store), {});
    // Another project's event is ignored before anything is read.
    assert.deepEqual(await nativeHook("claude", { ...base, cwd: dir, hook_event_name: "SessionStart", source: "compact" }, root, store), {});

    const prompt = await nativeHook("claude", { ...base, hook_event_name: "UserPromptSubmit", prompt: "why does availability_view fail?" }, root, store);
    assert.ok("hookSpecificOutput" in prompt);
    assert.match((prompt as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext, /availability_view/);
    assert.deepEqual(await nativeHook("claude", { ...base, hook_event_name: "UserPromptSubmit", prompt: "rename the quarterly invoice template" }, root, store), {});

    // Budget: the hook body, warm, must stay well inside the 150 ms the activation contract promises.
    const samples: number[] = [];
    for (let i = 0; i < 20; i++) {
      const started = performance.now();
      await nativeHook("claude", { ...base, hook_event_name: "SessionStart", source: "compact" }, root, store);
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.min(samples.length - 1, Math.ceil(0.95 * samples.length) - 1)]!;
    assert.ok(p95 < 150, "SessionStart p95 was " + Math.round(p95) + " ms");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
