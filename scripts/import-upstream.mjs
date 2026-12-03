#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

// Bare shallow cache is only a build-time acquisition aid, never a runtime dependency.
const project = await fs.realpath(fileURLToPath(new URL("../", import.meta.url)));
const refs = path.join(project, "references", "upstream");
const cache = path.join(project, ".mana-upstream-cache");
const lock = JSON.parse(await fs.readFile(path.join(refs,"sources.lock.json"),"utf8"));
const plan = JSON.parse(await fs.readFile(path.join(refs,"import-plan.json"),"utf8"));
const [action = "--plan", ...ids] = process.argv.slice(2);
const all = lock.sources;
if (!["--plan","--fetch","--import","--extend","--verify"].includes(action)) throw new Error("Use --plan, --fetch, --import, --extend or --verify");
const sources = ids.length ? ids.map(id=>{const s=all.find(s=>s.id===id);if(!s)throw new Error(`Unknown source ${id}`);return s;}) : all;
const gitEnv = {...process.env, GIT_TERMINAL_PROMPT:"0"};
// Only declared public repository coordinates; no credentials, shell or checkout.
const git = (args, opts={}) => execFileSync("git",["-c","protocol.ext.allow=never","-c","protocol.file.allow=never",...args],{env:gitEnv, maxBuffer:64*1024*1024,...opts});
const exists = async p => !!(await fs.lstat(p).catch(e=>{if(e.code==="ENOENT")return null;throw e;}));
async function safeDir(base, parts) {
  let dir=base;
  for(const part of parts){
    dir=path.join(dir,part);
    if(!await exists(dir))await fs.mkdir(dir);
    const st=await fs.lstat(dir);
    if(st.isSymbolicLink()||!st.isDirectory())throw new Error(`Unsafe directory: ${dir}`);
  }
  return dir;
}
function safeParts(name){
  const parts=name.split("/");
  if(!parts.length||parts.some(p=>!p||p==="."||p===".."||p.toLowerCase()===".git"||/[\\:\x00-\x1f<>"|?*]/.test(p)||/[. ]$/.test(p)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p)))throw new Error(`Unsafe upstream path: ${name}`);
  return parts;
}
function validateSource(s){
  if(!/^[a-z0-9-]+$/.test(s.id)||!/^[-A-Za-z0-9_.]+\/[-A-Za-z0-9_.]+$/.test(s.repo)||!/^[a-f0-9]{40}$/.test(s.commit))throw new Error("Invalid source coordinates");
}
function checkBlob(s, buffer, expected){
  const actual=createHash("sha1").update(`blob ${buffer.length}\0`).update(buffer).digest("hex");
  if(actual!==expected)throw new Error(`Blob mismatch ${s.id}: ${actual} != ${expected}`);
}
async function ensureDisk(){
  const st=await fs.statfs(project,{bigint:true});const free=st.bavail*st.bsize;
  console.log(`Free on project volume: ${(Number(free)/2**30).toFixed(2)} GiB`);
  if(free<10n*1024n**3n)throw new Error("Less than 10 GiB available: defer acquisition; no automatic deletion");
  if(free<30n*1024n**3n)console.warn("Disk warning: below 30 GiB free; monitor after each fetch");
}
async function fetchSource(s){
  validateSource(s);await ensureDisk();
  const dir=await safeDir(project,[".mana-upstream-cache",s.id]);
  if(!await exists(path.join(dir,"HEAD"))){
    if((await fs.readdir(dir)).length)throw new Error(`Unexpected nonempty cache ${dir}`);
    git(["init","--bare","--template=",dir],{stdio:"inherit"});
  } else {
    if(git(["--git-dir",dir,"rev-parse","--is-bare-repository"],{encoding:"utf8"}).trim()!=="true")throw new Error(`Not a bare cache ${dir}`);
  }
  const has=spawnSync("git",["--git-dir",dir,"cat-file","-e",`${s.commit}^{commit}`],{stdio:"ignore",env:gitEnv});
  if(has.status!==0)git(["--git-dir",dir,"fetch","--depth=1","--no-tags","--no-recurse-submodules",`https://github.com/${s.repo}.git`,s.commit],{stdio:"inherit"});
  const actual=git(["--git-dir",dir,"rev-parse",`${s.commit}^{commit}`],{encoding:"utf8"}).trim();
  if(actual!==s.commit)throw new Error(`Commit mismatch ${s.id}`);
  console.log(`Fetched/verified ${s.id} ${actual}`);
  await ensureDisk();
}
async function importSource(s){
  validateSource(s);const paths=plan.imports[s.id];
  if(!Array.isArray(paths)||!paths.length){console.log(`SKIP ${s.id}: no selected paths yet`);return;}
  for(const name of paths)safeParts(name);
  const dir=path.join(cache,s.id);
  if(!await exists(dir))throw new Error(`Fetch ${s.id} first`);
  // Read only regular Git blobs from the exact pinned commit. Never checkout or run them.
  const tree=git(["--git-dir",dir,"ls-tree","-r","-l","-z",s.commit,"--",...paths],{encoding:"utf8"});
  const items=tree.split("\0").filter(Boolean).map(line=>{
    const m=/^(100644|100755) blob ([a-f0-9]{40})\s+(\d+)\t(.+)$/s.exec(line);
    if(!m)throw new Error(`Unsupported file mode or object in ${s.id}: ${line.slice(0,150)}`);
    return {sha:m[2],size:Number(m[3]),name:m[4]};
  });
  for(const name of paths)if(!items.some(x=>x.name===name||x.name.startsWith(`${name}/`)))throw new Error(`Missing selected path ${s.id}:${name}`);
  const bytes=items.reduce((sum,x)=>sum+x.size,0);
  if(bytes>100*1024*1024||items.some(x=>x.size>16*1024*1024))throw new Error(`Review large import ${s.id} (${bytes} bytes); split explicit selection`);
  const target=await safeDir(project,["references","upstream","snapshots",s.id]);
  const manifestPath=path.join(target,".mana-import-manifest.json");
  const manifest=JSON.stringify({repo:s.repo,commit:s.commit,files:items},null,2)+"\n";
  let extend = false;
  if (await exists(manifestPath)) {
    const stat = await fs.lstat(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Unsafe manifest");
    const old = await fs.readFile(manifestPath, "utf8");
    if (old !== manifest) {
      if (action !== "--extend") throw new Error("Selection changed. Use --extend to verify and record a superset.");
      const previous = JSON.parse(old);
      if (previous.repo !== s.repo || previous.commit !== s.commit) throw new Error("Old manifest coordinates changed");
      for (const entry of previous.files) {
        if (!items.some(i => i.name === entry.name && i.sha === entry.sha && i.size === entry.size)) throw new Error("Extension must preserve all old blobs");
        const parts = safeParts(entry.name);
        const leaf = parts.pop();
        const file = path.join(await safeDir(target,parts),leaf);
        if (!(await fs.lstat(file)).isFile()) throw new Error("Unsafe existing blob");
        checkBlob(s,await fs.readFile(file),entry.sha);
      }
      extend = true;
    }
  }
  for(const item of items){
    const parts=safeParts(item.name), leaf=parts.pop();
    const destination=path.join(await safeDir(target,parts),leaf);
    const data=git(["--git-dir",dir,"cat-file","blob",item.sha]);
    if(data.length!==item.size)throw new Error(`Size mismatch ${item.name}`);
    checkBlob(s,data,item.sha);
    if(await exists(destination)){
      const st=await fs.lstat(destination);if(st.isSymbolicLink()||!st.isFile())throw new Error(`Unsafe existing file ${destination}`);
      if(!(await fs.readFile(destination)).equals(data))throw new Error(`Refusing to overwrite modified source ${destination}`);
    }else await fs.writeFile(destination,data,{flag:"wx"});
  }
  // Use one stable manifest per imported source; it contains no credentials or runtime paths.
  if (extend) {
    const temp = `${manifestPath}.${process.pid}.tmp`;
    await fs.writeFile(temp, manifest, {flag:"wx"});
    await fs.rename(temp, manifestPath);
  } else if (!await exists(manifestPath)) await fs.writeFile(manifestPath,manifest,{flag:"wx"});
  console.log(`Imported ${s.id}: ${items.length} files, ${bytes} bytes (exact source snapshots)`);
}
if(action==="--plan"){
  for(const s of sources){validateSource(s);console.log(`${s.id}: ${s.repo}@${s.commit} -> ${s.target}; import paths=${plan.imports[s.id]?.length??0}`);}
  console.log("No download or modification performed.");
}else if(action==="--fetch"){
  for(const s of sources)await fetchSource(s);
}else if(action==="--import" || action==="--extend"){
  for(const s of sources)await importSource(s);
}else{
  const baseline=JSON.parse(await fs.readFile(path.join(refs,"verified-seed.json"),"utf8"));
  for(const item of baseline.files){
    const s=all.find(x=>x.id===item.source);if(!s)throw new Error("Unknown seed source");
    safeParts(item.path);const file=path.join(refs,"snapshots",item.source,item.path);
    const data=await fs.readFile(file);checkBlob(s,data,item.gitBlob);console.log(`OK ${item.source}/${item.path}`);
  }
  for(const s of sources){
    const target=path.join(refs,"snapshots",s.id);const manifestFile=path.join(target,".mana-import-manifest.json");
    if(!await exists(manifestFile))continue;
    const manifest=JSON.parse(await fs.readFile(manifestFile,"utf8"));if(manifest.commit!==s.commit||manifest.repo!==s.repo)throw new Error(`Manifest mismatch ${s.id}`);
    for(const item of manifest.files){safeParts(item.name);checkBlob(s,await fs.readFile(path.join(target,item.name)),item.sha);}
    console.log(`OK imported ${s.id}: ${manifest.files.length} blobs`);
  }
}
