import type {ResultStore} from "../storage/store.js";
import {bufferHash,deltaInput,makeRawDelta,restoreRawDelta,type RawDelta} from "../context/raw-delta.js";
import {z} from "zod";

const digest=z.string().regex(/^[0-9a-f]{64}$/);
const splice=z.object({at:z.number().int().nonnegative(),remove:z.number().int().nonnegative(),insert:z.string()}).strict();
const ops=z.array(splice).max(64);
const schema=z.discriminatedUnion("version",[
  z.object({version:z.literal(1),base:digest,target:digest,stdout:splice.optional(),stderr:splice.optional()}).strict(),
  z.object({version:z.literal(2),base:digest,target:digest,stdout:ops.optional(),stderr:ops.optional()}).strict(),
]);

async function streams(store:ResultStore,session:string,ref:string) {
  const id=await store.resolveResultId(session,ref);
  const bytes=await deltaInput(store.paths(session,id));
  if(!bytes)throw Error("Evidence exceeds the 2 MiB delta limit. Use result page.");
  const expected=(await store.readReduced(session,id))?.delivery?.rawSha256;
  if(expected && bufferHash(bytes)!==expected)throw Error("RAW integrity mismatch for "+id);
  return {id,bytes};
}

/** Export a self-verifying patch between two redacted observations in this session. */
export async function exportDelta(store:ResultStore,session:string,base:string,target:string) {
  const [a,b]=await Promise.all([streams(store,session,base),streams(store,session,target)]);
  const patch=makeRawDelta(a.bytes,b.bytes);
  const text=JSON.stringify(patch);
  await store.recordRetrieval(session,b.id,"delta","cli",text);
  return text;
}

/** Rebuild both streams in memory without allowing a patch to name input or output files. */
export async function restoreEvidence(store:ResultStore,session:string,base:string,document:unknown) {
  const patch:RawDelta=schema.parse(document);
  const a=await streams(store,session,base);
  const result=restoreRawDelta(a.bytes,patch);
  const text=JSON.stringify({stdout:result.stdout.toString("utf8"),stderr:result.stderr.toString("utf8")});
  await store.recordRetrieval(session,a.id,"restore","cli",text);
  return text;
}
