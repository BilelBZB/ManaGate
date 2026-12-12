import { createHash } from "node:crypto";

const lines = text => text.split(/\r?\n/).filter(Boolean);
const identity = name => name.replaceAll("\\", "/");

/** Git's human-readable header must agree with the independently queried branch. */
export function statusHeader(branch, status) {
  const [header] = lines(status);
  const valid = branch ? header === "On branch " + branch
    : /^(Not currently on any branch\.|HEAD detached (at|from) .+)$/.test(header);
  if (!valid) throw new Error("git status disagrees with git branch --show-current");
  return header;
}

/** Use one scorer for both servers. A branch prefix or a stray HEAD is not a status header. */
export function foundFacts(text, facts, header) {
  const normalized = identity(text);
  return facts.filter(f => f === header ? lines(text).includes(f) : normalized.includes(identity(f)));
}

// Keep spaces, trailing whitespace, backslashes and any further ":number:" in the source.
function parseLine(line) {
  const m = /^(.+?):([1-9]\d*):(.*)$/s.exec(line);
  if (!m) return null;
  const [, file, number, source] = m;
  const coordinate = identity(file) + ":" + number;
  return { file, coordinate, key: coordinate + ":" + source };
}

/** Cross-check rg -l with rg -n. The latter supplies the exact spelling for literal search. */
export function rgReference(list, numbered) {
  const paths = new Set(lines(list).map(identity));
  const files = new Map(), content = new Map();
  for (const line of lines(numbered)) {
    const row = parseLine(line);
    if (!row || !paths.has(identity(row.file))) throw new Error("rg -n line missing provenance in rg -l");
    const id = identity(row.file);
    if (files.has(id) && files.get(id) !== row.file) throw new Error("Ambiguous rg path: " + id);
    if (content.has(row.coordinate)) throw new Error("Duplicate rg coordinate: " + row.coordinate);
    files.set(id, row.file);
    content.set(row.coordinate, row.key);
  }
  if (!content.size || files.size !== paths.size) throw new Error("Empty or inconsistent rg reference");
  return { facts: [...files.values()], content: new Set(content.values()) };
}

/** Require complete lines, including their path, line number and unchanged source text. */
export function foundLines(text, content) {
  const seen = new Set();
  for (const line of lines(text)) {
    const row = parseLine(line);
    if (row && content.has(row.key)) seen.add(row.key);
  }
  return seen;
}

/** Stable over directory traversal order. Never publish source bodies or private paths. */
export function lineEvidence(content, seen) {
  const hash = rows => createHash("sha256").update([...rows].sort().join("\n")).digest("hex");
  const missing = [...content].filter(key => !seen.has(key));
  const countFiles = rows => new Set([...rows].map(key => parseLine(key).file)).size;
  return {
    files: countFiles(content), recoveredFiles: countFiles(seen), recoveredLines: seen.size,
    referenceSha256: hash(content), recoveredSha256: hash(seen),
    missing: missing.map(key => parseLine(key).coordinate).sort(),
    quality: !seen.size ? "FAIL" : missing.length ? "PARTIAL" : "PASS",
  };
}

/** Query the first result in batches of 20 with literal, unmodified rg path prefixes. */
export function manaContentRequests(files, resultId) {
  if (!resultId) throw new Error("Missing first rg result id");
  const requests = [];
  for (let i = 0; i < files.length; i += 20) {
    const [pattern, ...patterns] = files.slice(i, i + 20).map(file => file + ":");
    requests.push({ name: "mana_result_grep", args: { resultId, pattern, ...(patterns.length ? { patterns } : {}) } });
  }
  return requests;
}
