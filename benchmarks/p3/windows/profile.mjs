import fs from "node:fs/promises";
import path from "node:path";

// The owner's authorization covers history directories, never individual credentials,
// SQLite stores, arbitrary files in the home or mixed-purpose directories.
export const historyDirectories=[".codex/sessions",".codex/archived_sessions",".claude/projects"];
const sensitiveState=[
  ".codex/history.jsonl",".codex/session_index.jsonl",".claude/history.jsonl"
];

/** List history paths for a trusted operator. Do not follow links or inspect their contents. */
export async function historyInventory(profile) {
  if(!path.isAbsolute(profile)||path.basename(profile).toLowerCase()!=="mana-bench"||
    path.relative(profile,await fs.realpath(profile))!=="")throw Error("Physical mana-bench profile required");
  const directories=[], blockers=[];
  const probe=async rel=>{
    const f=path.join(profile,rel);
    const st=await fs.lstat(f).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
    if(st&&(st.isSymbolicLink()||path.relative(f,await fs.realpath(f))!==""))throw Error("Linked client state");
    return st;
  };
  for(const rel of historyDirectories){
    const st=await probe(rel);if(!st)continue;
    if(!st.isDirectory())throw Error("Unexpected client history type");
    if((await fs.readdir(path.join(profile,rel))).length)directories.push(rel);
  }
  for(const rel of sensitiveState){
    const st=await probe(rel);if(st&&(!st.isFile()||st.size>0))blockers.push(rel);
  }
  for(const rel of [".codex/log",".codex/archived_threads",".claude/debug",".claude/shell-snapshots",".claude/file-history",".claude/session-env",".claude/tasks",".claude/todos",".claude/plans",".claude/paste-cache",".claude/backups",".codex/memories",".codex/shell_snapshots"]){
    const st=await probe(rel);
    if(st&&(!st.isDirectory()||(await fs.readdir(path.join(profile,rel))).length))blockers.push(rel);
  }
  const codex=await probe(".codex");
  if(codex){
    for(const n of await fs.readdir(path.join(profile,".codex"))){
      if(/^(?:state|logs).*\.sqlite(?:-wal|-shm)?$/i.test(n)&&(await probe(".codex/"+n))?.size)blockers.push(".codex/"+n);
    }
  }
  return {directories,blockers};
}

/** Inspect an inactive tree before ACL changes. Reparse points or hardlinked files leave it on hold. */
export async function physicalTree(root) {
  const rows=[];
  async function visit(file){
    const st=await fs.lstat(file);
    if(st.isSymbolicLink()||path.relative(file,await fs.realpath(file))!==""||
      !(st.isDirectory()||st.isFile()&&st.nlink===1))throw Error("Tree contains a link or unsupported file");
    rows.push({file,kind:st.isDirectory()?"directory":"file"});
    if(rows.length>150000)throw Error("Tree exceeds controlled ACL scope");
    if(st.isDirectory())for(const child of await fs.readdir(file))await visit(path.join(file,child));
  }
  await visit(root);return rows;
}

/** Claude project storage can also contain persistent memory. Authorize only transcript-only
 * project directories. Leave mixed or unknown layouts untouched for the owner. */
export async function checkHistoryTree(profile,rel) {
  if(!historyDirectories.includes(rel))throw Error("Outside approved history directories");
  const root=path.join(profile,rel), rows=await physicalTree(root);
  if(rel.startsWith(".codex/")){
    for(const entry of rows.slice(1)){
      const parts=path.relative(root,entry.file).split(path.sep);
      const dirs=entry.kind==="directory"?parts:parts.slice(0,-1);
      const expected=[/^\d{4}$/, /^\d{2}$/, /^\d{2}$/];
      if(dirs.length>3||dirs.some((d,i)=>!expected[i].test(d))||
        entry.kind==="file"&&!/^rollout-[\da-fTZ.:-]+\.jsonl$/i.test(parts.at(-1)))throw Error("Mixed Codex session data: archive refused");
    }
  }
  if(rel===".claude/projects"){
    for(const entry of rows.slice(1)){
      const parts=path.relative(root,entry.file).split(path.sep);
      if(entry.kind==="directory"?parts.length!==1:parts.length!==2||!/^[-\w]+\.jsonl$/i.test(parts[1]))throw Error("Mixed Claude project data: archive refused");
    }
  }
  return rows;
}
