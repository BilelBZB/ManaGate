import fs from "node:fs/promises";
import path from "node:path";

/** Reject links and profile-backed dependencies, including a junction with an innocent-looking name. */
export async function outsideProfile(value) {
  if (!value || !path.isAbsolute(value)) throw Error("Absolute P3 path required");
  const resolved = await fs.realpath(value);
  if (path.relative(path.resolve(value), resolved)) throw Error("Linked P3 path");
  const profile = await fs.realpath(process.env.USERPROFILE);
  const rel = path.relative(profile, resolved);
  if (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep)) throw Error("P3 path inside user profile");
  return resolved;
}

/** Only Java, Maven, Windows and Git are on the build PATH. Client credentials stay with the client. */
export async function buildPath() {
  const windows = process.env.SystemRoot;
  const entries = [path.join(process.env.JAVA_HOME,"bin"),path.join(process.env.MANA_P3_MAVEN,"bin"),
    path.join(windows,"System32"),windows,path.join(windows,"System32/WindowsPowerShell/v1.0"),path.join(process.env.ProgramFiles,"Git/cmd")];
  return (await Promise.all(entries.map(outsideProfile))).join(path.delimiter);
}
