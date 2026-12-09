/** Validate ManaGate graph records without loading source files or external code. */
const NODE_KINDS = ["code", "document", "paper", "image", "rationale", "concept"] as const;
const CONFIDENCE_LEVELS = ["EXTRACTED", "INFERRED", "AMBIGUOUS", "RESOLVED", "UNRESOLVED"] as const;
type Fields = Record<string, unknown>;
const asRecord = (value: unknown): Fields | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const textValue = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

export function validateExtraction(input: unknown): string[] {
  const graph = asRecord(input);
  if (!graph) return ["Extraction must be a JSON object"];
  const errors: string[] = [];
  const identifiers = new Set<string>();
  function visit(label: "Node" | "Edge", rows: unknown, inspect: (row: Fields, add: (message: string) => void) => void) {
    if (!Array.isArray(rows)) {
      errors.push((label === "Node" ? "nodes" : "edges") + " must be an array");
      return;
    }
    for (let index = 0; index < rows.length; index++) {
      const add = (message: string) => { errors.push(`${label} ${index} ${message}`); };
      const row = asRecord(rows[index]);
      if (!row) add("must be an object");
      else inspect(row, add);
    }
  }
  visit("Node", graph.nodes, (row, add) => {
    for (const key of ["id", "label", "source_file"]) if (!textValue(row[key])) add("invalid " + key);
    const id = row.id;
    if (textValue(id)) {
      if (identifiers.has(id)) add("duplicate id " + id);
      else identifiers.add(id);
    }
    if (!NODE_KINDS.some(kind => kind === row.file_type)) add("invalid file_type");
  });
  visit("Edge", Object.hasOwn(graph, "edges") ? graph.edges : graph.links, (row, add) => {
    for (const key of ["source", "target"]) {
      const endpoint = row[key];
      if (typeof endpoint !== "string" || !identifiers.has(endpoint)) add("invalid or unknown " + key);
    }
    for (const key of ["relation", "source_file"]) if (!textValue(row[key])) add("invalid " + key);
    if (!CONFIDENCE_LEVELS.some(level => level === row.confidence)) add("invalid confidence");
  });
  return errors;
}
