import type { ManaGraph } from "./validate.js";
import { queryGraph } from "./validate.js";
import { countTokens } from "../metrics/tokenizer.js";

function terms(text: string): Set<string> {
  const split = text.replace(/([\p{Ll}\d])(\p{Lu})/gu, "$1 $2").toLowerCase();
  return new Set(split.match(/[\p{L}\d]{2,}/gu) ?? []);
}

function overlap(label: string, goal: Set<string>): number {
  let matches = 0;
  for (const word of terms(label)) if (goal.has(word)) matches++;
  return matches;
}

interface FileEntry {
  file: string;
  affinity: number;
  matches: Set<string>;
  symbols: { label: string; line: number; affinity: number }[];
  outgoing: Map<string, number>;
}

/** Personalized file PageRank. Only cross-file edges already present in the workspace graph contribute. */
function rankedEntries(graph:ManaGraph,query:string,javaRelations:boolean){
  if (!query.trim() || query.length > 256) throw Error("Supply 1..256 characters for the map");
  const goal = terms(query);
  const files = new Map<string, FileEntry>();
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  for (const node of graph.nodes) {
    if (!files.has(node.source_file)) files.set(node.source_file, {
      file: node.source_file, affinity: 0, matches:new Set([...terms(node.source_file)].filter(t=>goal.has(t))), symbols: [], outgoing: new Map(),
    });
  }
  for (const edge of graph.edges) {
    const source = nodes.get(edge.source), target = nodes.get(edge.target);
    if (!source || !target) continue;
    const owner = files.get(source.source_file)!;
    if (source.source_file !== target.source_file) {
      if(!javaRelations && edge.site && source.source_file.endsWith(".java"))continue;
      const weight = ["EXTRACTED","RESOLVED"].includes(edge.confidence) ? 1 : edge.confidence === "INFERRED" ? 0.65 : 0.15;
      owner.outgoing.set(target.source_file, (owner.outgoing.get(target.source_file) ?? 0) + weight);
    } else if (["declares", "declares_table", "declares_view", "handles_http", "uses_http"].includes(edge.relation)) {
      const affinity = overlap(target.label, goal);
      if (affinity) for (const word of terms(target.label)) if (goal.has(word)) owner.matches.add(word);
      if (typeof target.source_location === "number") owner.symbols.push({ label: target.label, line: target.source_location, affinity });
    }
  }
  const entries = [...files.values()].sort((a,b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  const frequency = new Map<string,number>();
  for (const f of entries) for (const t of f.matches) frequency.set(t,(frequency.get(t) ?? 0)+1);
  for (const f of entries) for (const t of f.matches) f.affinity += Math.log1p(entries.length/frequency.get(t)!);
  const sum = entries.reduce((acc, file) => acc + file.affinity, 0);
  if (!sum) return [];
  const seeds = entries.map(file => file.affinity / sum);
  const indices = new Map(entries.map((file, i) => [file.file, i]));
  const links = entries.map(file => {
    const total = [...file.outgoing.values()].reduce((a,b) => a+b, 0);
    return [...file.outgoing].map(([to, weight]) => [indices.get(to)!, weight / total] as const);
  });
  let ranks = seeds.slice();
  for (let pass = 0; pass < 48; pass++) {
    let dangling = 0;
    const incoming = new Float64Array(entries.length);
    for (let i=0; i<entries.length; i++) {
      if (!links[i]!.length) dangling += ranks[i]!;
      for (const [to, weight] of links[i]!) incoming[to] = incoming[to]! + ranks[i]! * weight;
    }
    const next = seeds.map((seed,i) => 0.15 * seed + 0.85 * (incoming[i]! + dangling * seed));
    const distance = next.reduce((d,r,i) => d + Math.abs(r-ranks[i]!), 0);
    ranks = next;
    if (distance < 1e-8) break;
  }
  return entries.map((entry,i) => ({entry, rank:ranks[i]!})).filter(x => x.rank > 0)
    .sort((a,b) => b.rank - a.rank);
}

/** Ordered file identities for source selection, without rendering and re-parsing a bounded map. */
export function rankedFiles(graph:ManaGraph,query:string,limit:number){
  return rankedEntries(graph,query,true).slice(0,limit).map(r=>r.entry.file);
}

/** Render ranked files and source symbols within the requested token budget. */
export async function repoMap(graph: ManaGraph, query: string, budget = 256, javaRelations = false): Promise<string> {
  if (!Number.isInteger(budget) || budget < 1 || budget > 4096) throw Error("Map budget must be 1..4096 tokens");
  const ranked=rankedEntries(graph,query,javaRelations);
  let result = "";
  // Quote paths and labels, preserving control characters on a single physical output line.
  for (const {entry} of ranked.slice(0,128)) {
    const file = JSON.stringify(entry.file);
    const symbols = entry.symbols.sort((a,b) => b.affinity-a.affinity || a.line-b.line).slice(0,3);
    const alternatives = symbols.map(s => " " + s.line + " " + JSON.stringify(s.label));
    for (let n=alternatives.length; n>=0; n--) {
      const candidate = result + file + alternatives.slice(0,n).join("") + "\n";
      if (await countTokens(candidate) <= budget) {result = candidate; break;}
    }
    if (result && await countTokens(result) >= budget-1) break;
  }
  return result;
}

/** Preserve existing exact hits and their provenances. Use ranked files only on a multi-term miss. */
export async function missionGraph(graph: ManaGraph, query: string, limit: number) {
  const direct = queryGraph(graph, query, limit);
  if (direct.totalMatches || query.trim().toLowerCase().startsWith("symbol:") || terms(query).size < 2 || query.length > 256) return direct;
  const map = await repoMap(graph, query);
  return map ? {...direct, rankedFiles:map} : direct;
}
