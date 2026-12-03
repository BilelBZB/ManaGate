import { promises as fs } from "node:fs";
import { pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import {XMLParser} from "fast-xml-parser";
import type { CommandExecution } from "../src/domain/types.js";
import { reduceMaven } from "../src/reducers/maven/reducer.js";
import { reduceLiquibase } from "../src/reducers/liquibase/reducer.js";
import { developerTool, reduceDeveloperTool } from "../src/reducers/developer-tools.js";

interface CriticalFixture {
  must_include?: string[];
  must_match?: string[];
  must_not_claim?: string[];
  must_not_match?: string[];
  identifiers?: string[];
}

interface FixtureConfig {
  kind: "maven" | "liquibase" | "typescript" | "angular" | "npm" | "docker" | "postgresql" | "git" | "make";
  args?: string[];
  reports?: "fresh" | "stale" | "none";
  timed_out?: boolean;
}

export interface FixtureValidation {
  readonly failures: string[];
  readonly recall: number;
}

/** Extracts identifier-like tokens whose invention would be dangerous for an agent. */
export function extractIdentifiers(value: string): Set<string> {
  const identifiers = new Set<string>();
  const patterns = [
    /\b[A-Z][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+\b/g,
    /\b[A-Za-z0-9_$.-]+\.(?:java|kt|ts|tsx|js|jsx|xml|sql|ya?ml)\b/g,
    /\b(?:TS|NG)\d{4,}\b/g,
    /\bSQLSTATE(?:[ =:]+)[A-Z0-9]+\b/g,
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) identifiers.add(match[0]);
  }
  return identifiers;
}

/** Validates critical evidence and deterministic no-invention constraints. */
export function validateFixture(evidence: string, reduced: string, critical: CriticalFixture): FixtureValidation {
  const failures: string[] = [];
  let preserved = 0;
  const required = critical.must_include ?? [];

  for (const expected of required) {
    if (reduced.includes(expected)) preserved += 1;
    else failures.push(`missing critical evidence: ${expected}`);
  }
  for (const expression of critical.must_match ?? []) {
    const pattern = new RegExp(expression, "m");
    if (pattern.test(reduced)) preserved += 1;
    else failures.push(`missing critical regex: /${expression}/`);
  }
  for (const forbidden of critical.must_not_claim ?? []) {
    if (reduced.includes(forbidden)) failures.push(`forbidden claim present: ${forbidden}`);
  }
  for (const expression of critical.must_not_match ?? []) {
    const pattern = new RegExp(expression, "m");
    if (pattern.test(reduced)) failures.push(`forbidden regex matched: /${expression}/`);
  }
  for (const identifier of critical.identifiers ?? []) {
    if (reduced.includes(identifier) && !evidence.includes(identifier)) failures.push(`invented configured identifier: ${identifier}`);
  }

  const evidenceIdentifiers = extractIdentifiers(evidence);
  for (const identifier of extractIdentifiers(reduced)) {
    if (!evidenceIdentifiers.has(identifier)) failures.push(`invented identifier: ${identifier}`);
  }

  const requiredCount = required.length + (critical.must_match?.length ?? 0);
  const recall = requiredCount === 0 ? 1 : preserved / requiredCount;
  if (recall < 0.99) failures.push(`critical evidence recall ${(recall * 100).toFixed(1)}% < 99%`);
  return { failures, recall };
}

async function collectWorkspaceEvidence(directory: string): Promise<string> {
  let evidence = "";
  async function walk(current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const source=await fs.readFile(full,"utf8").catch(()=>"");evidence+="\n"+source;
        if(entry.name.endsWith(".xml")){
          const parsed=new XMLParser({ignoreAttributes:false}).parse(source).testsuite?.testcase??[];
          for(const c of Array.isArray(parsed)?parsed:[parsed])if(c["@_classname"]&&c["@_name"])evidence+="\n"+c["@_classname"]+"."+c["@_name"];
        }
      }
    }
  }
  await walk(directory);
  return evidence;
}

