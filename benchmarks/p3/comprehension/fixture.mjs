import fs from "node:fs/promises";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {allocate,repo,sha} from "../storage.mjs";

export const protocol=JSON.parse(await fs.readFile(new URL("./protocol.json",import.meta.url)));
export const prompt=(await fs.readFile(new URL("./mission.md",import.meta.url),"utf8")).replaceAll("\r\n","\n");
export const vault=path.join(process.env.USERPROFILE??process.env.HOME,"ManaGate-P3A-Vault");
export const oracleFile=path.join(vault,"initializr-1.json");
export const mission="initializr-comprehension-v1";

/** Read the unmodified public corpus directly from the pinned Git object tree. */
export function publicSources(revision){
  const cache=path.join(repo,".mana-upstream-cache","spring-initializr-p3a");
  const git=(args,options={})=>execFileSync("git",["--git-dir="+cache,...args],{maxBuffer:12<<20,...options});
  const entries=git(["ls-tree","-rz",revision]).toString().split("\0").filter(Boolean).map(row=>{
    const [meta,file]=row.split("\t"),[mode,type,oid]=meta.split(" ");
    if(type!=="blob"||!["100644","100755"].includes(mode)||!/^[\w. /@+-]+$/.test(file)||file.split("/").includes(".."))throw Error("Unsafe upstream entry");
    return {oid,file};
  }).filter(({file})=>!file.split("/").some(c=>c.startsWith("."))&&(/^(?:LICENSE|NOTICE)$/.test(file)||/\.(?:java|properties|ya?ml|xml|md|adoc|sql)$/i.test(file)));
  const batch=git(["cat-file","--batch"],{input:entries.map(x=>x.oid+"\n").join("")});
  let pos=0;const files=new Map();
  for(const {file,oid} of entries){
    const end=batch.indexOf(10,pos),[id,type,len]=batch.toString("ascii",pos,end).split(" ");
    if(end<0||id!==oid||type!=="blob"||!/^\d+$/.test(len))throw Error("Invalid Git object batch");
    const bytes=batch.subarray(end+1,end+1+Number(len));pos=end+2+Number(len);
    if(bytes.includes(0)||bytes.length!==Number(len)||batch[pos-1]!==10)throw Error("Invalid fixture bytes");
    files.set(file,bytes.toString("utf8"));
  }
  if(pos!==batch.length)throw Error("Unexpected Git data");
  return {files,revision:fixtureDigest(files)};
}

function fixtureDigest(files){return sha(JSON.stringify([...files].map(([file,text])=>[file,sha(text)])));}

/** Only the trusted controller opens the initial pinned tree and the private commitment. */
export async function inputs(){
  const raw=await fs.readFile(oracleFile);
  if(sha(raw)!==protocol.oracleSha256||path.relative(oracleFile,await fs.realpath(oracleFile)))throw Error("Oracle commitment or path mismatch");
  const oracle=JSON.parse(raw);
  if(JSON.stringify(oracle.questions.map(q=>q.id))!==JSON.stringify(protocol.ids))throw Error("Question mismatch");
  const {files}=publicSources(protocol.revision);
  const patch=oracle.mutation,text=files.get(patch.file);
  if(!text||text.split(patch.before).length!==2)throw Error("Sealed injection mismatch");
  files.set(patch.file,text.replace(patch.before,patch.after));
  const revision=fixtureDigest(files);
  if(revision!==protocol.fixtureSha256)throw Error("Initial fixture mismatch");
  return {files,oracle,revision};
}

/** Fresh cell with public sources only. Tool state is separate from the grading snapshot. */
export async function createCell(input){
  if(!process.env.MANA_P3_CELL_ROOT)throw Error("Off-profile cell root required");
  const {dir}=await allocate("mana-p3a-");
  for(const [rel,text] of input.files){
    const dest=path.join(dir,rel);
    await fs.mkdir(path.dirname(dest),{recursive:true});
    await fs.writeFile(dest,text,{flag:"wx"});
  }
  // The graph uses git ls-files for visibility. No upstream or solution history is exported.
  execFileSync("git",["init","--quiet","-b","main",dir],{windowsHide:true});
  await fs.appendFile(path.join(dir,".git/info/exclude"),"\n.p3-state/\n.codex/\n");
  return {dir,revision:input.revision};
}
