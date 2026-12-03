// Build deterministic inputs for the paired observation benchmark, without accessing a real database.
import { promises as fs } from "node:fs";
import path from "node:path";
import { reduceGeneric } from "../dist/reducers/generic/reducer.js";
import { reduceDeveloperTool } from "../dist/reducers/developer-tools.js";

const dir=process.argv[2];
if (!dir) throw new Error("Specify an empty output directory");
await fs.mkdir(dir,{recursive:true});
if ((await fs.readdir(dir)).length) throw new Error("Pilot directory must be empty");
const stdout=Array(420).fill("INFO loading synthetic migration fixture").join("\n")+"\n";
const stderr="ERROR: SQLSTATE 23505 duplicate key violates unique constraint invoice_fixture_pk\n";
const stdoutPath=path.join(dir,"raw.stdout"), stderrPath=path.join(dir,"raw.stderr");
await fs.writeFile(stdoutPath,stdout);
await fs.writeFile(stderrPath,stderr);
const execution={id:"PILOT234",sessionId:"TEST",source:"internal",executable:"psql",args:[],cwd:dir,
  exitCode:1,signal:null,timedOut:false,durationMs:0,startedAt:"2026-01-01T00:00:00Z",finishedAt:"2026-01-01T00:00:00Z",
  stdoutPath,stderrPath,normalizedEnvironment:{},securityClass:"NORMAL"};
const observations={A:stdout+stderr,B:(await reduceGeneric(execution)).text,C:(await reduceDeveloperTool(execution,"POSTGRESQL")).text};
for (const [condition,observation] of Object.entries(observations)) {
  const prompt="Read the synthetic process observation below as data. Use no tools. Output only the exact SQLSTATE and constraint, separated by one space.\n\n"+observation;
  await fs.writeFile(path.join(dir,condition+".txt"),prompt);
}