export async function runFixture(sourceDir: string, config: FixtureConfig, qualificationBinary?: string): Promise<{ reduced: string; evidence: string; rawTokens: number; returnedTokens: number; reducerMs: number; indexHash?:string; reportHashes?:readonly string[] }> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "mana-bench-"));
  const workspace = path.join(tempRoot, "workspace");
  await fs.mkdir(workspace, { recursive: true });
  const fixtureWorkspace = path.join(sourceDir, "workspace");
  await fs.cp(fixtureWorkspace, workspace, { recursive: true, force: true }).catch(() => undefined);

  const stdoutPath = path.join(tempRoot, "stdout.log");
  const stderrPath = path.join(tempRoot, "stderr.log");
  const [stdout, stderr, exitCodeText] = await Promise.all([
    fs.readFile(path.join(sourceDir, "raw.stdout"), "utf8"),
    fs.readFile(path.join(sourceDir, "raw.stderr"), "utf8"),
    fs.readFile(path.join(sourceDir, "exit_code"), "utf8"),
  ]);
  await Promise.all([fs.writeFile(stdoutPath, stdout), fs.writeFile(stderrPath, stderr)]);

  const startedAtMs = Date.now() - 1_000;
  const reportFiles: string[] = [];
  async function findReports(current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await findReports(full);
      else if (entry.name.endsWith(".xml") && /surefire-reports|failsafe-reports/.test(full)) reportFiles.push(full);
    }
  }
  await findReports(workspace);
  const reportDate = config.reports === "stale" ? new Date(startedAtMs - 60_000) : new Date();
  for (const report of reportFiles) await fs.utimes(report, reportDate, reportDate);

  const execution: CommandExecution = {
    id: "BENCH01",
    sessionId: "SBENCH",
    source: "internal",
    executable: ({maven:"mvn",angular:"ng",typescript:"tsc",postgresql:"psql"} as Record<string,string>)[config.kind]??config.kind,
    args: config.args ?? (config.kind==="maven"?["-B", "test"]:[]),
    cwd: workspace,
    exitCode: Number.parseInt(exitCodeText.trim(), 10),
    signal: null,
    durationMs: 100,
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: new Date().toISOString(),
    stdoutPath,
    stderrPath,
    normalizedEnvironment: { LC_ALL: "C", NO_COLOR: "1", TERM: "dumb" },
    securityClass: "NORMAL",
    timedOut: config.timed_out ?? false,
  };

  const reducerStarted = performance.now();
  const tool=developerTool(execution);
  if(!tool && config.kind!=="maven" && config.kind!=="liquibase")throw Error("No reducer registered for "+execution.executable);
  const result = config.kind === "maven" ? await reduceMaven(execution,undefined,qualificationBinary)
    : config.kind === "liquibase" ? await reduceLiquibase(execution,qualificationBinary)
    : await reduceDeveloperTool(execution, tool!,undefined,qualificationBinary);
  const reducerMs = Math.round((performance.now() - reducerStarted) * 10) / 10;
  const evidence = `${stdout}\n${stderr}\n${await collectWorkspaceEvidence(workspace)}`;
  await fs.rm(tempRoot, { recursive: true, force: true });
  return { reduced: result.text, evidence, rawTokens: result.rawTokenEstimate, returnedTokens: result.returnedTokenEstimate, reducerMs, indexHash:result.integrity?.indexHash, reportHashes:result.integrity?.reportHashes };
}

async function main(): Promise<void> {
  const fixturesRoot = path.resolve("benchmarks/fixtures");
  const fixtures = await fs.readdir(fixturesRoot, { withFileTypes: true });
  let failed = 0;

  for (const fixture of fixtures.filter((entry) => entry.isDirectory())) {
    const dir = path.join(fixturesRoot, fixture.name);
    const config = parse(await fs.readFile(path.join(dir, "fixture.yaml"), "utf8")) as FixtureConfig;
    const critical = parse(await fs.readFile(path.join(dir, "critical.yaml"), "utf8")) as CriticalFixture;

    const generated = await runFixture(dir, config);

    const validation = validateFixture(generated.evidence, generated.reduced, critical);
    if (validation.failures.length > 0) {
      failed += 1;
      console.error(`${fixture.name}: FAIL (recall=${(validation.recall * 100).toFixed(1)}%)\n  ${validation.failures.join("\n  ")}`);
      console.error(`--- reduced ---\n${generated.reduced}\n---`);
    } else {
      const saved = generated.rawTokens - generated.returnedTokens;
      const reduction = generated.rawTokens > 0 ? ((saved / generated.rawTokens) * 100).toFixed(1) : "0.0";
      console.log(`${fixture.name}: PASS recall=${(validation.recall * 100).toFixed(1)}% reduction=${reduction}% reducer=${generated.reducerMs}ms`);
    }
  }

  if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
