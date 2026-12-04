// Port of Graphify graphify/validate.py (262459d), copyright 2026 Safi Shamsi and contributors.
// Apache-2.0 / MIT notices retained at references/upstream/snapshots/graphify/.
// Changes: strict duplicate/empty ID checks, bounded querying and explicit provenance.
import type { JavaInfo } from "./java-extract.js";
import { namePathMatches } from "./name-path.js";

const VALID_FILE_TYPES = new Set(["code", "document", "paper", "image", "rationale", "concept"]);
const VALID_CONFIDENCES = new Set(["EXTRACTED", "INFERRED", "AMBIGUOUS", "RESOLVED", "UNRESOLVED"]);
type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);
const nonblank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
export type RelationStatus = "extracted" | "resolved" | "inferred" | "ambiguous" | "unresolved";
export interface GraphNode {id: string; label: string; file_type: string; source_file: string; source_location?: unknown; java?:JavaInfo; sha256?:string; startLine?:number; endLine?:number}
export interface GraphEdge {source: string; target: string; relation: string; confidence: string; status?:RelationStatus; site?:string; source_file: string; source_location?: unknown}
export interface ManaGraph {nodes: GraphNode[]; edges: GraphEdge[]}

/** Validate external graph JSON before any query; no source files are read. */
export function validateExtraction(data: unknown): string[] {
  if (!object(data)) return ["Extraction must be a JSON object"];
  const errors: string[] = [];
  const ids = new Set<string>();
  if (!Array.isArray(data.nodes)) errors.push("nodes must be an array");
  else for (const [index, node] of data.nodes.entries()) {
    if (!object(node)) { errors.push(`Node ${index} must be an object`); continue; }
    for (const field of ["id", "label", "source_file"] as const) if (!nonblank(node[field])) errors.push(`Node ${index} invalid ${field}`);
    if (nonblank(node.id)) {
      if (ids.has(node.id)) errors.push(`Node ${index} duplicate id ${node.id}`);
      ids.add(node.id);
    }
    if (typeof node.file_type !== "string" || !VALID_FILE_TYPES.has(node.file_type)) errors.push(`Node ${index} invalid file_type`);
  }
  const edges = Object.hasOwn(data, "edges") ? data.edges : data.links;
  if (!Array.isArray(edges)) errors.push("edges must be an array");
  else for (const [index, edge] of edges.entries()) {
    if (!object(edge)) { errors.push(`Edge ${index} must be an object`); continue; }
    for (const field of ["source", "target"] as const) if (!nonblank(edge[field]) || !ids.has(edge[field])) errors.push(`Edge ${index} invalid or unknown ${field}`);
    for (const field of ["relation", "source_file"] as const) if (!nonblank(edge[field])) errors.push(`Edge ${index} invalid ${field}`);
    if (typeof edge.confidence !== "string" || !VALID_CONFIDENCES.has(edge.confidence)) errors.push(`Edge ${index} invalid confidence`);
  }
  return errors;
}

/** Return a typed graph or an explicit validation failure. Accepts NetworkX links. */
export function parseGraph(data: unknown): ManaGraph {
  const errors = validateExtraction(data);
  if (errors.length) throw new Error(`Invalid graph: ${errors.slice(0, 10).join("; ")} (${errors.length} errors)`);
  const raw = data as RecordValue;
  const edges=(Object.hasOwn(raw,"edges") ? raw.edges : raw.links) as GraphEdge[];
  return {nodes:raw.nodes as GraphNode[],edges:edges.map(e=>({...e,status:e.confidence.toLowerCase() as RelationStatus}))};
}

/** Search node identifiers/labels, then return a bounded one-hop neighborhood. */
export function queryGraph(graph: ManaGraph, query: string, limit = 20) {
  const term = query.trim().toLowerCase();
  if (!term) throw new Error("Graph query cannot be empty");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Limit must be 1..100");
  const hits = term.startsWith("symbol:") ? namePathMatches(graph,query.trim().slice(7)) : graph.nodes.filter(n => n.id.toLowerCase().includes(term) || n.label.toLowerCase().includes(term) || (typeof n.java?.qualified==='string' && n.java.qualified.toLowerCase().includes(term)));
  const selected = hits.slice(0, limit);
  const ids = new Set(selected.map(n => n.id));
  const edges = graph.edges.filter(e => ids.has(e.source) || ids.has(e.target));
  const selectedEdges = edges.slice(0, limit);
  const neighbors = new Set(selectedEdges.flatMap(e => [e.source, e.target]));
  // Project only expected fields; never echo arbitrary extension payloads.
  const location = (value: unknown) => typeof value === "string" && value.length <= 160 ? {source_location:value} : typeof value === "number" && Number.isSafeInteger(value) ? {source_location:value} : {};
  const projectNode = ({id,label,file_type,source_file,source_location,java,startLine,endLine}:GraphNode) => ({id,label,file_type,source_file,...location(source_location),
    ...(typeof java?.qualified==="string"?{qualified:java.qualified}:{}),...(typeof java?.signature==="string"?{signature:java.signature}:{}),
    ...(Number.isSafeInteger(startLine)&&Number.isSafeInteger(endLine)?{startLine,endLine}:{})});
  const projectEdge = ({source,target,relation,confidence,source_file,source_location}:GraphEdge) => ({source,target,relation,confidence,status:confidence.toLowerCase(),source_file,...location(source_location)});
  return { totalMatches: hits.length, omittedMatches: hits.length - selected.length, omittedEdges: edges.length - selectedEdges.length,
    nodes: selected.map(projectNode),
    edges: selectedEdges.map(projectEdge),
    neighbors: graph.nodes.filter(n=>neighbors.has(n.id)&&!ids.has(n.id)).map(projectNode) };
}
