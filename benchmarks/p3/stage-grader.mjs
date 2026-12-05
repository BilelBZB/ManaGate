/** After the evaluated process has stopped, prepare a separate offline grader input.
 * This orchestrator entry point never compiles or executes submitted code. */
import fs from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {allowed} from "./missions.mjs";
import {snapshot} from "./verifier.mjs";
import {oracleBytes,privateWorkRoot,publicInputs} from "./sealed.mjs";
import {sha} from "./storage.mjs";

export async function collectProposal(key, cell, presentation = {}) {
  if(!(await fs.lstat(cell)).isDirectory()||path.relative(path.resolve(cell),await fs.realpath(cell))!=="")throw Error("Use a physical cell root");
  const clean=await publicInputs(key);
  const files=await snapshot(cell);
  for (const [name, expected] of Object.entries(presentation)) {
    if (!["RTK.md", "AGENTS.md"].includes(name) || files[name] !== sha(expected)) {
      throw Error("Treatment metadata changed");
    }
    delete files[name];
  }
  if(Object.keys(files).length!==Object.keys(clean).length)throw Error("Submission changed the public manifest");
  for(const [rel,content] of Object.entries(clean)){
    if(!Object.hasOwn(files,rel)||(!allowed.includes(rel)&&files[rel]!==sha(content)))throw Error("Out-of-scope change");
  }
  for(const rel of allowed){
    const value=await fs.readFile(path.join(cell,rel));
    if(sha(value)!==files[rel])throw Error("Submission changed during collection");
    clean[rel]=value;
  }
  return clean;
}

export async function stageGrader(key,cell,presentation = {}) {
  const files=await collectProposal(key,cell,presentation);
  files["src/test/java/bench/IndependentContractTest.java"]=await oracleBytes(key,"IndependentContractTest.java");
  const out=await fs.mkdtemp(path.join(await privateWorkRoot(),"grading-"));
  for(const [rel,bytes] of Object.entries(files)){
    const dest=path.join(out,rel);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,bytes,{flag:"wx"});
  }
  return out;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length!==4)throw Error("Expected sealed mission and stopped public cell directory");
  console.log(await stageGrader(process.argv[2],process.argv[3]));
}
