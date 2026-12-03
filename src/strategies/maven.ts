
import type { ParsedCommand } from "../domain/types.js";

/** True when the executable is a Maven binary/wrapper. */
export function isMaven(command: ParsedCommand): boolean {
  return /^(?:mvn|mvnw|mvnd)(?:\.(?:cmd|exe|bat))?$/i.test(command.executable.split(/[\\/]/).at(-1)??"");
}

/** Adds Maven batch mode only when it is not already supplied. */
export function prepareMaven(command: ParsedCommand): ParsedCommand {
  if (!isMaven(command) || command.args.includes("-B") || command.args.includes("--batch-mode")) return command;
  return { ...command, args: ["-B", ...command.args] };
}
