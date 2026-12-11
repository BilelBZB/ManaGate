/**
 * Rust is the only maintained application engine (decision of 11 December 2026, AGENTS.md).
 * The historical TypeScript runtime under src/ is frozen at TS_FROZEN_AT: this check fails when a
 * file under src/ differs from that revision, unless it is listed (with a reason) in
 * docs/r2c/TS_FREEZE_EXCEPTIONS.txt. Tooling, benchmarks and qualification scripts outside src/
 * may keep evolving.
 *
 * Usage: node scripts/verify-ts-freeze.mjs
 */
import {spawnSync} from "node:child_process";
import fs from "node:fs";

export const TS_FROZEN_AT = "1294a3fb414e523dea6216a571c65db86a16ca0a";
const git = (...args) => {
  const r = spawnSync("git", args, {encoding: "utf8"});
  if (r.status !== 0) throw Error("git " + args.join(" ") + ": " + r.stderr);
  return r.stdout;
};
git("cat-file", "-e", TS_FROZEN_AT + "^{commit}");
const changed = git("diff", "--name-only", TS_FROZEN_AT, "--", "src").split("\n").filter(Boolean);
const exceptionsFile = "docs/r2c/TS_FREEZE_EXCEPTIONS.txt";
const allowed = new Set(fs.existsSync(exceptionsFile)
  ? fs.readFileSync(exceptionsFile, "utf8").split(/\r?\n/).map(l => l.split("#")[0].trim()).filter(Boolean) : []);
const violations = changed.filter(f => !allowed.has(f));
console.log(JSON.stringify({format: "mana.ts-freeze.v1", frozenAt: TS_FROZEN_AT, changed: changed.length, allowed: changed.length - violations.length, violations}));
process.exitCode = Number(violations.length > 0);
