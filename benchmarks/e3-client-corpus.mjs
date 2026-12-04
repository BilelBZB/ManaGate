import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {promises as fs} from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const cli = path.join(root, "dist/cli/index.js");

/**
 * Six observations over one repository, all allow-listed.
 *
 * Each pair asks the same question with a different flag that changes nothing in the answer, so
 * the second of the pair is a different command, a different delivery scope, and byte-identical
 * output: exactly the case a cross-turn pointer exists for. `git status` is the control, because
 * its inventory is deliberately never replaced by a representation.
 */
export const steps = [
  {name: "git diff --name-only", args: ["diff", "--name-only"]},
  {name: "git diff --name-only --no-ext-diff", args: ["diff", "--name-only", "--no-ext-diff"]},
  {name: "git diff --stat", args: ["diff", "--stat"]},
  {name: "git diff --stat --no-ext-diff", args: ["diff", "--stat", "--no-ext-diff"]},
  {name: "git status --porcelain (control)", args: ["status", "--porcelain"]},
  {name: "git diff --name-only --no-textconv", args: ["diff", "--name-only", "--no-textconv"]},
];

/** A repository with two hundred tracked files, every one of them modified. */
export async function workspace(label) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mana-e3e-" + label + "-"));
  const git = (...args) => {
    const run = spawnSync("git", args, {cwd: dir, encoding: "utf8", env: {...process.env,
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "gitconfig")}});
    assert.equal(run.status, 0, "git " + args.join(" ") + ": " + run.stderr);
  };
  for (let i = 0; i < 200; i++) {
    await fs.writeFile(path.join(dir, "component-" + i + ".txt"), "inventory key SKU-" + i + " warehouse north\n");
  }
  git("init", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("-c", "core.autocrlf=false", "add", ".");
  git("-c", "user.name=Mana bench", "-c", "user.email=bench@example.invalid", "commit", "-m", "seed");
  for (let i = 0; i < 200; i++) {
    await fs.writeFile(path.join(dir, "component-" + i + ".txt"), "inventory key SKU-" + i + " warehouse eastgate\n");
  }
  return dir;
}
export const env = (dir, extra = {}) => ({
  ...process.env, MANA_HOME: path.join(dir, "home"), MANA_SESSION_ID: "E2E",

  MANA_CONTEXT_ID: "one-conversation", MANA_CONTEXT_BUDGET: "16384", ...extra,
});

export const pointers = (text) => [...text.matchAll(/same as result ([0-9A-Z]{8})/g)].map((m) => m[1]);

