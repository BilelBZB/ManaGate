import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const gitProcess=promisify(execFile);

/** Evidence that identifies the workspace revision at an explicit checkpoint. */
export interface RevisionEvidence {
  commit: string;
  branch: string;
  files: Record<string,string>;
}

/** Hash only explicitly nominated regular files within the workspace. */
export async function revisionEvidence(cwd: string, names: readonly string[]): Promise<RevisionEvidence> {
  const root=await fs.realpath(cwd);
  const git=async(args:string[])=>(await gitProcess("git",args,{cwd:root,encoding:"utf8",windowsHide:true})).stdout.trim();
  const commit=await git(["rev-parse","--verify","HEAD"]);
  const branch=await git(["rev-parse","--abbrev-ref","HEAD"]);
  if (names.length>64) throw new Error("At most 64 checkpoint files");
  const files:Record<string,string>=Object.create(null);
  for (const name of names) {
    const full=path.resolve(root,name), relative=path.relative(root,full);
    if (!relative || relative.startsWith(".."+path.sep) || relative===".." || path.isAbsolute(relative)
      || relative.split(path.sep).some(p=>p.startsWith("."))) throw new Error("Invalid checkpoint path");
    const real=await fs.realpath(full).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT") return ""; throw e;});
    if (real && path.relative(full,real)!=="") throw new Error("Checkpoint path follows a link");
    const key=relative.split(path.sep).join("/");
    if (!real) { files[key]="absent"; continue; }
    const stat=await fs.lstat(real);
    if (!stat.isFile() || stat.size>8*1024*1024) throw new Error("Checkpoint input must be a regular file under 8 MiB");
    files[key]=createHash("sha256").update(await fs.readFile(real)).digest("hex");
  }
  return {branch,commit,files};
}
