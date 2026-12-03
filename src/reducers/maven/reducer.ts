import { promises as fs } from "node:fs";
import path from "node:path";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { CommandExecution, ManaResult, ResultStatus } from "../../domain/types.js";
import { countTokens } from "../../core/metrics/tokenizer.js";
import { readExecutionOutput } from "../../core/process/runner.js";
import { redactSensitiveText } from "../../core/redaction/value.js";

interface FailedCase {
  readonly id: string;
  readonly type?: string;
  readonly message?: string;
  readonly detail?: string;
}

interface TestSummary {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  failedCases: FailedCase[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  trimValues: false,
  processEntities: false,
});

async function findFreshReports(root: string, startedAtMs: number): Promise<string[]> {
  const reports: string[] = [];

  async function collectReportDirectory(directory: string): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".xml")) continue;
      const full = path.join(directory, entry.name);
      const stat = await fs.stat(full);
      // Never trust reports that predate the command. This prevents a stale green
      // Surefire report from turning a compilation failure into a false PASS.
      if (stat.mtimeMs >= startedAtMs) reports.push(full);
    }
  }

  async function walkModules(directory: string, depth: number): Promise<void> {
    if (depth > 7) return;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (["node_modules", ".git", ".idea", ".angular", "dist", "build"].includes(entry.name)) continue;

      const full = path.join(directory, entry.name);
      if (entry.name === "target") {
        await collectReportDirectory(path.join(full, "surefire-reports"));
        await collectReportDirectory(path.join(full, "failsafe-reports"));
        // Do not descend through target/classes, generated-sources, dependency caches, etc.
        continue;
      }
      await walkModules(full, depth + 1);
    }
  }

  await walkModules(root, 0);
  return reports;
}

function textOf(node: unknown): string | undefined {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return undefined;
  const record = node as Record<string, unknown>;
  const text = record["#text"];
  return typeof text === "string" ? text : undefined;
}

function summarizeSuite(value: unknown, summary: TestSummary): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const candidate = record.testsuite ?? value;
  if (!candidate || typeof candidate !== "object") return false;
  const suite = candidate as Record<string, unknown>;
  const tests = Number(suite.tests);
  if (!Number.isFinite(tests) || tests < 0) return false;

  const failures = Number(suite.failures ?? 0);
  const errors = Number(suite.errors ?? 0);
  const skipped = Number(suite.skipped ?? 0);
  if (![failures, errors, skipped].every((count) => Number.isFinite(count) && count >= 0)) return false;

  summary.tests += tests;
  summary.failures += failures;
  summary.errors += errors;
  summary.skipped += skipped;

  const rawCases = suite.testcase;
  const cases = Array.isArray(rawCases) ? rawCases : rawCases ? [rawCases] : [];
  for (const valueCase of cases) {
    if (!valueCase || typeof valueCase !== "object") continue;
    const testCase = valueCase as Record<string, unknown>;
    const failure = testCase.failure ?? testCase.error;
    if (!failure) continue;
    const detailRecord = typeof failure === "object" && failure !== null ? failure as Record<string, unknown> : undefined;
    const className = typeof testCase.classname === "string" ? testCase.classname : "";
    const name = typeof testCase.name === "string" ? testCase.name : "unknown";
    summary.failedCases.push({
      id: `${className}.${name}`.replace(/^\./, ""),
      type: typeof detailRecord?.type === "string" ? detailRecord.type : undefined,
      message: typeof detailRecord?.message === "string" ? detailRecord.message : undefined,
      detail: textOf(failure),
    });
  }
  return true;
}

function usefulStack(detail: string | undefined, maxFrames = 6): string[] {
  if (!detail) return [];
  const lines = detail.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  const output: string[] = [];
  for (const line of lines) {
    if (output.length >= maxFrames + 1) break;
    if (output.length === 0 || /^\s*at\s+/.test(line) || /\.java:\d+/.test(line) || /Caused by:/.test(line)) {
      output.push(line);
    }
  }
  return output;
}

function statusOf(execution: CommandExecution): ResultStatus {
  if (execution.timedOut) return "UNKNOWN";
  if (execution.exitCode === 0) return "PASS";
  if (execution.exitCode === null) return "UNKNOWN";
  return "FAIL";
}

function fallbackDiagnostics(raw: string): string[] {
  const lines = raw.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "").split(/\r?\n/);
  const selected: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/\b(?:ERROR|ERREUR|FATAL|FAILURE|ÉCHEC|ECHEC|Exception|Caused by:|Causé par:|Cause:)\b/i.test(line) || /\.java:\[?\d+[,:]\d*\]?/.test(line)) {
      selected.push(line);
      // A couple of adjacent lines often contain Maven compiler context.
      for (const adjacent of lines.slice(index + 1, index + 3)) {
        if (adjacent.trim()) selected.push(adjacent);
      }
    }
    if (selected.length >= 40) break;
  }
  return [...new Set(selected)];
}

/**
 * Maven/Surefire reducer with stale-report protection and generous failure context.
 * Fresh XML provides authoritative test metadata; raw terminal diagnostics remain the
 * fallback for compilation/dependency/plugin failures that happen before Surefire runs.
 */
export async function reduceMaven(execution: CommandExecution): Promise<ManaResult> {
  const startedAtMs = Date.parse(execution.startedAt);
  const reports = execution.captureOrigin==="client" ? [] : await findFreshReports(execution.cwd, startedAtMs);
  const summary: TestSummary = { tests: 0, failures: 0, errors: 0, skipped: 0, failedCases: [] };

  let validReportCount = 0;
  for (const report of reports) {
    try {
      const xml = await fs.readFile(report, "utf8");
      if (XMLValidator.validate(xml) === true && summarizeSuite(parser.parse(xml), summary)) validReportCount++;
    } catch {
      // Invalid/truncated report: ignore it and rely on remaining deterministic evidence.
    }
  }

  const { stdout, stderr } = await readExecutionOutput(execution);
  const raw = `${stdout}${stderr ? `${stdout && !stdout.endsWith("\n") ? "\n" : ""}${stderr}` : ""}`;
  const rawTokenEstimate = await countTokens(raw);
  let status = statusOf(execution);
  if (status==="PASS" && summary.failures+summary.errors>0) status="FAIL";
  if (status==="PASS" && !validReportCount && !raw.trim()) status="UNKNOWN";
  const lines: string[] = ["[MAVEN]", status];

  if (execution.timedOut) lines.push("timed_out=true");

  if (validReportCount > 0) {
    lines.push(`tests=${summary.tests} failed=${summary.failures + summary.errors} skipped=${summary.skipped}`);
    if (status!=="PASS" && !summary.failedCases.length) lines.push(...fallbackDiagnostics(raw));
    if (status !== "PASS" && summary.failedCases.length > 0) {
      for (const failed of summary.failedCases.slice(0, 10)) {
        lines.push("", failed.id);
        const headline = [failed.type, failed.message].filter(Boolean).join(": ");
        if (headline) lines.push(headline);
        lines.push(...usefulStack(failed.detail));
      }
    }
  } else {
    lines.push("structured_reports=none_fresh");
    if (status !== "PASS") lines.push(...fallbackDiagnostics(raw));
  }

  lines.push(`result=${execution.id}`);
  const text = redactSensitiveText(lines.join("\n"));
  return {
    resultId: execution.id,
    sessionId: execution.sessionId,
    kind: "MAVEN",
    status,
    text,
    rawTokenEstimate,
    returnedTokenEstimate: await countTokens(text),
    lossy: true,
    retrievable: true,
  };
}
