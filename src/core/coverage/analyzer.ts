import {ExecCoverage} from "../metrics/exec-usage.js";
import { createReadStream, promises as fs } from "node:fs";
import {developerTool} from "../../reducers/developer-tools.js";
import path from "node:path";
import { createInterface } from "node:readline";

/** Transcript providers supported by the coverage CLI. */
export type CoverageProvider = "codex" | "claude";

async function* transcriptFiles(input: string): AsyncGenerator<string> {
  const stat = await fs.lstat(input);
  if (stat.isFile()) {
    yield input;
  } else if (stat.isDirectory()) {
    for (const entry of await fs.readdir(input, { withFileTypes: true })) {
      const child = path.join(input, entry.name);
      if (entry.isDirectory()) yield* transcriptFiles(child);
      else if (entry.isFile() && entry.name.endsWith(".jsonl")) yield child;
    }
  }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function callKind(name: unknown, args: unknown): "mana" | "shell" | undefined {
  if (name === "mcp__mana__mana_run" || name === "mana_run") return "mana";
  if (!["Bash", "exec_command", "shell_command", "shell"].includes(String(name))) return;
  const params = object(typeof args === "string" ? JSON.parse(args) : args);
  const command = params.cmd ?? params.command;
  const first = Array.isArray(command) ? command[0] : command;
  return typeof first === "string" && /^\s*mana(?:\.cmd|\.exe)?\s+(?:run|reduce)(?:\s|$)/i.test(first)
    ? "mana" : Array.isArray(command) && first === "mana" && ["run","reduce"].includes(command[1]) ? "mana" : "shell";
}

/** Count command-tool invocations without storing transcript content. */
export async function analyzeCoverage(provider: CoverageProvider, input: string) {
  const exec=new ExecCoverage();
  const missed = new Map<string,number>();
  let otherShellCalls = 0, explicitExecMana = 0;
  let files = 0, manaCalls = 0, directShellCalls = 0;
  for await (const file of transcriptFiles(input)) {
    files++;
    let lineNumber = 0;
    const stream = createReadStream(file, { encoding: "utf8" });
    try {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        lineNumber++;
        if (!line.trim()) continue;
        const row = object(JSON.parse(line.replace(/^\uFEFF/,"")));
        if(provider==="codex"&&row.type==="item.completed"){
          const item=object(row.item);await exec.observe(item);
          if(item.type==="command_execution" && typeof item.command==="string" && /^\s*mana(?:\.cmd|\.exe)?\s+(?:run|reduce)\s/.test(item.command))explicitExecMana++;
          if(item.type==="mcp_tool_call" && item.tool==="mana_run" && item.server==="mana")manaCalls++;
        }
        const payload = object(row.payload);
        const content = object(row.message).content;
        const calls = provider === "claude" && row.type === "assistant" && Array.isArray(content)
          ? content.map(object).filter(block => block.type === "tool_use")
          : provider === "codex" && row.type === "response_item" && payload.type === "function_call" ? [payload] : [];
        for (const call of calls) {
          const kind = callKind(call.name, call.input ?? call.arguments);
          if (kind === "mana") manaCalls++;
          if (kind === "shell") {
            directShellCalls++;
            const args=call.input ?? call.arguments;
            const params=object(typeof args==="string"?JSON.parse(args):args);
            const command=params.cmd ?? params.command;
            const words=typeof command==="string" && !/[;&|$<>\x60\r\n]/.test(command)?command.trim().split(/\s+/):Array.isArray(command) && command.every(x=>typeof x==="string")?command as string[]:[];
            const executable=words[0]?.toLowerCase()??"";
            const family=developerTool({executable,args:words.slice(1),cwd:""}) ?? (/^(?:mvnw?|liquibase)(?:\.cmd)?$/.test(executable)?"BUILD":undefined);
            if(family)missed.set(family,(missed.get(family)??0)+1);
            else otherShellCalls++;
          }
        }
      }
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`Invalid transcript JSON in ${file} at line ${lineNumber}`);
      throw error;
    } finally { stream.destroy(); }
  }
  directShellCalls+=exec.shell-explicitExecMana;manaCalls+=explicitExecMana;
  const totalCommandCalls = manaCalls + directShellCalls;
  return { provider,execCoverage:exec.shell||exec.mcp?exec.summary():undefined, opportunities:Object.fromEntries([...missed].sort((a,b)=>b[1]-a[1])), otherShellCalls, transcriptFiles: files, manaCalls, directShellCalls, totalCommandCalls,
    coveragePercent: totalCommandCalls ? Math.round(1000 * manaCalls / totalCommandCalls) / 10 : 0 };
}
