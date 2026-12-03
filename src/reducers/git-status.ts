/** Fold only a recognized untracked section. Preserve every tracked change, conflict and branch state. */
export function compactGitStatus(raw: string): string | undefined {
  const lines = raw.split(/\r?\n/),
    start = lines.indexOf("Untracked files:");
  if (start < 0) return;
  let first = start + 1;
  while (first < lines.length && !lines[first]!.startsWith("\t")) {
    if (lines[first]!.trim() && !lines[first]!.trimStart().startsWith("("))
      return;
    first++;
  }
  let end = first;
  while (end < lines.length && lines[end]!.startsWith("\t")) end++;
  const count = end - first;
  if (count < 4) return;
  return [
    ...lines.slice(0, start),
    "Untracked files (" + count + "; first and last shown):",
    lines[first],
    lines[end - 1],
    ...lines.slice(end),
  ].join("\n");
}
