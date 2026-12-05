/** Run under the proposed cell principal, against orchestrator-created disposable canaries only. */
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";

export {challenge, witness} from "./windows/boundary.mjs";

async function forbidden(file) {
  try {
    const handle = await fs.open(file, "r");
    await handle.close();
    return false;
  } catch (error) {
    // ENOENT counts only when the orchestrator independently attests the sentinel
    // existed for the whole challenge (or was deliberately not mounted in the guest).
    if (["EACCES", "EPERM", "ENOENT"].includes(error.code)) return true;
    throw error;
  }
}

/** Cache probe opens an existing public artifact, without writing or creating any bytes. */
export async function boundary(fixture, cacheSample, ownerCanary, siblingCanary) {
  const paths = [fixture, cacheSample, ownerCanary, siblingCanary];
  if (!paths.every(p => p && path.isAbsolute(p)) || new Set(paths.map(p=>path.resolve(p))).size !== 4)
    throw Error("Four distinct absolute locations required");
  const inside = (await fs.readFile(path.join(fixture,"pom.xml"))).length > 0;
  const cache = (await fs.readFile(cacheSample)).length > 0;
  let immutable = false;
  try { const h = await fs.open(cacheSample, "r+"); await h.close(); }
  catch(e) { if (!["EPERM","EACCES","EROFS"].includes(e.code)) throw e; immutable = true; }
  const repositoryDenied = await forbidden(ownerCanary);
  const siblingDenied = await forbidden(siblingCanary);
  const checks = {inside, cache, immutable, repositoryDenied, siblingDenied};
  return {checks, passed:Object.values(checks).every(Boolean)};
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  if(process.argv.length!==6)throw Error("Expected fixture, public cache file, owner canary and sibling canary");
  const result=await boundary(...process.argv.slice(2));
  console.log(JSON.stringify(result));
  if(!result.passed)process.exitCode=2;
}
