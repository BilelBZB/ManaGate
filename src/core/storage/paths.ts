import os from "node:os";
import path from "node:path";

/** Resolves Mana's cross-platform cache directory. */
export function getManaHome(): string {
  if (process.env.MANA_HOME) return process.env.MANA_HOME;
  if (process.env.XDG_CACHE_HOME) return path.join(process.env.XDG_CACHE_HOME, "mana");
  if (process.platform === "win32" && process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, "Mana");
  return path.join(os.homedir(), ".cache", "mana");
}
