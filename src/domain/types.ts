/** Security class assigned before a command is executed through Mana. */
export type SecurityClass =
  | "NORMAL"
  | "SENSITIVE"
  | "DESTRUCTIVE"
  | "INTERACTIVE"
  | "STREAMING";

/** Final semantic status returned to an agent. */
export type ResultStatus = "PASS" | "FAIL" | "UNKNOWN";

/** Origin of an execution, used for adoption/coverage metrics. */
export type ExecutionSource = "cli" | "mcp" | "internal";

/** Parsed command requested by a human or an agent. */
export interface ParsedCommand {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

/** Metadata captured for an executed child process. */
export interface CommandExecution {
  readonly id: string;
  readonly sessionId: string;
  readonly source: ExecutionSource;
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly durationMs: number;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly stdoutPath: string;
  readonly stderrPath: string;
  readonly normalizedEnvironment: Readonly<Record<string, string>>;
  readonly securityClass: SecurityClass;
  readonly timedOut: boolean;
}

/** Agent-facing compact representation of one command result. */
export interface ManaResult {
  readonly resultId: string;
  readonly sessionId: string;
  readonly kind: string;
  readonly status: ResultStatus;
  readonly text: string;
  readonly rawTokenEstimate: number;
  readonly returnedTokenEstimate: number;
  readonly lossy: boolean;
  readonly retrievable: boolean;
  readonly reducerMs?: number;
}

/** Deterministic session facts that Mana is allowed to persist. */
export interface ManaState {
  readonly sessionId: string;
  readonly goal?: string;
  readonly changedFiles: readonly string[];
  readonly lastBuild?: {
    readonly status: ResultStatus;
    readonly resultId: string;
    readonly updatedAt: string;
  };
  readonly revision: number;
}
