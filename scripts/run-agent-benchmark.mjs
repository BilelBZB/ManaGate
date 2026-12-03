import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

import { createRequire } from "node:module";
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: process.env, shell: false });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} terminated by ${signal}`));
      else resolve(code ?? 1);
    });
  });
}

const input = process.argv[2];
if (!input) {
  console.error("Usage: npm run bench:agent -- <runs.jsonl>");
  process.exit(2);
}
await fs.rm(path.resolve(".tmp-test"), { recursive: true, force: true });
const compileCode = await run(process.execPath, [tsc, "-p", "tsconfig.test.json"]);
if (compileCode !== 0) process.exit(compileCode);
const code = await run(process.execPath, [".tmp-test/benchmarks/summarize-agent-runs.js", input]);
process.exit(code);
