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

async function discover(directory) {
  const files = [];
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await discover(full));
    else if (entry.name.endsWith(".test.js")) files.push(full);
  }
  return files;
}

await fs.rm(path.resolve(".tmp-test"), { recursive: true, force: true });

const compileCode = await run(process.execPath, [tsc, "-p", "tsconfig.test.json"]);
if (compileCode !== 0) process.exit(compileCode);

const indexCode=await run(process.execPath,["scripts/build-token-index.mjs",".tmp-test/src/core/metrics"]);
if(indexCode!==0)process.exit(indexCode);

const files = (await discover(path.resolve(".tmp-test/tests"))).sort();
if (files.length === 0) {
  console.error("No compiled test files found.");
  process.exit(1);
}

const testCode = await run(process.execPath, ["--test", ...files]);
process.exit(testCode);
