import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

/** Every source file under a directory, recursively, with the given extensions. */
async function sources(root: string, extensions: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !extensions.some((suffix) => entry.name.endsWith(suffix))) continue;
    found.push(path.relative(process.cwd(), path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  }
  return found.sort();
}

/**
 * Recognising a PEM private key is one decision, and it belongs in one place.
 *
 * `src/core/bridge/mission.ts` carried its own copy of the marker, narrower than the shared one and
 * anchored to the end of the text: a DSA or ENCRYPTED key without an END marker went through
 * untouched, and a marker merely quoted in an instruction truncated everything after it. The rule
 * below keeps that from coming back: the TypeScript decision lives in `src/core/redaction/`, the
 * Rust one in `native/src/stream.rs`, and no other source file names the marker.
 */
test("only the redaction modules recognise a PEM private key", async () => {
  const allowed = ["src/core/redaction/", "native/src/stream.rs"];
  const files = [...(await sources("src", [".ts"])), ...(await sources("native/src", [".rs"]))];
  assert.ok(files.length > 50, "found only " + files.length + " source files");
  const offenders: string[] = [];
  for (const file of files) {
    if (allowed.some((prefix) => file.startsWith(prefix))) continue;
    const text = await readFile(file, "utf8");
    // The marker itself, however it is spelled: a literal, or a pattern that would match one.
    if (/PRIVATE KEY|-----BEGIN/.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], "these files decide what a private key looks like: " + offenders.join(", "));
});
