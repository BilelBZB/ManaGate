import path from "node:path";
import type { ParsedCommand, SecurityClass } from "../../domain/types.js";

const STREAMING_ARGS = new Set(["--watch", "--follow"]);
const STREAMING_PATTERNS = ["spring-boot:run", " run dev", "npm dev", "ng serve", "vite dev", "webpack serve"];
const INTERACTIVE_EXECUTABLES = new Set(["vim", "vi", "nano", "less", "more", "top", "htop", "watch"]);

const DESTRUCTIVE_PATTERNS: readonly RegExp[] = [
  /\brm\s+-[^\n]*r[^\n]*f\b/i,
  /\bgit\s+push\b[^\n]*--force(?:-with-lease)?\b/i,
  /\bterraform\s+destroy\b/i,
  /\bkubectl\s+delete\b/i,
  /\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b(?![^;\n]*\bWHERE\b)/i,
];

const SAFE_MAVEN_GOALS = new Set([
  "validate",
  "compile",
  "test-compile",
  "test",
  "package",
  "verify",
  "surefire:test",
]);

/** Classifies a command before execution so dangerous operations can be refused via MCP. */
export function classifyCommand(command: ParsedCommand): SecurityClass {
  const base = path.basename(command.executable).toLowerCase();
  const rendered = `${base} ${command.args.join(" ")}`;

  if (DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(rendered))) return "DESTRUCTIVE";
  if (INTERACTIVE_EXECUTABLES.has(base)) return "INTERACTIVE";

  const isTailFollow = base === "tail" && command.args.includes("-f");
  const isDockerFollow = /\bdocker(?:\s+compose)?\s+logs\b/i.test(rendered)
    && command.args.some((arg) => arg === "-f" || arg === "--follow");
  if (
    isTailFollow
    || isDockerFollow
    || command.args.some((arg) => STREAMING_ARGS.has(arg))
    || STREAMING_PATTERNS.some((pattern) => rendered.includes(pattern))
  ) return "STREAMING";

  const gitCommitNeedsEditor = base === "git"
    && command.args[0] === "commit"
    && !command.args.some((arg) => arg === "-m" || arg === "--message" || arg.startsWith("--message=") || arg === "-F" || arg === "--file");
  const databaseShell = ["psql", "mysql", "sqlite3"].includes(base)
    && !command.args.some((arg) => ["-c", "--command", "-e", "--execute"].includes(arg));
  const languageRepl = ["node", "python", "python3"].includes(base) && command.args.length === 0;
  if (gitCommitNeedsEditor || databaseShell || languageRepl) return "INTERACTIVE";

  if (/^(?:env|printenv|set)$/i.test(base)) return "SENSITIVE";
  return "NORMAL";
}

/**
 * Strict MCP allow-list for v0.1.
 *
 * MCP execution may run outside the coding agent's native shell sandbox. Unknown,
 * destructive, interactive and streaming commands must therefore remain on the
 * agent's normal approved shell path.
 */
export function isAllowedViaMcp(command: ParsedCommand): boolean {
  const base = path.basename(command.executable).toLowerCase();
  if (classifyCommand(command) !== "NORMAL") return false;

  if (["mvn", "mvnw", "mvnw.cmd"].includes(base)) {
    if (command.args.some(arg => arg.startsWith("-") && !["-B","-q","-o","--offline","--batch-mode","-ntp"].includes(arg))) return false;
    const positional = command.args.filter((arg) => !arg.startsWith("-"));
    return positional.length > 0 && positional.every((goal) => SAFE_MAVEN_GOALS.has(goal));
  }

  if (base === "rg" || base === "rg.exe") {
    const allowed = new Set(["-n","-i","-F","-l","-w","--line-number","--ignore-case","--fixed-strings"]);
    return command.args.some(arg => !arg.startsWith("-"))
      && command.args.every(arg => !arg.startsWith("-") || allowed.has(arg));
  }

  if (base === "git" || base === "git.exe") {
    const [subcommand, ...args] = command.args;
    const allowed: Record<string, readonly string[]> = {
      status:["--porcelain","--porcelain=v1","--short","-s","-z","--branch"],
      diff:["--stat","--name-only","--cached","--no-ext-diff","--no-textconv"],
      log:["-1","--oneline","--no-decorate"], show:["--stat","--oneline","HEAD"],
      "rev-parse":["HEAD","--show-toplevel","--abbrev-ref"],
    };
    return !!subcommand && Object.hasOwn(allowed,subcommand) && args.every(a => allowed[subcommand]!.includes(a));
  }

  return false;
}


/** Returns true when `candidate` is the root itself or a descendant of it. */
export function isPathWithinRoot(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Restricts MCP executable paths to bare allow-listed binaries or a repository-local
 * Maven wrapper. This prevents an agent from naming an arbitrary executable whose
 * basename merely happens to be `rg`/`git`/`mvn`.
 */
export function isSafeMcpExecutablePath(command: ParsedCommand, root: string): boolean {
  const normalized = command.executable.replace(/\\/g, "/");
  const base = path.basename(command.executable).toLowerCase();
  const containsPath = normalized.includes("/");

  if (!containsPath) return ["mvn", "mvnw", "mvnw.cmd", "git", "git.exe", "rg", "rg.exe"].includes(base);
  if (!["mvnw", "mvnw.cmd"].includes(base)) return false;
  return isPathWithinRoot(root, path.resolve(command.cwd, command.executable));
}
