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
  readonly treeKillFailed?:boolean;
  readonly consumerId?:string;
  readonly captureOrigin?: "client";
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
  /** Counterfactual first-observation delivery, never presented or used for engine feedback. */
  readonly simulation?:{mode:string;candidateTokens:number;rawTokens:number};
  readonly rawStreams?:{stdout:string;stderr:string};
  readonly integrity?: {facts:string;structured:boolean;uncertain:boolean;reportHashes:string[];indexHash?:string};
  readonly reducerMs?: number;
  readonly observationVersion?: 2;
  readonly delivery?: import("../core/context/delivery.js").DeliveryInfo;
  readonly processStatus?: "exited" | "signaled" | "timed_out" | "unknown";
  readonly exitCode?: number | null;
  readonly timedOut?: boolean;
  readonly parseStatus?: "parsed" | "raw";
  readonly diagnostics?: readonly {id: string; file?: string; line?: number; column?: number; stream: "stdout" | "stderr"; rawLine: number}[];
  readonly gitEntries?: readonly {xy: string; path: string; original?: string}[];
}

/** Deterministic session facts that Mana is allowed to persist. */
export interface ManaState {
  readonly checkpoint?: { native?:{receipts:import("../core/state/checkpoint-receipts.js").CheckpointReceipt[];partial:boolean}; createdAt: string; goal?: string; evidence: import("../core/state/checkpoint.js").RevisionEvidence; lastBuild?: ManaState["lastBuild"] };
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
