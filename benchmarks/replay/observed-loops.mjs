import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {redactSensitiveText} from "../../dist/core/redaction/value.js";
import {explorationOf, tokenize} from "./exploration.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");

function directory(value) {
  if (typeof value !== "string") return null;
  try {
    if (value.startsWith("file:")) value = fileURLToPath(value);
    return path.isAbsolute(value) ? path.normalize(value) : null;
  } catch { return null; }
}

function inside(cwd, roots) {
  return roots.some(root => {
    const relative = path.relative(root, cwd);
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
  });
}

/** Observe recorded Codex completions once per session. Do not execute commands or read their operands.
 * A matching output digest proves equality of two visible masked strings, not redundancy of the read.
 * Only direct invocations of the Mana CLI establish CLI visibility here. Attribute MCP from its receipts.
 */
export function observedLoops(authorizedRoots) {
  if (!authorizedRoots.length || authorizedRoots.some(root => !directory(root))) throw Error("Absolute project roots required");
  const roots = authorizedRoots.map(directory), ids = new Set(), prior = new Map(), files = new Set();
  const totals = {completedShell:0, reads:0, searches:0, repeatedFile:0, repeatedFileNative:0, repeatedFileMana:0, repeatedRequest:0,
    sameMaskedOutput:0, changedMaskedOutput:0, unknownOutput:0, explicitManaRepeats:0, nativeRepeats:0};
  return {totals, observe(row) {
    const p = row.payload, item = p?.item;
    if (row.type === "compacted" || (row.type === "event_msg" && p?.type === "item_completed" && item?.type === "ContextCompaction")) {
      prior.clear(); files.clear(); return;
    }
    if (row.type !== "event_msg" || p?.type !== "item_completed" || item?.type !== "CommandExecution") return;
    const cwd = directory(item.cwd);
    if (!cwd || !inside(cwd, roots) || typeof item.id !== "string" || ids.has(item.id)) return;
    ids.add(item.id); totals.completedShell++;
    const argv = item.command;
    if (!Array.isArray(argv) || !argv.length || !argv.every(s => typeof s === "string")) return;
    let cmd = argv, window = [], pwsh = process.platform === "win32";
    const shell = path.basename(argv[0]).toLowerCase().replace(/\.exe$/, "");
    if (["powershell","pwsh","bash","sh"].includes(shell)) {
      pwsh = ["powershell","pwsh"].includes(shell);
      const flag = argv.findIndex(a => (pwsh ? ["-command","-c"] : ["-c","-lc"]).includes(a.toLowerCase()));
      if (flag < 1 || flag !== argv.length - 2) return;
      const segments = tokenize(argv.at(-1), pwsh);
      if (!segments.length || segments.some(s => s.uncertain) || segments.at(-1).sep) return;
      const filters = segments.slice(1);
      if (filters.some((s, i) => segments[i].sep !== "|" || !/^(?:select|select-object)$/i.test(s.args[0]) ||
        s.args.length < 2 || (s.args.length - 1) % 2 !== 0 || s.args.slice(1).some((a,j) =>
          j % 2 === 0 ? !/^-(?:first|skip|last)$/i.test(a) : !/^\d+$/.test(a)))) return;
      window = filters.map(s => s.args);
      cmd = segments[0].args;
    }
    const explicit = /^(mana|mana\.exe)$/i.test(cmd[0]) && ["run","reduce"].includes(cmd[1]) && cmd[2] === "--";
    if (explicit) cmd = cmd.slice(3);
    if (!cmd.length || cmd.some(a => /^[~\\/]|^[a-z]:|=[~\\/]|=[a-z]:/i.test(a) ||
      a.split(/[\\/]/).includes(".."))) return;
    const lookup = explorationOf({shell:true, cmd, cwd});
    if (lookup?.certainty !== "certain" || !["read","search"].includes(lookup.type)) return;
    if (lookup.type === "read") {
      totals.reads++;
      if (lookup.target && files.has(lookup.target)) {
        totals.repeatedFile++;
        totals[explicit ? "repeatedFileMana" : "repeatedFileNative"]++;
      }
      if (lookup.target) files.add(lookup.target);
    } else totals.searches++;
    const key = digest(JSON.stringify([cwd, cmd, window, explicit]));
    const text = item.aggregated_output;
    const sha = item.exit_code === 0 && typeof text === "string" && text.length > 0 && !/tokens truncated|output truncated/i.test(text)
      ? digest(redactSensitiveText(text)) : null;
    if (prior.has(key)) {
      totals.repeatedRequest++;
      totals[explicit ? "explicitManaRepeats" : "nativeRepeats"]++;
      const previous = prior.get(key);
      totals[!sha || !previous ? "unknownOutput" : previous === sha ? "sameMaskedOutput" : "changedMaskedOutput"]++;
    }
    prior.set(key, sha);
  }};
}
