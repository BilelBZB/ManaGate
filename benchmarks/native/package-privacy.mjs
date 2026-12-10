import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const guides = ["benchmark-protocol.md", "bridge-example.md", "mana-bridge.md", "security.md", "usage-quotidien.md", "validation-locale.md"];

/** Audit the actual installed layout, including paths compiled into Rust panic locations. */
export async function verifyPackagePrivacy(root, executable) {
  assert.deepEqual((await fs.readdir(path.join(root, "docs"))).sort(), guides);
  for (const name of ["benchmarks/p3", "benchmarks/fixtures/p3", ".git", ".mana-validation", ".mana-replay"]) {
    await assert.rejects(fs.lstat(path.join(root, name)), {code: "ENOENT"});
  }
  const bytes = await fs.readFile(executable);
  for (const prefix of [os.homedir(), process.env.USERPROFILE, process.cwd(), process.env.CARGO_HOME, process.env.RUSTUP_HOME].filter(Boolean)) {
    for (const normalized of [path.resolve(prefix), path.resolve(prefix).replaceAll("\\", "/")]) {
      for (const encoding of ["utf8", "utf16le"]) {
        assert.ok(!bytes.includes(Buffer.from(normalized, encoding)), "Native executable embeds a build-host path");
      }
    }
  }
  return {guides: guides.length, nativePathsChecked: true};
}
