import type { ParsedCommand } from "../../domain/types.js";

export interface NormalizedEnvironment {
  readonly env: NodeJS.ProcessEnv;
  readonly applied: Readonly<Record<string, string>>;
}

/**
 * Applies parsing-friendly environment defaults that do not intentionally change
 * the semantic result of a command. Every applied value is returned for audit metadata.
 */
export function normalizeEnvironment(command: ParsedCommand): NormalizedEnvironment {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const applied: Record<string, string> = {};

  for (const [key, value] of Object.entries({ LC_ALL: "C", NO_COLOR: "1", TERM: "dumb" })) {
    if (env[key] === undefined) {
      env[key] = value;
      applied[key] = value;
    }
  }

  // Maven batch mode is handled at command-strategy level rather than by env mutation.
  void command;
  return { env, applied };
}
