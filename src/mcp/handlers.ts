import path from "node:path";
import { promises as fs } from "node:fs";
import { executeManaCommand } from "../core/execution/execute.js";
import { aroundResult, grepLimit, grepResult } from "../core/retrieval/read.js";
import { classifyCommand, isAllowedViaMcp, isPathWithinRoot, isSafeMcpExecutablePath } from "../core/security/classifier.js";
import { resolveSessionId } from "../core/state/session.js";
import { SessionStateStore } from "../core/state/store.js";
import { ResultStore } from "../core/storage/store.js";

/** Transport-neutral response returned by the MCP service layer. */
export interface ManaMcpTextResult {
  readonly text: string;
  readonly isError?: boolean;
}

/** Input accepted by the `mana_run` MCP operation. */
export interface ManaMcpRunInput {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
}

/**
 * Transport-neutral implementation of Mana's minimal MCP operations.
 *
 * Keeping these handlers separate from the MCP SDK makes the security policy and
 * execution behavior unit-testable without starting a JSON-RPC transport.
 */
export class ManaMcpService {
  private activeSessionId: string | undefined;

  public constructor(
    private readonly root: string,
    private readonly store = new ResultStore(),
  ) {}

  /** Runs one finite allow-listed command through the shared Mana execution core. */
  public async run(input: ManaMcpRunInput): Promise<ManaMcpTextResult> {
    const parsed = {
      executable: input.command,
      args: input.args ?? [],
      cwd: path.resolve(input.cwd ?? this.root),
    };

    if (!isPathWithinRoot(this.root, parsed.cwd)) {
      return this.error(`MANA_REFUSED_OUTSIDE_ROOT: MCP cwd must stay under ${this.root}`);
    }
    if (!isSafeMcpExecutablePath(parsed, this.root)) {
      return this.error("MANA_REFUSED_EXECUTABLE_PATH: use a bare allow-listed tool name or a workspace-local Maven wrapper.");
    }

    const securityClass = classifyCommand(parsed);
    if (securityClass === "DESTRUCTIVE") {
      return this.error("MANA_REFUSED_DESTRUCTIVE: execute through the agent's normal sandboxed/approved shell path.");
    }
    if (securityClass === "STREAMING" || securityClass === "INTERACTIVE" || securityClass === "SENSITIVE") {
      return this.error(`MANA_REFUSED_${securityClass}: use the agent's normal shell path for v0.1.`);
    }
    if (!isAllowedViaMcp(parsed)) {
      return this.error("MANA_REFUSED_NOT_ALLOWLISTED: command is outside the v0.1 MCP allow-list; use the normal shell path.");
    }

    const root = await fs.realpath(this.root);
    parsed.cwd = await fs.realpath(parsed.cwd);
    if (!isPathWithinRoot(root, parsed.cwd)) return this.error("MANA_REFUSED_OUTSIDE_ROOT: resolved cwd");
    if (/[\\/]/.test(parsed.executable)) {
      const wrapper = await fs.realpath(path.resolve(parsed.cwd,parsed.executable));
      if (!isPathWithinRoot(root,wrapper)) return this.error("MANA_REFUSED_EXECUTABLE_PATH: resolved wrapper");
      parsed.executable = wrapper;
    }
    if (["rg","rg.exe"].includes(parsed.executable.toLowerCase())) {
      const positionals = parsed.args.filter(arg => !arg.startsWith("-"));
      for (const arg of positionals.slice(1)) {
        const real = await fs.realpath(path.resolve(parsed.cwd,arg)).catch(()=>"");
        if (!real || !isPathWithinRoot(root,real)) return this.error("MANA_REFUSED_OUTSIDE_ROOT: search path");
      }
    }
    const sessionId = await resolveSessionId(this.root, this.store.getHome());
    this.activeSessionId = sessionId;
    const outcome = await executeManaCommand(parsed, {
      sessionId,
      source: "mcp",
      store: this.store,
      allowPassthrough: false,
    });
    if (!outcome.result) return this.error("MANA_INTERNAL_ERROR: expected a reduced result.");
    return { text: outcome.result.text };
  }

  /** Retrieves exact matching lines from the current session's stored evidence. */
  public async grep(resultId: string, pattern: string | readonly string[]): Promise<ManaMcpTextResult> {
    try {
      const sessionId = await this.sessionId();
      const patterns = typeof pattern === "string" ? [pattern] : pattern;
      return { text: await grepResult(sessionId, resultId, patterns.length === 1 ? patterns[0]! : patterns, grepLimit(patterns.length), this.store, "mcp") };
    } catch (error) {
      return this.error(`MANA_RETRIEVAL_ERROR: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Retrieves a bounded context window around an exact match. */
  public async around(resultId: string, pattern: string, lines = 20): Promise<ManaMcpTextResult> {
    try {
      const sessionId = await this.sessionId();
      return { text: await aroundResult(sessionId, resultId, pattern, lines, this.store, "mcp") };
    } catch (error) {
      return this.error(`MANA_RETRIEVAL_ERROR: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Reads deterministic Mana state for the active workspace session. */
  public async state(): Promise<ManaMcpTextResult> {
    const sessionId = await this.sessionId();
    const state = await new SessionStateStore(this.store.getHome()).read(sessionId);
    const text = JSON.stringify(state);
    await this.store.recordRetrieval(sessionId, "", "state", "mcp", text);
    return { text };
  }

  public async lookup(kind:"graph"|"skill"|"catalog"|"evidence",query:string,ref?:string):Promise<ManaMcpTextResult> {
    const {lookup}=await import("../core/tools/lookup.js");
    return {text:await lookup(kind,query,this.root,await this.sessionId(),this.store,ref)};
  }

  public async recordSchemas(tools: unknown) {
    const includesRun = Array.isArray(tools) && tools.some(tool => tool?.name === "mana_run");
    await this.store.recordRetrieval(await this.sessionId(), "", "schema", "mcp", JSON.stringify(tools), includesRun);
  }

  private async sessionId(): Promise<string> {
    return this.activeSessionId ?? resolveSessionId(this.root, this.store.getHome());
  }

  private error(text: string): ManaMcpTextResult {
    return { text, isError: true };
  }
}
