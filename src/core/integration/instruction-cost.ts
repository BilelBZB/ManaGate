import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { countTokens } from "../metrics/tokenizer.js";

/** Inventory root instructions on demand. Only paths and costs leave this function. */
export async function instructionCost(cwd:string) {
  const root=await fs.realpath(cwd);
  const files:{file:string;tokens:number;duplicateOf?:string}[]=[];
  const skipped:{file:string;reason:string}[]=[];
  const fingerprints=new Map<string,string>();
  for (const file of ["AGENTS.override.md","AGENTS.md","CLAUDE.md","GEMINI.md"]) {
    const full=path.join(root,file);
    const stat=await fs.lstat(full).catch((e:NodeJS.ErrnoException)=>{
      if (e.code!=="ENOENT") throw e;
      return null;
    });
    if (!stat) continue;
    if (!stat.isFile() || await fs.realpath(full)!==full) {skipped.push({file,reason:"linked-or-nonregular"});continue;}
    if (stat.size>1024*1024) {skipped.push({file,reason:"file-size"});continue;}
    const text=await fs.readFile(full,"utf8");
    // ACCO's whitespace-stable digest detects repeated instructions with different line endings.
    const normalized=text.split(/\r?\n/).map(l=>l.trimEnd()).filter(Boolean).join("\n");
    const sha=createHash("sha256").update(normalized).digest("hex");
    const duplicateOf=fingerprints.get(sha);
    if (!duplicateOf) fingerprints.set(sha,file);
    files.push({file,tokens:await countTokens(text),...(duplicateOf?{duplicateOf}:{})});
  }
  return {scope:"workspace-root-files",encoding:"o200k_base",files,skipped};
}
