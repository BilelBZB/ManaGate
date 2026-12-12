import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {encode} from "gpt-tokenizer/encoding/o200k_base";

/** Isolate the package and home. Never modify a hard-linked launcher or its permissions. */
export function skillsFixture(launcher, prefix) {
  const root = fs.mkdtempSync(path.join(process.env.MANA_VALIDATION_DIR ?? os.tmpdir(), prefix));
  const pkg = path.join(root, "package");
  fs.mkdirSync(pkg);
  const bin = path.join(pkg, path.basename(launcher));
  try {
    fs.linkSync(launcher, bin);
  } catch (e) {
    if (!["EXDEV", "ENOTSUP", "EPERM", "EACCES"].includes(e.code)) throw e;
    fs.copyFileSync(launcher, bin, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(bin, 0o755);
  }
  const refs = fileURLToPath(new URL("../../references", import.meta.url));
  fs.symlinkSync(refs, path.join(pkg, "references"), process.platform === "win32" ? "junction" : "dir");
  const sha256 = createHash("sha256").update(fs.readFileSync(bin)).digest("hex");
  const env = {...process.env, MANA_HOME: path.join(root, "home"), MANA_SESSION_ID: "skills-contract"};
  const run = (args, input) => spawnSync(bin, args, {cwd: pkg, encoding: "utf8", env, input, maxBuffer: 1 << 26, windowsHide: true});
  const mana = (args, input) => {
    const r = run(args, input);
    assert.equal(r.status, 0, args.join(" ") + "\n" + (r.error ?? r.stderr));
    return r.stdout;
  };
  return {run, mana, sha256};
}

const cost = (text) => encode(text, {disallowedSpecial: new Set()}).length;

/**
 * Check every byte of a complete reply against independently selected compact wires.
 * The caller supplies the expected IDs for the fixture. A null wire denotes an abstention.
 * Count the original stdout, including its own cost announcement and the final LF.
 */
export function checkComposition(out, budget, ranked, expectedIds) {
  const delivered = cost(out);
  assert.ok(delivered <= budget, "complete reply exceeds budget (" + delivered + " > " + budget + ")");
  const kept = [], omitted = [], abstained = [];
  let tokens = 0, body = "";
  for (const {id, wire} of ranked) {
    if (wire === null) {
      abstained.push(id);
      continue;
    }
    const item = {id, cost: cost(wire)};
    if (!expectedIds.includes(id)) {
      omitted.push(item);
      continue;
    }
    kept.push(item);
    tokens += item.cost;
    body += wire;
    if (!wire.endsWith("\n")) body += "\n";
    if (!wire.endsWith("\n\n")) body += "\n";
  }
  assert.deepEqual(kept.map((k) => k.id), expectedIds, "useful selections in rank order");
  assert.ok(tokens <= budget, "sum of select costs exceeds budget");
  const labels = (items) => items.map(({id, cost}) => id + ":" + cost).join(",") || "none";
  const summary = "skills=" + labels(kept) + " omitted=" + labels(omitted)
    + " abstained=" + (abstained.join(",") || "none")
    + " tokens=" + tokens + " budget=" + budget + " delivered=" + delivered + "\n";
  assert.equal(out, body + summary, "complete compact selections, separators and exact costs");
  return {budget, kept, omitted, abstained, tokens, delivered};
}
