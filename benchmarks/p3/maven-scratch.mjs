import fs from "node:fs/promises";
import path from "node:path";

/** Give each Maven invocation its cell's physical scratch directory, including forked JVMs. */
export async function mavenScratchEnv(dir, base) {
  const root = path.resolve(dir);
  if (path.relative(root, await fs.realpath(root))) throw Error("Linked Maven cell");
  const scratch = path.join(root, ".tmp");
  if (/["\r\n]/.test(scratch)) throw Error("Unquotable Maven scratch path");
  try {
    await fs.mkdir(scratch, {mode: 0o700});
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  if (!(await fs.lstat(scratch)).isDirectory() || path.relative(scratch, await fs.realpath(scratch))) {
    throw Error("Linked Maven scratch directory");
  }
  const option = '"-Djava.io.tmpdir=' + scratch.split(path.sep).join("/") + '"';
  const clean = Object.fromEntries(Object.entries(base).filter(([key]) =>
    !/^(?:tmp|temp|maven_opts|java_tool_options|jdk_java_options|_java_options)$/i.test(key)));
  return {...clean, TEMP: scratch, TMP: scratch, MAVEN_OPTS: option, JAVA_TOOL_OPTIONS: option};
}
