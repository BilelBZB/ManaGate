import { createHash, randomUUID } from "node:crypto";
import { parse as parseYaml } from "yaml";
import { markdownMetadata } from "./markdown-metadata.js";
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
/** Explicitly shared mission events. A descriptive claim never proves its own correctness. */
const event = z.object({
  kind:z.enum(["objective","decision","hypothesis","proposal","task","state","file","symbol","test","issue","criterion"]),
  text:z.string().trim().min(1).max(512),
  proof:z.object({result:z.string().regex(/^[A-F0-9A-Z]{8}$/),sha256:digest}).strict().optional()
}).strict();
const events=z.array(event).max(64);
export const eventRequest=event.omit({proof:true}).extend({result:z.string().regex(/^[A-Z0-9]{8}$/).optional()}).strict();
const document = z.object({
  schema:z.literal("mana.mission.v1"), id:missionId.optional(), version:z.number().int().min(1).default(1),
  parent:digest.optional(), spec, events:events.optional(),
}).strict();
export type MissionDocument = z.infer<typeof document> & {id:string};
type Spec = z.infer<typeof spec>;
const listKeys=["decisions","constraints","acceptance","instructions"] as const;
const scalarKeys=["title","objective"] as const;
const splice = z.object({at:z.number().int().nonnegative(), remove:z.number().int().nonnegative(), insert:list}).strict();
const delta = z.object({
  schema:z.literal("mana.mission.delta.v1"), id:missionId, from:z.number().int().min(1), to:z.number().int().min(1),
  base:digest, target:digest, targetParent:digest, events:events.optional(), changes:z.object({
    title:line.optional(), objective:z.string().min(1).max(12000).optional(),
    decisions:splice.optional(),constraints:splice.optional(),acceptance:splice.optional(),instructions:splice.optional(),
  }).strict(),
}).strict();
export type MissionDelta=z.infer<typeof delta>;

function safeText(value:string) {
  return redactSensitiveText(value);
}

/** Parse an explicit handoff. Its text remains user data and never executes a hook. */
export function parseMission(input:unknown):MissionDocument {
  const d=document.parse(input);
  if(d.version>1 && (!d.id || !d.parent)) throw new Error("A later revision requires its mission ID and parent hash");
  const fields:Spec={...d.spec};
  for (const k of scalarKeys) fields[k]=safeText(fields[k]);
  for (const k of listKeys) fields[k]=fields[k].map(safeText);
  const shared=d.events?.map(e=>({...e,text:safeText(e.text)}));
  const {events:_events,...base}=d;
  return {...base,id:d.id??randomUUID(),spec:fields,...(shared?.length?{events:shared}:{})};
}

/** Canonical digest for checking the exact version held by the receiving agent. */
export function missionHash(d:MissionDocument) {
  return createHash("sha256").update(JSON.stringify([d.id,d.version,d.parent??null,d.spec.title,d.spec.objective,...listKeys.map(k=>d.spec[k]),...(d.events?.length?[d.events]:[])])).digest("hex");
}

export function serializeMission(d:MissionDocument, format:"json"|"md") {
  if(format==="json") return JSON.stringify(d,null,2)+"\n";
  const {spec:fields,...metadata}=d;
  const sections=["---",markdownMetadata(metadata),"---","# Mana Bridge"];
  for(const [key,title] of headings) {
    const value=fields[key];
    const lines=Array.isArray(value) ? value.map(item=>"- "+item.replace(/\n/g,"\n  "))
      : value.split("\n").map(line=>"> "+line);
    sections.push("", "## "+title, ...lines);
  }
  return sections.join("\n")+"\n";
}

const headings=[
  ["title","Titre"],["objective","Objectif"],["decisions","Décisions validées"],
  ["constraints","Contraintes"],["acceptance","Critères d’acceptation"],["instructions","Instructions"],
] as const;

export function decodeTransfer(text:string):unknown {
  if (Buffer.byteLength(text)>256*1024) throw new Error("Mission transfer exceeds 256 KiB");
  const source=text.replace(/^\uFEFF/,"").replace(/\r\n/g,"\n").trim();
  if (source.startsWith("{")) return JSON.parse(source);
  const markdown=/^---\n([\s\S]*?)\n---\n# Mana Bridge\n([\s\S]*)$/.exec(source);
  if(markdown) {
    const metadata=parseYaml(markdown[1]!,{maxAliasCount:0});
    const fields:Record<string,string|string[]>={};
    let active:typeof headings[number][0]|undefined;
    for (const line of markdown[2]!.split("\n")) {
      if (!line) continue;
      if(line.startsWith("## ")) {
        active=headings.find(([,title])=>title===line.slice(3))?.[0];
        if(!active || active in fields) throw new Error("Unknown or duplicate mission heading");
        fields[active]=[];
        continue;
      }
      if(!active) throw new Error("Expected a mission heading");
      const items=fields[active] as string[];
      if(active==="title" || active==="objective") {
        if(!line.startsWith("> ")) throw new Error("Expected a Markdown block quote");
        items.push(line.slice(2));
      } else if(line.startsWith("- ")) items.push(line.slice(2));
      else if(line.startsWith("  ") && items.length) items[items.length-1]+="\n"+line.slice(2);
      else throw new Error("Expected a Markdown list item");
    }
    for(const key of scalarKeys) if(Array.isArray(fields[key])) fields[key]=fields[key].join("\n");
    return {...metadata,spec:fields};
  }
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
    ...(JSON.stringify(base.events)!==JSON.stringify(target.events)?{events:target.events??[]} : {}),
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
  const doc=parseMission({schema:"mana.mission.v1",id:d.id,version:d.to,parent:d.targetParent,spec:fields,events:d.events??base.events});
  if(missionHash(doc)!==d.target) throw new Error("Mission target hash mismatch");
  return doc;
}

export async function transferMetrics(full:string,diff:string) {
  const [fullTokens,deltaTokens]=await Promise.all([countTokens(full),countTokens(diff)]);
  return {encoding:"o200k_base",fullTokens,deltaTokens,savedTokens:fullTokens-deltaTokens};
}
