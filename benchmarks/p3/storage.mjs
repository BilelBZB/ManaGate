import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {performance} from "node:perf_hooks";
import {outsideProfile} from "./windows-layout.mjs";

export const repo=fileURLToPath(new URL("../../",import.meta.url));
export const sha=data=>createHash("sha256").update(data).digest("hex");

/** Hash the complete cache, names and contents, without following a link. */
export async function fingerprint(root){
  const hash=createHash("sha256");let bytes=0,files=0;
  async function visit(dir){
    for(const entry of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
      const file=path.join(dir,entry.name),rel=path.relative(root,file).split(path.sep).join("/");
      if(entry.isDirectory())await visit(file);
      else if(entry.isFile()){
        const st=await fs.stat(file);
        hash.update(JSON.stringify([rel,st.size])+"\n");
        for await(const buf of createReadStream(file))hash.update(buf);
        files++;bytes+=st.size;
      }else throw Error("Unexpected link or special file in isolated input");
    }
  }
  await visit(root);return {sha256:hash.digest("hex"),files,bytes};
}

/** Allocate an empty, retained trial outside the repository. No dependencies are copied. */
export async function allocate(prefix="mana-p3-"){
  const t=performance.now(),parent=process.env.MANA_P3_CELL_ROOT?await outsideProfile(process.env.MANA_P3_CELL_ROOT):await fs.realpath(os.tmpdir()),disk=await fs.statfs(parent);
  if(disk.bsize*disk.bavail<10*1024**3)throw Error("Disk floor");
  if(path.relative(repo,parent).split(path.sep)[0]!==".."&&!path.isAbsolute(path.relative(repo,parent)))throw Error("Trial temp directory inside repository");
  const dir=await fs.mkdtemp(path.join(parent,prefix));
  return {dir,ms:performance.now()-t};
}

export async function configureMaven(trial,tail){
  tail=await fs.realpath(tail);const head=path.join(trial,".p3-m2");
  await fs.mkdir(head,{recursive:true});await fs.mkdir(path.join(trial,".mvn"),{recursive:true});
  if(/[\r\n]/.test(tail))throw Error("Invalid Maven tail");
  const config=["-o","-Dmaven.repo.local=.p3-m2","-Dmaven.repo.local.tail="+tail.replaceAll("\\","/")];
  if(process.env.MANA_P3_CELL_ROOT){
    await outsideProfile(trial);await outsideProfile(tail);
    await fs.writeFile(path.join(trial,".mvn","p3-settings.xml"),'<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"><offline>true</offline></settings>\n',{flag:"wx"});
    config.push("--settings",".mvn/p3-settings.xml");
  }
  await fs.writeFile(path.join(trial,".mvn","maven.config"),config.join("\n")+"\n");
  return head;
}
