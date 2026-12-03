import { createHash, randomUUID } from "node:crypto";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { redactSensitiveText } from "../redaction/value.js";
import { countTokens } from "../metrics/tokenizer.js";

export const missionId = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const line = z.string().trim().min(1).max(4096);
const list = z.array(line).max(128);
const spec = z.object({
  title: line, objective: z.string().trim().min(1).max(12000),
  decisions: list, constraints: list, acceptance: list.min(1), instructions: list,
}).strict();
const document = z.object({
  schema:z.literal("mana.mission.v1"), id:missionId.optional(), version:z.number().int().min(1).default(1),
  parent:digest.optional(), spec,
}).strict();
export type MissionDocument = z.infer<typeof document> & {id:string};
type Spec = z.infer<typeof spec>;
const listKeys=["decisions","constraints","acceptance","instructions"] as const;
const scalarKeys=["title","objective"] as const;
const splice = z.object({at:z.number().int().nonnegative(), remove:z.number().int().nonnegative(), insert:list}).strict();
const delta = z.object({
  schema:z.literal("mana.mission.delta.v1"), id:missionId, from:z.number().int().min(1), to:z.number().int().min(1),
  base:digest, target:digest, targetParent:digest, changes:z.object({
    title:line.optional(), objective:z.string().min(1).max(12000).optional(),
    decisions:splice.optional(),constraints:splice.optional(),acceptance:splice.optional(),instructions:splice.optional(),
  }).strict(),
}).strict();
export type MissionDelta=z.infer<typeof delta>;

function safeText(value:string) {
  return redactSensitiveText(value).replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*$/g,"[REDACTED PRIVATE KEY]");
}

/** Parse an explicit handoff. Its text remains user data and never executes a hook. */
export function parseMission(input:unknown):MissionDocument {
  const d=document.parse(input);
  const fields:Spec={...d.spec};
  for (const k of scalarKeys) fields[k]=safeText(fields[k]);
  for (const k of listKeys) fields[k]=fields[k].map(safeText);
  return {...d,id:d.id??randomUUID(),spec:fields};
}

/** Canonical digest for checking the exact version held by the receiving agent. */
export function missionHash(d:MissionDocument) {
  return createHash("sha256").update(JSON.stringify([d.id,d.version,d.parent??null,d.spec.title,d.spec.objective,...listKeys.map(k=>d.spec[k])])).digest("hex");
}

export function serializeMission(d:MissionDocument, format:"json"|"md") {
  return format==="json" ? JSON.stringify(d,null,2)+"\n"
    : "# Mana Bridge\n\n~~~yaml\n"+stringifyYaml(d,{lineWidth:0})+"~~~\n";
}

export function decodeTransfer(text:string):unknown {
  if (Buffer.byteLength(text)>256*1024) throw new Error("Mission transfer exceeds 256 KiB");
  const source=text.replace(/^\uFEFF/,"").trim();
  if (source.startsWith("{")) return JSON.parse(source);
  const block=/^# Mana Bridge\r?\n\s*~~~yaml\r?\n([\s\S]*)\r?\n~~~$/.exec(source);
  if (!block) throw new Error("Expected a JSON mission or the structured Mana Bridge Markdown template");
  return parseYaml(block[1]!,{maxAliasCount:0});
}

/** One splice per changed list preserves ordering, duplicates, removals and insertions. */
export function missionDelta(base:MissionDocument,target:MissionDocument):MissionDelta {
  if (base.id!==target.id || target.version<=base.version || !target.parent) throw new Error("Invalid delta endpoints");
  const changes:MissionDelta["changes"]={};
  for (const k of scalarKeys) if (base.spec[k]!==target.spec[k]) changes[k]=target.spec[k];
  for (const k of listKeys) {
    const a=base.spec[k], b=target.spec[k];
    let start=0, suffix=0;
    while(start<a.length && start<b.length && a[start]===b[start]) start++;
    if(start===a.length && start===b.length) continue;
    while(suffix<a.length-start && suffix<b.length-start && a[a.length-1-suffix]===b[b.length-1-suffix]) suffix++;
    changes[k]={at:start,remove:a.length-start-suffix,insert:b.slice(start,b.length-suffix)};
  }
  return {schema:"mana.mission.delta.v1",id:base.id,from:base.version,to:target.version,base:missionHash(base),
    target:missionHash(target),targetParent:target.parent,changes};
}

/** Apply a transfer only to the exact public base and verify its reconstructed digest. */
export function applyDelta(base:MissionDocument,input:unknown):MissionDocument {
  const d=delta.parse(input);
  if (base.id!==d.id || base.version!==d.from || d.to<=d.from || missionHash(base)!==d.base) throw new Error("Mission base mismatch");
  const fields={...base.spec};
  for(const k of scalarKeys) if(d.changes[k]!==undefined) fields[k]=d.changes[k]!;
  for(const k of listKeys) {
    const op=d.changes[k];
    if(!op) continue;
    if(op.at+op.remove>fields[k].length) throw new Error("Invalid list edit");
    fields[k]=fields[k].toSpliced(op.at,op.remove,...op.insert);
  }
  const doc=parseMission({schema:"mana.mission.v1",id:d.id,version:d.to,parent:d.targetParent,spec:fields});
  if(missionHash(doc)!==d.target) throw new Error("Mission target hash mismatch");
  return doc;
}

export async function transferMetrics(full:string,diff:string) {
  const [fullTokens,deltaTokens]=await Promise.all([countTokens(full),countTokens(diff)]);
  return {encoding:"o200k_base",fullTokens,deltaTokens,savedTokens:fullTokens-deltaTokens};
}
