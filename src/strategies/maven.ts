import path from "node:path";
import type { ParsedCommand } from "../domain/types.js";

/** True when the executable is a Maven binary/wrapper. */
export function isMaven(command: ParsedCommand): boolean {
  return ["mvn", "mvn.cmd", "mvn.bat", "mvnw", "mvnw.cmd", "mvnw.bat"].includes(path.basename(command.executable).toLowerCase());
}

/** Adds Maven batch mode only when it is not already supplied. */
export function prepareMaven(command: ParsedCommand): ParsedCommand {
  if (!isMaven(command) || command.args.includes("-B") || command.args.includes("--batch-mode")) return command;
  return { ...command, args: ["-B", ...command.args] };
}
