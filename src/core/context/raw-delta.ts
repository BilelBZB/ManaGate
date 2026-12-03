import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

export type Streams = { stdout: Buffer; stderr: Buffer };
type RawPaths = { stdout: string; stderr: string };
export type Splice = { at: number; remove: number; insert: string };
export interface RawDelta {
  version: 1;
  base: string;
  target: string;
  stdout?: Splice;
  stderr?: Splice;
}
const streams = ["stdout", "stderr"] as const;
const hash = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
const combine = (stdout: string, stderr: string) =>
  createHash("sha256")
    .update(stdout + ":" + stderr)
    .digest("hex");

/** Hash both redacted streams separately so moving bytes between them changes the evidence identity. */
export async function evidenceHash(paths: RawPaths) {
  const sums = await Promise.all(
    streams.map(async (stream) => {
      const h = createHash("sha256");
      for await (const chunk of createReadStream(paths[stream]))
        h.update(chunk);
      return h.digest("hex");
    }),
  );
  return combine(sums[0]!, sums[1]!);
}
export function bufferHash(raw: Streams) {
  return combine(hash(raw.stdout), hash(raw.stderr));
}

/** Only materialize small enough deltas. Large evidence still has a streaming fingerprint and targeted retrieval. */
export async function deltaInput(
  paths: RawPaths,
): Promise<Streams | undefined> {
  const sizes = await Promise.all(
    streams.map((stream) => fs.stat(paths[stream])),
  );
  if (sizes.reduce((a, s) => a + s.size, 0) > 2 * 1024 * 1024) return;
  const [stdout, stderr] = await Promise.all(
    streams.map((s) => fs.readFile(paths[s])),
  );
  return { stdout: stdout!, stderr: stderr! };
}

function splice(a: Buffer, b: Buffer): Splice | undefined {
  if (a.equals(b)) return;
  let start = 0,
    suffix = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (start > 0 && start < b.length && (b[start]! & 0xc0) === 0x80) start--;
  while (
    suffix < a.length - start &&
    suffix < b.length - start &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  while (suffix > 0 && (b[b.length - suffix]! & 0xc0) === 0x80) suffix--;
  return {
    at: start,
    remove: a.length - start - suffix,
    insert: b.toString("utf8", start, b.length - suffix),
  };
}

/** Produce an exact byte splice for each changed UTF-8 stream. */
export function makeRawDelta(a: Streams, b: Streams): RawDelta {
  return {
    version: 1,
    base: bufferHash(a),
    target: bufferHash(b),
    stdout: splice(a.stdout, b.stdout),
    stderr: splice(a.stderr, b.stderr),
  };
}

/** Reconstruction fails closed if either endpoint or a byte range is incorrect. */
export function restoreRawDelta(base: Streams, d: RawDelta): Streams {
  if (d.version !== 1 || bufferHash(base) !== d.base)
    throw new Error("RAW delta base mismatch");
  const restored = { ...base };
  for (const name of streams) {
    const op = d[name],
      raw = base[name];
    if (!op) continue;
    if (
      !Number.isSafeInteger(op.at) ||
      !Number.isSafeInteger(op.remove) ||
      op.at < 0 ||
      op.remove < 0 ||
      op.at + op.remove > raw.length
    )
      throw new Error("Invalid RAW delta range");
    restored[name] = Buffer.concat([
      raw.subarray(0, op.at),
      Buffer.from(op.insert, "utf8"),
      raw.subarray(op.at + op.remove),
    ]);
  }
  if (bufferHash(restored) !== d.target)
    throw new Error("RAW delta target mismatch");
  return restored;
}
