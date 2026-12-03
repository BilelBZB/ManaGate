import { stripVTControlCharacters } from "node:util";
import { profiles } from "./filter-data.js";

type Profile = keyof typeof profiles;
const names = new Set(Object.keys(profiles));
export function filterProfile(
  executable: string,
  args: readonly string[],
): Profile | undefined {
  const cmd = executable
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.(cmd|exe|bat)$/, "");
  let name = cmd;
  if (cmd === "g++") name = "gcc";
  if (cmd === "pnpm" && args[0] === "nx") name = "nx";
  if (
    (cmd === "gradle" && args.includes("bootRun")) ||
    (cmd === "java" &&
      args[0] === "-jar" &&
      /spring[^/\\]*\.jar$/i.test(args[1]?.split(/[\\/]/).pop() ?? ""))
  )
    name = "spring-boot";
  if (!name || !names.has(name)) return;
  const enabled = process.env.MANA_FILTERS?.split(",").map((value) =>
    value.trim(),
  );
  if (enabled && !enabled.includes(name)) return;
  return name as Profile;
}
const compiled = Object.fromEntries(
  Object.entries(profiles).map(([name, spec]) => [
    name,
    {
      ...spec,
      strip: spec.strip.map((pattern) => new RegExp(pattern)),
      keep: spec.keep.map((pattern) => new RegExp(pattern)),
    },
  ]),
);
const diagnostic =
  /\berror\b|\bwarning\b|\bfailed\b|exception|assertion|caused by|\b(?:TS|NG|MD)\d{3,}/i;

/** Apply the pinned stdout filter. Failed processes and stderr are kept by the caller. */
export function filterStdout(raw: string, name: Profile) {
  const profile = compiled[name]!;
  const input = (profile.ansi ? stripVTControlCharacters(raw) : raw).split(
    /\r?\n/,
  );
  const lines = input.filter(
    (line) =>
      (diagnostic.test(line) &&
        !/^\d+ (?:errors?|warnings?) generated\.?$/.test(line)) ||
      (!profile.strip.some((re) => re.test(line)) &&
        (!profile.keep.length ||
          profile.keep.some((re) => re.test(line)) ||
          diagnostic.test(line))),
  );
  const selected = lines.filter(
    (line, i) =>
      diagnostic.test(line) ||
      ((!profile.head || i < profile.head) &&
        (!profile.tail || i >= lines.length - profile.tail)),
  );
  // A diagnostic may extend to the end of a long line. Preserve it in full.
  return (
    selected
      .map((line) =>
        profile.width && !diagnostic.test(line)
          ? [...line].slice(0, profile.width).join("")
          : line,
      )
      .join("\n")
      .trimEnd() || profile.empty
  );
}
