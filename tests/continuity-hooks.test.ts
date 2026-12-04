import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { performance } from "node:perf_hooks";
import { observe } from "../src/core/execution/observe.js";
import { nativeHook } from "../src/core/context/native-hook.js";
import { promptPack, resumePack, PROMPT_PACK_BUDGET, RESUME_PACK_BUDGET } from "../src/core/context/resume-pack.js";
import {
  activeClient,
  clientVersions,
  configureClient,
  continuityHooks,
  continuitySupport,
  installedContinuity,
  verifiedClientVersions,
} from "../src/core/integration/activate.js";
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
  // The per-turn event is the only optional one, for every client that has it.
  for (const client of ["claude", "codex"] as const) {
    assert.deepEqual(
      continuityHooks[client].filter((hook) => hook.optional).map((hook) => hook.event),
      ["UserPromptSubmit"],
    );
  }
});

test("doctor reports each client's version against the frozen table", async () => {
  const versions = await clientVersions();
  assert.deepEqual(Object.keys(versions).sort(), ["claude", "codex", "gemini"]);
  for (const [client, found] of Object.entries(versions)) {
    assert.deepEqual(found.expected, verifiedClientVersions[client as keyof typeof verifiedClientVersions]);
    // An absent client is not a mismatch; a present one is verified only if the table lists it.
    if (found.version === null) assert.equal(found.verified, false);
    else assert.equal(found.verified, found.expected.includes(found.version), client + " " + found.version);
  }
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
      // The per-turn event costs about half a second per prompt, so it is not installed by default.
      for (const hook of continuityHooks[client]) {
        if (hook.optional) assert.equal(installed.hooks?.[hook.event], undefined, client + " installed the optional " + hook.event);
        else assert.ok(installed.hooks?.[hook.event]?.length, client + " is missing " + hook.event);
      }
      assert.deepEqual(
        await installedContinuity(root, client),
        continuityHooks[client].filter((hook) => !hook.optional).map((hook) => hook.event),
      );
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
    // The hook resolves its session from the client's conversation id, so the ledger is seeded on
    // that same session rather than on the workspace pointer.
    const session = await resolveSessionId(root, store.getHome(), undefined, JSON.stringify({ session_id: "provider-session" }));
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

test("the per-turn hook is installed only on request and cannot be switched silently", async () => {
  const { dir, root } = await workspace();
  try {
    const cli = path.join(root, "mana.js");
    const settings = path.join(root, ".claude/settings.local.json");
    const before = await fs.readFile(settings, "utf8").catch(() => null);

    // Default: the session event only.
    assert.equal(await configureClient(root, "claude", true, cli), "active");
    assert.deepEqual(await installedContinuity(root, "claude"), ["SessionStart"]);
    // Re-activating with the opposite answer is refused rather than quietly rewiring the project.
    await assert.rejects(
      configureClient(root, "claude", true, cli, "standard", true),
      /Deactivate before changing the per-turn continuity hook/,
    );
    assert.equal(await configureClient(root, "claude", false, cli), "inactive");
    assert.equal(await fs.readFile(settings, "utf8").catch(() => null), before);

    // Asked for: both events, and the journal still restores the file byte for byte.
    assert.equal(await configureClient(root, "claude", true, cli, "standard", true), "active");
    assert.deepEqual(await installedContinuity(root, "claude"), ["SessionStart", "UserPromptSubmit"]);
    const withPrompt = JSON.parse(await fs.readFile(settings, "utf8")) as {hooks: Record<string, {matcher?: string}[]>};
    assert.equal(withPrompt.hooks.SessionStart![0]!.matcher, "compact|resume");
    assert.equal(withPrompt.hooks.UserPromptSubmit![0]!.matcher, undefined);
    await assert.rejects(
      configureClient(root, "claude", true, cli),
      /Deactivate before changing the per-turn continuity hook/,
    );
    assert.equal(await configureClient(root, "claude", false, cli), "inactive");
    assert.equal(await fs.readFile(settings, "utf8").catch(() => null), before);

    // Gemini defines no per-turn event, so asking for one is an error, not a no-op.
    await assert.rejects(
      configureClient(root, "gemini", true, cli, "standard", true),
      /defines no per-turn continuity event/,
    );
    assert.deepEqual(await installedContinuity(root, "gemini"), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
