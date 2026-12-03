/** Cold path for the installed Rust launcher. Session locks and maintenance belong to the shared store. */
import path from "node:path";
import {resolveSessionId} from "../core/state/session.js";
import {ResultStore} from "../core/storage/store.js";
import {storageDenied} from "../core/process/evidence-error.js";

const store=new ResultStore();
try {
  const session=await resolveSessionId();
  await store.pruneIfDue();
  process.stdout.write(JSON.stringify({home:path.resolve(store.getHome()),session}));
} catch(error) {
  if(storageDenied(error))process.exitCode=73;
  else {console.error(error instanceof Error ? error.message : String(error));process.exitCode=1;}
}
