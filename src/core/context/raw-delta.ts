import { lineAnchors } from "./line-anchors.js";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

export type Streams = { stdout: Buffer; stderr: Buffer };
type RawPaths = { stdout: string; stderr: string };
export type Splice = { at: number; remove: number; insert: string };
type DeltaStreams<T>={base:string;target:string;stdout?:T;stderr?:T};
export type RawDelta = (DeltaStreams<Splice> & {version:1}) | (DeltaStreams<Splice[]> & {version:2});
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

/** Dispersed changes can keep unchanged interior lines. The bounded fallback is the legacy one-splice format. */
function splitChange(a:Buffer,b:Buffer,change:Splice|undefined):Splice[]|undefined {
  if(!change)return;
  if(change.remove<256 || change.insert.length<256)return [change];
  const start=change.at;
  const left=a.subarray(start,start+change.remove),right=b.subarray(start,start+Buffer.byteLength(change.insert));
  const anchors=lineAnchors(left,right);
  if(!anchors.length)return [change];
  const operations:Splice[]=[];
  let old=0,current=0;
  for(const anchor of [...anchors,{a:left.length,b:right.length,length:0}]){
    const gap=splice(left.subarray(old,anchor.a),right.subarray(current,anchor.b));
    if(gap)operations.push({...gap,at:start+old+gap.at});
    if(operations.length>64)return [change];
    old=anchor.a+anchor.length;current=anchor.b+anchor.length;
  }
  return operations;
}

export function makeRawDelta(a:Streams,b:Streams):RawDelta {
  const base=bufferHash(a),target=bufferHash(b);
  const old:RawDelta={version:1,base,target,stdout:splice(a.stdout,b.stdout),stderr:splice(a.stderr,b.stderr)};
  const stdout=splitChange(a.stdout,b.stdout,old.stdout),stderr=splitChange(a.stderr,b.stderr,old.stderr);
  if((stdout?.length??0)<2 && (stderr?.length??0)<2)return old;
  const multi:RawDelta={version:2,base,target,stdout,stderr};
  return Buffer.byteLength(JSON.stringify(multi))<Buffer.byteLength(JSON.stringify(old))?multi:old;
}

/** All splice coordinates refer to the unchanged base. Verify the pair before exposing any restored text. */
export function restoreRawDelta(base:Streams,d:RawDelta):Streams {
  if((d.version!==1&&d.version!==2)||bufferHash(base)!==d.base)throw Error("RAW delta base mismatch");
  const restored={...base};
  let size=0;
  for(const name of streams){
    const raw=base[name];
    const ops=d.version===2?d[name]:(d[name]?[d[name]!]:undefined);
    if(!ops){size+=raw.length;continue;}
    if(!Array.isArray(ops)||ops.length>64)throw Error("Invalid RAW delta operations");
    const slices:Buffer[]=[];
    let cursor=0;
    for(const op of ops){
      if(!Number.isSafeInteger(op.at)||!Number.isSafeInteger(op.remove)||op.at<cursor||op.remove<0||op.at+op.remove>raw.length||typeof op.insert!=="string")throw Error("Invalid RAW delta range");
      size+=op.at-cursor+Buffer.byteLength(op.insert);
      if(size>2*1024*1024)throw Error("Restored delta exceeds limit");
      slices.push(raw.subarray(cursor,op.at),Buffer.from(op.insert));
      cursor=op.at+op.remove;
    }
    size+=raw.length-cursor;
    if(size>2*1024*1024)throw Error("Restored delta exceeds limit");
    slices.push(raw.subarray(cursor));restored[name]=Buffer.concat(slices);
  }
  if(size>2*1024*1024 || bufferHash(restored)!==d.target)throw Error("RAW delta target mismatch");
  return restored;
}
