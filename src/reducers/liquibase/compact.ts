// Strip patterns ported from RTK src/filters/liquibase.toml (12d068f).
// Copyright 2026 RTK AI Labs. Apache-2.0; see references/upstream/snapshots/rtk/LICENSE.
// Mana Gate changes: never truncate retained diagnostics, preserve stderr and report omissions.
export const NOISE = [
  /^\s*$/, /^Starting Liquibase at/, /^Liquibase (?:Community|Open Source)/,
  /^Liquibase Home:/, /^Java Home/, /^Libraries:/, /^\s*-\s+\S+\.jar/,
  /^INFO \[liquibase\.integration\]/, /^INFO \[liquibase\.core\] Reading resource/,
  /^INFO \[liquibase\.core\] Parsing/, /^(?:\[?INFO\]?\s*)?#+$/, /^\s*##/,
];
export const CRITICAL = /\b(?:ERROR|ERREUR|FATAL|FAIL(?:ED|URE)?|Exception|WARN(?:ING)?|SQLSTATE|checksum|rollback|lock(?:ed)?|Caused by|ORA-\d+)\b/i;

/** Strip known boilerplate only; keep original stdout line numbers and all stderr. */
export function compactLiquibase(stdout: string, stderr: string, failed: boolean) {
  const normalize = (raw: string) => raw.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
  const lines = normalize(stdout).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const retained: { line: number; text: string }[] = [];
  let omitted = 0;
  // On any process failure, do not filter: contextual lines can be decisive.
  for (const [index, text] of lines.entries()) {
    if (!failed && !CRITICAL.test(text) && NOISE.some((pattern) => pattern.test(text))) omitted++;
    else retained.push({ line: index + 1, text });
  }
  return { retained, omitted, stderr: normalize(stderr) };
}
